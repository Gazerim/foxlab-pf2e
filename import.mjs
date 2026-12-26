export const ID = "foxlab-pf2e";
const attributes = ["str", "dex", "con", "int", "wis", "cha"];
const skills = new Set("acrobatics arcana athletics crafting deception diplomacy intimidation medicine nature occultism performance religion society stealth survival thievery".split(" "));
const packs = {
  ancestry: "ancestries", heritage: "heritages", background: "backgrounds", class: "classes",
  feat: "feats-srd", spell: "spells-srd", equipment: "equipment-srd"
};
const physical = new Set(["armor", "shield", "weapon", "equipment", "backpack", "consumable", "treasure", "kit", "book", "ammo"]);

function check(ok) {
  if (!ok) throw Error("Неверные данные. Скачайте лист заново через «В Foundry» в foxLab.");
}
function integer(value, min, max) {
  check(Number.isSafeInteger(value) && value >= min && value <= max);
  return value;
}
function text(value, limit = 240) {
  check(typeof value === "string" && value.trim() && value.length <= limit);
  return value.trim();
}
function list(values, max = 500) {
  check(Array.isArray(values) && values.length <= max);
  return values;
}
function image(value, token) {
  if (value === undefined) return null;
  check(typeof value === "string" && value.length <= (token ? 270 : 450) * 1024 * 4 / 3);
  check(value.startsWith(token ? "iVBORw0KGgo" : "/9j/") && /^[a-zA-Z0-9+/]+={0,2}$/.test(value));
  return "data:image/" + (token ? "png" : "jpeg") + ";base64," + value;
}

// Never spread incoming data into a Foundry document. Rules and item sources come
// exclusively from the installed PF2e packs, including when importing a local file.
export function parse(raw) {
  check(raw?.format === "foxlab-pf2e/1" && typeof raw.id === "string" &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(raw.id));
  const name = text(raw.name, 160).replace(/[<>]/g, "").trim();
  check(name);
  const review = list(raw.review).map(v => text(v, 4096));
  const entries = [];
  const identity = {ancestry:"Происхождение", heritage:"Наследие", background:"Предыстория", class:"Класс"};
  for (const [kind,label] of Object.entries(identity)) {
    if (raw.identity?.[kind]) entries.push({kind, name:text(raw.identity[kind])});
    else review.push(label + " · нет выбора");
  }
  for (const kind of ["feat", "spell"]) {
    for (const label of list(raw[kind+"s"])) entries.push({kind, name:text(label)});
  }
  for (const item of list(raw.equipment, 200)) {
    entries.push({kind:"equipment", name:text(item?.name), quantity:integer(item.quantity, 1, 9999),
      equipped:item.equipped === true, invested:item.invested === true});
  }
  let balance = integer(raw.copper ?? 0, 0, Number.MAX_SAFE_INTEGER);
  for (const [coin, value] of [["Platinum",1000], ["Gold",100], ["Silver",10], ["Copper",1]]) {
    if (balance >= value) entries.push({kind:"equipment", name:coin + " Pieces", quantity:Math.floor(balance / value)});
    balance %= value;
  }
  const system = {details:{level:{value:integer(raw.level, 1, 20)}}, skills:{}};
  if (raw.attributes) {
    system.abilities = {};
    for (const key of attributes) system.abilities[key] = {mod:integer(raw.attributes[key], -5, 10)};
  }
  if (attributes.includes(raw.key)) system.details.keyability = {value:raw.key};
  for (const [skill, rank] of Object.entries(raw.skills ?? {})) {
    const key = skill.toLowerCase();
    integer(rank, 1, 4);
    if (skills.has(key)) system.skills[key] = {rank};
    else if (/^[\p{L} '’-]{1,120} Lore$/u.test(skill)) entries.push({kind:"lore", name:skill, rank});
    else review.push("Навык · " + text(skill));
  }
  const languages = list(raw.languages ?? [], 100).map(v => text(v));
  const slots = list(raw.slots ?? [], 11).map(v => integer(v, 0, 99));
  return {id:raw.id, name, revision:integer(raw.revision, 1, 2**31), system, entries, review, languages, slots,
    portrait:image(raw.art?.portrait, false), token:image(raw.art?.token, true)};
}

const normalize = name => name?.normalize("NFKC").toLowerCase().replace(/['’]/g,"")
  .replace(/[^\p{L}\d]+/gu, " ").trim();

export async function resolve(data, collection, languages = {}) {
  const sources = new Map(), review = [...data.review], matched = [];
  const known = new Set(Object.keys(languages));
  const learned = [];
  for (const name of data.languages) {
    const key = normalize(name).replaceAll(" ", "-");
    if (known.has(key)) learned.push(key);
    else review.push("Язык · " + name);
  }
  // One index and one batch per relevant pack, even for large spellbooks.
  await Promise.all(Object.entries(packs).map(async ([kind, name]) => {
    const entries = data.entries.filter(e => e.kind === kind);
    const pack = collection.get("pf2e." + name);
    if (!pack || !entries.length) return;
    const byName = new Map();
    try {
      const index = await pack.getIndex({fields:["system.slug", "flags.babele.originalName"]});
      for (const row of index.values()) {
        for (const label of [row.name, row.system?.slug, row.flags?.babele?.originalName]) {
          if (!label) continue;
          const key = normalize(label);
          if (!byName.has(key)) byName.set(key, new Set());
          byName.get(key).add(row._id);
        }
      }
      const ids = new Set();
      for (const entry of entries) {
        const found = byName.get(normalize(entry.name));
        if (found?.size === 1) ids.add([...found][0]);
      }
      const docs = ids.size ? await pack.getDocuments({_id__in:[...ids]}) : [];
      sources.set(kind, {byName, docs:new Map(docs.map(doc => [doc.id, doc]))});
    } catch { review.push("Недоступен компендиум " + name); }
  }));
  for (const entry of data.entries) {
    if (entry.kind === "lore") {
      matched.push({...entry, source:{type:"lore", name:entry.name, system:{proficient:{value:entry.rank}}}});
      continue;
    }
    const sourcePack = sources.get(entry.kind);
    const ids = sourcePack?.byName.get(normalize(entry.name));
    const doc = ids?.size === 1 ? sourcePack.docs.get([...ids][0]) : null;
    if (!doc || (entry.kind === "equipment" ? !physical.has(doc.type) : doc.type !== entry.kind)) {
      review.push((ids?.size > 1 ? "Несколько вариантов" : "Не найдено") + " · " + entry.name +
        (entry.quantity ? " × " + entry.quantity : ""));
      continue;
    }
    const source = doc.toObject();
    delete source._id;
    source._stats = {...source._stats, compendiumSource:doc.uuid};
    if (entry.kind === "equipment") {
      source.system.quantity = entry.quantity;
      if (entry.equipped) {
        const held = ["weapon","shield"].includes(doc.type) || source.system.usage?.value?.startsWith("held");
        source.system.equipped = {...source.system.equipped, carryType:held?"held":"worn",
          handsHeld:held?(source.system.usage?.value === "held-in-two-hands" ? 2 : 1):0, inSlot:true};
      }
      if (entry.invested) (source.system.equipped ??= {}).invested = true;
    }
    if (entry.kind === "class" && data.system.details.keyability && source.system.keyAbility) {
      source.system.keyAbility.selected = data.system.details.keyability.value;
    }
    matched.push({...entry, source, uuid:doc.uuid});
  }
  if (learned.length) data.system.details.languages = {value:learned};
  return {...data, matched, review};
}

function casting(plan, focus) {
  const cls = plan.entries.find(e => e.kind === "class")?.name;
  const tradition = ({Cleric:"divine", Oracle:"divine", Champion:"divine", Druid:"primal",
    Ranger:"primal", Bard:"occult", Psychic:"occult", Monk:"divine"})[cls] || "arcane";
  const spontaneous = ["Bard","Oracle","Psychic","Sorcerer","Summoner"].includes(cls);
  const category = focus ? "focus" : spontaneous ? "spontaneous" : "prepared";
  const slots = {};
  if (!focus) plan.slots.forEach((value,i) => { slots["slot"+i] = {max:value, value, prepared:[]}; });
  return {name:focus?"foxLab · Focus":"foxLab · Spells", type:"spellcastingEntry", system:{
    ability:{value:plan.system.details.keyability?.value || "int"}, tradition:{value:tradition},
    prepared:{value:category}, slots
  }};
}

export async function create(plan, ActorClass, art = {}) {
  const actor = await ActorClass.create({
    name:plan.name, type:"character", system:plan.system,
    ...(art.portrait ? {img:art.portrait} : {}),
    prototypeToken:{name:plan.name, actorLink:true, ...(art.token ? {texture:{src:art.token}, ring:{enabled:false}} : {})},
    flags:{[ID]:{character:plan.id, revision:plan.revision}}
  }, {renderSheet:false});
  if (!actor) throw Error("Foundry отменил создание актёра.");
  const review = [...plan.review], castingIds = new Map();
  // Let the system grant its own features before adding the next selection.
  for (const entry of plan.matched) {
    try {
      if (entry.kind !== "equipment" && actor.items.some(i => i.type === entry.source.type &&
        ((entry.uuid && i.sourceId === entry.uuid) || normalize(i.name) === normalize(entry.source.name)))) {
        if (entry.kind === "feat" || entry.kind === "spell") review.push("Уже есть на листе · " + entry.name);
        continue;
      }
      if (entry.kind === "spell") {
        const focus = !!entry.source.system.traits?.value?.includes("focus");
        if (!castingIds.has(focus)) {
          const [group] = await actor.createEmbeddedDocuments("Item", [casting(plan, focus)]);
          castingIds.set(focus, group.id);
        }
        entry.source.system.location = {value:castingIds.get(focus)};
      }
      const added = await actor.createEmbeddedDocuments("Item", [entry.source]);
      if (!added.length) review.push("Пропущено · " + entry.name);
    } catch { review.push("Не удалось добавить · " + entry.name); }
  }
  try {
    const hp = actor.system.attributes?.hp?.max;
    if (hp > 0) await actor.update({"system.attributes.hp.value":hp});
  } catch { review.push("Проверьте текущие ОЗ."); }
  return {actor, review};
}
