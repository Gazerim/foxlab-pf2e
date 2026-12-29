// An inventory edge names a position in this packet, never a world document.
const ID = "foxlab-pf2e";
const traits = new Map([["Backswing","backswing"],["Forceful","forceful"],["Disarm","disarm"],
  ["Nonlethal","nonlethal"],["Shove","shove"],["Thrown 10 feet","thrown-10"],["Trip","trip"],["Versatile S","versatile-s"]]);
const materials = new Set(("abysium adamantine cold-iron duskwood djezet dragonhide grisantian-pelt inubrix keep-stone "+
  "dawnsilver noqual orichalcum peachwood siccatite silver sisterstone sovereign-steel warpglass").split(" "));
const properties = new Set(("ancestralEchoing anchoring ashen astral authorized bane bloodbane bloodthirsty bolkasBlessing "+
  "brilliant called coating conducting corrosive crushing cunning dancing deathdrinking decaying demolishing disrupting "+
  "earthbinding energizing extending fanged fearsome flaming flickering flurrying frost ghostTouch giantKilling "+
  "greaterAnchoring greaterAshen greaterAstral greaterBloodbane greaterBolkasBlessing greaterBrilliant greaterCorrosive "+
  "greaterCrushing greaterDecaying greaterDisrupting greaterExtending greaterFanged greaterFearsome greaterFlaming "+
  "greaterFrost greaterGiantKilling greaterHauling greaterImpactful greaterKolssOath greaterRooting greaterShock "+
  "greaterThundering greaterTruddsStrength grievous hauling holy hooked hopeful impactful impossible keen kinWarding "+
  "kolssOath majorFanged majorRooting merciful nightmare pacifying returning rooting serrating shifting shock shockwave "+
  "speed spellStoring swarming thundering truddsStrength trueRooting underwater unholy vorpal wounding").split(" "));
const aliases = new Map([["animated","dancing"],["quickstrike","speed"],["spellreservoir","spellStoring"],
  ["vitalizing","disrupting"],["greatervitalizing","greaterDisrupting"],["calledweaponrune","called"]]);
const compact = s=>s.toLowerCase().replace(/[^a-z0-9]/g,"");
const tierFirst = s=>s.replace(/^(.+) \((Lesser|Moderate|Greater|Major|True)\)$/i,"$2 $1");
const slug = s=>s.toLowerCase().replace(/['’]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
function property(name) {
  const key=compact(tierFirst(name));
  if (Number.parseInt(globalThis.game?.system?.version)>=8) {
    for (const p of ["deflecting","energyVulnerability","greaterEnergyVulnerability"]) if (compact(p)===key) return p;
  }
  return aliases.get(key) ?? Array.from(properties).find(p=>compact(p)===key);
}
function requireValue(ok) {
  if (!ok) throw Error("Проверьте руны и связи снаряжения в файле foxLab.");
}
function count(n,max,min=0) {
  requireValue(Number.isInteger(n)&&n>=min&&n<=max);
  return n;
}
function list(values,max) {
  requireValue(Array.isArray(values)&&values.length<=max);
  return values;
}
function label(value) {
  requireValue(typeof value==="string"&&value.trim()&&value.length<=240&&!/[<>{}\[\]@\x00-\x1f]/.test(value));
  return value.trim();
}
function pick(value,allowed) {
  requireValue(allowed.includes(value));
  return value;
}

export function parseGear(equipment,notes) {
  const used=new Set();
  for (const [index,entry] of equipment.entries()) {
    const data=entry.gear;
    if (data===undefined) continue;
    requireValue(data && typeof data==="object"&&!Array.isArray(data)&&entry.quantity===1);
    const gear=entry.gear={};
    const links=(values,limit,slot)=>list(values,limit).map(n=>{
      count(n,equipment.length,1);
      const key=slot+n;
      requireValue(n!==index+1 && equipment[n-1].quantity===1 && !used.has(key));
      used.add(key);
      return n;
    });
    if (data.attachedTo!==undefined) gear.attachedTo=links([data.attachedTo],1,"part"+index+":")[0];
    if (data.pair!==undefined) {
      gear.pair=links(data.pair,2,"pair");
      requireValue(gear.pair.length===2);
      gear.shareProperties=data.shareProperties===true;
    }
    if (data.linked!==undefined) gear.linked=links(data.linked,20,"rack");
    if (data.notes!==undefined) gear.notes=list(data.notes,20).map(n=>count(n,notes.length-1));
    if (data.combination!==undefined) gear.combination=pick(data.combination,["Melee","Ranged"]);
    if (data.favored!==undefined) gear.favored=label(data.favored);
    if (data.reinforcing!==undefined) gear.reinforcing=count(data.reinforcing,6,1);
    if (data.material!==undefined) {
      const type=slug(label(data.material?.type));
      requireValue(materials.has(type));
      gear.material={type,grade:pick(data.material.grade,["low","standard","high"])};
    }
    if (data.weaponRunes!==undefined) {
      const r=data.weaponRunes;
      gear.weaponRunes={potency:count(r?.potency,3),striking:count(r.striking,3),property:list(r.property,4).map(label)};
    }
    if (data.augmentation!==undefined) {
      const a=list(data.augmentation,2).map(t=>traits.get(t));
      const single=a.some(t=>t==="forceful"||t==="backswing");
      requireValue(a.every(Boolean)&&a.length===(single?1:2)&&new Set(a).size===a.length);
      gear.augmentation=a;
    }
    if (data.unarmed!==undefined) gear.unarmed=list(data.unarmed,12).map(a=>({
      name:label(a?.name),die:pick(a.die,["d4","d6","d8","d10","d12"]),damage:pick(a.damage,["B","P","S"]),
      agile:a.agile===true,finesse:a.finesse===true
    }));
    if (data.stored!==undefined) {
      const r=data.stored;
      gear.stored={name:label(r?.name),kind:pick(r.kind,["weapon","armor","shield"])};
      if (r.option!==undefined) gear.stored.option=label(r.option);
    }
  }
  for (const entry of equipment) {
    const visited=new Set();
    for (let e=entry;e?.gear?.attachedTo;e=equipment[e.gear.attachedTo-1]) {
      requireValue(!visited.has(e)&&visited.size<2);
      visited.add(e);
    }
  }
}

export function baseName(name) {
  return name.replace(/^(Handwraps of Mighty Blows) \(\+.*\)$/i,"$1").replace(/ \((Melee|Ranged)\)$/,"");
}

export function extraEquipment(entries) {
  const extra=[];
  for (const entry of entries) {
    if (entry.name==="Mindlance") extra.push({name:"Reinforced Stock"});
    if (entry.gear?.stored) extra.push({name:entry.gear.stored.name});
  }
  return extra;
}

const id=()=>globalThis.foundry?.utils?.randomID?.() ?? crypto.randomUUID().replaceAll("-","").slice(0,16);
const rackTypes=["throwers-bandolier","gunners-bandolier","weapon-harness"];
const shieldParts=["shield-augmentation","throwing-shield","dragons-crest"];
const wearables=["morphing-weapon","shield-augmentation",...rackTypes.slice(0,2)];
const empty=()=>({potency:0,striking:0,property:[]});
const flag=item=>item?.flags?.[ID]?.gear;

function applyRunes(entry,meta,review) {
  const {gear={},source:{type,system}}=entry;
  const warn=what=>review.push(entry.name+" · "+what);
  if (gear.material) {
    if (["weapon","armor","shield"].includes(type)) system.material=gear.material;
    else warn("материал не поддерживается");
  }
  if (gear.reinforcing) {
    if (type==="shield") {
      const runes=system.runes??={};
      runes.reinforcing=Math.max(runes.reinforcing||0,gear.reinforcing);
    } else warn("Reinforcing требует щит");
  }
  if (type==="weapon"&&system.runes&&!Array.isArray(system.runes.property)) {
    system.runes.property=Object.values(system.runes.property??{}).filter(Boolean);
  }
  const input=gear.weaponRunes;
  if (!input && !wearables.includes(meta.kind)) return;
  let runes;
  if (type==="weapon") {
    runes=system.runes??=empty();
    if (!Array.isArray(runes.property)) runes.property=[];
  } else if (wearables.includes(meta.kind)) {
    runes=meta.runes=empty();
    if (meta.kind==="throwers-bandolier"||meta.kind==="morphing-weapon") runes.potency=1;
    if (meta.kind==="morphing-weapon") runes.striking=1;
  } else return warn("этот предмет не принимает руны оружия");
  if (!input) return;
  runes.potency=Math.max(runes.potency||0,input.potency);
  runes.striking=Math.max(runes.striking||0,input.striking);
  for (const name of input.property) {
    const p=property(name);
    if (p && runes.property.includes(p)) continue;
    if (!p || system.specific || runes.property.length>=runes.potency+Number(system.material?.type==="orichalcum")) {
      warn("не применена руна "+name);
    } else runes.property.push(p);
  }
}

function equip(entry,kind) {
  const {source:{system:s,type},equipped,invested}=entry;
  const usage=s.usage?.value??"";
  const held=equipped&&kind!=="handwraps-of-mighty-blows"&&
    (["shield","weapon"].includes(type)||usage.startsWith("held"));
  s.equipped={...s.equipped,carryType:held?"held":"worn",
    handsHeld:held?(usage==="held-in-two-hands"?2:1):0,inSlot:equipped&&!held};
  if (invested || s.traits?.value?.includes("invested") || type==="armor") s.equipped.invested=!!invested;
}

const ruleKey="FoxLabGear";
function configure(item,meta) {
  item._id??=id();
  ((item.flags??={})[ID]??={}).gear=meta;
  const rules=item.system.rules??=[];
  if (!rules.some(r=>r.key===ruleKey)) rules.push({key:ruleKey,priority:5,requiresEquipped:false,requiresInvestment:false});
}

function attach(part,host) {
  const subitems=host.system.subitems??=[];
  part.system.quantity=1;
  part.system.equipped={carryType:"attached",handsHeld:0};
  part.system.containerId=null;
  subitems.push(part);
}

const damageTypes={B:"bludgeoning",P:"piercing",S:"slashing"};
const energy=["acid","cold","electricity","fire","force","sonic","vitality","void"];
const riderTypes=new Set([...energy,"spirit","mental","poison","piercing","bludgeoning","slashing"]);
function toggle(rules,option,label,extra={}) {
  rules.push({key:"RollOption",domain:"all",option,toggleable:true,label,...extra});
}
function itemRules(source,meta,gear) {
  const rules=source.system.rules;
  const kind=meta.kind;
  if (kind==="handwraps-of-mighty-blows") {
    for (const [i,a] of (gear.unarmed??[]).entries()) {
      if (a.name.toLowerCase()==="fist") {
        meta.fist=a;
        continue;
      }
      rules.push({key:"Strike",slug:"foxlab-unarmed-"+i,label:a.name,category:"unarmed",group:"brawling",
        traits:["unarmed",...(a.agile?["agile"]:[]),...(a.finesse?["finesse"]:[])],
        damage:{base:{damageType:damageTypes[a.damage],die:a.die,dice:1}},requiresInvestment:false});
    }
  }
  if (kind.startsWith("blade-byrnie")) {
    toggle(rules,"foxlab:dagger","Blade Byrnie · извлечь кинжал");
    rules.push({key:"Strike",label:"Blade Byrnie · Dagger",slug:"foxlab-byrnie",category:"simple",group:"knife",
      baseType:"dagger",traits:["agile","finesse","thrown-10","versatile-s"],predicate:["foxlab:dagger"],
      damage:{base:{damageType:"piercing",dice:1,die:"d4"}}});
  }
  if (kind==="morphing-weapon") {
    rules.push({key:"FlatModifier",selector:"{item|_id}-damage",value:"@weapon.system.damage.dice",
      type:"status",predicate:["foxlab:weigh"]});
  }
  if (kind==="reapers-crescent") {
    toggle(rules,"foxlab:moonlight","Reaper’s Crescent · лунный свет");
    rules.push({key:"FlatModifier",selector:"{item|_id}-damage",damageType:"cold",value:"@weapon.system.damage.dice",
      predicate:["foxlab:moonlight"]});
  }
  if (kind==="chaplains-cudgel") {
    if (gear.favored) meta.favored=gear.favored;
    // The form selector supplies attunement. Keep PF2e's native sanctification and spell bonus.
    for (const r of rules) if (r.option==="chaplains-cudgel:bow-to-a-higher-power") {
      delete r.disabledIf;
      delete r.disabledValue;
      r.toggleable=false;
      r.value=false;
    }
  }
}

function attachmentRules(part,host) {
  const meta=flag(part), kind=meta.kind, rules=host.system.rules;
  const target=host._id, start=rules.length;
  if (kind==="shield-augmentation"&&meta.augmentation) {
    // PF2e's generic adjustment would change every shield. Keep the two
    // selections on the native subitem, scope the strike to the parent instead.
    const selected=meta.augmentation.map(v=>v==="thrown-10"?"thrown":v);
    const flags=((part.flags.pf2e??={}).rulesSelections??={});
    part.system.rules=part.system.rules.filter(r=>r.key!=="AdjustStrike");
    for (const r of part.system.rules) if (r.key==="ChoiceSet") {
      const choice=selected[r.flag==="traitTwo"?1:0];
      if (choice) flags[r.flag]=choice;
    }
    // A subitem ChoiceSet would run against the parent's rule array on creation.
    part.system.rules=part.system.rules.filter(r=>r.key!=="ChoiceSet");
  }
  if (kind==="throwing-shield") {
    for (const r of part.system.rules) if (r.key==="Strike") r.requiresEquipped=false;
  }
  if (kind==="eyecatcher") rules.push({key:"FlatModifier",label:part.name,selector:target+"-damage",value:-1});
  if (kind==="storage"&&host.system.traits?.value?.includes("noisy")) {
    rules.push({key:"FlatModifier",label:part.name,selector:"stealth",value:-1});
  }
  if (kind==="weapon-harness") {
    toggle(rules,"foxlab:disarm","Weapon Harness · против Disarm");
    rules.push({key:"FlatModifier",selector:"reflex",value:1,type:"circumstance",predicate:["foxlab:disarm"],label:part.name});
  }
  if (kind==="injection-reservoir"||kind==="weapon-siphon") {
    rules.push({key:"AdjustModifier",label:part.name,selectors:[target+"-attack"],slug:"multiple-attack-penalty",
      value:-1,mode:"add"});
  }
  if (kind==="weapon-siphon") {
    for (const type of energy) rules.push({key:"DamageDice",selector:target+"-damage",diceNumber:1,dieSize:"d4",
      label:part.name,damageType:type,predicate:["foxlab:siphon:"+part._id+":"+type]});
  }
  if (part.system.traits?.value?.includes("spellheart")) {
    // Only read the installed, trusted compendium description. The file supplies no formulas.
    const text=part.system.description?.value?.replace(/<[^>]+>/g," ").replace(/\s+/g," ")??"";
    const resistance=text.match(/Armor\s+You gain resistance (\d+) to (\w+)/i);
    const rider=text.match(/Weapon\s+After you cast [^.]*?additional (?:@Damage\[)?1d([468])(?:\[|\s+)(\w+)/i);
    const grade=kind.includes("major")?2:kind.includes("greater")?1:0;
    if (host.type==="armor"&&(kind.startsWith("jolt-coil")||resistance&&riderTypes.has(resistance[2]))) {
      const amount=kind.startsWith("jolt-coil")?[2,3,5][grade]:Number(resistance[1]);
      rules.push({key:"Resistance",type:resistance?.[2]??"electricity",value:amount,label:part.name});
    }
    if (host.type==="weapon"&&(rider||kind.startsWith("jolt-coil"))) {
      const type=rider?.[2]??"electricity";
      if (!riderTypes.has(type)) return;
      const option="foxlab:spellheart:"+part._id;
      const selector=flag(host).kind==="handwraps-of-mighty-blows"?"unarmed-damage":target+"-damage";
      toggle(rules,option,part.name+" · после заклинания");
      rules.push({key:"DamageDice",label:part.name,selector,dieSize:"d"+(rider?.[1]??[4,6,8][grade]),
        diceNumber:1,damageType:type,predicate:[option]});
    }
  }
  // Suppress generated host rules immediately when this exact subitem is removed.
  for (const r of rules.slice(start)) (r.predicate??=[]).push("foxlab:attached:"+part._id);
}

function validAttachment(part,host) {
  const kind=flag(part).kind;
  if (!["weapon","armor","shield"].includes(host.type)) return false;
  if (part.type==="weapon") {
    const t=part.system.traits?.value??[];
    return host.type==="shield"&&t.includes("attached-to-shield") ||
      host.type==="weapon"&&["firearm","crossbow"].includes(host.system.group)&&t.includes("attached-to-crossbow-or-firearm");
  }
  if (!["equipment","consumable"].includes(part.type)) return false;
  if (shieldParts.includes(kind)) return host.type==="shield";
  if (kind==="weapon-harness") return host.type==="armor";
  return /^(applied|affixed|attached|affix)-/.test(part.system.usage?.value??"") ||
    part.system.traits?.value?.some(t=>["adjustment","spellheart","talisman"].includes(t));
}

export function prepareGear(matched,lookup,review) {
  const entries=matched.filter(e=>e.slotNumber);
  const items=new Map(entries.map(e=>[e.slotNumber,e.source]));
  const targets=new Set(entries.flatMap(({gear:g})=>[g?.attachedTo,...g?.pair??[],...g?.linked??[]]));
  const special=/^(mindlance|blade-byrnie|morphing-weapon|chaplains-cudgel|reapers-crescent|(?:greater-)?blade-of-four-energies|handwraps-of-mighty-blows)(-|$)/;
  for (const entry of entries) {
    const {gear={},source}=entry;
    const kind=slug(baseName(entry.name));
    equip(entry,kind);
    if (!entry.gear&&!targets.has(entry.slotNumber)&&!special.test(kind)) continue;
    const meta={kind,slot:entry.slotNumber};
    if (gear.combination&&source.system.meleeUsage) meta.combination=gear.combination;
    if (gear.augmentation&&kind==="shield-augmentation") meta.augmentation=gear.augmentation;
    configure(source,meta);
    applyRunes(entry,meta,review);
    itemRules(source,meta,gear);
    if (kind==="mindlance"&&source.type==="weapon") {
      const stock=lookup("Reinforced Stock");
      if (stock?.type==="weapon") {
        configure(stock,{kind:"mindlance-stock"});
        stock.system.price={value:{}};
        stock.system.bulk={value:0};
        attach(stock,source);
      } else review.push("Mindlance · не найден Reinforced Stock");
    }
    if (gear.stored&&kind==="runestone") {
      meta.stored=gear.stored;
      const rune=lookup(gear.stored.name);
      if (!rune || !rune.system.usage?.value?.startsWith("etched-")) review.push("Runestone · не найдена руна "+gear.stored.name);
      else meta.stored.compendium=rune._stats.compendiumSource;
    }
  }
  for (const entry of entries) {
    const {gear,source}=entry;
    if (!gear) continue;
    const meta=flag(source);
    const warn=()=>review.push("#"+entry.slotNumber+" "+entry.name+" · не удалось восстановить связь");
    if (gear.attachedTo) {
      const host=items.get(gear.attachedTo);
      if (host&&validAttachment(source,host)) {
        attach(source,host);
        attachmentRules(source,host);
        entry.nested=true;
      } else warn();
    }
    if (gear.pair) {
      const pair=gear.pair.map(n=>items.get(n));
      if (/^(doubling-rings|blazons-of-shared-power)(-greater)?$/.test(meta.kind)&&pair.every(w=>w?.type==="weapon")) {
        meta.pair=pair.map(w=>w._id);
        meta.shareProperties=meta.kind.endsWith("-greater")&&gear.shareProperties;
      } else warn();
    }
    if (gear.linked) {
      const linked=gear.linked.map(n=>items.get(n)).filter(w=>w?.type==="weapon");
      const limit=[20,4,2][rackTypes.indexOf(meta.kind)]??0;
      if (linked.length!==gear.linked.length||linked.length>limit) warn();
      meta.linked=linked.slice(0,limit).map(w=>w._id);
      if (meta.runes) meta.drawn=linked.find(w=>w.system.equipped?.carryType==="held")?._id??null;
    }
  }
}

function compatible(p,weapon) {
  const {traits,damage}=weapon.system;
  const family=p.replace(/^(greater|major|true)([A-Z])/,(_,tier,c)=>c.toLowerCase());
  if (["returning","swarming"].includes(family)) return traits.value.some(t=>t.startsWith("thrown"));
  if (family==="deflecting") return traits.value.includes("parry");
  if (family==="crushing") return damage.damageType==="bludgeoning";
  if (family==="cunning") return ["slashing","piercing"].includes(damage.damageType);
  if (!["dancing","bloodthirsty","extending","fanged","flurrying","hooked","keen","rooting","serrating",
         "shifting","shockwave","spellStoring","vorpal","wounding"].includes(family)) return true;
  if (weapon.isRanged||weapon.system.range) return false;
  if (family==="flurrying") return traits.value.includes("monk");
  if (family==="shockwave") return damage.damageType==="bludgeoning";
  if (family==="serrating"||family==="vorpal") return damage.damageType==="slashing";
  if (["keen","bloodthirsty","wounding"].includes(family)) return ["piercing","slashing"].includes(damage.damageType);
  return true;
}

function allGear(actor) {
  const rows=[];
  const visit=(item,host)=>{
    if (flag(item)) rows.push({item,host,meta:flag(item)});
    for (const sub of item.subitems??[]) visit(sub,item);
  };
  for (const item of actor.items) visit(item,null);
  return rows;
}

function withRunes(weapon,values) {
  const s=weapon.system;
  const potency=values.potency??0, striking=values.striking??0;
  if (striking!==s.runes.striking && s.damage.die) {
    s.damage.dice=Math.max(1,s.damage.dice-(s.runes.striking??0)+striking);
  }
  s.runes={...s.runes,potency,striking,property:[...new Set(Object.values(values.property??{}).filter(Boolean))].filter(p=>compatible(p,weapon))};
  if ((potency||striking)&&!s.traits.value.includes("magical")) s.traits.value=[...s.traits.value,"magical"];
}

function projectForm(weapon,form) {
  const s=weapon.system;
  weapon.name=form.name;
  s.baseItem=form.baseItem;
  s.group=form.group;
  s.category=form.category;
  s.damage={...s.damage,damageType:form.damage.damageType,die:form.damage.die};
  s.traits.value=[...new Set([...form.traits,"magical"])];
  if (weapon.altUsageType!=="thrown") {
    s.range=form.range;
    s.reload={...s.reload,value:form.reload};
  } else s.traits.value=s.traits.value.map(t=>t.startsWith("thrown-")?"thrown":t);
}

function active(item) {
  return item?.isEquipped && item.isInvested!==false;
}

// Recomputed by PF2e on every preparation. Only prepared strike data changes,
// never a recipient's purchased runes, inventory weight, price or source flags.
export function prepareActorGear(actor) {
  const rows=allGear(actor);
  const own=new Map(rows.map(({item})=>[item.id,item]));
  const shared=new Map(),harness=new Set(),shields=new Map(),stock=new Map();
  const adjustments=actor.synthetics.strikeAdjustments;
  let fist;
  for (const {item,host,meta} of rows) {
    const {kind,pair,linked}=meta;
    if (kind==="mindlance-stock"&&host) stock.set(item.id,host);
    if (kind==="shield-augmentation"&&host) shields.set(host.id,meta);
    if (kind==="throwing-shield"&&host) host.system.hardness=Math.max(0,host.system.hardness-1);
    if (kind==="weapon-harness"&&active(host)) {
      for (const key of linked??[]) harness.add(key);
    }
    if (kind==="weapon-siphon"&&host?.isEquipped&&energy.includes(meta.energy)&&meta.charges>0) {
      actor.rollOptions.all["foxlab:siphon:"+item.id+":"+meta.energy]=true;
    }
    if (!active(item)) continue;
    if (meta.fist) fist=meta.fist;
    if (pair) {
      const [source,target]=pair.map(key=>own.get(key));
      if (source?.isEquipped&&target?.isEquipped&&source.isHeld&&target.isHeld &&
          (!kind.startsWith("doubling-rings")||(!source.isRanged&&!target.isRanged))) {
        shared.set(target.id,{meta,source});
      }
    }
    if (meta.drawn&&linked?.includes(meta.drawn)&&meta.runes&&own.get(meta.drawn)?.isHeld) {
      shared.set(meta.drawn,{meta});
    }
    if (kind==="morphing-weapon"&&meta.form) {
      if (meta.reshape==="weigh") actor.rollOptions.all["foxlab:weigh"]=true;
      const f=meta.form;
      actor.synthetics.strikes["foxlab-"+item.id]=()=>{
        const Weapon=CONFIG.PF2E.Item.documentClasses.weapon;
        return new Weapon({_id:item.id,type:"weapon",name:f.name,img:item.img,system:{
          category:f.category,group:f.group,baseItem:f.baseItem,damage:{...f.damage,dice:1},
          traits:{value:[...f.traits],otherTags:[]},usage:{value:f.hands===2?"held-in-two-hands":"held-in-one-hand"},
          equipped:{carryType:"held",handsHeld:f.hands},runes:structuredClone(meta.runes)
        }},{parent:actor});
      };
    }
  }

  adjustments.push({adjustWeapon(weapon) {
    if (weapon.type!=="weapon"||!weapon.system.runes) return;
    const s=weapon.system, key=weapon.id, item=own.get(key), meta=flag(item);
    const link=shared.get(key);
    let runes=s.runes;
    if (link) {
      const {source,meta:accessory}=link;
      const rings=accessory.kind.startsWith("doubling-rings");
      if (!source) runes=accessory.runes;
      else if (!rings||!weapon.isRanged) {
        const first=source.system.runes;
        const max=!rings&&!accessory.shareProperties;
        runes={potency:max?Math.max(first.potency,runes.potency):first.potency,
          striking:max?Math.max(first.striking,runes.striking):first.striking,
          property:accessory.shareProperties?(s.specific?[]:first.property):runes.property};
      }
    }
    if (meta?.form&&(meta.kind==="chaplains-cudgel"||runes.property.includes("shifting"))) projectForm(weapon,meta.form);
    if (stock.has(key)) runes={...stock.get(key).system.runes,property:[]};
    if (meta?.kind.startsWith("blade-byrnie")&&weapon.slug==="foxlab-byrnie") {
      runes={potency:item.system.runes.potency,striking:meta.kind==="blade-byrnie"?1:2,property:[]};
    }
    if (meta?.kind==="reapers-crescent"&&!link?.meta.shareProperties) {
      runes={...runes,property:[...runes.property,meta.phase??"ghostTouch"]};
    }
    if (meta?.cycle&&!link?.meta.shareProperties) runes={...runes,property:[...runes.property,meta.cycle]};
    if (meta?.kind==="morphing-weapon") {
      if (damageTypes[meta.reshape]) s.damage.damageType=damageTypes[meta.reshape];
      if (meta.reshape==="reach") {
        const value=s.traits.value.find(t=>t.startsWith("reach"));
        s.traits.value=[...s.traits.value.filter(t=>!t.startsWith("reach")),value?"reach-15":"reach"];
      }
    }
    if (harness.has(key)) s.traits.value=s.traits.value.filter(t=>!t.startsWith("thrown"));
    if (shields.has(key)) {
      const part=shields.get(key);
      if (weapon.altUsageType!=="thrown") s.traits.value=[...new Set([...s.traits.value,...part.augmentation??[]])];
      runes=part.runes;
    }
    if (fist&&weapon.slug==="basic-unarmed") {
      Object.assign(s.damage,{die:fist.die,damageType:damageTypes[fist.damage]});
      s.traits.value=["unarmed",...(fist.finesse?["finesse"]:[]),...(fist.agile?["agile"]:[])];
    }
    if (meta||link||shields.has(key)||s.category==="unarmed"&&rows.some(r=>r.meta.kind==="handwraps-of-mighty-blows")) {
      withRunes(weapon,runes);
    }
  }});
}

const path="flags."+ID+".gear.";
const hands=n=>({"system.equipped.carryType":n?"held":"worn","system.equipped.handsHeld":n});
function writable(actor) {
  return actor?.type==="character"&&!actor.pack&&actor.canUserModify(game.user,"update");
}

export async function draw(actor,item,key) {
  const meta=flag(item);
  if (!writable(actor)||!active(item)||!meta?.runes||!meta.linked ||
      key&&!meta.linked.includes(key)) throw Error("Проверьте оружие и инвестицию перевязи.");
  const weapon=key&&actor.items.get(key);
  if (key&&weapon?.type!=="weapon") throw Error("Оружие недоступно.");
  const changes=[{_id:item.id,[path+"drawn"]:key||null}];
  if (meta.drawn && meta.drawn!==key&&meta.linked.includes(meta.drawn)&&actor.items.get(meta.drawn)?.type==="weapon") {
    changes.push({_id:meta.drawn,...hands(0)});
  }
  if (weapon) changes.push({_id:key,...hands(1)});
  return actor.updateEmbeddedDocuments("Item",changes,{foxlabDraw:true});
}

function formCandidate(row,item) {
  const s=row.system, meta=flag(item);
  if (row.type!=="weapon"||!s?.damage?.die||s.category==="unarmed"||s.specific||
      s.traits?.value?.some(t=>t.startsWith("attached")||t==="magical"||t==="combination")) return false;
  if (meta.kind==="chaplains-cudgel") {
    const favored=meta.favored??item.actor.deity?.favoredWeapons?.join?.(" or ");
    const names=favored?.split(/, | or /i).map(slug);
    return !names?.length||[s.slug,row.flags?.babele?.originalName,row.name].some(n=>n&&names.includes(slug(n)));
  }
  if (s.range||!s.usage?.value?.startsWith("held-in-")) return false;
  if (meta.kind==="morphing-weapon") return !["polearm","spear","bow","sling"].includes(s.group)&&
    !["staff","bo-staff","whip","club","greatclub","sap","nunchaku","tonfa","fighting-stick","poi","fire-poi",
      "nightstick","proving-cane","fighting-fan","bladed-scarf","scorpion-whip","battle-lute","whipstaff"]
      .includes(s.slug??slug(row.name));
  return s.usage.value===item.system.usage.value;
}

async function changeForm(actor,item,pack,key) {
  const meta=flag(item);
  let form=null;
  if (key) {
    const doc=await pack.getDocument(key);
    if (!doc || !formCandidate(doc.toObject(),item)) throw Error("Форма недоступна.");
    const s=doc.system;
    form={name:doc.name,category:s.category,group:s.group,baseItem:s.baseItem,range:s.range,reload:s.reload?.value??null,
      traits:[...s.traits.value],damage:{die:s.damage.die,damageType:s.damage.damageType},hands:s.usage.hands??1,key};
  }
  if (!writable(actor)) throw Error("Нет права изменять лист.");
  const changes={[path+"form"]:form,[path+"reshape"]:null};
  if (item.isHeld) Object.assign(changes,hands(form?.hands??item.system.usage.hands??1));
  if (meta.kind==="chaplains-cudgel") {
    const rules=item.toObject().system.rules;
    for (const r of rules) if (r.option==="chaplains-cudgel:bow-to-a-higher-power") r.value=!!form;
    changes["system.rules"]=rules;
  }
  return item.update(changes);
}

async function releaseRune(actor,item) {
  const stored=flag(item)?.stored;
  if (!stored?.compendium?.startsWith("Compendium.pf2e.equipment-srd.")) throw Error("Руна не найдена в компендиуме.");
  const rune=await fromUuid(stored.compendium);
  if (!rune||!rune.system.usage.value.startsWith("etched-")||!writable(actor)||actor.items.get(item.id)!==item) {
    throw Error("Проверьте камень и компендиум.");
  }
  const source=rune.toObject();
  delete source._id;
  source.system.quantity=1;
  if (stored.option) source.name+=" ("+stored.option+")";
  const [loose]=await actor.createEmbeddedDocuments("Item",[source]);
  if (!loose) throw Error("Не удалось перенести руну.");
  try {
    if (!await item.delete()) throw Error("Камень не списан.");
  } catch (error) {
    await loose.delete();
    throw error;
  }
}

function node(tag,text) {
  const el=document.createElement(tag);
  if (text) el.textContent=text;
  return el;
}

async function gearDialog(actor,root) {
  const rows=allGear(actor),box=node("dialog");
  box.className="foxlab-gear";
  const title=node("h3","Снаряжение · "+actor.name);
  box.append(title);
  const own=new Map(rows.map(({item})=>[item.id,item]));
  const name=key=>{
    const item=own.get(key);
    return item?"#"+flag(item).slot+" "+item.name:"Предмет недоступен";
  };
  let busy=false;
  async function run(fn) {
    if (busy||!writable(actor)) return;
    busy=true;
    try {
      await fn();
      box.close();
    } catch (error) { ui.notifications.warn(error.message); }
    finally { busy=false; }
  }
  const forms=[];
  for (const {item,host,meta} of rows) {
    const {kind,linked,pair}=meta;
    const row=node("section");
    const save=(key,value)=>item.update({[path+key]:value});
    const button=(label,fn)=>{
      const b=node("button",label);
      b.type="button";
      b.addEventListener("click",()=>run(fn));
      row.append(b);
    };
    const select=(title,options,value,fn)=>{
      const field=node("label",title), select=node("select");
      for (const [key,label] of options) select.append(new Option(label,key,false,value===key));
      select.addEventListener("change",()=>run(()=>fn(select.value)));
      field.append(select);
      row.append(field);
    };
    if (host) row.append(node("small","На "+name(host.id)));
    if (pair) {
      row.append(node("p",name(pair[0])+" → "+name(pair[1])));
      if (kind.endsWith("-greater")) select("Передавать",[["basic","Основные руны"],["all","Основные и свойства"]],
        meta.shareProperties?"all":"basic",v=>save("shareProperties",v==="all"));
    }
    if (linked&&kind==="weapon-harness") {
      for (const key of linked) {
        const w=own.get(key);
        if (w?.type==="weapon") button(name(key)+(w.isHeld?" · отпустить":" · взять"),()=>w.update(hands(w.isHeld?0:1)));
      }
    } else if (linked) {
      select("Достать с рунами",[["","Вернуть оружие"],...linked.map(k=>[k,name(k)])],meta.drawn??"",k=>draw(actor,item,k));
      if (kind==="gunners-bandolier") {
        const choices=[];
        for (const key of linked) {
          const gun=own.get(key);
          if (!gun||gun.ammo?.quantity>0||gun.isHeld&&meta.drawn!==key) continue;
          for (const ammo of actor.itemTypes.ammo??[]) {
            if (ammo.quantity>0&&ammo.isAmmoFor(gun)) choices.push({gun,ammo});
          }
        }
        if (choices.length) select("Вернуть и перезарядить",[["","—"],...choices.map(({gun,ammo},i)=>
          [String(i),name(gun.id)+" · "+ammo.name])],"",async k=>{
          if (!k) return;
          const {gun,ammo}=choices[Number(k)];
          await draw(actor,item,"");
          if (!writable(actor)||gun.isHeld||gun.ammo?.quantity>0||!ammo.isAmmoFor(gun)||
              !await gun.attach(ammo,{quantity:1,stack:true})) throw Error("Не удалось перезарядить оружие.");
        });
      }
    }
    const runes=meta.runes??item.system.runes;
    if (meta.runes) row.append(node("small",["+"+runes.potency,"Striking "+runes.striking,...runes.property].join(" · ")));
    if (kind==="morphing-weapon"||kind==="chaplains-cudgel"||meta.form||runes?.property?.includes("shifting")) {
      forms.push({item,select});
    }
    if (kind==="morphing-weapon"&&meta.form) {
      select("Reshape",[["","Обычный удар"],["B","Bludgeoning"],["P","Piercing"],["S","Slashing"],["reach","Reach +5 ft"],
        ["weigh","Weigh"],["take","Take · Disarm / Steal"]],meta.reshape??"",v=>save("reshape",v));
    }
    if (kind==="reapers-crescent") select("Фаза луны",[["ghostTouch","Серп / новолуние"],["fearsome","Четверть"],
      ["wounding","Полная / выпуклая"]],meta.phase??"ghostTouch",v=>save("phase",v));
    if (kind.includes("blade-of-four-energies")) {
      const cycle=["corrosive","flaming","frost","shock"];
      select("Cycle Energy",[["","Нет"],...cycle.map(k=>[k,k])],meta.cycle??"",v=>save("cycle",v));
      button("Бросить 1d4",()=>save("cycle",cycle[Math.floor(Math.random()*4)]));
    }
    if (meta.stored) {
      row.append(node("small",[meta.stored.name,meta.stored.option].filter(Boolean).join(" · ")));
      button("Разбить камень и вернуть руну в инвентарь",async()=>{
        if (confirm("При переносе руны камень будет уничтожен. Продолжить?")) await releaseRune(actor,item);
      });
    }
    if (kind==="weapon-siphon") {
      select("Бомба",[["","Нет"],...energy.map(k=>[k,k])],meta.energy??"",
        v=>item.update({[path+"energy"]:v,[path+"charges"]:v?3:0}));
      if (meta.charges) button("Потратить заряд · осталось "+meta.charges,()=>save("charges",meta.charges-1));
    }
    if (kind==="injection-reservoir") button(meta.loaded?"Ввести яд":"Зарядить яд",()=>save("loaded",!meta.loaded));
    if (kind==="throwing-shield"&&host) button(host.isHeld?"Бросить щит":"Взять щит",()=>host.update(hands(host.isHeld?0:1)));
    if (kind.startsWith("ablative-")) {
      const max={lesser:5,moderate:10,greater:20,major:30,true:40}[kind.split("-").at(-1)];
      if (max) select("Временные HP",Array.from({length:max+1},(_,n)=>[String(n),String(n)]),String(meta.hp??max),v=>save("hp",+v));
    }
    if (meta.combination) row.append(node("small","Combination · "+meta.combination+" · оба режима в атаках PF2e"));
    if (item.system.traits?.value?.includes("talisman")||kind.startsWith("ablative-")) {
      button("Списать",async()=>{if (confirm("Списать "+item.name+"?")) await item.delete();});
    }
    if (row.childElementCount||forms.at(-1)?.item===item) {
      row.prepend(node("strong",name(item.id)));
      box.append(row);
    }
  }
  if (forms.length) {
    const pack=game.packs.get("pf2e.equipment-srd");
    const index=await pack?.getIndex({fields:["system.usage","system.slug","system.specific","system.traits.value",
      "system.damage.die","system.range","system.category","flags.babele.originalName"]});
    for (const {item,select} of forms) {
      const list=Array.from(index?.values()??[]).filter(r=>formCandidate(r,item)).map(r=>[r._id,r.name]);
      list.sort((a,b)=>a[1].localeCompare(b[1]));
      select("Форма",[["","Исходный вид"],...list],flag(item).form?.key??"",key=>changeForm(actor,item,pack,key));
    }
  }
  const close=node("button","Закрыть");
  close.type="button";
  close.onclick=()=>box.close();
  box.append(close);
  box.addEventListener("close",()=>box.remove(),{once:true});
  root.ownerDocument.body.append(box);
  box.showModal();
}

export function registerGear(hooks) {
  const prepared=new WeakSet();
  hooks.once("setup",()=>{
    if (game.system.id!=="pf2e") return;
    game.pf2e.RuleElements.custom[ruleKey]=class FoxLabGear extends game.pf2e.RuleElement {
      onApplyActiveEffects() {
        const {item,actor}=this;
        if (actor.type!=="character") return;
        const options=actor.rollOptions.all;
        for (const sub of item.subitems??[]) {
          const kind=flag(sub)?.kind;
          if (!kind) continue;
          options["foxlab:attached:"+sub.id]=true;
          if (item.type!=="armor") continue;
          const s=item.system;
          if (["armor-latches","storage"].includes(kind)&&!s.traits.value.includes("noisy")) {
            s.traits.value=[...s.traits.value,"noisy"];
            if (item.isEquipped) options["armor:trait:noisy"]=true;
          }
          if (["twining-chains","subtle-armor","burnished-plating"].includes(kind)) {
            s.strength=(s.strength??0)+2;
            s.checkPenalty-=kind==="twining-chains"?2:kind==="subtle-armor"?1:0;
          }
          if (kind==="reinforced-surcoat") s.speedPenalty-=5;
        }
      }
      beforePrepareData() {
        const {actor}=this;
        if (actor.type!=="character"||prepared.has(actor.synthetics)) return;
        prepared.add(actor.synthetics);
        prepareActorGear(actor);
      }
    };
  });
  const render=(app,html)=>{
    const actor=app.actor??app.document;
    if (!writable(actor)||!actor.items.some(i=>flag(i))) return;
    const root=app.element?.querySelector?app.element:html.querySelector?html:html[0];
    const header=root.querySelector(".window-header")??root.querySelector("header")??root;
    if (header.querySelector(".foxlab-gear-open")) return;
    const close=header.querySelector('.header-button.close, [data-action="close"]');
    const label="Снаряжение foxLab";
    const icon="fa-solid fa-backpack";
    // Match the sheet's own controls without copying Close's action or listeners.
    const compact=close?.tagName==="BUTTON";
    const button=node(compact?"button":"a");
    if (compact) {
      button.type="button";
      button.className="header-control icon "+icon+" foxlab-gear-open";
      button.setAttribute("aria-label",label);
      button.title=label;
    } else {
      button.className="header-button control foxlab-gear-open";
      button.setAttribute("role","button");
      button.tabIndex=0;
      const glyph=node("i");
      glyph.className=icon;
      glyph.setAttribute("aria-hidden","true");
      button.append(glyph,label);
      button.addEventListener("keydown",event=>{
        if (event.key!=="Enter"&&event.key!==" ") return;
        event.preventDefault();
        if (!event.repeat) button.click();
      });
    }
    button.addEventListener("click",event=>{
      event.preventDefault();
      event.stopPropagation();
      gearDialog(actor,root).catch(e=>ui.notifications.warn(e.message));
    });
    if (close) close.before(button);
    else header.append(button);
  };
  hooks.on("renderActorSheet",render);
  hooks.on("renderCharacterSheetPF2e",render);
  hooks.on("updateItem",async(item,changes,options,user)=>{
    const actor=item.actor;
    if (options.foxlabDraw||user!==game.user.id||!writable(actor)||!item.isHeld||
        !changes.system?.equipped||item.type!=="weapon") return;
    const rack=actor.items.find(i=>flag(i)?.runes&&flag(i).linked?.includes(item.id)&&active(i));
    if (rack&&flag(rack).drawn!==item.id) await rack.update({[path+"drawn"]:item.id});
  });
}
