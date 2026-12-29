import {ID, checkTarget, create, replace, replacementBlocker} from "./import.mjs";
import {abilities, equipShield, getShield} from "./abilities.mjs";

// A file can describe numbered slots. Only the chosen world actor determines
// which NPCs those slots refer to. Copies of a captain start with a new roster.
function linked(world, captain, {slot,animal,construct,eidolon}) {
  if (!captain) return [];
  if (construct || eidolon) return Array.from(world.actors.values()).filter(a=>a.type==="npc" && !a.pack && !a.isToken &&
    a.getFlag(ID,eidolon?"eidolonMaster":"constructMaster")===captain.id);
  if (slot === undefined) {
    return Array.from(world.actors.values()).filter(a=>a.type==="familiar" && !a.pack && !a.isToken &&
      a.system.master?.id===captain.id);
  }
  return Array.from(world.actors.values()).filter(a=>a.type==="npc" && !a.pack && !a.isToken &&
    a.getFlag(ID,animal?"animalMaster":"captain")===captain.id && a.getFlag(ID,"slot")===slot);
}

export function previewRoster(plan, target, world) {
  const rows = [...plan.followers,...(plan.animals ?? [])];
  if (plan.construct) rows.push(plan.construct);
  if (plan.eidolon) rows.push(plan.eidolon);
  if (plan.familiar) rows.push(plan.familiar);
  return rows.map(f=>{
    const matches = linked(world,target?.actor,f);
    if (matches.length>1 && f===plan.familiar) throw Error("С персонажем связано несколько фамильяров. Проверьте связи с хозяином.");
    if (matches.length>1 && f.eidolon) throw Error("Несколько NPC связаны с эйдолоном. Проверьте копии.");
    if (matches.length>1 && f.construct) throw Error("Несколько NPC связаны с конструктом. Проверьте копии.");
    if (matches.length>1 && f.animal) throw Error("Несколько NPC связаны со спутником №"+f.slot+". Проверьте копии.");
    if (matches.length>1) throw Error("Несколько актёров связаны с последователем №"+f.slot+". Проверьте копии.");
    const actor = matches[0];
    return {f,actor,familiar:f===plan.familiar,snapshot:actor ? JSON.stringify(actor.toObject()) : null};
  });
}

function checkRow(row, captain, world, ActorClass) {
  const matches = linked(world,captain,row.f);
  if (matches.length !== Number(!!row.actor) || matches[0] !== row.actor ||
      (row.actor && JSON.stringify(row.actor.toObject()) !== row.snapshot)) {
    throw Error((row.familiar?"Фамильяр или его хозяин изменился.":row.f.companionKind?"Изменился спутник.":"Состав или лист последователя изменился.")+" Начните импорт заново.");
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

function npcItems(f, review, shield) {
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
    const slug = strike.name.toLowerCase().replaceAll(" ","-");
    const system = {slug,bonus:{value:strike.attack},traits:{value:traits},range,damageRolls};
    const flags = {[ID]:{strike:slug}};
    if (energy || dagger) {
      traits.push(f.damage[0]);
      flags[ID].energy = dagger?"energy":"base";
    }
    items.push({type:"melee",name:strike.name,system,flags});
    if (strike.name==="Dagger") {
      const thrown = structuredClone(system);
      thrown.traits.value = [...traits.filter(t=>t!=="finesse"),"thrown"];
      thrown.range = {increment:10,max:null};
      thrown.slug = "dagger-thrown";
      items.push({type:"melee",name:"Dagger (thrown)",system:thrown,flags:structuredClone(flags)});
    }
    if (energy && f.type==="Adept") {
      for (const [fatal,far,splash] of [[true,true,false],[true,false,true],[false,true,true]]) {
        const shaped = structuredClone(system);
        const pair = [fatal && "fatal d8",far && "120 ft",splash && "splash"].filter(Boolean);
        shaped.slug = "spellshaped-"+pair.join("-").replaceAll(" ","-");
        if (fatal) shaped.traits.value.push("fatal-d8");
        if (far) shaped.range.max = 120;
        if (splash) shaped.damageRolls.splash = {damage:strike.damage.split("d")[0],damageType:f.damage[0],category:"splash"};
        items.push({type:"melee",name:"Spellshaped Blast · "+pair.join(" + "),system:shaped,flags:structuredClone(flags)});
      }
    }
  }
  if (f.type==="Shieldbearer") {
    if (shield) items.push(equipShield(f,shield));
    else review.push(f.name+" · не найден Steel Shield. Для Shield Block добавьте щит вручную.");
  }
  return items.concat(abilities(f));
}

function companionItems(f) {
  const items = [...f.lore];
  for (const s of f.strikes) {
    const range = s.range ? {increment:s.range,max:null} : null;
    const damageRolls = {base:{damage:s.damage,damageType:s.damageType}};
    if (s.fire) damageRolls.fire = {damage:"1",damageType:"fire"};
    if (s.boost) {
      damageRolls.boost = {damage:"1d6",damageType:s.boost};
      if (s.persistent) damageRolls.persistent = {damage:"1d8",damageType:s.boost,category:"persistent"};
    }
    items.push({name:s.name,type:"melee",system:{bonus:{value:s.attack},range,description:{value:s.extra?"<p>"+s.extra+"</p>":""},
      traits:{value:["unarmed",...s.traits]},damageRolls}});
  }
  for (const a of f.actions) {
    const count = typeof a.cost==="number" && a.cost || null;
    items.push({name:a.name,type:"action",system:{category:"offensive",
      actionType:{value:count?"action":a.cost||"passive"},actions:{value:count},
      description:{value:"<p>"+a.description+"</p>"},traits:{value:[]},rules:[]}});
  }
  return items.map(item=>({...item,flags:{[ID]:{[f.companionKind+"Item"]:true}}}));
}

function npcData(f, captain, revision, art, config, review, shield) {
  const system = structuredClone(f.system);
  const slug = s=>s.toLowerCase().replaceAll(" ","-");
  for (const trait of f.traits.map(slug)) {
    if (Object.hasOwn(config.creatureTraits ?? {},trait) && !system.traits.value.includes(trait)) {
      system.traits.value.push(trait);
    }
  }
  const value = [], other = [];
  for (const lang of f.languages ?? []) {
    if (Object.hasOwn(config.languages ?? {},slug(lang))) value.push(slug(lang));
    else other.push(lang);
  }
  system.details.languages = {value,details:other.join(", ")};
  const description = [f.ancestry,f.type,f.tier,f.construct || f.eidolon?null:f.active?"Активный":"Резерв"].filter(Boolean).join(" · ");
  if (f.companionKind) {
    if (f.construct) {
      const types = ["bleed","death-effects","disease","doomed","drained","fatigued","healing","nonlethal-attacks",
        "paralyzed","poison","sickened","unconscious","vitality","void"];
      system.attributes.immunities = types.filter(t=>Object.hasOwn(config.immunityTypes ?? {},t)).map(type=>({type}));
    }
    for (const strike of f.strikes) {
      if (strike.extra) review.push(f.name+" · "+strike.name+" · "+strike.extra);
    }
    system.details.publicNotes = "<p>"+description+"</p>"+(f.senses?"<p>"+f.senses+"</p>":"");
    if (f.eidolon) {
      system.details.publicNotes += "<p>Общие ОЗ, действия и штраф за повторные атаки с призывателем. Отслеживайте их вручную.</p>";
    }
    return {type:"npc", name:f.name, system, items:companionItems(f),
      flags:{[ID]:{[f.companionKind+"Master"]:captain.id,...(f.animal?{slot:f.slot}:{}),
        revision,active:f.active,role:f.type,tier:f.tier}},
      ...(art.portrait ? {img:art.portrait} : {}),
      prototypeToken:{name:f.name,actorLink:true,...(art.token ? {texture:{src:art.token},ring:{enabled:false}} : {})}};
  }
  system.details.publicNotes = [description,...f.abilities].map(line=>"<p>"+line+"</p>").join("");
  return {type:"npc", name:f.name, system, items:npcItems(f,review,shield),
    flags:{[ID]:{captain:captain.id,slot:f.slot,revision,active:f.active,role:f.type,tier:f.tier,damage:f.damage}},
    ...(art.portrait ? {img:art.portrait} : {}),
    prototypeToken:{name:f.name,actorLink:true,...(art.token ? {texture:{src:art.token},ring:{enabled:false}} : {})}};
}

function content({name,system,img,flags,prototypeToken,items,effects}) {
  return {name,system,img,flags,prototypeToken,items,effects};
}
const full = ()=>({recursive:false,diff:false});

function familiarData(f, owner, plan, art) {
  const level = plan.system.details.level.value;
  const hp = level * (f.abilities.some(a=>a.name==="Tough") ? 7 : 5);
  const items = structuredClone(f.items);
  for (const item of items) (item.flags ??= {})[ID] = {familiarAbility:true};
  return {type:"familiar", name:f.name, items,
    system:{master:{id:owner.id,ability:f.ability},details:{creature:{value:f.type}},
      attributes:{hp:{value:hp}}},
    ...(art.portrait ? {img:art.portrait} : {}),
    prototypeToken:{name:f.name,actorLink:true,...(art.token ? {texture:{src:art.token},ring:{enabled:false}} : {})},
    flags:{[ID]:{revision:plan.revision}}};
}

function isAbility(item) {
  return item.type==="action" && (item.flags?.[ID]?.familiarAbility === true ||
    item._stats?.compendiumSource?.startsWith("Compendium.pf2e.familiar-abilities."));
}

function updatedToken(prior, source, name) {
  const token = {...prior.prototypeToken};
  if (name) token.name = name;
  if (source.prototypeToken.texture) {
    token.texture = {...token.texture, ...source.prototypeToken.texture};
    token.ring = {...token.ring,enabled:false};
  }
  return token;
}

async function updateFamiliar(row, source, world) {
  const prior = JSON.parse(row.snapshot);
  const keep = prior.items.filter(item=>!isAbility(item));
  // Only supplied names and successfully uploaded files can replace local cosmetics.
  const changes = {
    ...(row.f.personalName ? {name:source.name} : {}),
    ...(source.img ? {img:source.img} : {}),
    ...(row.f.personalName || source.prototypeToken.texture ?
      {prototypeToken:updatedToken(prior,source,row.f.personalName)} : {}),
    system:{...prior.system, master:source.system.master, details:{...prior.system.details,...source.system.details}},
    flags:{...prior.flags,[ID]:source.flags[ID]}, items:keep
  };
  if (!await row.actor.update(changes, full()) || row.actor.items.size!==keep.length ||
      row.actor.system.master.id!==source.system.master.id) {
    throw Error("Не удалось обновить фамильяра.");
  }
  await addItems(row, source, world);
}

async function updateNpc(row, source, world) {
  const prior = JSON.parse(row.snapshot);
  const fresh = new row.actor.constructor({...source,items:[]}).toObject();
  if (prior.system._migration) fresh.system._migration = prior.system._migration;
  if (row.f.companionKind) {
    const marker = row.f.companionKind+"Item";
    const keep = prior.items.filter(item=>!item.flags?.[ID]?.[marker]);
    const name = row.f.personalName || prior.name;
    const token = updatedToken(prior,source,row.f.personalName);
    const system = {...prior.system,...fresh.system,details:{...prior.system.details,...source.system.details}};
    const changes = {name,system,img:source.img ?? prior.img,items:keep,prototypeToken:token,
      flags:{...prior.flags,[ID]:source.flags[ID]}};
    if (!await row.actor.update(changes, full()) || row.actor.items.size!==keep.length) {
      throw Error("Не удалось обновить спутника "+name+".");
    }
    await addItems(row,source,world);
    return;
  }
  const token = updatedToken(prior,source,source.name);
  const changes = content({name:source.name,system:fresh.system,img:source.img ?? prior.img,
    flags:{...prior.flags,pf2e:fresh.flags?.pf2e ?? {},[ID]:source.flags[ID]},
    items:[],effects:[],prototypeToken:token});
  if (!await row.actor.update(changes, full()) || row.actor.items.size || row.actor.effects.size) {
    throw Error("Не удалось заменить лист "+source.name+".");
  }
  await addItems(row, source, world);
}

async function addItems(row, source, world) {
  if (source.items.length) {
    if (!row.actor.canUserModify(world.user,"update")) throw Error("Изменились права на запись.");
    const added = await row.actor.createEmbeddedDocuments("Item",source.items);
    if (added.length!==source.items.length) throw Error("Не удалось записать предметы и способности "+source.name+".");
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
  const shield = roster.some(row=>!row.familiar && !row.f.animal && row.f.type==="Shieldbearer") ? await getShield(world) : null;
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
      const source = row.familiar ? familiarData(row.f,captain,plan,art.familiar ?? {}) :
        npcData(row.f,captain,plan.revision,row.f.construct || row.f.eidolon ? art[row.f.companionKind] ?? {} : (row.f.animal ? art.animals : art.followers)?.[row.f.slot] ?? {},config,review,shield);
      if (row.actor) {
        try {
          if (row.familiar) await updateFamiliar(row,source,world);
          else await updateNpc(row,source,world);
        }
        finally { changes.push({...row,written:JSON.stringify(row.actor.toObject())}); }
      } else {
        const actor = await ActorClass.create({...source,items:row.familiar ? [] : source.items,
          folder:owner.folder,ownership:owner.ownership},{renderSheet:false});
        if (!actor) throw Error("Foundry отменил создание "+row.f.name+".");
        const change = {actor};
        changes.push(change);
        try {
          if (row.familiar) {
            if (actor.system.master.id!==captain.id) throw Error("Не удалось привязать фамильяра к хозяину.");
            await addItems(change,source,world);
          }
        } finally { change.written=JSON.stringify(actor.toObject()); }
        if (actor.items.size < source.items.length) throw Error("Не все предметы и способности добавлены · "+row.f.name);
      }
    }
    return result ?? await replace(plan,target,world,art);
  } catch (error) {
    await undo(changes,world,error);
    throw error;
  }
}
