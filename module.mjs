import {ID, parse, resolve, create} from "./import.mjs";

const actorClass = () => CONFIG.Actor.documentClass;
const allowed = () => game.system.id === "pf2e" && actorClass().canUserCreate(game.user);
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
  actions.append(button("Из foxLab", choose), button("Из файла", pickFile));
  header.append(actions);
});

function choose() {
  if (busy || !allowed()) return;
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
  if (popup && !popup.closed) { popup.focus(); return; }
  const nonce = crypto.randomUUID();
  const url = new URL("/characters", origin);
  url.searchParams.set("foundry", location.origin);
  url.searchParams.set("nonce", nonce);
  const win = window.open(url, "_blank", "popup,width=840,height=780");
  if (!win) return notify("Разрешите всплывающие окна или выберите «Из файла».");
  popup = win;
  const timer = setInterval(() => { if (win.closed) cleanup(); }, 1000);
  function cleanup() {
    window.removeEventListener("message", receive);
    clearInterval(timer);
    if (popup === win) popup = null;
  }
  function receive(event) {
    if (event.origin !== origin || event.source !== win || event.data?.type !== "foxlab:character" ||
        event.data.nonce !== nonce || busy || !allowed()) return;
    cleanup();
    win.postMessage({type:"foxlab:received", nonce}, origin);
    preview(event.data.payload);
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

async function preview(raw) {
  if (busy || !allowed()) return;
  busy = true;
  try {
    const data = parse(raw);
    ui.notifications.info("foxLab · Проверяю компендиумы…");
    const plan = await resolve(data, game.packs, CONFIG.PF2E?.languages);
    const box = dialog("Импорт из foxLab");
    const hero = node("div");
    hero.className = "foxlab-hero";
    for (const [field, label] of [["portrait","Портрет"], ["token","Токен"]]) {
      if (!plan[field]) continue;
      const image = node("img");
      image.alt = label;
      image.src = plan[field];
      hero.append(image);
    }
    const identity = plan.entries.filter(e => ["ancestry","heritage","background","class"].includes(e.kind));
    const name = node("div");
    name.append(node("strong", plan.name), node("p", "Ур. " + plan.system.details.level.value +
      " · Версия " + plan.revision), node("span", identity.map(e => e.name).join(" · ")));
    hero.append(name);
    box.append(hero);
    const duplicate = game.actors.find(a => a.getFlag(ID, "character") === plan.id);
    if (duplicate) box.append(node("p", "В мире уже есть «" + duplicate.name + "». Будет создана отдельная копия."));
    const include = node("input");
    include.type = "checkbox";
    if (plan.portrait || plan.token) {
      include.checked = game.user.can("FILES_UPLOAD");
      include.disabled = !include.checked;
      const label = node("label");
      label.append(include, include.checked ? "Загрузить изображения в файлы мира" :
        "Нет прав на загрузку файлов. Изображения будут пропущены.");
      box.append(label);
    }
    details(box, "Найдено", plan.matched.map(e => e.source.name + (e.quantity > 1 ? " × " + e.quantity : "")));
    details(box, "Проверить вручную", plan.review, true);
    box.append(node("p", "Модуль запишет базовые модификаторы в ручном режиме. PF2e пересчитает показатели и может запросить дополнительные выборы."));
    const footer = node("footer");
    let submit = false;
    footer.append(button("Отмена", () => box.close()), button(duplicate ? "Создать копию" : "Создать актёра", () => {
      submit = true;
      box.close();
    }));
    box.append(footer);
    await new Promise(resolve => {
      box.addEventListener("close", resolve, {once:true});
      box.showModal();
    });
    if (!submit || !allowed()) return;
    const art = {};
    if (include.checked) {
      for (const slot of ["portrait","token"]) {
        if (!plan[slot]) continue;
        try { art[slot] = await upload(plan[slot], slot); }
        catch { plan.review.push("Не загружено · " + (slot === "token" ? "токен" : "портрет")); }
      }
    } else if (plan.token || plan.portrait) plan.review.push("Изображения пропущены.");
    const {actor, review} = await create(plan, actorClass(), art);
    ui.notifications.info("foxLab · Актёр создан.");
    actor.sheet.render({force:true});
    if (review.length) {
      const report = dialog("Проверьте лист");
      report.append(node("p", plan.name));
      details(report, "Для ручной проверки", review, true);
      report.append(button("К листу", () => report.close()));
      report.showModal();
    }
  } catch (error) {
    ui.notifications.error("foxLab · " + error.message);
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
