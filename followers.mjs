import {ID, checkTarget, create, replace, replacementBlocker} from "./import.mjs";

// A file can describe numbered slots. Only the chosen world actor determines
// which NPCs those slots refer to. Copies of a captain start with a new roster.
function linked(world, captain, slot) {
  if (!captain) return [];
  return Array.from(world.actors.values()).filter(a=>a.type==="npc" && !a.pack && !a.isToken &&
    a.getFlag(ID,"captain")===captain.id && a.getFlag(ID,"slot")===slot);
}

export function previewRoster(plan, target, world) {
  return plan.followers.map(f=>{
    const matches = linked(world,target?.actor,f.slot);
    if (matches.length>1) throw Error("Несколько актёров связаны с последователем №"+f.slot+". Проверьте копии.");
    const actor = matches[0];
    return {f,actor,snapshot:actor ? JSON.stringify(actor.toObject()) : null};
  });
}

function checkRow(row, captain, world, ActorClass) {
  const matches = linked(world,captain,row.f.slot);
  if (matches.length !== Number(!!row.actor) || matches[0] !== row.actor ||
      (row.actor && JSON.stringify(row.actor.toObject()) !== row.snapshot)) {
    throw Error("Состав или лист последователя изменился. Начните импорт заново.");
  }
  if (row.actor ? !row.actor.canUserModify(world.user,"update") : !ActorClass.canUserCreate(world.user)) {
    throw Error("Нет права "+(row.actor?"изменить":"создать")+" актёра для «"+row.f.name+"».");
  }
}

export function checkRoster(roster, target, world, ActorClass) {
  if (target) checkTarget(target,world);
  for (const row of roster) checkRow(row,target?.actor,world,ActorClass);
}

const attacks = new Map([
  ["Falchion",["slashing","forceful","sweep"]],
  ["Scalpel",["piercing","agile","deadly-d8","finesse","versatile-s"]],
  ["Shortsword",["piercing","agile","finesse","versatile-s"]],
  ["Shortbow",["piercing","deadly-d10","propulsive"]],
  ["Longsword",["slashing","versatile-p"]],
  ["Shield boss",["bludgeoning"]],
  ["Dagger",["piercing","agile","finesse","versatile-s"]],
  ["Energy blast",["energy","magical"]]
]);

function npcItems(f, review) {
  const items = [...f.lore];
  for (const strike of f.strikes) {
    const weapon = attacks.get(strike.name);
    if (!weapon) { review.push(f.name+" · неизвестная атака "+strike.name); continue; }
    const [type,...traits] = weapon;
    const magical = ["Exceptional","Veteran"].includes(f.tier) || f.ancestry==="Sprite";
    if (magical && !traits.includes("magical")) traits.push("magical");
    const energy = type==="energy", bow = strike.name==="Shortbow";
    const dagger = strike.name==="Dagger" && f.type==="Adept" && ["Veteran","Exceptional"].includes(f.tier);
    if ((energy || dagger) && !f.damage.length) {
      review.push(f.name+" · выберите тип урона "+strike.name);
      continue;
    }
    const range = energy ? {max:60,increment:null} : bow ? {increment:60,max:null} : null;
    const damageRolls = {base:{damage:strike.damage, damageType:energy ? f.damage[0] : type}};
    if (dagger) {
      const bonus = f.tier==="Veteran" ? 3 : 5;
      const [dice,flat] = strike.damage.split("+");
      damageRolls.base.damage = dice+"+"+Math.max(0,Number(flat || 0)-bonus);
      damageRolls.energy = {damage:String(bonus),damageType:f.damage[0]};
    }
    if (strike.name==="Scalpel" && f.tier!=="Novice") {
      damageRolls.bleed = {damage:f.tier==="Exceptional"?"2":"1",damageType:"bleed",category:"persistent"};
    }
    const system = {bonus:{value:strike.attack},traits:{value:traits},range,damageRolls};
    items.push({type:"melee",name:strike.name,system});
    if (strike.name==="Dagger") {
      const thrown = structuredClone(system);
      thrown.traits.value = [...traits.filter(t=>t!=="finesse"),"thrown"];
      thrown.range = {increment:10,max:null};
      items.push({type:"melee",name:"Dagger (thrown)",system:thrown});
    }
  }
  if (f.damage.length) review.push(f.name+" · выбран урон "+f.damage[0]+". Другие типы урона переключайте вручную.");
  return items;
}

function npcData(f, captain, revision, art, config, review) {
  const system = structuredClone(f.system);
  const slug = s=>s.toLowerCase().replaceAll(" ","-");
  for (const trait of f.traits.map(slug)) {
    if (Object.hasOwn(config.creatureTraits ?? {},trait) && !system.traits.value.includes(trait)) {
      system.traits.value.push(trait);
    }
  }
  const value = [], other = [];
  for (const lang of f.languages) {
    if (Object.hasOwn(config.languages ?? {},slug(lang))) value.push(slug(lang));
    else other.push(lang);
  }
  system.details.languages = {value,details:other.join(", ")};
  const description = [f.ancestry,f.type,f.tier,f.active?"Активный":"Резерв"].join(" · ");
  system.details.publicNotes = [description,...f.abilities].map(line=>"<p>"+line+"</p>").join("");
  return {type:"npc", name:f.name, system, items:npcItems(f,review),
    flags:{[ID]:{captain:captain.id,slot:f.slot,revision,active:f.active}},
    ...(art.portrait ? {img:art.portrait} : {}),
    prototypeToken:{name:f.name,actorLink:true,...(art.token ? {texture:{src:art.token},ring:{enabled:false}} : {})}};
}

function content({name,system,img,flags,prototypeToken,items,effects}) {
  return {name,system,img,flags,prototypeToken,items,effects};
}
const full = ()=>({recursive:false,diff:false});

async function updateNpc(row, source, world) {
  const prior = JSON.parse(row.snapshot);
  const fresh = new row.actor.constructor({...source,items:[]}).toObject();
  if (prior.system._migration) fresh.system._migration = prior.system._migration;
  const token = {...prior.prototypeToken,name:source.name};
  if (source.prototypeToken.texture) {
    token.texture = {...token.texture, ...source.prototypeToken.texture};
    token.ring = {...token.ring,enabled:false};
  }
  const changes = content({name:source.name,system:fresh.system,img:source.img ?? prior.img,
    flags:{...prior.flags,pf2e:fresh.flags?.pf2e ?? {},[ID]:source.flags[ID]},
    items:[],effects:[],prototypeToken:token});
  if (!await row.actor.update(changes, full()) || row.actor.items.size || row.actor.effects.size) {
    throw Error("Не удалось заменить лист "+source.name+".");
  }
  if (source.items.length) {
    if (!row.actor.canUserModify(world.user,"update")) throw Error("Изменились права на запись.");
    const added = await row.actor.createEmbeddedDocuments("Item",source.items);
    if (added.length!==source.items.length) throw Error("Не удалось записать атаки и навыки "+source.name+".");
  }
}

// Roll back only our writes. A later edit to an already processed NPC must
// never be overwritten by recovery. The existing captain is committed last.
async function undo(rows, world, error) {
  const backups = [], remaining = [];
  for (const {actor,snapshot,written} of rows.reverse()) {
    try {
      const now = JSON.stringify(actor.toObject());
      if (now===snapshot) continue;
      if (world.actors.get(actor.id)!==actor || now!==written) throw Error();
      if (snapshot) {
        if (!actor.canUserModify(world.user,"update") ||
            !await actor.update(content(JSON.parse(snapshot)),full())) throw Error();
      } else if (!actor.canUserModify(world.user,"delete") || !await actor.delete()) throw Error();
    } catch {
      if (snapshot) backups.push({actor,snapshot});
      else remaining.push(actor.name);
    }
  }
  if (backups.length) error.backups = backups;
  if (remaining.length) error.message += " Проверьте созданных актёров · "+remaining.join(", ");
}

export async function importActors(plan, roster, target, world, ActorClass, art, config={}) {
  checkRoster(roster,target,world,ActorClass);
  if (target && replacementBlocker(plan)) throw Error(replacementBlocker(plan));
  if (!target && !ActorClass.canUserCreate(world.user)) throw Error("Нет права создавать актёров.");
  if (!roster.length) return target ? replace(plan,target,world,art) : create(plan,ActorClass,art);
  const changes = [];
  try {
    const result = target ? null : await create(plan,ActorClass,art);
    const captain = target?.actor ?? result.actor;
    if (result) changes.push({actor:captain,written:JSON.stringify(captain.toObject())});
    const owner = captain.toObject();
    const review = result?.review ?? plan.review;
    for (const row of roster) {
      if (target) checkTarget(target,world);
      checkRow(row,captain,world,ActorClass);
      const source = npcData(row.f,captain,plan.revision,art.followers?.[row.f.slot] ?? {},config,review);
      if (row.actor) {
        try { await updateNpc(row,source,world); }
        finally { changes.push({...row,written:JSON.stringify(row.actor.toObject())}); }
      } else {
        const actor = await ActorClass.create({...source,folder:owner.folder,ownership:owner.ownership},{renderSheet:false});
        if (!actor) throw Error("Foundry отменил создание "+row.f.name+".");
        changes.push({actor,written:JSON.stringify(actor.toObject())});
        if (actor.items.size < source.items.length) throw Error("Не все атаки и навыки добавлены · "+row.f.name);
      }
    }
    return result ?? await replace(plan,target,world,art);
  } catch (error) {
    await undo(changes,world,error);
    throw error;
  }
}
