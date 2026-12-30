import {baseName, extraEquipment, parseGear, prepareGear} from "./gear.mjs";

export const ID = "foxlab-pf2e";
const attributes = ["str", "dex", "con", "int", "wis", "cha"];
const skills = new Set("acrobatics arcana athletics crafting deception diplomacy intimidation medicine nature occultism performance religion society stealth survival thievery".split(" "));
const packs = {
  ancestry: "ancestries", heritage: "heritages", background: "backgrounds", class: "classes",
  feat: "feats-srd", spell: "spells-srd", equipment: "equipment-srd",
  mind: "classfeatures", attack: "ancestryfeatures",
  familiar: "familiar-abilities", familiarAction: "actionspf2e"
};
const minds = [["subconsciousMind", "Subconscious Mind"], ["consciousMind", "Conscious Mind"]];
const groups = ["ancestry", "class", "skill", "general"];
const featAliases = new Map([
  ["scurry awakened animal",["scurry","awakened-animal"]],
  ["guarded advance guardian",["guarded advance","guardian"]],
  ["skill mastery rogue",["skill mastery","archetype"]],
  ["skill mastery investigator",["skill mastery","archetype"]]
]);
const armorProperties = new Set((
  "acidResistant advancing aimAiding antimagic assisting bitter coldResistant convincing deathless " +
  "electricityResistant energyAdaptive ethereal fireResistant fortification glamered gliding " +
  "greaterAcidResistant greaterAdvancing greaterColdResistant greaterConvincing greaterDread " +
  "greaterElectricityResistant greaterFireResistant greaterFortification greaterInvisibility " +
  "greaterMoonweave greaterQuenching greaterReady greaterShadow greaterSlick greaterStanching " +
  "greaterSunweave greaterSwallowSpike greaterWinged immovable implacable invisibility lesserDread " +
  "magnetizing majorConvincing majorMoonweave majorQuenching majorShadow majorSlick majorStanching " +
  "majorSunweave majorSwallowSpike malleable misleading mobile moderateDread moonweave portable " +
  "quenching raiment ready rockBraced safeguarding selfSealing shadow sidestepping sinisterKnight " +
  "sizeChanging slick spellwatch soaring stanching sunweave swallowSpike trueQuenching trueStanching " +
  "unnerving winged"
).split(" "));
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

const followerTypes = ["Berserker","Medic","Scout","Sharpshooter","Shieldbearer","Adept"];
export const tiers = ["Novice","Experienced","Veteran","Exceptional"];
const sizes = new Map([["Tiny","tiny"],["Small","sm"],["Medium","med"],["Large","lg"]]);
export const energy = ["acid","cold","electricity","fire","mental","poison","void","force","sonic","spirit","vitality"];
function plain(value, limit = 160) {
  const result = text(value, limit).replace(/[<>&@\[\]{}\x00-\x1f]/g,"").trim();
  check(result);
  return result;
}

const witchActions = new Set(["shed spirit","stitching strike","patrons claim","patrons presence"]);

function parseFamiliar(raw, hero) {
  if (raw === undefined) return null;
  check(raw && typeof raw === "object" && !Array.isArray(raw));
  const type = plain(raw.type, 100);
  check(raw.ability == null || attributes.includes(raw.ability));
  const abilities = list(raw.abilities, 40).map(entry => {
    const name = plain(entry?.name);
    const choices = list(entry.choices ?? [], 100).map(v => plain(v));
    const description = entry.description ? plain(entry.description, 2400) : "";
    return {name, choices, description};
  });
  check(abilities.length > 0);
  const label = type === "Standard Familiar" ? "Фамильяр" : type;
  const personalName = raw.name === undefined ? null : text(raw.name,160).replace(/[<>\x00-\x1f]/g,"").trim() || null;
  return {name:personalName ?? label + " · " + hero, personalName, type, ability:raw.ability ?? null, abilities,
    portrait:image(raw.art?.portrait, false), token:image(raw.art?.token, true)};
}

function npcStats(raw, level, slot = integer(raw.slot, 1, 4), eidolon=false) {
  const hp = integer(raw.hp, 1, eidolon ? 1000 : 500);
  const mods = list(raw.attributes, 6);
  check(mods.length === 6);
  const system = {
    details:{level:{value:level}},
    traits:{size:{value:raw.size==="Huge"?"huge":sizes.get(raw.size)}, value:["minion"]},
    abilities:Object.fromEntries(attributes.map((k,i)=>[k,{mod:integer(mods[i],-5,10)}])),
    attributes:{hp:{max:hp,value:hp}, ac:{value:integer(raw.ac, 1, 60)},
      speed:{value:integer(raw.speed, 0, 120), otherSpeeds:[]}},
    perception:{mod:integer(raw.perception, -5, 50), senses:[]},
    saves:{}, skills:{}
  };
  if (raw.swim) system.attributes.speed.otherSpeeds.push({type:"swim",value:integer(raw.swim,1,120)});
  if (["Darkvision","Low-light vision"].includes(raw.vision)) {
    system.perception.senses.push({type:raw.vision==="Darkvision"?"darkvision":"low-light-vision"});
  }
  for (const key of ["Fortitude","Reflex","Will"]) {
    system.saves[key.toLowerCase()] = {value:integer(raw.saves?.[key], -5, 50)};
  }
  const lore = [];
  check(raw.skills && Object.keys(raw.skills).length<=(eidolon ? 80 : 20));
  for (const [skill, mod] of Object.entries(raw.skills)) {
    const key = skill.toLowerCase();
    integer(mod,-5,50);
    if (skills.has(key)) system.skills[key] = {base:mod};
    else {
      check(/^[\p{L} '’–-]{1,120} Lore$/u.test(skill));
      lore.push({name:skill, type:"lore", system:{mod:{value:mod}}});
    }
  }
  return {slot,system,lore,traits:list(raw.traits,16).map(v=>plain(v)),
    portrait:image(raw.art?.portrait,false),token:image(raw.art?.token,true)};
}

function companion(raw, level, hero, companionKind="animal") {
  const construct = companionKind==="construct", eidolon = companionKind==="eidolon";
  if (construct) {
    check(raw?.type==="Construct Companion" && ["Small","Medium","Large"].includes(raw.size));
    check(["Prototype","Advanced","Incredible","Paragon"].includes(raw.tier));
  } else check(sizes.has(raw?.size) || raw?.size==="Huge");
  const stats = npcStats(raw,level,construct || eidolon ? 1 : undefined,eidolon);
  const {system,slot} = stats;
  const type = plain(raw.type), tier = plain(raw.tier,300);
  const personalName = raw.name === undefined ? null : text(raw.name,160).replace(/[<>\x00-\x1f]/g,"").trim() || null;
  const name = personalName ?? type+(construct || eidolon?"":" "+slot)+" · "+hero;
  if (eidolon) {
    check(type.endsWith(" Eidolon") && ["Small","Medium","Large","Huge"].includes(raw.size));
    system.traits.value = ["eidolon"];
    stats.traits = stats.traits.filter(t=>t.toLowerCase()!=="minion");
    stats.languages = list(raw.languages ?? [],100).map(v=>plain(v));
    for (const field of ["resistances","weaknesses"]) {
      system.attributes[field] = list(raw[field] ?? [],12).map(v=>{
        check(["acid","cold","electricity","fire","physical","water","critical-hits","precision","area-damage"].includes(v?.type));
        return {type:v.type,value:integer(v.value,1,20)};
      });
    }
    if (raw.tremorsense===true) system.perception.senses.push({type:"tremorsense",acuity:"imprecise",range:30});
    if (raw.swarm===true) system.attributes.immunities = ["grabbed","prone","restrained"].map(type=>({type}));
    if (raw.voidHealing===true) system.attributes.negativeHealing = true;
  }
  if (construct) {
    stats.languages = list(raw.languages ?? [],4).map(v=>plain(v));
    stats.traits = ["Construct","Minion"];
    if (raw.coating===true) system.attributes.resistances = [{type:"all-damage",value:5,exceptions:["adamantine"]}];
    if (raw.tremorsense===true) system.perception.senses.push({type:"tremorsense",acuity:"imprecise",range:30});
  }
  for (const movement of ["swim","fly","climb","burrow"]) {
    if (raw.speeds?.[movement] && !system.attributes.speed.otherSpeeds.some(s=>s.type===movement)) {
      system.attributes.speed.otherSpeeds.push({type:movement,value:integer(raw.speeds[movement],1,120)});
    }
  }
  const senses = raw.senses ? plain(raw.senses,500) : "";
  if (/darkvision/i.test(senses)) system.perception.senses.push({type:"darkvision"});
  else if (/low-light vision/i.test(senses)) system.perception.senses.push({type:"low-light-vision"});
  if (/\bscent\b/i.test(senses)) {
    const range = Number(senses.match(/scent[^0-9]{0,40}(\d+) feet/i)?.[1]);
    if (range>0 && range<=120) system.perception.senses.push({type:"scent",acuity:"imprecise",range});
  }
  const strikes = list(raw.strikes,6).map(s=>{
    check(typeof s?.damage==="string" && /^[1-4]d(?:4|6|8|10|12)(?:[+-]\d{1,2})?$/.test(s.damage) && (eidolon || s.damage[0]!=="4"));
    check(["slashing","piercing","bludgeoning",...energy].includes(s.damageType));
    const traits = list(s.traits,12).map(v=>plain(v));
    const allowed = ["agile","finesse","magical","shove","reach-10","reach-15","nonlethal","holy","unholy"];
    if (construct) allowed.push("disarm","grapple","trip","hampering","versatile-p","versatile-s","versatile-b",
      "razing","tearing","concussive","ranged-trip","modular-bps","propulsive");
    if (eidolon) {
      allowed.push("disarm","grapple","trip","propulsive","versatile-p","versatile-b","versatile-s","forceful",
        "sweep","fatal-d10","deadly-d8","air","earth","fire","metal","water","wood",
        "versatile-acid","versatile-cold","versatile-electricity","versatile-fire","reach-20");
      check(s.range==null || s.range===30);
    }
    check(traits.every(t=>allowed.includes(t)));
    if (construct && s.range!=null) check([30,60].includes(s.range));
    if (construct && s.boost!=null) check(["acid","cold","electricity","fire","slashing","piercing","bludgeoning"].includes(s.boost));
    return {name:plain(s.name),attack:integer(s.attack,-5,50),damage:s.damage,damageType:s.damageType,traits,
      range:(construct || eidolon) && s.range, fire:eidolon && s.fire===true, boost:construct && s.boost, persistent:construct && s.persistent===true,
      extra:s.extra ? plain(s.extra,200) : ""};
  });
  if (eidolon) check(strikes.length>=2 && strikes.length<=3);
  const actions = list(raw.actions,eidolon ? 64 : 32).map(a=>{
    check([0,1,2,3,"reaction","free"].includes(a?.cost));
    return {name:plain(a.name),cost:a.cost,description:plain(a.description,4096)};
  });
  return {...stats,companionKind,animal:companionKind==="animal",construct,eidolon,name,personalName,type,tier,senses,strikes,actions,active:raw.active===true};
}

function follower(raw, level) {
  check(followerTypes.includes(raw?.type) && tiers.includes(raw.tier) && sizes.has(raw.size));
  const stats = npcStats(raw,level);
  const name = text(raw.name,160).replace(/[<>\x00-\x1f]/g,"").trim() || raw.type+" "+stats.slot;
  const strikes = list(raw.strikes,2).map(s=>{
    check(typeof s?.damage==="string" && /^[1-3]d(?:4|6|8|10)(?:\+\d{1,2})?$/.test(s.damage));
    return {name:plain(s.name), attack:integer(s.attack,-5,50), damage:s.damage};
  });
  const damage = list(raw.damage ?? [],3).map(v=>text(v).toLowerCase());
  check(damage.every(v=>energy.includes(v)));
  const abilities = list(raw.abilities,24).filter(Boolean).map(v=>plain(v,320));
  const ancestry = plain(raw.ancestry);
  const languages = list(raw.languages,20).map(v=>plain(v));
  return {...stats,name,type:raw.type,tier:raw.tier,ancestry,active:raw.active===true,strikes,
    abilities,damage,languages};
}

// Never spread incoming data into a Foundry document. Only installed PF2e
// packs supply rule elements. NPC strikes and skills use local templates.
const preparedClasses = {Wizard:"arcane", Magus:"arcane", Cleric:"divine", Druid:"primal",
  Animist:"divine", Necromancer:"occult", Witch:"arcane"};
const preparationNames = {standard:"Spells", school:"School", divineFont:"Divine Font", battleFont:"Battle Font"};
const spontaneousClasses = ["Bard","Oracle","Psychic","Sorcerer","Summoner"];
const spontaneousSources = [...spontaneousClasses,"Apparition","Beast Gunner","Gelid Shard","Halcyon Speaker","Rivethun Involutionist"];

function parseSpontaneous(raw, cls, slots, spellCount) {
  if (raw === undefined) return [];
  const seen = new Set();
  return list(raw,spontaneousSources.length).map(group=>{
    const source = group?.source;
    check(spontaneousSources.includes(source) && !seen.has(source));
    seen.add(source);
    check(source!=="Apparition" || cls==="Animist");
    const primary = source===cls;
    const maxima = list(group.slots,11).map(n=>integer(n,0,20));
    check(maxima.slice(1).some(Boolean));
    if (primary) check(spontaneousClasses.includes(cls) && maxima.length===slots.length && maxima.every((n,i)=>n===slots[i]));
    const spent = list(group.spent,11);
    check(spent.length===maxima.length);
    const values = maxima.map((max,i)=>max-integer(spent[i],0,i ? max : 0));
    const spells = list(group.spells,primary ? 0 : 150).map(n=>integer(n,1,spellCount));
    check(new Set(spells).size===spells.length);
    const {tradition,ability} = group;
    check(["arcane","divine","occult","primal"].includes(tradition) && ["int","wis","cha"].includes(ability));
    return {source,primary,maxima,values,spells,tradition,ability};
  });
}

// Each position references the one-based spell list, never a document ID.
function parseMemorized(raw, cls, slots, spellCount) {
  if (raw === undefined) return null;
  check(raw && typeof raw === "object" && !Array.isArray(raw) && Object.hasOwn(preparedClasses, cls));
  const tradition = raw.tradition ?? preparedClasses[cls];
  check(["arcane","divine","occult","primal"].includes(tradition));
  check(raw.school === undefined || cls === "Wizard");
  check((raw.divineFont === undefined && raw.battleFont === undefined) ||
    (cls === "Cleric" && (raw.divineFont === undefined || raw.battleFont === undefined)));
  const groups = [], totals = slots.map(()=>0);
  const cantrips = new Set();
  for (const [key,name] of Object.entries(preparationNames)) {
    if (key !== "standard" && raw[key] === undefined) continue;
    const ranks = list(raw[key],11).map((row,rank) => {
      check(rank < slots.length);
      const values = list(row,key === "school" ? 1 : key === "standard" ? 20 : 6);
      if (key.endsWith("Font")) check(!values.length || rank > 0);
      totals[rank] += values.length;
      return values.map(n => {
        if (n === null) return null;
        integer(n,1,spellCount);
        if (!rank) {
          check(!cantrips.has(n));
          cantrips.add(n);
        }
        return n;
      });
    });
    check(ranks.some(row=>row.length));
    groups.push({key,name,ranks,expended:ranks.map(row=>row.map(()=>false))});
  }
  check(totals.every((count,i)=>count===slots[i]) && totals.reduce((a,b)=>a+b,0)<=80);
  for (const entry of list(raw.expended === undefined ? [] : raw.expended,80)) {
    const group = groups.find(g=>g.key===entry?.group);
    check(group);
    const rank = integer(entry.rank,1,group.ranks.length-1);
    const index = integer(entry.slot,1,group.ranks[rank].length)-1;
    check(group.ranks[rank][index] !== null && !group.expended[rank][index]);
    group.expended[rank][index] = true;
  }
  return {tradition,groups};
}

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
  const level = integer(raw.level, 1, 20);
  const animals = list(raw.animals ?? [],4).map(f=>companion(f,level,name));
  const construct = raw.construct == null ? null : companion(raw.construct,level,name,"construct");
  const eidolon = raw.eidolon == null ? null : companion(raw.eidolon,level,name,"eidolon");
  check(new Set(animals.map(f=>f.slot)).size===animals.length && animals.filter(f=>f.active).length<=2);
  const followers = list(raw.followers ?? [],4).map(f=>follower(f,level));
  check(new Set(followers.map(f=>f.slot)).size === followers.length && followers.filter(f=>f.active).length<=1);
  const feats = list(raw.feats);
  if (raw.featSlots !== undefined) check(list(raw.featSlots).length === feats.length);
  if (raw.featDetails !== undefined) check(list(raw.featDetails).length === feats.length);
  for (const [i, label] of feats.entries()) {
    const feat = {kind:"feat", name:text(label), featNumber:i+1};
    const slot = raw.featSlots?.[i];
    if (slot != null) {
      check(groups.includes(slot.group));
      feat.slot = {group:slot.group, level:integer(slot.level, 1, level)};
    }
    const detail = raw.featDetails?.[i];
    if (detail) {
      feat.taken = integer(detail.level, 1, level);
      if (detail.archetype) {
        check(!slot && feat.taken % 2 === 0);
        feat.slot = {group:"archetype", level:feat.taken};
      }
      if (detail.source && !feat.slot) feat.from = text(detail.source);
      for (const field of ["master","expert","skill"]) {
        if (!detail[field]) continue;
        const key = normalize(text(detail[field]));
        if (skills.has(key)) feat[field] = key;
      }
    }
    entries.push(feat);
  }
  for (const [i,label] of list(raw.spells).entries()) entries.push({kind:"spell", name:text(label),spellNumber:i+1});
  const choices = {};
  for (const field of ["animalSize", "animalAttack", "aquatic", "rogueSkill", "rogueSkillFeat",
                       "basicTrickery", "captainSkill", "captainFeat", ...minds.map(([key]) => key)]) {
    if (raw.choices?.[field] != null) choices[field] = text(raw.choices[field]);
  }
  for (const [i,item] of list(raw.equipment, 200).entries()) {
    const entry = {kind:"equipment", name:text(item?.name), quantity:integer(item.quantity, 1, 9999),
      equipped:item.equipped === true, invested:item.invested === true};
    entry.slotNumber=i+1;
    if (item.stowedIn!==undefined) entry.stowedIn=integer(item.stowedIn,1,raw.equipment.length);
    if (item.gear!==undefined) entry.gear=item.gear;
    const runes = item.armorRunes;
    if (runes != null) {
      check(entry.quantity === 1 && Array.isArray(runes.property));
      entry.armorRunes = {property:list(runes.property, 4).map(v => text(v))};
      for (const key of ["potency", "resilient"]) {
        if (runes[key] !== undefined) entry.armorRunes[key] = integer(runes[key], 1, 4);
      }
    }
    entries.push(entry);
  }
  const purchases=entries.filter(e=>e.slotNumber);
  function innate(spell, origin, name) {
    const tradition = spell.tradition;
    check(["arcane","divine","occult","primal"].includes(tradition));
    const uses = integer(spell.uses,origin.item ? 0 : 1,99);
    check(uses > 0 || spell.remaining === undefined);
    const remaining = spell.remaining === undefined ? uses : integer(spell.remaining,0,uses);
    entries.push({kind:"spell", name, innate:{...origin, tradition, rank:integer(spell.rank,1,10), uses, remaining}});
  }
  for (const spell of list(raw.itemSpells ?? [], 200)) {
    const origin = purchases[integer(spell.item, 1, purchases.length)-1];
    check(origin.equipped && !origin.stowedIn);
    innate(spell,{item:origin.slotNumber},text(spell.name));
  }
  // Keep the original numbered list for slot references and older readers.
  const numbered = entries.filter(e=>e.spellNumber);
  for (const spell of list(raw.featSpells ?? [], 200)) {
    const base = numbered[integer(spell.spell,1,numbered.length)-1];
    check(spell.shared === undefined || typeof spell.shared === "boolean");
    if (!spell.shared) base.innateOnly = true;
    innate(spell,{feat:integer(spell.feat,1,feats.length)},base.name);
  }
  parseGear(purchases,raw.review);
  for (const item of purchases) {
    if (!item.stowedIn) continue;
    check(!item.equipped&&!item.invested&&!item.gear?.attachedTo);
    const seen=new Set([item]);
    for (let parent=item;parent.stowedIn;) {
      parent=purchases[parent.stowedIn-1];
      check(!seen.has(parent)&&parent.quantity===1&&!parent.gear?.attachedTo);
      seen.add(parent);
    }
  }
  let balance = integer(raw.copper ?? 0, 0, Number.MAX_SAFE_INTEGER);
  for (const [coin, value] of [["Platinum",1000], ["Gold",100], ["Silver",10], ["Copper",1]]) {
    if (balance >= value) entries.push({kind:"equipment", name:coin + " Pieces", quantity:Math.floor(balance / value)});
    balance %= value;
  }
  const system = {details:{level:{value:level}}, skills:{}};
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
  const formulas = [...new Set(list(raw.formulas ?? [], 4096).map(v=>text(v)))];
  const slots = list(raw.slots ?? [], 11).map(v => integer(v, 0, 99));
  const memorized = parseMemorized(raw.memorized,raw.identity?.class,slots,raw.spells.length);
  const spontaneous = parseSpontaneous(raw.spontaneous,raw.identity?.class,slots,raw.spells.length);
  let focusPoints = null;
  if (raw.focusPoints !== undefined) {
    const max = integer(raw.focusPoints?.max,1,3);
    focusPoints = {max,value:integer(raw.focusPoints.value,0,max)};
  }
  return {id:raw.id, name, revision:integer(raw.revision, 1, 2**31), system, entries, review, languages, slots, choices, formulas,
    memorized, spontaneous, focusPoints,
    legacySlots:raw.featSlots === undefined && raw.featDetails === undefined, followers, animals, construct, eidolon, familiar:parseFamiliar(raw.familiar, name),
    portrait:image(raw.art?.portrait, false), token:image(raw.art?.token, true)};
}

const normalize = name => name?.normalize("NFKC").toLowerCase().replace(/['’]/g,"")
  .replace(/[^\p{L}\d]+/gu, " ").trim();

function applyArmorRunes(entry, source, review) {
  const values = entry.armorRunes;
  if (!values) return;
  const runes = source.system.runes;
  if (source.type !== "armor" || !Array.isArray(runes?.property)) {
    review.push("Нельзя применить руны доспеха · " + entry.name);
    return;
  }
  for (const key of ["potency", "resilient"]) {
    if (values[key]) runes[key] = Math.max(runes[key] || 0, values[key]);
  }
  for (const name of values.property) {
    // AoN uses "Shadow (Greater)" where PF2e stores "greaterShadow".
    const words = normalize(name.replace(/^(.+) \((Lesser|Moderate|Greater|Major|True)\)$/i, "$2 $1"));
    const slug = words.replace(/ ([a-z])/g, (_, c) => c.toUpperCase());
    if (!armorProperties.has(slug) || source.system.specific || runes.property.length >= runes.potency) {
      review.push("Проверьте руну · " + entry.name + " · " + name);
    } else if (!runes.property.includes(slug)) {
      runes.property.push(slug);
    }
  }
}

function itemSource(doc) {
  const source = doc.toObject();
  delete source._id;
  source._stats = {...source._stats, compendiumSource:doc.uuid};
  return source;
}

function lookup(index, name) {
  const ids = index?.byName.get(normalize(name));
  return ids?.size === 1 ? index.docs.get([...ids][0]) : null;
}

function select(source, flag, value) {
  const rule = source.system.rules?.find(r => r.key === "ChoiceSet" && r.flag === flag);
  if (!rule || !value) return false;
  rule.selection = value;
  return true;
}

function prepareSelections(data, matched, sources, review) {
  const choices = data.choices;
  const ancestry = matched.find(e => e.kind === "ancestry");
  const heritage = matched.find(e => e.kind === "heritage");
  if (normalize(ancestry?.name) === "awakened animal") {
    if (choices.animalSize) {
      const rule = ancestry.source.system.rules?.find(r => r.key === "ChoiceSet" && r.flag === "choice");
      const size = normalize(choices.animalSize);
      const option = Array.isArray(rule?.choices) && rule.choices.find(c => c.value?.size === size);
      if (option) rule.selection = option.value; // Includes ancestry HP from the installed system.
      else review.push("Размер · " + choices.animalSize);
    }
    const rules = heritage?.source.system.rules ?? [];
    if (choices.aquatic) {
      const rule = rules.find(r => r.key === "ChoiceSet" && r.rollOption === "swimming-animal");
      const option = Array.isArray(rule?.choices) && rule.choices.find(c => normalize(c.value) === normalize(choices.aquatic));
      if (option) rule.selection = option.value;
    }
    if (choices.animalAttack) {
      const attack = lookup(sources.get("attack"), "Animal Attack");
      const grant = rules.find(r => r.key === "GrantItem" && r.uuid && r.uuid === attack?.uuid);
      const rule = attack?.toObject().system.rules?.find(r => r.key === "ChoiceSet" && r.rollOption === "animal-attack");
      const option = Array.isArray(rule?.choices) && rule.choices.find(c => c.value === normalize(choices.animalAttack));
      if (grant && option) {
        (grant.preselectChoices ??= {})[rule.flag || "animalAttack"] = option.value;
      } else review.push("Animal Attack · " + choices.animalAttack);
    }
  }

  const cls = matched.find(e => e.kind === "class");
  if (normalize(cls?.name) === "psychic") {
    for (const [flag, title] of minds) {
      if (!choices[flag]) continue;
      const feature = lookup(sources.get("mind"), title);
      const option = lookup(sources.get("mind"), choices[flag]);
      const grant = Object.entries(cls.source.system.items ?? {}).find(([,v]) => v.uuid && v.uuid === feature?.uuid);
      const tag = "psychic-" + normalize(title).replaceAll(" ", "-");
      const source = feature && itemSource(feature);
      if (grant && source && option?.type === "feat" && option.toObject().system.traits?.otherTags?.includes(tag)
          && select(source, flag, option.uuid)) {
        (cls.features ??= []).push({key:grant[0], source});
      } else review.push(title + " · " + choices[flag]);
    }
  }

  const feats = matched.filter(e => e.kind === "feat");
  const grants = [];
  function grantedFeat(parent, flag, name, trait) {
    const child = feats.find(e => e !== parent && !e.slot && !e.granted && e.from && normalize(e.from) === normalize(parent.name)
      && (!parent.taken || e.taken === parent.taken) && (!name || normalize(name) === normalize(e.name)))
      ?? (name && feats.find(e => normalize(e.name) === normalize(name) && !e.slot && !e.from));
    if (!child && !name) return;
    const system = child?.source.system;
    const valid = system && (trait === "class" ? system.category === "class" &&
      system.traits?.value?.includes(normalize(cls?.name)?.replaceAll(" ","-"))
      : trait === "ancestry" ? system.category === "ancestry" : system.traits?.value?.includes(trait));
    if (valid && select(parent.source, flag, child.uuid)) {
      child.granted = true;
      const rule = parent.source.system.rules.find(r => r.key === "GrantItem" &&
        r.uuid?.endsWith(".rulesSelections."+flag+"}"));
      if (rule) grants.push({rule, child});
    } else review.push(parent.name + " · " + (name || child.name));
  }
  const grantsByName = new Map([
    ["versatile human",["versatileHeritage","general"]], ["ancient elf",["ancientElf","multiclass"]],
    ["natural ambition",["naturalAmbition","class"]], ["multitalented",["multitalented","multiclass"]],
    ["general training",["feat","general"]], ["advanced general training",["advancedGeneralTraining","general"]],
    ["ancestral paragon",["ancestralParagon","ancestry"]]
  ]);
  for (const parent of [heritage, ...feats]) {
    const grant = grantsByName.get(normalize(parent?.name));
    if (grant) grantedFeat(parent,grant[0],null,grant[1]);
  }
  for (const feat of feats) {
    const name = normalize(feat.name);
    if (feat.skill && ["assurance","skill training"].includes(name)) {
      select(feat.source,name === "assurance" ? "assurance" : "skill",feat.skill);
    }
    if (["skill mastery","skill mastery rogue","skill mastery investigator"].includes(name)) {
      if (feat.master) select(feat.source,"skillMaster",feat.master);
      if (feat.expert) select(feat.source,"skillExpert",feat.expert);
      const choice = feat.source.system.rules?.find(r => r.key === "ChoiceSet" &&
        ["skillMastery","skillMasteryRogue","skillMasteryInvestigator"].includes(r.flag));
      if (choice) grantedFeat(feat,choice.flag,null,"skill");
    }
    if (name === "captain dedication") {
      const rule = feat.source.system.rules?.find(r=>r.key==="ChoiceSet" && r.flag==="skill");
      const skill = feat.skill || normalize(choices.captainSkill);
      const option = Array.isArray(rule?.choices) && rule.choices.find(c=>(c.value || c.skill)===skill);
      if (option && ["intimidation","diplomacy"].includes(skill)) {
        // Some system packs store Diplomacy in "skill". ChoiceSet only matches "value".
        option.value ??= skill;
        rule.selection = skill;
      }
      if (["Group Impression","Group Coercion"].includes(choices.captainFeat)) {
        grantedFeat(feat, "feat", choices.captainFeat, "skill");
      } else if (feats.some(e=>e.from===feat.name && e.source.system.traits?.value?.includes("skill"))) {
        // Both normal choices are already known. The rules permit another level-one skill feat.
        const fallback = feats.find(e=>e.from===feat.name && e.source.system.traits?.value?.includes("skill")
          && e.source.system.level?.value === 1);
        const rule = feat.source.system.rules?.find(r=>r.key==="ChoiceSet" && r.flag==="feat");
        if (fallback && Array.isArray(rule?.choices) &&
            ["group impression","group coercion"].every(n=>feats.some(e=>normalize(e.name)===n))) {
          rule.choices.push({value:fallback.uuid});
          grantedFeat(feat,"feat",fallback.name,"skill");
        }
      }
    }
    if (name === "rogue dedication") {
      const rule = feat.source.system.rules?.find(r => r.key === "ChoiceSet" && r.flag === "rogueDedication");
      const path = "system.skills." + (feat.skill || normalize(choices.rogueSkill)) + ".rank";
      const choice = Array.isArray(rule?.choices) && rule.choices.find(c => c.value === path);
      if (choice) rule.selection = choice.value;
      else if (choices.rogueSkill) review.push(feat.name + " · " + choices.rogueSkill);
      grantedFeat(feat, "skillFeat", choices.rogueSkillFeat, "skill");
    }
    if (name === "basic trickery") {
      grantedFeat(feat, "basicTrickery", choices.basicTrickery, "rogue");
    }
  }
  // GrantItem creates a fresh copy from its pack, bypassing our prepared child.
  for (const {rule,child} of grants) {
    for (const choice of child.source.system.rules ?? []) {
      if (choice.key === "ChoiceSet" && choice.flag && choice.selection != null) {
        (rule.preselectChoices ??= {})[choice.flag] = choice.selection;
      }
    }
  }
}

const familiarChoices = new Map([
  ["skilled", ["skill"]], ["damage avoidance", ["save"]], ["elemental", ["element"]],
  ["fast movement", ["speed"]], ["resistance", ["resistanceOne","resistanceTwo"]]
]);

function familiarItem(entry, sources, review) {
  const {name, choices, description} = entry;
  const key = normalize(name);
  const index = sources.get(witchActions.has(key) ? "familiarAction" : "familiar");
  const doc = lookup(index, name);
  const source = doc?.type === "action" ? itemSource(doc) : null;
  const flags = familiarChoices.get(key);
  const label = choices.length ? name+" ("+choices.join(", ")+")" : name;
  // Only select values actually offered by this version of the installed pack.
  const ready = source && (!flags || flags.every((flag, i) => {
    const value = normalize(choices[i])?.replaceAll(" ", "-");
    const rule = source.system.rules?.find(r => r.key==="ChoiceSet" && r.flag===flag);
    return value && Array.isArray(rule?.choices) && rule.choices.some(c=>c.value===value) &&
      select(source,flag,value);
  }));
  if (ready) {
    if (!flags && choices.length) source.name += " ("+choices.join(", ")+")";
    return source;
  }
  const why = source ? "не удалось применить выбор" :
    index?.byName.get(key)?.size > 1 ? "несколько совпадений" : "нет в компендиуме";
  review.push("Фамильяр · "+label+" · "+why+". Добавлено без автоматизации.");
  // Plain text only. Never copy a document, UUID, rule, or HTML from the packet.
  return {type:"action",name:label,system:{actionType:{value:"passive"},actions:{value:null},
    description:{value:description ? "<p>"+description+"</p>" : ""},rules:[]}};
}

function isFocus(entry) {
  const traits = entry.source.system.traits;
  return !!(traits?.value?.includes("focus") || traits?.value?.includes("cantrip") && traits.traditions?.length===0);
}

function resolvePreparation(data, matched, review) {
  const summary = [];
  if (!data.memorized) return summary;
  const spells = new Map(matched.filter(e=>e.spellNumber).map(e=>[e.spellNumber,e]));
  const names = data.entries.filter(e=>e.spellNumber).map(e=>e.name);
  for (const group of data.memorized.groups) {
    group.ranks = group.ranks.map((row,rank)=>row.map((n,i)=>{
      if (n === null) return null;
      const entry = spells.get(n);
      const title = group.name+" · "+(rank ? "Ранг "+rank : "Фокусы")+" · "+(i+1)+" · "+names[n-1];
      const system = entry?.source.system;
      const cantrip = !!system?.traits?.value?.includes("cantrip");
      if (!entry || isFocus(entry) || system.ritual || cantrip !== (rank===0) || (rank && system.level?.value > rank)) {
        review.push("Ячейка останется пустой · "+title);
        return null;
      }
      summary.push(group.expended[rank][i] ? title+" · потрачено" : title);
      return n;
    }));
  }
  return summary;
}

export async function resolve(data, collection, languages = {}) {
  const sources = new Map(), matched = [];
  const spent = data.memorized?.groups.some(g=>g.expended.some(row=>row.includes(true)));
  const review = data.review.filter(line=>(!data.familiar || !line.startsWith("Фамильяр · ")) &&
    (!data.focusPoints || !line.startsWith("Focus Points · ")) &&
    (!data.spontaneous.length || !line.startsWith("Спонтанные ячейки · ")) &&
    (!data.memorized || !line.startsWith("Подготовлено · ")) &&
    (!spent || !line.startsWith("Потрачено · ")) &&
    (!data.formulas.length || !line.startsWith("Формулы · ")) &&
    (!line.startsWith("Остаток врождённых заклинаний · ") || !data.entries.some(e=>e.innate?.uses)) &&
    (!line.startsWith("Врождённые заклинания предметов · ") || !data.entries.some(e=>e.innate?.item)));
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
    if (data.familiar && (kind === "familiar" || kind === "familiarAction")) {
      entries.push(...data.familiar.abilities.filter(a =>
        witchActions.has(normalize(a.name)) === (kind === "familiarAction")));
    }
    if (kind === "equipment") entries.push(...extraEquipment(entries), ...data.formulas.map(name=>({name})));
    if (kind === "attack" && data.choices.animalAttack) entries.push({name:"Animal Attack"});
    if (kind === "mind") {
      for (const [key, title] of minds) {
        if (data.choices[key]) entries.push({name:title}, {name:data.choices[key]});
      }
    }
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
        const key = normalize(entry.name);
        const alias = featAliases.get(key);
        if (kind === "feat" && alias && !byName.has(key) && byName.has(alias[0])) {
          byName.set(key, byName.get(alias[0]));
          entry.requireTrait = alias[1];
        }
        if (kind==="equipment"&&!byName.has(key)) {
          const fallback=normalize(baseName(entry.name));
          const reordered=normalize(entry.name.replace(/^(Greater|Major|Lesser|Moderate|Minor|Supreme) (.+)$/,"$2 $1"));
          const ids=byName.get(fallback)??byName.get(reordered);
          if (ids) byName.set(key,ids);
        }
        const found = byName.get(key);
        if (found?.size === 1) ids.add([...found][0]);
      }
      const docs = ids.size ? await pack.getDocuments({_id__in:[...ids]}) : [];
      sources.set(kind, {byName, docs:new Map(docs.map(doc => [doc.id, doc]))});
    } catch { review.push("Недоступен компендиум " + name); }
  }));
  // Crafting references local compendium documents, never inventory copies
  // or UUIDs supplied by the packet. One family can contain multiple grades.
  const book = new Map();
  for (const name of data.formulas) {
    const doc = lookup(sources.get("equipment"), name);
    if (!doc?.uuid || !physical.has(doc.type) || doc.type === "kit") {
      review.push("Не найдена однозначная формула · " + name);
    } else book.set(doc.uuid, doc.name || name);
  }
  if (book.size) data.system.crafting = {formulas:[...book.keys()].map(uuid=>({uuid}))};
  for (const entry of data.entries) {
    if (entry.innateOnly) continue;
    if (entry.kind === "lore") {
      matched.push({...entry, source:{type:"lore", name:entry.name, system:{proficient:{value:entry.rank}}}});
      continue;
    }
    const sourcePack = sources.get(entry.kind);
    const ids = sourcePack?.byName.get(normalize(entry.name));
    const doc = lookup(sourcePack, entry.name);
    if (!doc || (entry.kind === "equipment" ? !physical.has(doc.type) : doc.type !== entry.kind)
      || (entry.requireTrait && !doc.toObject().system.traits?.value?.includes(entry.requireTrait))) {
      review.push((ids?.size > 1 ? "Несколько вариантов" : "Не найдено") + " · " + entry.name +
        (entry.quantity ? " × " + entry.quantity : ""));
      continue;
    }
    const source = itemSource(doc);
    if (entry.innate) {
      const {item,feat} = entry.innate;
      const origin = matched.find(e=>item ? e.slotNumber === item : e.featNumber === feat);
      const traits = source.system.traits?.value ?? [];
      if (!origin || traits.includes("focus") || (item && origin.source.system.traits?.value?.includes("invested") && !origin.invested)
          || traits.includes("cantrip") !== (entry.innate.uses === 0)
          || (source.system.level?.value ?? 1) > entry.innate.rank) {
        review.push("Проверьте врождённое заклинание · " + entry.name);
        continue;
      }
      entry.innate.origin = origin.source.name;
    }
    if (entry.kind === "equipment") {
      source.system.quantity = entry.quantity;
      applyArmorRunes(entry, source, review);
    }
    if (entry.kind === "class" && data.system.details.keyability && source.system.keyAbility) {
      source.system.keyAbility.selected = data.system.details.keyability.value;
    }
    matched.push({...entry, source, uuid:doc.uuid});
  }
  const notes=new Set(matched.flatMap(e=>e.gear?.notes??[]));
  const gearSummary=data.review.filter((_,i)=>notes.has(i));
  for (const line of gearSummary) {
    const pos=review.indexOf(line);
    if (pos>=0) review.splice(pos,1);
  }
  prepareGear(matched,name=>{
    const doc=lookup(sources.get("equipment"),name);
    return doc&&physical.has(doc.type)?itemSource(doc):null;
  },review);
  prepareSelections(data, matched, sources, review);
  if (learned.length) data.system.details.languages = {value:learned};
  const familiar = data.familiar && {...data.familiar,
    items:data.familiar.abilities.map(a => familiarItem(a, sources, review))};
  const memorized = data.memorized && structuredClone(data.memorized);
  const preparationSummary = resolvePreparation({...data,memorized},matched,review);
  const slotSummary = data.spontaneous.flatMap(g=>g.maxima.flatMap((max,rank)=>
    rank && max ? [g.source+" · Ранг "+rank+" · осталось "+g.values[rank]+" из "+max] : []));
  return {...data, memorized, matched, review, familiar, gearSummary, preparationSummary, slotSummary, formulaSummary:[...book.values()]};
}

function casting(plan, focus, pool) {
  if (pool) {
    const slots = Object.fromEntries(pool.maxima.map((max,i)=>["slot"+i,{max,value:pool.values[i],prepared:[]}]));
    return {name:"foxLab · "+(pool.primary?"Spells":pool.source),type:"spellcastingEntry",system:{
      ability:{value:pool.ability},tradition:{value:pool.tradition},prepared:{value:"spontaneous"},slots
    }};
  }
  const cls = plan.entries.find(e => e.kind === "class")?.name;
  const tradition = plan.memorized?.tradition || ({Cleric:"divine", Oracle:"divine", Champion:"divine", Druid:"primal",
    Ranger:"primal", Bard:"occult", Psychic:"occult", Monk:"divine"})[cls] || "arcane";
  const spontaneous = spontaneousClasses.includes(cls);
  const category = focus ? "focus" : spontaneous ? "spontaneous" : "prepared";
  const ability = plan.memorized ? (["Cleric","Druid","Animist"].includes(cls) ? "wis" : "int")
    : plan.system.details.keyability?.value || "int";
  const slots = {};
  if (!focus) plan.slots.forEach((value,i) => { slots["slot"+i] = {max:value, value, prepared:[]}; });
  return {name:focus?"foxLab · Focus":"foxLab · Spells", type:"spellcastingEntry", system:{
    ability:{value:ability}, tradition:{value:tradition},
    prepared:{value:category}, slots
  }};
}

function placeFeat(actor, entry, legacy, review) {
  const system = entry.source.system;
  const group = entry.slot?.group ?? system.category;
  if ((!groups.includes(group) && group !== "archetype") || (!entry.slot && !legacy)) return;
  const slots = actor.feats?.get(group)?.slots;
  if (group === "archetype" && actor.feats && !slots) {
    review.push("В мире выключен Free Archetype · " + entry.name);
  }
  let level = entry.slot?.level;
  if (legacy && slots) {
    // Older files only have feat names in acquisition order. Do not take a
    // background, free archetype, or already occupied slot.
    level = Object.values(slots).find(s => s?.id === group + "-" + s.level &&
      !s.feat && s.level >= (system.level?.value ?? 1))?.level;
  }
  if (!level) return;
  const location = group + "-" + level;
  if (slots && (!slots[location] || slots[location].feat)) {
    review.push("Нет свободного слота · " + location + " · " + entry.name);
    return;
  }
  system.location = location;
  system.level = {...system.level, taken:level};
}

async function createClass(actor, entry, review, strict) {
  // PF2e expands system.items before Foundry fires preCreateItem. Supply just
  // the preselected features in that same batch, linked to the new class.
  // Leave all other grants to PF2e and retain the complete progression.
  const source = entry.source;
  const items = source.system.items;
  const id = foundry.utils.randomID();
  const cls = {...source, _id:id, system:{...source.system, items:{...items}}};
  const children = entry.features.map(({key, source:feature}) => {
    delete cls.system.items[key];
    return {...feature, _id:foundry.utils.randomID(), system:{...feature.system, location:id,
      level:{...feature.system.level, value:items[key].level}}};
  });
  const added = await actor.createEmbeddedDocuments("Item", [cls, ...children], {keepId:true});
  if (added.some(i => i.id === id)) {
    try {
      const restored = await actor.updateEmbeddedDocuments("Item", [{_id:id, "system.items":items}]);
      if (strict && !restored?.length) throw Error();
    } catch {
      if (strict) throw Error();
      review.push("Проверьте прогрессию класса · " + entry.name);
    }
    for (const child of children) {
      if (!added.some(i => i.id === child._id)) {
        if (strict) throw Error();
        review.push("Пропущено · " + child.name);
      }
    }
  } else if (strict) throw Error();
  return added;
}

function actorData(plan, art) {
  return {
    name:plan.name, type:"character", system:plan.system,
    ...(art.portrait ? {img:art.portrait} : {}),
    prototypeToken:{name:plan.name, actorLink:true, ...(art.token ? {texture:{src:art.token}, ring:{enabled:false}} : {})},
    flags:{[ID]:{character:plan.id, revision:plan.revision}}
  };
}

export async function create(plan, ActorClass, art = {}) {
  const actor = await ActorClass.create(actorData(plan, art), {renderSheet:false});
  if (!actor) throw Error("Foundry отменил создание актёра.");
  return populate(actor, plan, false);
}

export function canReplace(actor, world) {
  return world.system.id === "pf2e" && actor?.type === "character" && !actor.pack && !actor.isToken &&
    !!actor.id && world.actors.get(actor.id) === actor && actor.canUserModify(world.user, "update");
}

export function checkTarget(target, world) {
  if (!canReplace(target.actor, world)) throw Error("Актёр недоступен или нет права на изменение.");
  if (JSON.stringify(target.actor.toObject()) !== target.snapshot) {
    throw Error("Лист изменился с начала импорта. Откройте меню актёра заново.");
  }
}

export function replacementBlocker(plan) {
  const missing = plan.entries.some(e => ["class", "ancestry"].includes(e.kind) &&
    !plan.matched.some(m => m.kind === e.kind));
  if (missing) return "Не удалось найти выбранный класс или происхождение в компендиумах PF2e.";
  if (!plan.matched.length && !plan.system.abilities) return "В пакете нет данных для замены.";
  return "";
}

// Only write the character content. Folder, ownership, sort, document ID and
// placed tokens stay outside the update, including during recovery.
function content({name, img, system, items, effects, flags, prototypeToken}) {
  return {name, img, system, items, effects, flags, prototypeToken};
}

export async function replace(plan, target, world, art = {}) {
  const blocker = replacementBlocker(plan);
  if (blocker) throw Error(blocker);
  checkTarget(target, world);
  const {actor, snapshot} = target;
  const prior = JSON.parse(snapshot);
  // An unpersisted document supplies the system defaults for the installed PF2e
  // version. Never create a second world actor or change the directory entry.
  const data = actorData(plan, art);
  const fresh = new actor.constructor(data).toObject();
  if (prior.system._migration) fresh.system._migration = prior.system._migration;
  const token = {...prior.prototypeToken, name:plan.name};
  if (art.token) {
    token.texture = {...token.texture, src:art.token};
    token.ring = {...token.ring, enabled:false};
  }
  const changes = content({
    name:plan.name, img:art.portrait ?? prior.img, system:fresh.system, items:[], effects:[],
    prototypeToken:token, flags:{...prior.flags, pf2e:fresh.flags?.pf2e ?? {}, [ID]:data.flags[ID]}
  });
  const full = {diff:false, recursive:false};
  try {
    if (!await actor.update(changes, {...full})) throw Error("Foundry отменил замену актёра.");
    if (actor.items.size || actor.effects.size) throw Error("Не удалось очистить прежний лист.");
    return await populate(actor, plan, true);
  } catch (error) {
    if (JSON.stringify(actor.toObject()) === snapshot) throw error;
    try {
      if (!canReplace(actor, world) || !await actor.update(content(JSON.parse(snapshot)), {...full})) throw Error();
    } catch {
      const failure = Error("Не удалось завершить замену и восстановить лист. Сохраните резервную копию.");
      failure.backup = snapshot;
      throw failure;
    }
    throw Error(error.message + " Прежний лист восстановлен.");
  }
}

// Preserve packet positions even when a compendium entry is missing. Create each
// bag before its contents so PF2e can resolve the actual embedded document ID.
function inventoryOrder(matched) {
  const slots=new Map(matched.filter(e=>e.slotNumber).map(e=>[e.slotNumber,e]));
  const ordered=new Set();
  function visit(entry) {
    if (ordered.has(entry)) return;
    const parent=slots.get(entry.stowedIn);
    if (parent) visit(parent);
    ordered.add(entry);
  }
  matched.forEach(visit);
  return ordered;
}

async function populateSpellGroups(actor, plan, review, strict) {
  // A spell belongs to one PF2e spellcasting entry. Reuse its embedded ID
  // across slots and heightened ranks, but never across different entries.
  const spells = plan.matched.filter(e=>e.spellNumber && !isFocus(e));
  const groups = (plan.memorized?.groups??[]).map(g=>({...g,primary:g.key==="standard",used:new Set(g.ranks.flat())}));
  for (const pool of plan.spontaneous) {
    groups.push({pool,name:pool.source,primary:pool.primary,used:new Set(pool.spells)});
  }
  const special = new Set(groups.filter(g=>!g.primary).flatMap(g=>[...g.used]));
  for (const {pool,primary,name,ranks,expended,used} of groups) {
    const source = casting(plan,false,pool);
    if (!pool) {
      source.name = "foxLab · "+name;
      source.system.slots = Object.fromEntries(ranks.map((row,rank)=>["slot"+rank,
        {max:row.length,value:row.length,prepared:[]}]));
    }
    let group;
    try {
      [group] = await actor.createEmbeddedDocuments("Item",[source]);
      if (!group?.id) throw Error();
    } catch {
      if (strict) throw Error("Не удалось создать группу · "+name);
      review.push("Не удалось создать группу · "+name);
      continue;
    }
    const ids = new Map(), bySource = new Map();
    for (const entry of spells) {
      const n = entry.spellNumber;
      if (!used.has(n) && (!primary || special.has(n))) continue;
      try {
        if (!bySource.has(entry.uuid)) {
          const spell = structuredClone(entry.source);
          spell.system.location = {value:group.id};
          const added = await actor.createEmbeddedDocuments("Item",[spell]);
          const doc = added.find(d=>d.type==="spell" && d.system.location?.value===group.id);
          if (!doc?.id) throw Error();
          bySource.set(entry.uuid,doc.id);
        }
        ids.set(n,bySource.get(entry.uuid));
      } catch {
        if (strict) throw Error("Не удалось добавить «"+entry.name+"».");
        review.push("Не удалось добавить · "+name+" · "+entry.name);
      }
    }
    if (pool) continue;
    const changes = {};
    for (const [rank,row] of ranks.entries()) {
      if (!row.some(n=>ids.has(n))) continue;
      changes["system.slots.slot"+rank+".prepared"] = row.map((n,i)=>({
        id:ids.get(n)??null, expended:ids.has(n) && expended[rank][i]
      }));
    }
    if (!Object.keys(changes).length) continue;
    try {
      if (!await group.update(changes)) throw Error();
    } catch {
      if (strict) throw Error("Не удалось заполнить ячейки · "+name);
      review.push("Заполните ячейки вручную · "+name);
    }
  }
}

async function populate(actor, plan, strict) {
  const review = [...plan.review], castingIds = new Map();
  const routed = new Set(plan.spontaneous.flatMap(g=>g.spells));
  const primary = plan.spontaneous.some(g=>g.primary);
  const containers=new Map();
  // Let the system grant its own features before adding the next selection.
  for (const entry of inventoryOrder(plan.matched)) {
    if (entry.nested) continue;
    if (entry.spellNumber && !isFocus(entry) && (plan.memorized || primary || routed.has(entry.spellNumber))) continue;
    try {
      const repeat = entry.kind==="feat" && ["skill mastery","skill mastery rogue","skill mastery investigator","additional follower","additional companion","specialized companion","specialized beastmaster companion",
        "specialized spirit companion","specialized megafauna companion","specialized companion druid","specialized companion ranger"].includes(normalize(entry.name)) &&
        entry.source.system.maxTakable > actor.items.filter(i=>i.sourceId===entry.uuid).length;
      if (!repeat && !entry.innate && entry.kind !== "equipment" && actor.items.some(i => i.type === entry.source.type &&
        ((entry.uuid && i.sourceId === entry.uuid) || normalize(i.name) === normalize(entry.source.name)))) {
        if (!entry.granted && !entry.from && (entry.kind === "feat" || entry.kind === "spell")) review.push("Уже есть на листе · " + entry.name);
        continue;
      }
      if (entry.kind === "feat") {
        if (entry.granted) review.push("Проверьте связь с архетипом · " + entry.name);
        placeFeat(actor, entry, plan.legacySlots, review);
      }
      if (entry.kind === "equipment" && !["treasure", "kit"].includes(entry.source.type)) {
        const size = actor.system.traits?.naturalSize ?? actor.size;
        if (["tiny", "lg", "huge", "grg"].includes(size)) entry.source.system.size = size;
      }
      if (entry.innate) {
        const {item,feat,tradition,rank,uses,remaining,origin} = entry.innate;
        const key = (item ? "item"+item : "feat"+feat) + ":" + tradition;
        if (!castingIds.has(key)) {
          const [group] = await actor.createEmbeddedDocuments("Item", [{
            name:origin+" · Innate", type:"spellcastingEntry", system:{
              ability:{value:"cha"}, tradition:{value:tradition}, prepared:{value:"innate"}
            }
          }]);
          castingIds.set(key, group.id);
        }
        const autoRank = Math.ceil(plan.system.details.level.value/2);
        entry.source.system.location = {value:castingIds.get(key),
          ...(uses ? {heightenedLevel:rank, uses:{value:remaining,max:uses}} :
            rank !== autoRank ? {autoHeightenLevel:rank} : {})};
      } else if (entry.kind === "spell") {
        const focus = isFocus(entry);
        if (!castingIds.has(focus)) {
          const [group] = await actor.createEmbeddedDocuments("Item", [casting(plan, focus)]);
          castingIds.set(focus, group.id);
        }
        entry.source.system.location = {value:castingIds.get(focus)};
      }
      if (entry.stowedIn) {
        const bag=containers.get(entry.stowedIn);
        const system=entry.source.system;
        system.containerId=entry.source.type==="kit"?null:bag?.id??null;
        if (!system.containerId) {
          review.push(entry.name+" · не удалось положить в сумку #"+entry.stowedIn);
        } else {
          system.equipped.carryType=bag.system.stowing===false?"worn":"stowed";
        }
      }
      const added = entry.features?.length ? await createClass(actor, entry, review, strict)
        : await actor.createEmbeddedDocuments("Item", [entry.source], entry.source._id?{keepId:true}:{});
      if (entry.slotNumber&&added[0]?.type==="backpack"&&entry.source.type==="backpack") {
        containers.set(entry.slotNumber,added[0]);
      }
      if (entry.slotNumber&&entry.source._id&&added.length) {
        const created=added.find(d=>d.id===entry.source._id);
        if (!created) throw Error();
        const expected=entry.source.system.runes, actual=created._source?.system?.runes??created.system.runes;
        if (expected&&["weapon","shield"].includes(created.type)&&
            (["potency","striking","reinforcing"].some(k=>expected[k]&&expected[k]!==actual?.[k])||
             expected.property?.some?.(p=>!actual?.property?.includes(p)))) {
          review.push("PF2e изменил руны · "+entry.name);
        }
        for (const part of entry.source.system.subitems??[]) {
          if (!(created._source??created).system.subitems?.some(s=>s._id===part._id)) {
            if (strict) throw Error();
            review.push("Не закреплено · "+part.name);
          }
        }
      }
      if (strict && !added.length) throw Error();
      if (!added.length) review.push("Пропущено · " + entry.name);
      if (entry.armorRunes && added[0]?.type === "armor") {
        const expected = entry.source.system.runes, actual = added[0].system.runes;
        if (expected?.potency !== actual?.potency || expected?.resilient !== actual?.resilient ||
            expected?.property?.some(p => !actual?.property?.includes(p))) {
          review.push("PF2e изменил руны · " + entry.name);
        }
      }
    } catch {
      if (strict) throw Error("Не удалось добавить «" + entry.name + "».");
      review.push("Не удалось добавить · " + entry.name);
    }
  }
  if (plan.memorized || plan.spontaneous.length) await populateSpellGroups(actor,plan,review,strict);
  // PF2e derives the pool from the imported rules and spells. Only set the
  // current value, after creating all embedded documents.
  if (plan.focusPoints) {
    const {value,max} = plan.focusPoints;
    const capacity = actor.system.resources?.focus?.max ?? 0;
    if (capacity !== max) {
      review.push(`Focus Points · в foxLab ${value} / ${max}, максимум в PF2e ${capacity}. Проверьте заклинания и способности.`);
    }
    if (capacity > 0) {
      const current = Math.min(value,capacity);
      try {
        if (!await actor.update({"system.resources.focus.value":current})) throw Error();
      } catch {
        if (strict) throw Error("Не удалось обновить Focus Points.");
        review.push("Укажите Focus Points вручную · "+current+" / "+capacity);
      }
    }
  }
  try {
    const hp = actor.system.attributes?.hp?.max;
    if (hp > 0) await actor.update({"system.attributes.hp.value":hp});
  } catch {
    if (strict) throw Error("Не удалось обновить ОЗ.");
    review.push("Проверьте текущие ОЗ.");
  }
  return {actor, review};
}
