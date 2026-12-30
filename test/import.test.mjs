import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {ID, parse, resolve, create} from "../import.mjs";

const raw = {
  format:"foxlab-pf2e/1", id:"01234567-89ab-cdef-0123-456789abcdef", name:"Aster", revision:3, level:4,
  identity:{ancestry:"Human", class:"Wizard"}, feats:["Toughness", "Unavailable", "Shared"],
  skills:{Arcana:2, "Sailing Lore":1}, languages:["Common"], equipment:[{name:"Wand", quantity:2}],
  attributes:{str:0, dex:2, con:1, int:4, wis:1, cha:1}, key:"int", spells:["Light","Force Bolt"],
  slots:[5,3,3], review:[], copper:200
};

test("old packets omit animals and invalid NPC data is rejected",()=>{
  assert.deepEqual(parse(raw).animals,[]);
  assert.equal(parse(raw).construct,null);
  assert.equal(parse(raw).eidolon,null);
  const a={slot:1,type:"Test",tier:"Young",size:"Small",hp:10,ac:14,attributes:[2,2,1,-4,1,1],
    saves:{Fortitude:4,Reflex:5,Will:4},perception:4,speed:30,skills:{},traits:[],strikes:[],actions:[]};
  const construct = {...a,type:"Construct Companion",tier:"Prototype"};
  for (const patch of [{size:"Huge"},{tier:"Unknown"},{art:{token:"external"}},
    ...[{range:80},{boost:"@bad"},{traits:["unknown"]}].map(s=>({strikes:[{
      name:"Test",attack:3,traits:[],damage:"1d4",damageType:"piercing",...s}]}))]) {
    assert.throws(()=>parse({...raw,construct:{...construct,...patch}}));
  }
  const hit = {name:"Test",attack:12,damage:"1d6+3",damageType:"slashing",traits:["agile"]};
  const eidolon = {...a,type:"Test Eidolon",strikes:[hit,hit]};
  for (const patch of [{size:"Tiny"},{type:"Unknown"},{art:{token:"external"}},
    {resistances:[{type:"unknown",value:1}]},{strikes:[]},
    ...[{range:80},{traits:["unknown"]},{damage:"1d6+@bad"}].map(s=>({strikes:[hit,{...hit,...s}]}))]) {
    assert.throws(()=>parse({...raw,eidolon:{...eidolon,...patch}}));
  }
  const parseAnimal = data=>parse({...raw,animals:[{...a,...data}]});
  assert.equal(parseAnimal({flags:{},uuid:"invalid"}).animals[0].flags,undefined);
  assert.throws(()=>parse({...raw,animals:[a,a]}));
  assert.throws(()=>parseAnimal({slot:5}));
  assert.throws(()=>parseAnimal({art:{token:"external"}}));
  assert.throws(()=>parseAnimal({strikes:[{damage:"1d6+@actor"}]}));
  assert.throws(()=>parseAnimal({actions:[{name:"action",cost:5,description:"test"}]}));
});

function pack(...rows) {
  const sources = rows.map(([type,name,system = {}], i) => ({_id:String(i), name, type, system}));
  return {
    getIndex:async () => sources,
    async getDocuments({_id__in:ids}) {
      return ids.map(id => ({id, type:sources[id].type, uuid:"Compendium." + sources[id].name,
        toObject:() => structuredClone(sources[id])}));
    }
  };
}
test("formula book uses local physical documents without purchasing copies",async()=>{
  const packet={...raw,identity:{},feats:[],spells:[],skills:{},languages:[],copper:0,equipment:[],
    formulas:["Lesser Sample","Sample (Lesser)","Tonic","Unknown","Ambiguous","Not physical"],
    review:["Формулы · Sample","Other"]};
  const packs=new Map([["pf2e.equipment-srd",pack(["weapon","Sample (Lesser)"],["consumable","Tonic"],
    ["equipment","Ambiguous"],["armor","Ambiguous"],["spell","Not physical"])]]);
  const plan=await resolve(parse(packet),packs);
  assert.deepEqual(plan.matched,[]);
  assert.deepEqual(plan.formulaSummary,["Sample (Lesser)","Tonic"]);
  const {actor}=await create(plan,{create:async data=>({...data,items:[]})});
  assert.deepEqual(actor.system.crafting.formulas,[{uuid:"Compendium.Sample (Lesser)"},{uuid:"Compendium.Tonic"}]);
  assert.deepEqual(actor.items,[]);
  assert.ok(!plan.review.includes(packet.review[0])&&plan.review.includes("Other"));
  for(const name of packet.formulas.slice(3))assert.ok(plan.review.some(s=>s.endsWith(name)));
  const old=await resolve(parse({...packet,formulas:undefined}),packs);
  assert.ok(old.review.includes(packet.review[0]));
  assert.equal(old.system.crafting,undefined);
  for(const formulas of [[{uuid:"forged"}],[""],Array(4097).fill("a")])
    assert.throws(()=>parse({...packet,formulas}));
});

test("familiar artwork accepts only embedded JPEG and PNG, independently of hero art", () => {
  const pet = {type:"Standard Familiar",abilities:[{name:"Flier"}]};
  const parsePet = data=>parse({...raw,familiar:{...pet,...data}}).familiar;
  assert.equal(parsePet({}).name,"Фамильяр · Aster");
  const f = parsePet({name:"  Лис & Искра  ",art:{portrait:"/9j/AAAA",token:"iVBORw0KGgo="},img:"remote"});
  assert.equal(f.name,"Лис & Искра");
  assert.equal(f.portrait,"data:image/jpeg;base64,/9j/AAAA");
  assert.equal(f.token,"data:image/png;base64,iVBORw0KGgo=");
  assert.equal(f.img,undefined);
  for (const art of [{token:"https://example.invalid"}, {portrait:"iVBORw0KGgo="},
                     {token:"iVBORw0KGgo"+"A".repeat(370000)}, {portrait:"/9j/"+"A".repeat(620000)}]) {
    assert.throws(()=>parsePet({art}));
  }
});

test("familiar uses only installed actions, validated choices and inert fallback text", async () => {
  const choose = (flag,...values)=>({key:"ChoiceSet",flag,choices:values.map(value=>({value}))});
  const abilities = [
    {name:"Skilled",choices:["Arcana"]}, {name:"Skilled",choices:["Medicine"]},
    {name:"Resistance",choices:["Cold","Fire"]}, {name:"Speech",choices:["Common"]},
    {name:"Shed Spirit"}, {name:"Unknown",description:"<img> @UUID[unsafe] [[1d20]]",rules:[{key:"bad"}]},
    {name:"Ambiguous"}, {name:"Skilled",choices:["Sailing Lore"]}, {name:"Wrong type"}
  ];
  const data = parse({...raw,review:["Фамильяр · old","keep"],familiar:{
    type:"Example",ability:"int",abilities,master:{id:"untrusted"},items:[{type:"script"}]
  }});
  const packs = new Map([
    ["pf2e.familiar-abilities",pack(
      ["action","Обученность",{slug:"skilled",rules:[choose("skill","arcana","medicine")]}],
      ["action","Resistance",{rules:[choose("resistanceOne","cold"),choose("resistanceTwo","fire")]}],
      ["action","Speech"],["action","Ambiguous"],["action","Ambiguous"],["feat","Wrong type"])],
    ["pf2e.actionspf2e",pack(["action","Shed Spirit"],["action","Unknown"])]
  ]);
  const {familiar,review} = await resolve(data,packs);
  assert.equal(familiar.master,undefined);
  assert.equal(familiar.items.length,abilities.length);
  const [a,b,r,s,w,u] = familiar.items;
  assert.equal(a.system.rules[0].selection,"arcana");
  assert.equal(b.system.rules[0].selection,"medicine");
  assert.deepEqual(r.system.rules.map(c=>c.selection),["cold","fire"]);
  assert.equal(s.name,"Speech (Common)");
  assert.equal(w._stats.compendiumSource,"Compendium.Shed Spirit");
  assert.ok(!/[<>@\[\]]/.test(u.system.description.value.slice(3,-4)));
  assert.ok(familiar.items.slice(5).every(i=>i.type==="action"&&!i.system.rules.length&&!i._stats));
  assert.equal(review.filter(line=>line.endsWith("без автоматизации.")).length,4);
  assert.ok(review.includes("keep")&&!review.includes("Фамильяр · old"));
  const legacy = parse({...raw,review:["Фамильяр · Tough"]});
  assert.equal(legacy.familiar,null);
  assert.ok((await resolve(legacy,new Map())).review.includes("Фамильяр · Tough"));
  for (const bad of [{type:""}, {ability:"hack"}, {abilities:[]}, {abilities:Array(41).fill({name:"Test"})},
                     {abilities:[{name:"<>" }]},{abilities:[{name:"X",choices:[{}]}]}]) {
    assert.throws(()=>parse({...raw,familiar:{type:"Test",abilities,...bad}}));
  }
});

const collection = new Map([
  ["pf2e.ancestries", pack(["ancestry","Human"])],
  ["pf2e.classes", pack(["class","Маг", {slug:"wizard",keyAbility:{}}])],
  ["pf2e.feats-srd", pack(["feat","Toughness"], ["feat","Shared"], ["feat","Shared"])],
  ["pf2e.equipment-srd", pack(["equipment","Wand"], ["treasure","Gold Pieces"])],
  ["pf2e.spells-srd", pack(["spell","Light"], ["spell","Force Bolt",{traits:{value:["focus"]}}])]
]);

test("stable manifest and versioned download", () => {
  const meta = JSON.parse(readFileSync(new URL("../module.json", import.meta.url)));
  assert.equal(meta.id, ID);
  assert.match(meta.version, /^\d+\.\d+\.\d+$/);
  assert.equal(meta.manifest, meta.url + "/releases/latest/download/module.json");
  assert.equal(meta.download, meta.url + "/releases/download/v" + meta.version + "/" + ID + ".zip");
  assert.equal(meta.relationships.systems[0].id, "pf2e");
});

test("reject malformed inputs, ignore external document fields", () => {
  for (const bad of [{format:"actor"}, {level:21}, {equipment:[{name:"Wand",quantity:-1}]},
                     {skills:{Arcana:8}}, {art:{token:"https://other.invalid/img.svg"}}, {slots:[-1]}]) {
    assert.throws(() => parse({...raw,...bad}));
  }
  const plan = parse({...raw, system:{bad:true}, flags:{bad:true}, items:[{bad:true}], ownership:{default:3}});
  assert.equal(plan.system.bad, undefined);
  assert.equal(plan.flags, undefined);
  assert.equal(plan.ownership, undefined);
  assert.equal(plan.items, undefined);
});

test("PF2e matching, granted feats, currencies and linked spells", async () => {
  const plan = await resolve(parse(raw), collection, {common:"Common"});
  assert.ok(plan.review.some(line => line.includes("Unavailable")));
  assert.ok(plan.review.some(line => line.includes("Несколько вариантов") && line.includes("Shared")));
  const actor = {
    items:[], system:{attributes:{hp:{max:35}}},
    async createEmbeddedDocuments(kind, [source]) {
      assert.equal(kind, "Item");
      assert.equal(source._id, undefined);
      if (source.type === "class") this.items.push({name:"Toughness",type:"feat"});
      const item = {...source,id:String(this.items.length)};
      this.items.push(item);
      return [item];
    },
    async update(fields) { this.hp = fields["system.attributes.hp.value"]; }
  };
  let saved;
  const result = await create(plan, {create:async data => {saved = data; return actor;}},
                              {portrait:"portrait.jpg", token:"token.png"});
  assert.equal(saved.type, "character");
  assert.equal(saved.img, "portrait.jpg");
  assert.equal(saved.prototypeToken.texture.src, "token.png");
  assert.equal(saved.system.details.level.value, 4);
  assert.equal(saved.system.abilities.int.mod, 4);
  assert.equal(saved.system.skills.arcana.rank, 2);
  assert.deepEqual(saved.system.details.languages.value, ["common"]);
  assert.equal(saved.flags[ID].character, raw.id);
  assert.equal(actor.hp, 35);
  const items = actor.items;
  assert.equal(items.filter(i => i.type === "feat").length, 1);
  assert.equal(items.find(i => i.type === "class").system.keyAbility.selected, "int");
  assert.equal(items.find(i => i.type === "equipment").system.quantity, 2);
  assert.equal(items.find(i => i.type === "treasure").system.quantity, 2);
  assert.equal(items.find(i => i.type === "lore").system.proficient.value, 1);
  for (const [name, category] of [["Light","prepared"],["Force Bolt","focus"]]) {
    const parent = items.find(i => i.id === items.find(i => i.name === name).system.location.value);
    assert.equal(parent.type, "spellcastingEntry");
    assert.equal(parent.system.prepared.value, category);
  }
  assert.deepEqual(result.review, [...plan.review, "Уже есть на листе · Toughness"]);
});

test("missing compendia and cancelled PF2e choices produce a report", async () => {
  const plan = await resolve(parse(raw), new Map());
  assert.ok(plan.review.some(line => line.includes("Wizard")));
  const {review} = await create(plan, {create:async () => ({
    items:[], system:{}, createEmbeddedDocuments:async () => []
  })});
  assert.ok(review.some(line => line.includes("Sailing Lore")));
});

const slot = (group, level) => ({group,level});
const choice = (flag, choices) => ({key:"ChoiceSet", flag, choices});
test("Captain uses pack choices and permits Additional Follower up to the pack limit", async () => {
  const packs = new Map([["pf2e.feats-srd",pack(
    ["feat","Captain Dedication",{rules:[choice("skill",[{skill:"diplomacy"}]),choice("feat")]}],
    ["feat","Group Impression",{traits:{value:["skill"]}}],
    ["feat","Additional Follower",{maxTakable:3}]
  )]]);
  const plan = await resolve(parse({...raw,level:12,skills:{},equipment:[],spells:[],copper:0,
    choices:{captainSkill:"Diplomacy",captainFeat:"Group Impression"},
    feats:["Captain Dedication","Group Impression",...Array(4).fill("Additional Follower")],
    featSlots:[slot("class",2),null,slot("class",4),null,null,null]}),packs);
  assert.deepEqual(plan.matched[0].source.system.rules.map(r=>r.selection),
    ["diplomacy","Compendium.Group Impression"]);
  assert.ok(plan.matched[1].granted);
  assert.equal(plan.matched[0].source.system.rules[0].choices[0].value,"diplomacy");
  const actor = {
    items:[],system:{},
    async createEmbeddedDocuments(kind,[source]) {
      this.items.push({...source,sourceId:source._stats.compendiumSource});
      return [source];
    }
  };
  await create(plan,{create:async()=>actor});
  const taken = actor.items.filter(i=>i.name==="Additional Follower");
  assert.equal(taken.length,3);
  assert.deepEqual(taken.map(i=>i.system.location),["class-4",undefined,undefined]);
});

const awakened = {
  ...raw, level:4, identity:{ancestry:"Awakened Animal", heritage:"Climbing Animal", class:"Psychic"},
  choices:{animalSize:"Tiny", animalAttack:"Claw", subconsciousMind:"Precise Discipline",
    consciousMind:"The Distant Grasp", rogueSkill:"Thievery", rogueSkillFeat:"Battle Medicine", basicTrickery:"Nimble Dodge"},
  feats:["Sample Feat","Rogue Dedication","Battle Medicine","Quick Jump","Fleet","Basic Trickery","Nimble Dodge"],
  featSlots:[slot("ancestry",1),slot("class",2),null,slot("skill",2),slot("general",3),slot("class",4),null],
  equipment:[
    {name:"Leather Armor", quantity:1, equipped:true, invested:true, armorRunes:{potency:2,resilient:1,property:["Shadow (Greater)","Slick"]}},
    {name:"Leather Armor", quantity:1}
  ], spells:[], copper:0, skills:{Thievery:1, Medicine:2}, languages:[]
};

function fullPacks() {
  const grant = name => ({uuid:"Compendium." + name, level:1});
  return new Map([
    ["pf2e.ancestries", pack(["ancestry","Awakened Animal",
      {rules:[choice("choice",[{value:{size:"tiny",hitPoints:6}}])]}])],
    ["pf2e.ancestryfeatures", pack(["feat","Animal Attack",{
      rules:[{...choice(undefined,[{value:"claw"}]),rollOption:"animal-attack"}]}])],
    ["pf2e.heritages", pack(["heritage","Climbing Animal",
      {rules:[{key:"GrantItem",uuid:"Compendium.Animal Attack"}]}])],
    ["pf2e.classes", pack(["class","Psychic",{items:{
      a:grant("Subconscious Mind"), b:grant("Conscious Mind"), c:grant("Other Feature")}}])],
    ["pf2e.classfeatures", pack(
      ["feat","Subconscious Mind",{rules:[choice("subconsciousMind")]}],
      ["feat","Conscious Mind",{rules:[choice("consciousMind")]}],
      ["feat","Precise Discipline",{traits:{otherTags:["psychic-subconscious-mind"]}}],
      ["feat","The Distant Grasp",{traits:{otherTags:["psychic-conscious-mind"]}}])],
    ["pf2e.feats-srd", pack(
      ["feat","Sample Feat"], ["feat","Rogue Dedication",{rules:[
        choice("rogueDedication",[{value:"system.skills.thievery.rank"}]),choice("skillFeat")]}],
      ["feat","Battle Medicine",{traits:{value:["skill"]}}],
      ["feat","Quick Jump",{category:"skill",level:{value:1}}],
      ["feat","Fleet",{category:"general",level:{value:1}}],
      ["feat","Basic Trickery",{rules:[choice("basicTrickery")]}],
      ["feat","Nimble Dodge",{traits:{value:["rogue"]}}],
      ["feat","Scurry!",{traits:{value:["awakened-animal"]}}],
      ["feat","Scurry! (Gremlin)",{traits:{value:["gremlin"]}}])],
    ["pf2e.equipment-srd", pack(["armor","Leather Armor",
      {size:"med",bulk:{value:1},runes:{potency:0,resilient:0,property:[]}}])]
  ]);
}

test("preselect the seven system choices, keep progression, slot feats and fit each armor independently", async t => {
  let seq = 0;
  globalThis.foundry = {utils:{randomID:()=>String(++seq)}};
  t.after(() => { delete globalThis.foundry; });
  const plan = await resolve(parse(awakened), fullPacks());
  const actor = {
    items:[], size:"tiny", system:{},
    async createEmbeddedDocuments(kind, sources, opts) {
      const items = sources.map(s => ({...s,id:s._id ?? String(++seq)}));
      if (items[0].type === "class") {
        this.keptIds = opts.keepId;
        this.classGrants = Object.keys(items[0].system.items);
      }
      for (const rule of items[0].system.rules ?? []) {
        if (["skillFeat","basicTrickery"].includes(rule.flag) && rule.selection) {
          items.push({name:"Localized",sourceId:rule.selection,type:"feat"});
        }
      }
      this.items.push(...items);
      return items;
    },
    async updateEmbeddedDocuments(kind,[patch]) {
      this.items.find(i => i.id === patch._id).system.items = patch["system.items"];
    }
  };
  const {review} = await create(plan,{create:async()=>actor});
  assert.deepEqual(review,["Предыстория · нет выбора"]);
  const item = name => actor.items.find(i=>i.name === name);
  const rules = name => item(name).system.rules;
  assert.deepEqual(rules("Awakened Animal")[0].selection,{size:"tiny",hitPoints:6});
  assert.equal(rules("Climbing Animal")[0].preselectChoices.animalAttack,"claw");
  assert.ok(actor.keptIds);
  assert.deepEqual(actor.classGrants,["c"]);
  assert.deepEqual(Object.keys(item("Psychic").system.items),["a","b","c"]);
  for (const [feature, selected] of [["Subconscious Mind","Precise Discipline"],["Conscious Mind","The Distant Grasp"]]) {
    assert.equal(item(feature).system.location,item("Psychic").id);
    assert.equal(rules(feature)[0].selection,"Compendium."+selected);
  }
  assert.equal(rules("Rogue Dedication")[0].selection,"system.skills.thievery.rank");
  assert.equal(rules("Rogue Dedication")[1].selection,"Compendium.Battle Medicine");
  assert.equal(rules("Basic Trickery")[0].selection,"Compendium.Nimble Dodge");
  assert.equal(actor.items.filter(i=>i.name==="Localized").length,2);
  assert.equal(item("Battle Medicine"),undefined);
  assert.equal(item("Nimble Dodge"),undefined);
  for (const [i,s] of awakened.featSlots.entries()) {
    if (!s) continue;
    const {system} = item(awakened.feats[i]);
    assert.equal(system.location,s.group+"-"+s.level);
    assert.equal(system.level.taken,s.level);
  }
  const [a,b] = actor.items.filter(i=>i.type==="armor").map(i=>i.system);
  assert.equal(a.size,"tiny");
  assert.equal(a.bulk.value,1);
  assert.equal(a.equipped.invested,true);
  assert.deepEqual(a.runes,{potency:2,resilient:1,property:["greaterShadow","slick"]});
  assert.deepEqual(b.runes,{potency:0,resilient:0,property:[]});
});

test("do not import rules, UUIDs, arbitrary locations or unknown rune keys from a file", async () => {
  for (const fields of [
    {featSlots:[]}, {featSlots:[slot("bonus",1),null,null]}, {featSlots:[slot("class",5),null,null]},
    {equipment:[{name:"Armor",quantity:1,armorRunes:{potency:17,property:[]}}]},
    {choices:{animalSize:{size:"tiny",hitPoints:99}}}
  ]) assert.throws(()=>parse({...raw,...fields}));
  const forged = structuredClone(awakened);
  forged.choices.consciousMind = "Compendium.fake.Item.untrusted";
  forged.choices.rogueSkill = "actor.flags";
  forged.choices.rogueSkillFeat = "Nimble Dodge";
  forged.choices.animalAttack = "extra";
  forged.equipment[0].armorRunes = {potency:1,property:["not a rune"],rules:[{key:"Injected"}]};
  const plan = await resolve(parse(forged),fullPacks());
  const get = name => plan.matched.find(e=>e.name===name);
  assert.equal(get("Psychic").features.length,1);
  assert.equal(get("Climbing Animal").source.system.rules[0].preselectChoices,undefined);
  assert.ok(get("Rogue Dedication").source.system.rules.every(r=>!r.selection));
  assert.deepEqual(get("Leather Armor").source.system.runes,{potency:1,resilient:0,property:[]});
  assert.ok(plan.review.some(s=>s.includes("not a rune")));
});

test("preselect heritage, nested multiclass grants, skill mastery and independent archetype slots",async()=>{
  const grant = flag=>({key:"GrantItem",uuid:"{item|flags.system.rulesSelections."+flag+"}"});
  const feat = (name,traits,...rules)=>["feat", name, {category:"class", traits:{value:traits}, rules}];
  const packs = new Map([
    ["pf2e.heritages",pack(["heritage","Versatile Human",{rules:[choice("versatileHeritage")]}])],
    ["pf2e.classes",pack(["class","Guardian"])],
    ["pf2e.feats-srd",pack(
      feat("Fleet",["general"]),feat("Natural Ambition",["human"],choice("naturalAmbition")),
      feat("Bodyguard",["guardian"]),feat("Guarded Advance",["guardian"]),
      feat("Multitalented",["human"],choice("multitalented"),grant("multitalented")),
      feat("Rogue Dedication",["multiclass"],choice("rogueDedication",[{value:"system.skills.stealth.rank"}]),
           choice("skillFeat"),grant("skillFeat")),
      feat("Quick Jump",["skill"]),feat("Skill Mastery",["archetype"],choice("skillMaster"),choice("skillExpert"),
           choice("skillMastery"),grant("skillMastery")),feat("Cat Fall",["skill"])
    )]
  ]);
  const packet = {...raw, level:10, identity:{heritage:"Versatile Human",class:"Guardian"},
    skills:{},equipment:[],spells:[],copper:0,choices:{rogueSkill:"Stealth",rogueSkillFeat:"Quick Jump"},
    feats:["Fleet","Natural Ambition","Bodyguard","Guarded Advance (Guardian)","Multitalented",
           "Rogue Dedication","Quick Jump","Skill Mastery (Rogue)","Cat Fall"],
    featSlots:[null,slot("ancestry",1),null,slot("class",6),slot("ancestry",9),null,null,null,null],
    featDetails:[{level:1,source:"Versatile Human"},{level:1},{level:1,source:"Natural Ambition"},{level:6},
      {level:9},{level:9,source:"Multitalented"},{level:9,source:"Rogue Dedication"},
      {level:10,archetype:true,master:"Medicine",expert:"Arcana"},{level:10,source:"Skill Mastery (Rogue)"}]};
  const plan=await resolve(parse(packet),packs);
  const rules=name=>plan.matched.find(e=>e.name===name).source.system.rules;
  assert.equal(rules("Versatile Human")[0].selection,"Compendium.Fleet");
  assert.equal(rules("Natural Ambition")[0].selection,"Compendium.Bodyguard");
  assert.deepEqual(rules("Multitalented")[1].preselectChoices,
    {rogueDedication:"system.skills.stealth.rank",skillFeat:"Compendium.Quick Jump"});
  assert.deepEqual(rules("Skill Mastery (Rogue)").slice(0,3).map(r=>r.selection),
    ["medicine","arcana","Compendium.Cat Fall"]);
  const actor={items:[],system:{},feats:new Map([["archetype",{slots:{"archetype-10":{}}}]]),
    async createEmbeddedDocuments(_,ss){this.items.push(...ss);return ss}};
  await create(plan,{create:async()=>actor});
  assert.equal(actor.items.find(i=>i.name==="Guarded Advance").system.location,"class-6");
  assert.equal(actor.items.find(i=>i.name==="Skill Mastery").system.location,"archetype-10");
  assert.throws(()=>parse({...packet,featDetails:[]}));
  assert.throws(()=>parse({...packet,featDetails:packet.featDetails.map(d=>({...d,archetype:true}))}));
  packs.set("pf2e.feats-srd",pack(feat("Guarded Advance",["archetype"])));
  assert.ok(!(await resolve(parse(packet),packs)).matched.some(e=>e.name==="Guarded Advance (Guardian)"));
});

const preparedPacket = {...raw,identity:{class:"Wizard"},feats:[],skills:{},languages:[],copper:0,
  spells:["Light","Bolt","Ray","Focus","Unknown","Double","Extra"],slots:[2,4,2],
  memorized:{standard:[[1],[2,null,2],[2]],school:[[null],[2],[3]]},
  review:["Подготовлено · old","keep"],equipment:[{name:"Charm",quantity:1,equipped:true}],
  itemSpells:[{item:1,tradition:"divine",name:"Light",rank:2,uses:0}]};
const magicPacks = new Map([
  ["pf2e.spells-srd",pack(["spell","Light",{traits:{value:["cantrip"]}}],
    ["spell","Bolt",{level:{value:1}}],["spell","Ray",{level:{value:2}}],
    ["spell","Focus",{traits:{value:["focus"]}}],["spell","Double"],["spell","Double"],["spell","Extra"])],
  ["pf2e.equipment-srd",pack(["equipment","Charm"])]
]);

function spellActor(fail=false) {
  return {items:[],system:{},async createEmbeddedDocuments(_, [source]) {
    const doc = {...source,id:"local"+this.items.length};
    this.items.push(doc);
    doc.update=async changes=>{
      if (fail) return null;
      for (const [field,row] of Object.entries(changes)) doc.system.slots[field.split(".")[2]].prepared=row;
      return doc;
    };
    return [doc];
  }};
}

const bard={source:"Bard",slots:[5,3,2],spent:[0,1,2],spells:[],ability:"cha",tradition:"occult"};
const oracle={source:"Oracle",slots:[0,1],spent:[0,0],spells:[3],ability:"cha",tradition:"divine"};
const spontaneousPacket={...preparedPacket,identity:{class:"Bard"},memorized:undefined,
  slots:bard.slots,spontaneous:[bard,oracle],review:["Спонтанные ячейки · old","keep"]};

test("spontaneous casting imports remaining uses separately from focus, innate and archetype spells",async()=>{
  const plan=await resolve(parse(spontaneousPacket),magicPacks);
  assert.ok(plan.slotSummary.includes("Bard · Ранг 2 · осталось 0 из 2"));
  assert.ok(plan.review.includes("keep") && !plan.review.includes("Спонтанные ячейки · old"));
  const {actor}=await create(plan,{create:async()=>spellActor()});
  const group=name=>actor.items.find(i=>i.name==="foxLab · "+name);
  const main=group("Spells"), extra=group("Oracle");
  assert.equal(main.system.prepared.value,"spontaneous");
  assert.equal(main.system.tradition.value,"occult");
  assert.equal(main.system.slots.slot0.value,5);
  assert.deepEqual(main.system.slots.slot1,{max:3,value:2,prepared:[]});
  assert.deepEqual(main.system.slots.slot2,{max:2,value:0,prepared:[]});
  assert.equal(extra.system.slots.slot1.value,1);
  assert.equal(actor.items.find(i=>i.name==="Ray").system.location.value,extra.id);
  assert.equal(actor.items.find(i=>i.name==="Bolt").system.location.value,main.id);
  assert.equal(actor.items.find(i=>i.name==="Focus").system.location.value,group("Focus").id);
  assert.equal(actor.items.filter(i=>i.name==="Light").length,2);
  const missing=await resolve(parse(spontaneousPacket),new Map());
  const empty=await create(missing,{create:async()=>spellActor()});
  assert.equal(empty.actor.items.find(i=>i.name==="foxLab · Spells").system.slots.slot1.value,2);
  const old=await resolve(parse({...spontaneousPacket,spontaneous:undefined}),magicPacks);
  const legacy=await create(old,{create:async()=>spellActor()});
  assert.equal(legacy.actor.items.find(i=>i.name==="foxLab · Spells").system.slots.slot1.value,3);
});

test("prepared and apparition spellcasting use separate entries",async()=>{
  const packet={...preparedPacket,identity:{class:"Animist"},slots:[1,1],
    memorized:{standard:[[1],[2]],expended:[{group:"standard",rank:1,slot:1}]},
    spontaneous:[{...oracle,source:"Apparition",ability:"wis",spent:[0,1]}]};
  const {actor}=await create(await resolve(parse(packet),magicPacks),{create:async()=>spellActor()});
  const groups=actor.items.filter(i=>i.type==="spellcastingEntry");
  assert.equal(groups.find(g=>g.name==="foxLab · Spells").system.slots.slot1.prepared[0].expended,true);
  const group=groups.find(g=>g.name==="foxLab · Apparition");
  assert.equal(group.system.slots.slot1.value,0);
  assert.deepEqual(actor.items.filter(i=>i.name==="Ray").map(i=>i.system.location.value),[group.id]);
});

test("spontaneous pools validate sources, maxima, ranks, uses and spell positions",()=>{
  for (const invalid of [null,[null],[bard,bard],...[{spent:[1,0,0]},{spent:[0,4,0]},{spent:[0,-1,0]},
    {spent:[0,1.5,0]},{spent:[0,0]},{source:"Apparition"},{source:"Wizard"},{ability:"str"},
    {tradition:"unknown"},{slots:[5,4,2]}].map(edit=>[{...bard,...edit}]),
    [{...oracle,spells:["uuid"]}],[{...oracle,spells:[1,1]}],[{...oracle,spells:[99]}]]) {
    assert.throws(()=>parse({...spontaneousPacket,spontaneous:invalid}));
  }
});

test("Focus Points apply after the spells, including zero, without overriding the PF2e maximum", async()=>{
  const packet=focusPoints=>({...preparedPacket,focusPoints,review:["Focus Points · 0 / 2","keep"]});
  for (const bad of [null,{},[],{max:0,value:0},{max:4,value:1},{max:2.5,value:2},
    ...[-1,3,"1",false,1.5].map(value=>({max:2,value}))]) assert.throws(()=>parse(packet(bad)));
  for (const value of [0,1,2]) {
    const plan=await resolve(parse(packet({max:2,value})),magicPacks);
    assert.ok(plan.review.includes("keep") && !plan.review.includes("Focus Points · 0 / 2"));
    const actor=spellActor();
    actor.system.resources={focus:{max:2,value:2}};
    const writes=[];
    actor.update=async patch=>{
      writes.push({patch,spells:actor.items.some(i=>i.name==="Focus")});
      return actor;
    };
    await create(plan,{create:async()=>actor});
    assert.deepEqual(writes,[{patch:{"system.resources.focus.value":value},spells:true}]);
  }
  const plan=await resolve(parse(packet({max:2,value:2})),new Map());
  const actor=spellActor();
  const createActor={create:async()=>actor};
  const missing=await create(plan,createActor);
  assert.ok(missing.review.some(s=>s.includes("максимум в PF2e 0")));
  actor.system.resources={focus:{max:1}};
  let last;
  actor.update=async fields=>{last=fields; return actor};
  const mismatch=await create(plan,createActor);
  assert.deepEqual(last,{"system.resources.focus.value":1});
  assert.ok(mismatch.review.some(s=>s.includes("максимум в PF2e 1")));
  actor.update=async()=>null;
  assert.ok((await create(plan,createActor)).review.some(s=>s.includes("Focus Points вручную")));
  const old=await resolve(parse(packet(undefined)),new Map());
  assert.equal(old.focusPoints,null);
  assert.ok(old.review.includes("Focus Points · 0 / 2"));
  assert.ok(!(await create(old,createActor)).review.some(s=>s.includes("Focus Points вручную")));
});

test("memorized slots preserve gaps, repeats, heightening, school and innate copies",async()=>{
  const plan=await resolve(parse(preparedPacket),magicPacks);
  assert.equal(plan.preparationSummary.length,6);
  assert.ok(!plan.review.includes("Подготовлено · old") && plan.review.includes("keep"));
  const {actor}=await create(plan,{create:async()=>spellActor()});
  const group=name=>actor.items.find(i=>i.name==="foxLab · "+name);
  const standard=group("Spells"), school=group("School");
  const spells=g=>actor.items.filter(i=>i.system.location?.value===g.id);
  const id=(g,name)=>spells(g).find(i=>i.name===name).id;
  const ready=id=>({id,expended:false});
  const bolt=id(standard,"Bolt");
  assert.equal(standard.system.slots.slot1.max,3);
  assert.deepEqual(standard.system.slots.slot1.prepared,[ready(bolt),ready(null),ready(bolt)]);
  assert.deepEqual(standard.system.slots.slot2.prepared,[ready(bolt)]);
  assert.deepEqual(standard.system.slots.slot0.prepared,[ready(id(standard,"Light"))]);
  assert.deepEqual(school.system.slots.slot1.prepared,[ready(id(school,"Bolt"))]);
  assert.notEqual(id(school,"Bolt"),bolt);
  assert.deepEqual(school.system.slots.slot2.prepared,[ready(id(school,"Ray"))]);
  assert.equal(spells(standard).length,3);
  assert.equal(spells(group("Focus"))[0].name,"Focus");
  assert.equal(actor.items.filter(i=>i.name==="Light").length,2);
  const {review}=await create(plan,{create:async()=>spellActor(true)});
  assert.ok(review.some(line=>line.includes("вручную · School")));
});

test("expended slots are independent across copies, ranks and groups",async()=>{
  const third={group:"standard",rank:1,slot:3};
  const packet=expended=>({...preparedPacket,review:["Потрачено · old","keep"],
    memorized:{...preparedPacket.memorized,expended}});
  const plan=await resolve(parse(packet([third,{group:"school",rank:2,slot:1}])),magicPacks);
  assert.deepEqual(plan.preparationSummary.filter(s=>s.endsWith("потрачено")),
    ["Spells · Ранг 1 · 3 · Bolt · потрачено","School · Ранг 2 · 1 · Ray · потрачено"]);
  assert.ok(!plan.review.includes("Потрачено · old") && plan.review.includes("keep"));
  const {actor}=await create(plan,{create:async()=>spellActor()});
  const spent=(name,rank)=>actor.items.find(i=>i.name==="foxLab · "+name)
    .system.slots["slot"+rank].prepared.map(s=>s.expended);
  assert.deepEqual(spent("Spells",1),[false,false,true]);
  assert.deepEqual(spent("Spells",2),[false]);
  assert.deepEqual(spent("School",1),[false]);
  assert.deepEqual(spent("School",2),[true]);
  for (const bad of [null,{},[null],[third,third],[{...third,group:"battleFont"}],
    [{...third,rank:0,slot:1}],[{...third,rank:3}],[{...third,slot:2}],
    ...[0,4,1.5,"1",false].map(slot=>[{...third,slot}])]) assert.throws(()=>parse(packet(bad)));
});

test("missing, ambiguous, focus, cantrip and over-rank matches leave only those slots empty",async()=>{
  const data=parse({...preparedPacket,slots:[1,6],memorized:{standard:[[2],[5,6,4,1,3,2]],
    expended:[{group:"standard",rank:1,slot:1}]}});
  const plan=await resolve(data,magicPacks);
  assert.equal(plan.review.filter(s=>s.startsWith("Ячейка останется пустой")).length,6);
  assert.equal(plan.preparationSummary.length,1);
  const {actor}=await create(plan,{create:async()=>spellActor()});
  const slots=actor.items.find(i=>i.name==="foxLab · Spells").system.slots;
  assert.deepEqual(slots.slot1.prepared.map(p=>p.id),[null,null,null,null,null,actor.items.find(i=>i.name==="Bolt").id]);
  assert.equal(slots.slot1.prepared[0].expended,false);
  const missing=await resolve(data,new Map());
  assert.equal(missing.preparationSummary.length,0);
  assert.equal(missing.review.filter(s=>s.startsWith("Ячейка останется пустой")).length,7);
});

test("font groups, empty preparations, old packets and invalid spell references",async()=>{
  for (const key of ["divineFont","battleFont"]) {
    const data=parse({...preparedPacket,identity:{class:"Cleric"},slots:[1,3],
      memorized:{standard:[[null],[null]],[key]:[[],[2,2]],expended:[{group:key,rank:1,slot:1}]}});
    const {actor}=await create(await resolve(data,magicPacks),{create:async()=>spellActor()});
    const font=actor.items.find(i=>i.name.endsWith(" Font"));
    assert.equal(font.system.tradition.value,"divine");
    assert.equal(font.system.ability.value,"wis");
    assert.equal(font.system.slots.slot1.prepared.length,2);
    assert.deepEqual(font.system.slots.slot1.prepared.map(p=>p.expended),[true,false]);
    assert.equal(font.system.slots.slot1.prepared[0].id,font.system.slots.slot1.prepared[1].id);
  }
  const old=await resolve(parse({...preparedPacket,memorized:undefined}),magicPacks);
  assert.equal(old.memorized,null);
  assert.ok(old.review.includes("Подготовлено · old"));
  for (const bad of [0,-1,1.5,8,"1",{id:"foreign"},undefined]) {
    assert.throws(()=>parse({...preparedPacket,slots:[1],memorized:{standard:[[bad]]}}));
  }
  for (const bad of [{slots:[1,3,2]}, {identity:{class:"Bard"}}, {memorized:{standard:[[1,1]]},slots:[2]},
    {memorized:{...preparedPacket.memorized,tradition:"bad"}}, {memorized:{standard:[Array(21).fill(null)]},slots:[21]}])
    assert.throws(()=>parse({...preparedPacket,...bad}));
});

test("innate spells retain their item, tradition and daily uses even when a spell is also known",async()=>{
  const packs=new Map([
    ["pf2e.spells-srd",pack(["spell","Light",{traits:{value:["cantrip"]}}],["spell","Darkness",{level:{value:2}}])],
    ["pf2e.equipment-srd",pack(["equipment","Charm",{traits:{value:["invested"]}}])]
  ]);
  const packet={...raw,identity:{},feats:[],skills:{},copper:0,spells:["Light"],
    equipment:[{name:"Charm",quantity:1,equipped:true,invested:true}],itemSpells:[
      {name:"Light",item:1,rank:2,uses:0,tradition:"divine"},
      {name:"Darkness",item:1,rank:3,uses:2,tradition:"occult"}]};
  const plan=await resolve(parse(packet),packs);
  const actor={items:[],system:{},async createEmbeddedDocuments(_,ss){
    return ss.map(s=>{const doc={...s,id:String(this.items.length),sourceId:s._stats?.compendiumSource};
      this.items.push(doc);return doc});
  }};
  await create(plan,{create:async()=>actor});
  const spells=actor.items.filter(i=>i.type==="spell");
  assert.equal(spells.length,3);
  const groups=spells.map(s=>actor.items[s.system.location.value].system);
  assert.deepEqual(groups.map(g=>g.prepared.value),["prepared","innate","innate"]);
  assert.equal(groups[1].tradition.value,"divine");
  assert.equal(groups[2].ability.value,"cha");
  assert.deepEqual(spells[2].system.location.uses,{max:2,value:2});
  assert.equal(spells[2].system.location.heightenedLevel,3);
  for (const bad of [{item:0},{tradition:"other"},{rank:99},{uses:-1}]) {
    assert.throws(()=>parse({...packet,itemSpells:[{...packet.itemSpells[0],...bad}]}));
  }
  packs.delete("pf2e.equipment-srd");
  assert.ok(!(await resolve(parse(packet),packs)).matched.some(e=>e.innate));
});

test("daily innate uses are independent per grant, including empty and shared spells",async()=>{
  const packs=new Map([
    ["pf2e.spells-srd",pack(["spell","Darkness",{level:{value:2}}])],
    ["pf2e.feats-srd",pack(["feat","Shadow Gift",{}])],
    ["pf2e.equipment-srd",pack(["equipment","Charm",{}])]
  ]);
  const grant={tradition:"occult",rank:2,uses:2};
  const packet={...raw,identity:{},feats:["Shadow Gift"],skills:{},copper:0,spells:["Darkness"],
    equipment:[1,2].map(()=>({name:"Charm",quantity:1,equipped:true})),
    itemSpells:[1,2].map(item=>({...grant,item,name:"Darkness",remaining:item-1})),
    featSpells:[{...grant,feat:1,spell:1,remaining:0}]};
  const plan=await resolve(parse(packet),packs);
  const actor={items:[],system:{},async createEmbeddedDocuments(_,ss){
    return ss.map(s=>{const doc={...s,id:String(this.items.length)};
      this.items.push(doc);return doc});
  }};
  await create(plan,{create:async()=>actor});
  const spells=actor.items.filter(i=>i.type==="spell").map(i=>i.system.location);
  assert.deepEqual(spells.map(s=>s.uses),[0,1,0].map(value=>({value,max:2})));
  assert.equal(new Set(spells.map(s=>s.value)).size,3);
  packet.featSpells[0].shared=true;
  assert.equal((await resolve(parse(packet),packs)).matched.filter(e=>e.kind==="spell").length,4);
  for (const bad of [{remaining:-1},{remaining:3},{remaining:"0"},{remaining:null},{remaining:0.5},{uses:0}])
    assert.throws(()=>parse({...packet,itemSpells:[{...packet.itemSpells[0],...bad}]}));
  for (const bad of [{feat:0},{spell:2},{shared:1},{remaining:3}])
    assert.throws(()=>parse({...packet,featSpells:[{...packet.featSpells[0],...bad}]}));
  packs.delete("pf2e.feats-srd");
  assert.ok(!(await resolve(parse(packet),packs)).matched.some(e=>e.innate?.feat));
});

test("old files use the first available compatible slot and keep the system's prompts",async()=>{
  const plan = await resolve(parse({...raw,identity:{ancestry:"Awakened Animal"},
    feats:["Quick Jump","Scurry! (Awakened Animal)"],spells:[],skills:{},equipment:[],copper:0}),fullPacks());
  const actor = {
    items:[],system:{},feats:new Map([["skill",{slots:{
      "skill-2":{id:"skill-2",level:2,feat:{}}, "skill-4":{id:"skill-4",level:4}
    }}]]),
    async createEmbeddedDocuments(kind,items) {this.items.push(...items);return items;}
  };
  await create(plan,{create:async()=>actor});
  assert.equal(actor.items[0].system.rules[0].selection,undefined);
  assert.equal(actor.items[1].system.location,"skill-4");
  assert.equal(actor.items[2].name,"Scurry!");
});

import {prepareActorGear,registerGear,draw} from "../gear.mjs";

test("gear control uses the sheet header style and appears once before Close",t=>{
  const {game,document}=globalThis;
  t.after(()=>Object.assign(globalThis,{game,document}));
  globalThis.game={user:{}};
  globalThis.document={createElement:tag=>({
    tagName:tag.toUpperCase(),children:[],append(...args){this.children.push(...args);},
    setAttribute(k,v){this[k]=v;},addEventListener(k,fn){this[k]=fn;}
  })};
  const hooks={};
  registerGear({once(){},on:(name,fn)=>{hooks[name]=fn;}});
  const actor={type:"character",items:[{flags:{[ID]:{gear:{kind:"shield"}}}}],canUserModify:()=>true};
  for (const tagName of ["A","BUTTON"]) {
    const controls=[];
    const close={tagName,before:button=>controls.splice(controls.indexOf(close),0,button)};
    controls.push(close);
    const header={querySelector:s=>s===".foxlab-gear-open"?controls.find(c=>c.className?.includes("foxlab-gear-open")):close};
    const app={actor,element:{querySelector:()=>header}};
    hooks.renderActorSheet(app);
    hooks.renderCharacterSheetPF2e(app);
    const [button]=controls;
    assert.deepEqual(controls,[button,close]);
    assert.equal(button.tagName,tagName);
    assert.equal(typeof button.click,"function");
    if (tagName==="A") {
      assert.equal(button.className,"header-button control foxlab-gear-open");
      assert.equal(button.children[0].className,"fa-solid fa-backpack");
      assert.equal(button.children[1],"Снаряжение foxLab");
      assert.equal(button.tabIndex,0);
    } else {
      assert.match(button.className,/header-control icon/);
      assert.equal(button["aria-label"],"Снаряжение foxLab");
    }
  }
});

const gearItem=(name,gear={})=>({name,quantity:1,equipped:true,gear});
const runeSet=(potency,striking,...property)=>({potency,striking,property});
const gearPacket=equipment=>({...raw,identity:{},feats:[],spells:[],skills:{},languages:[],copper:0,equipment});
const weapon=(type="slashing")=>({group:"sword",traits:{value:[]},usage:{value:"held-in-one-hand"},
  damage:{damageType:type,dice:1,die:"d6"},runes:runeSet(0,0)});
const gearPacks=()=>new Map([["pf2e.equipment-srd",pack(
  ["weapon","Blade",weapon()],["weapon","Knife",{...weapon("piercing"),traits:{value:["thrown-10"]}}],
  ["shield","Shield",{runes:{reinforcing:0},traits:{value:[]},hardness:5}],
  ["weapon","Shield Boss",{...weapon("bludgeoning"),traits:{value:["attached-to-shield"]}}],
  ["weapon","Mindlance",{...weapon("mental"),runes:runeSet(1,1)}],
  ["weapon","Reinforced Stock",weapon("bludgeoning")],
  ["weapon","Handwraps of Mighty Blows",{...weapon("bludgeoning"),usage:{value:"worngloves"},runes:{property:{0:""}}}],
  ["equipment","Doubling Rings (Greater)"],["equipment","Blazons of Shared Power"],
  ["equipment","Thrower's Bandolier"],["equipment","Jolt Coil",{usage:{value:"affixed-to-a-weapon"},traits:{value:["spellheart"]}}],
  ["equipment","Shield Augmentation",{rules:[{key:"ChoiceSet",flag:"traitOne"},{key:"ChoiceSet",flag:"traitTwo"}]}],
  ["equipment","Throwing Shield"],["equipment","Weapon Harness"],["armor","Armor",{}],
  ["weapon","Test Combo",{...weapon(),meleeUsage:{group:"club"}}],
  ["consumable","Runestone"],["equipment","Flaming",{usage:{value:"etched-onto-a-weapon"}}]
)]]);
const resolveGear=equipment=>resolve(parse(gearPacket(equipment)),gearPacks());
const meta=item=>item.flags[ID].gear;

function actorGear(plan) {
  function prepare(s) {
    const item={...structuredClone(s),id:s._id,isHeld:s.system.equipped?.carryType==="held",isEquipped:true,
      isInvested:s.system.equipped?.invested,subitems:(s.system.subitems??[]).map(prepare)};
    if (item.system.damage) item.system.damage.dice=1+(item.system.runes.striking??0);
    return item;
  }
  const items=plan.matched.filter(e=>!e.nested).map(e=>prepare(e.source));
  const actor={type:"character",items,synthetics:{strikeAdjustments:[],strikes:{}}};
  prepareActorGear(actor);
  return {items,adjust:actor.synthetics.strikeAdjustments[0].adjustWeapon};
}

test("untrusted gear positions, cycles, stacks, injected rules and impossible grades",async()=>{
  for (const gear of [{attachedTo:0},{attachedTo:1},{linked:[2,2]},{pair:[1,2]},
      {pair:[2,2]},{linked:["Actor.foo"]},{reinforcing:7},{weaponRunes:runeSet(4,0)},
      {augmentation:["Backswing","Disarm"]},{unarmed:[{name:"@UUID[b]",die:"d6",damage:"P"}]}]) {
    assert.throws(()=>parse(gearPacket([gearItem("Blade",gear),gearItem("Blade")])));
  }
  assert.throws(()=>parse(gearPacket([gearItem("Blade",{attachedTo:2}),gearItem("Blade",{attachedTo:1})])));
  assert.throws(()=>parse(gearPacket([gearItem("Blade",{linked:[2]}),{name:"Blade",quantity:2}])));
  const plan=await resolveGear([gearItem("Blade",{weaponRunes:runeSet(1,1,"Injected"),uuid:"bad",rules:["bad"],form:"bad"})]);
  assert.equal(JSON.stringify(plan.matched).includes("bad"),false);
  assert.deepEqual(plan.matched[0].source.system.runes,runeSet(1,1));
  assert.ok(plan.review.some(line=>line.includes("Injected")));
});

test("same-name pair follows fresh document IDs, never replaces purchased runes, suppresses when thrown",async()=>{
  const plan=await resolveGear([
    {...gearItem("Doubling Rings (Greater)",{pair:[3,2],shareProperties:true}),invested:true},
    gearItem("Blade",{weaponRunes:runeSet(1,0,"Frost")}),
    gearItem("Blade",{weaponRunes:runeSet(2,1,"Shifting","Flaming (Greater)")})]);
  const {items:[rings,second,first],adjust}=actorGear(plan);
  assert.deepEqual(meta(rings).pair,[first.id,second.id]);
  assert.notEqual(first.id,second.id);
  adjust(second);
  assert.deepEqual(second.system.runes,runeSet(2,1,"shifting","greaterFlaming"));
  assert.equal(second.system.damage.dice,2);
  assert.deepEqual(plan.matched[1].source.system.runes,runeSet(1,0,"frost"));
  const thrown=actorGear(plan);
  thrown.items[1].isRanged=true;
  thrown.adjust(thrown.items[1]);
  assert.deepEqual(thrown.items[1].system.runes,runeSet(1,0,"frost"));
  plan.matched[0].source.system.equipped.invested=false;
  const off=actorGear(plan);
  off.adjust(off.items[1]);
  assert.equal(off.items[1].system.runes.potency,1);
});

test("one native attachment tree, no duplicate top-level purchases, material and shield reinforcing",async()=>{
  const plan=await resolveGear([
    gearItem("Jolt Coil",{attachedTo:2}),gearItem("Shield Boss",{attachedTo:3,weaponRunes:runeSet(1,1,"Shock")}),
    gearItem("Shield",{reinforcing:4}),gearItem("Blade",{material:{type:"Cold Iron",grade:"standard"}})]);
  const actor={items:[],system:{},async createEmbeddedDocuments(_,docs,options) {
    assert.ok(options.keepId);
    this.items.push(...docs);
    return docs.map(s=>({...s,id:s._id}));
  }};
  await create(plan,{create:async()=>actor});
  assert.equal(actor.items.length,2);
  const [shield,blade]=actor.items;
  assert.equal(shield.system.runes.reinforcing,4);
  const [boss]=shield.system.subitems;
  assert.equal(boss.system.subitems[0].name,"Jolt Coil");
  assert.deepEqual(boss.system.runes,runeSet(1,1,"shock"));
  assert.ok(boss.system.rules.some(r=>r.key==="DamageDice"&&r.selector===boss._id+"-damage"));
  assert.deepEqual(blade.system.material,{type:"cold-iron",grade:"standard"});
  const missing=await resolveGear([gearItem("Shield Boss",{attachedTo:2}),gearItem("Unknown"),gearItem("Shield")]);
  assert.equal(missing.matched[0].nested,undefined);
  assert.ok(missing.review.some(s=>s.includes("связь")));
});

test("shield choices, stock, unarmed filtering, native combination and dormant stored rune",async()=>{
  const plan=await resolveGear([gearItem("Shield"),
    gearItem("Shield Augmentation",{attachedTo:1,augmentation:["Disarm","Thrown 10 feet"],weaponRunes:runeSet(1,1,"Returning")}),
    gearItem("Mindlance",{weaponRunes:runeSet(2,2)}),
    {...gearItem("Handwraps of Mighty Blows (+2 striking)",{weaponRunes:runeSet(2,1,"Keen"),
      unarmed:[{name:"Claws",die:"d6",damage:"S",agile:true}]}),invested:true},
    gearItem("Test Combo (Melee)",{combination:"Melee"}),
    gearItem("Runestone",{stored:{kind:"weapon",name:"Flaming",uuid:"unsafe"}})]);
  const {items:[shield,mind,wraps,combo,stone],adjust}=actorGear(plan);
  assert.equal(shield.subitems[0].flags.pf2e.rulesSelections.traitTwo,"thrown");
  const bash={id:shield.id,type:"weapon",system:weapon("bludgeoning")};
  adjust(bash);
  assert.equal(bash.system.damage.dice,2);
  assert.ok(bash.system.traits.value.includes("thrown-10"));
  adjust(mind.subitems[0]);
  assert.deepEqual(mind.subitems[0].system.runes,runeSet(2,2));
  assert.equal(wraps.system.equipped.carryType,"worn");
  assert.ok(wraps.system.rules.some(r=>r.key==="Strike"&&r.label==="Claws"));
  for (const type of ["slashing","bludgeoning"]) {
    const fist={type:"weapon",system:{...weapon(type),category:"unarmed",runes:wraps.system.runes}};
    adjust(fist);
    assert.deepEqual(fist.system.runes.property,type==="slashing"?["keen"]:[]);
  }
  assert.equal(meta(combo).combination,"Melee");
  assert.equal(stone.system.runes,undefined);
  assert.equal(meta(stone).stored.compendium,"Compendium.Flaming");
});

test("a single drawn recipient and registration with PF2e",async t=>{
  const plan=await resolveGear([{...gearItem("Thrower's Bandolier",{linked:[2,3],weaponRunes:runeSet(1,1,"Returning")}),invested:true},
    gearItem("Knife"),{...gearItem("Knife"),equipped:false}]);
  const {items:[rack,knife,other],adjust}=actorGear(plan);
  adjust(knife);adjust(other);
  assert.deepEqual(knife.system.runes,runeSet(1,1,"returning"));
  assert.deepEqual(other.system.runes,runeSet(0,0));
  const before=globalThis.game;
  t.after(()=>{globalThis.game=before;});
  globalThis.game={system:{id:"pf2e"},pf2e:{RuleElement:class {},RuleElements:{custom:{}}}};
  registerGear({once:(k,fn)=>fn(),on:()=>{}});
  assert.equal(typeof game.pf2e.RuleElements.custom.FoxLabGear,"function");
  let saved;
  const actor={type:"character",items:new Map([[other.id,other],[knife.id,knife]]),canUserModify:()=>true,
    updateEmbeddedDocuments:async(_,changes)=>{saved=changes;}};
  await draw(actor,rack,other.id);
  assert.deepEqual(saved.map(s=>s._id),[rack.id,knife.id,other.id]);
  actor.canUserModify=()=>false;
  await assert.rejects(draw(actor,rack,knife.id));
});

test("stowed stacks follow the correct bag even across missing purchases and forward references",async()=>{
  const packs=new Map([["pf2e.equipment-srd",pack(["backpack","Bag",{stowing:true}],["consumable","Tonic"])]]);
  const bag={name:"Bag",quantity:1};
  const stack={name:"Tonic",quantity:5,stowedIn:4};
  const data=gearPacket([stack,bag,{name:"Missing",quantity:1},{...bag,stowedIn:2}]);
  const plan=await resolve(parse(data),packs);
  const actor={items:[],system:{},async createEmbeddedDocuments(_,[source]){
    const item={...source,id:"item"+this.items.length};
    this.items.push(item);
    return [item];
  }};
  await create(plan,{create:async()=>actor});
  const [outer,inner,tonic]=actor.items;
  assert.equal(outer.system.containerId,undefined);
  assert.equal(inner.system.containerId,outer.id);
  assert.equal(tonic.system.containerId,inner.id);
  assert.equal(tonic.system.quantity,5);
  assert.equal(tonic.system.equipped.carryType,"stowed");
  for (const bad of [0,1,5,"2"]) assert.throws(()=>parse({...data,equipment:[{...stack,stowedIn:bad},bag]}));
  for (const target of [{...bag,quantity:2},{...bag,stowedIn:1}]) {
    assert.throws(()=>parse(gearPacket([{...bag,stowedIn:2},target])));
  }
  for (const target of ["Missing","Tonic"]) {
    const invalid=await resolve(parse(gearPacket([{...stack,stowedIn:2},{name:target,quantity:1}])),packs);
    const result=await create(invalid,{create:async()=>actor});
    assert.ok(result.review.some(s=>s.includes("сумку #2")));
    assert.equal(actor.items.at(-1).system.containerId,null);
  }
});
