import {ID, parse, resolve, canReplace, replacementBlocker} from "./import.mjs";
import {previewRoster, checkRoster, importActors} from "./followers.mjs";
import {registerFollowerEffects} from "./effects.mjs";
import {registerGear} from "./gear.mjs";

registerGear(Hooks);
registerFollowerEffects(Hooks);

const actorClass = () => CONFIG.Actor.documentClass;
const allowed = target => target ? canReplace(target.actor, game)
  : game.system.id === "pf2e" && actorClass().canUserCreate(game.user);
const notify = message => ui.notifications.warn(message);
const node = (tag, text = "") => {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
};
function button(label, action) {
  const control = node("button", label);
  control.type = "button";
  control.onclick = action;
  return control;
}

Hooks.once("init", () => {
  game.settings.register(ID, "origin", {
    name:"Адрес foxLab", hint:"Укажите HTTPS-адрес сайта foxLab. Добавьте этот сервер в список Foundry VTT на сайте.",
    scope:"world", config:true, type:String, default:""
  });
});

let busy = false, popup;
Hooks.on("renderActorDirectory", (app, html) => {
  const root = html.querySelector ? html : html[0];
  const header = root?.querySelector(".directory-header");
  if (!header || !allowed() || header.querySelector(".foxlab-actions")) return;
  const actions = node("div");
  actions.className = "foxlab-actions";
  actions.append(button("Из foxLab", () => choose()), button("Из файла", pickFile));
  header.append(actions);
});

Hooks.on("getActorContextOptions", (app, options) => {
  if (game.system.id !== "pf2e" || app.collection !== game.actors ||
      options.some(option => option.name === "Import from foxLab")) return;
  const entryActor = li => game.actors.get(li.dataset.entryId);
  options.push({
    name:"Import from foxLab", icon:'<i class="fa-solid fa-file-import"></i>',
    condition:li => canReplace(entryActor(li), game),
    callback:li => {
      const actor = entryActor(li);
      if (!canReplace(actor, game)) return notify("Актёр недоступен или нет права на изменение.");
      choose({actor, snapshot:JSON.stringify(actor.toObject())});
    }
  });
});

function choose(target = null) {
  if (busy || !allowed(target)) return;
  let origin;
  try {
    const site = new URL(game.settings.get(ID, "origin"));
    if (site.protocol !== "https:" || site.username || site.password) throw Error();
    origin = site.origin;
  } catch {
    notify("Мастеру нужно указать HTTPS-адрес foxLab в настройках модуля. Также доступен импорт из файла.");
    return;
  }
  if (!window.isSecureContext || location.protocol !== "https:") {
    notify("Для связи с foxLab нужен HTTPS. Откройте скачанный файл персонажа.");
    return;
  }
  if (popup) {
    if (!popup.win.closed && popup.actor === target?.actor) return popup.win.focus();
    // A previous picker must never deliver a response to a different target.
    popup.cleanup();
  }
  const nonce = crypto.randomUUID();
  const url = new URL("/characters", origin);
  url.searchParams.set("foundry", location.origin);
  url.searchParams.set("nonce", nonce);
  const win = window.open(url, "_blank", "popup,width=840,height=780");
  if (!win) return notify("Разрешите всплывающие окна или выберите «Из файла».");
  popup = {win, actor:target?.actor, cleanup};
  const timer = setInterval(() => { if (win.closed) cleanup(); }, 1000);
  function cleanup() {
    window.removeEventListener("message", receive);
    clearInterval(timer);
    if (popup?.win === win) popup = null;
  }
  function receive(event) {
    if (event.origin !== origin || event.source !== win || event.data?.type !== "foxlab:character" ||
        event.data.nonce !== nonce || busy) return;
    cleanup();
    win.postMessage({type:"foxlab:received", nonce}, origin);
    preview(event.data.payload, target);
  }
  window.addEventListener("message", receive);
}

function pickFile() {
  if (busy || !allowed()) return;
  const input = node("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 ** 2) return notify("Файл больше 2 МиБ.");
    try { await preview(JSON.parse(await file.text())); }
    catch { notify("Выберите файл .foxlab.json, скачанный из листа персонажа."); }
  };
  input.click();
}

function dialog(title) {
  const box = node("dialog");
  box.className = "foxlab-dialog";
  box.setAttribute("aria-label", title);
  box.append(node("h2", title));
  document.body.append(box);
  box.addEventListener("close", () => box.remove());
  return box;
}

function details(box, title, rows, open = false) {
  if (!rows.length) return;
  const fold = node("details"), list = node("ul");
  fold.open = open;
  fold.append(node("summary", title + " · " + rows.length), list);
  for (const row of rows) list.append(node("li", row));
  box.append(fold);
}

function backupLink(target) {
  const link = node("a", "Скачать прежний лист (.json)" + (target.actor.type!=="character"?" · "+target.actor.name:""));
  link.download = "actor-" + target.actor.id + "-before-foxlab.json";
  link.href = URL.createObjectURL(new Blob([target.snapshot], {type:"application/json"}));
  link.className = "foxlab-backup";
  return link;
}

function attachBackup(box, target, dialog = box) {
  const link = backupLink(target);
  box.append(link);
  dialog.addEventListener("close", () => URL.revokeObjectURL(link.href), {once:true});
}

function previewCard(owner) {
  const card = node("div");
  card.className = "foxlab-hero";
  for (const [field,label] of [["portrait","Портрет"],["token","Токен"]]) {
    if (!owner[field]) continue;
    const image = node("img");
    image.alt = label;
    image.src = owner[field];
    card.append(image);
  }
  return card;
}

async function preview(raw, target = null) {
  if (busy) return;
  if (!allowed(target)) return notify("Недостаточно прав для импорта или актёр недоступен.");
  busy = true;
  try {
    const data = parse(raw);
    ui.notifications.info("foxLab · Проверяю компендиумы…");
    const plan = await resolve(data, game.packs, CONFIG.PF2E?.languages);
    const roster = previewRoster(plan,target,game);
    checkRoster(roster,target,game,actorClass());
    if (plan.followers.length) plan.review = plan.review.filter(s=>!s.startsWith("Captain · Follower "));
    const blocker = target && replacementBlocker(plan);
    const box = dialog(target ? "Обновление актёра из foxLab" : "Импорт из foxLab");
    if (target) {
      box.classList.add("foxlab-replace");
      box.append(node("strong", "Выбранный актёр · " + target.actor.name),
        node("p", "Будут заменены имя, характеристики, заметки листа, способности, заклинания, инвентарь и эффекты. Права, папка и связи с токенами сохранятся."));
      attachBackup(box, target);
      box.append(node("p", "Новый персонаж"));
    }
    const hero = previewCard(plan);
    const identity = plan.entries.filter(e => ["ancestry","heritage","background","class"].includes(e.kind));
    const name = node("div");
    name.append(node("strong", plan.name), node("p", "Ур. " + plan.system.details.level.value +
      " · Версия " + plan.revision), node("span", identity.map(e => e.name).join(" · ")));
    hero.append(name);
    box.append(hero);
    const duplicate = !target && Array.from(game.actors.values()).find(a => a.getFlag(ID, "character") === plan.id);
    if (duplicate) box.append(node("p", "В мире уже есть «" + duplicate.name + "». Будет создана отдельная копия."));
    const familiar = roster.find(row=>row.familiar);
    if (familiar) {
      const {f, actor} = familiar;
      const card = previewCard(f), info = node("div");
      info.append(node("strong",actor?"Обновить фамильяра «"+actor.name+"»":"Создать фамильяра «"+f.name+"»"),
        node("p",f.type+" · Хозяин — "+plan.name+(f.ability?" · "+f.ability.toUpperCase():"")));
      if (actor && f.personalName && actor.name!==f.name) info.append(node("p","Новое имя · "+f.name));
      card.append(info);
      box.append(card);
      details(box,"Способности фамильяра",f.abilities.map(a=>[a.name,...a.choices].join(" · ")),true);
      if (actor) {
        box.append(node("p","Будут заменены способности из компендиума фамильяров и ранее добавленные модулем. Если имя или изображения не переданы, прежние сохранятся. Остальные предметы и эффекты сохранятся."));
        attachBackup(box,familiar,box);
      }
    }
    if (plan.animals.length || plan.construct || plan.eidolon) {
      plan.review = plan.review.filter(s=>!s.startsWith("Спутники · ") && !s.startsWith("Конструкт · ") && !s.startsWith("Эйдолон · "));
      if (plan.animals.length) box.append(node("strong","Животные-спутники · "+plan.animals.length));
      for (const row of roster.filter(row=>row.f.companionKind)) {
        if (row.f.eidolon) box.append(node("strong","Эйдолон"),
          node("p","Общие ОЗ, действия и штраф за повторные атаки с призывателем отслеживаются вручную."));
        if (row.f.construct) box.append(node("strong","Конструкт"));
        const {f,actor} = row;
        const card = previewCard(f), info = node("div");
        info.append(node("strong",(f.animal?f.slot+" · ":"")+(f.personalName||actor?.name||f.name)),
          node("p",f.type+" · "+f.tier+(f.active?" · Активный":"")),
          node("span",actor?"Обновить NPC «"+actor.name+"»":"Создать NPC"));
        if (actor) attachBackup(info,row,box);
        card.append(info);
        box.append(card);
      }
      box.append(node("p","Обновятся характеристики, ОЗ, общедоступные заметки и добавленные модулем атаки и действия. Условные эффекты применяются вручную. Личные предметы и эффекты сохранятся."));
    }
    if (plan.followers.length) {
      box.append(node("strong","Последователи · "+plan.followers.length));
      for (const row of roster.filter(row=>!row.familiar && !row.f.companionKind)) {
        const {f,actor} = row;
        const card = previewCard(f);
        const info = node("div");
        info.append(node("strong",f.slot+" · "+f.name),node("p",f.type+" · "+f.tier+(f.active?" · Активный":"")),
          node("span",actor?"Заменить NPC «"+actor.name+"»":"Создать NPC"));
        if (actor) attachBackup(info,row,box);
        card.append(info);
        box.append(card);
      }
      box.append(node("p","На листах NPC появятся атаки, навыки, действия, реакции и пассивные способности. При замене прежние предметы, эффекты и заметки NPC будут перезаписаны."));
    }
    const portraits = [plan,...roster.map(row=>row.f)].filter(f=>f.portrait || f.token);
    const include = node("input");
    include.type = "checkbox";
    if (portraits.length) {
      include.checked = game.user.can("FILES_UPLOAD");
      include.disabled = !include.checked;
      const label = node("label");
      label.append(include, include.checked ? "Загрузить изображения в файлы мира" :
        "Нет прав на загрузку файлов. Изображения будут пропущены.");
      box.append(label);
    }
    if (target) {
      box.append(node("p", "Если новое изображение не загружено, прежнее останется."));
      if (plan.matched.length < plan.entries.length) {
        box.append(node("strong", "Часть данных не найдена. При замене эти записи будут пропущены."));
      }
    }
    details(box, "Найдено", plan.matched.map(e => e.source.name + (e.quantity > 1 ? " × " + e.quantity : "") +
      (e.innate ? " · Innate · " + e.innate.origin + " · " +
        (e.innate.uses ? e.innate.remaining + " / " + e.innate.uses : "At will")
        : e.slot?.group === "archetype" ? " · Free Archetype " + e.slot.level : "")));
    details(box, "Руны и связи снаряжения", plan.gearSummary);
    details(box, "Книга формул", plan.formulaSummary);
    details(box, "Подготовленные заклинания", plan.preparationSummary);
    details(box, "Спонтанные ячейки", plan.slotSummary);
    if (plan.focusPoints) box.append(node("p", `Focus Points · ${plan.focusPoints.value} / ${plan.focusPoints.max}`));
    details(box, "Проверить вручную", plan.review, true);
    box.append(node("p", "PF2e пересчитает показатели. Если в пакете нет нужного выбора, система может запросить его при импорте."));
    const footer = node("footer");
    let submit = false;
    footer.append(button("Отмена", () => box.close()));
    if (blocker) box.append(node("strong", blocker + " Замена недоступна."));
    else footer.append(button(target ? "Заменить персонажа" : duplicate ? "Создать копию" : "Создать актёра", () => {
      submit = true;
      box.close();
    }));
    box.append(footer);
    await new Promise(resolve => {
      box.addEventListener("close", resolve, {once:true});
      box.showModal();
    });
    if (!submit) return;
    checkRoster(roster,target,game,actorClass());
    if (!allowed(target)) return;
    const art = {followers:{},animals:{},familiar:{},construct:{},eidolon:{}};
    if (include.checked) {
      for (const owner of portraits) {
        const images = owner===plan ? art : owner===plan.familiar ? art.familiar :
          owner.construct || owner.eidolon ? art[owner.companionKind] : ((owner.animal ? art.animals : art.followers)[owner.slot]={});
        for (const slot of ["portrait","token"]) {
          if (!owner[slot]) continue;
          try {
            if (!game.user.can("FILES_UPLOAD")) throw Error();
            images[slot] = await upload(owner[slot], slot);
          } catch { plan.review.push(owner.name+" · не загружено · "+(slot==="token"?"токен":"портрет")); }
        }
      }
    } else if (portraits.length) plan.review.push("Изображения пропущены.");
    const {actor, review} = await importActors(plan,roster,target,game,actorClass(),art,CONFIG.PF2E);
    ui.notifications.info((target ? "foxLab · Актёр обновлён." : "foxLab · Актёр создан.")+
      (familiar?(familiar.actor?" Фамильяр обновлён.":" Фамильяр создан."):"")+
      (plan.eidolon?" Эйдолон · 1":"")+
      (plan.construct?" Конструкт · 1":"")+
      (plan.animals.length?" Спутников · "+plan.animals.length:"")+
      (plan.followers.length?" Последователей · "+plan.followers.length:""));
    actor.sheet.render({force:true});
    if (review.length) {
      const report = dialog("Проверьте лист");
      report.append(node("p", plan.name));
      details(report, "Для ручной проверки", review, true);
      report.append(button("К листу", () => report.close()));
      report.showModal();
    }
  } catch (error) {
    if ((target && error.backup === target.snapshot) || error.backups?.length) {
      const box = dialog("Восстановление актёра");
      box.append(node("p", error.message));
      if (target && error.backup === target.snapshot) attachBackup(box, target);
      for (const backup of error.backups ?? []) attachBackup(box,backup);
      box.append(node("p", "После скачивания выберите «Import Data» в меню актёра и укажите сохранённый JSON."),
        button("Закрыть", () => box.close()));
      box.showModal();
    } else ui.notifications.error("foxLab · " + node("span", error.message).innerHTML);
  } finally { busy = false; }
}

async function upload(data, slot) {
  // Re-encode pixels so arbitrary file bytes and metadata never reach the world.
  const image = new Image();
  image.src = data;
  await image.decode();
  const canvas = node("canvas");
  const token = slot === "token";
  if (token ? image.naturalWidth !== 256 || image.naturalHeight !== 256 :
      Math.max(image.naturalWidth, image.naturalHeight) > 1600) throw Error();
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext("2d").drawImage(image, 0, 0);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, token ? "image/png" : "image/jpeg", .91));
  if (!blob) throw Error();
  const filename = "foxlab-" + slot + "-" + foundry.utils.randomID() + (token ? ".png" : ".jpg");
  const file = new File([blob], filename, {type:blob.type});
  const result = await foundry.applications.apps.FilePicker.upload("data", "worlds/" + game.world.id,
    file, {}, {notify:false});
  if (!result?.path) throw Error();
  return result.path;
}
