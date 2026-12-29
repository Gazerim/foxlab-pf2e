import test from "node:test";
import assert from "node:assert/strict";
import {ID, parse, resolve} from "../import.mjs";
import {previewRoster, importActors} from "../followers.mjs";

const base = {
  format:"foxlab-pf2e/1", id:"01234567-89ab-cdef-0123-456789abcdef", name:"Captain", revision:3, level:8,
  identity:{}, feats:[], spells:[], equipment:[], review:[], attributes:{str:1,dex:2,con:3,int:0,wis:1,cha:4}
};
const npc = {
  name:"Ash", slot:1, type:"Adept", tier:"Veteran", size:"Small", ancestry:"Gnome", vision:"Low-light vision",
  hp:68, ac:25, attributes:[0,3,2,4,3,0], speed:25, perception:15, saves:{Fortitude:12, Reflex:15, Will:15},
  skills:{"Sailing Lore":16, Religion:15}, languages:["Common","Other"], traits:["Gnome","Humanoid"],
  abilities:["Deflection"], damage:["Cold","Acid","Force"],
  strikes:[{name:"Dagger",attack:16,damage:"2d4+3"},{name:"Energy blast",attack:17,damage:"2d6+2"}]
};
const second = {...npc,slot:2};
const plan = (...followers)=>resolve(parse({...base,followers}),new Map());
const target = actor=>({actor,snapshot:JSON.stringify(actor.toObject())});

const animal = {slot:1,type:"Test Beast",tier:"Mature",size:"Huge",attributes:[3,2,2,-4,2,0],
  hp:72,ac:22,saves:npc.saves,skills:{Athletics:15},perception:14,traits:["Animal","Minion"],
  speed:25,speeds:{fly:40},senses:"low-light vision, scent (imprecise, 30 feet)",
  strikes:[{name:"claw",damage:"2d6+3",damageType:"slashing",attack:13,traits:["agile"]}],
  actions:[{name:"Support",cost:1,description:"Synthetic benefit",rules:[{}]}]};
const animalPlan = (...animals)=>resolve(parse({...base,animals,followers:[npc]}),new Map());

test("eidolon is separate from construct, never a minion and updates only on the chosen master",async ()=>{
  const {world,run} = setup();
  const hit = {...animal.strikes[0],traits:["deadly-d8","finesse"],fire:true,damage:"4d6+10"};
  const eidolon = {...animal,type:"Test Eidolon",traits:["Minion"],languages:["Common"],name:"Ash",
    strikes:[hit,animal.strikes[0]],resistances:[{type:"fire",value:5}],actions:[{name:"Test",cost:"reaction",description:"Test"}]};
  const construct = {...animal,type:"Construct Companion",name:"Ash",tier:"Prototype",size:"Medium"};
  const data = async patch=>resolve(parse({...base,construct,eidolon:{...eidolon,...patch}}),new Map());
  const p = await data({});
  const {actor} = await run(p,null,{eidolon:{portrait:"a.jpg",token:"t.png"}});
  const first = world.actors.get("3");
  assert.equal(first.getFlag(ID,"eidolonMaster"),actor.id);
  assert.equal(first.getFlag(ID,"constructMaster"),undefined);
  assert.deepEqual(first.system.traits.value,["eidolon"]);
  assert.equal(first.items[0].system.damageRolls.fire.damage,"1");
  assert.equal(first.items[2].system.actionType.value,"reaction");
  assert.equal(first.system.attributes.resistances[0].value,5);
  first.data.items.push({name:"local"});
  await run(p);
  world.user.create=false;
  await run(await data({hp:95,name:"New"}),target(actor));
  await run(await plan(),target(actor));
  assert.equal(first.items.length,4);
  assert.equal(first.items[0].name,"local");
  assert.equal(first.system.attributes.hp.max,95);
  assert.equal(first.name,"New");
  assert.equal(first.data.img,"a.jpg");
  assert.equal(first.data.prototypeToken.texture.src,"t.png");
  assert.equal(world.actors.size,6);
  assert.equal(world.actors.get("2").name,"Ash");
  first.writable=false;
  await assert.rejects(run(p,target(actor)),/Нет права/);
  first.writable=true;
  const before=first.toObject();
  first.failItems=true;
  await assert.rejects(run(p,target(actor)),/items/);
  assert.deepEqual(first.toObject(),before);
  world.actors.get("6").data.flags[ID].eidolonMaster=actor.id;
  assert.throws(()=>previewRoster(p,target(actor),world),/Несколько NPC/);
});

test("construct is linked by master, refreshes its own items and ignores old packets", async ()=>{
  const {world,run} = setup();
  const construct = {...animal,slot:99,type:"Construct Companion",tier:"Advanced",size:"Medium",
    tremorsense:true,coating:true,strikes:[{...animal.strikes[0],range:30,traits:["propulsive"],boost:"cold",persistent:true}]};
  const data = async patch=>resolve(parse({...base,construct:{...construct,...patch}}),new Map());
  const p = await data({name:"Ash"});
  const {actor} = await run(p,null,{construct:{portrait:"a.jpg",token:"t.png"}});
  const first = world.actors.get("2");
  assert.equal(first.getFlag(ID,"constructMaster"),actor.id);
  assert.equal(first.getFlag(ID,"animalMaster"),undefined);
  assert.equal(first.items[0].system.range.increment,30);
  assert.equal(first.items[0].system.damageRolls.persistent.category,"persistent");
  assert.equal(first.system.attributes.resistances[0].value,5);
  assert.equal(first.system.perception.senses[0].type,"tremorsense");
  first.data.items.push({name:"local"});
  await run(p);
  world.user.create=false;
  await run(await data({hp:90}),target(actor));
  await run(await plan(),target(actor));
  assert.equal(first.items.length,3);
  assert.equal(first.items[0].name,"local");
  assert.equal(first.system.attributes.hp.max,90);
  assert.equal(first.name,"Ash");
  assert.equal(first.data.img,"a.jpg");
  assert.equal(first.data.prototypeToken.texture.src,"t.png");
  assert.equal(world.actors.size,4);
  const copy = world.actors.get("4");
  assert.equal(copy.system.attributes.hp.max,72);
  first.writable=false;
  await assert.rejects(run(p,target(actor)),/Нет права/);
  first.writable=true;
  const before=first.toObject();
  first.failItems=true;
  await assert.rejects(run(p,target(actor)),/items/);
  assert.deepEqual(first.toObject(),before);
  copy.data.flags[ID].constructMaster=actor.id;
  assert.throws(()=>previewRoster(p,target(actor),world),/Несколько NPC/);
});

test("animal slots are independent from names, other actors, copies and local items", async ()=>{
  const {world,run} = setup();
  const data = await animalPlan({...animal,name:"Ash"},{...animal,slot:2,name:"Ash"});
  const {actor} = await run(data,null,{animals:{1:{portrait:"a.jpg",token:"t.png"}}});
  const first = world.actors.get("3"), second = world.actors.get("4");
  assert.equal(first.getFlag(ID,"animalMaster"),actor.id);
  assert.equal(first.getFlag(ID,"captain"),undefined);
  assert.equal(first.data.img,"a.jpg");
  assert.equal(first.data.prototypeToken.texture.src,"t.png");
  assert.equal(first.system.traits.size.value,"huge");
  assert.equal(first.system.attributes.speed.otherSpeeds[0].value,40);
  assert.equal(first.system.perception.senses[1].range,30);
  assert.equal(first.items[0].system.damageRolls.base.damage,"2d6+3");
  assert.equal(first.items[1].system.actionType.value,"action");
  assert.deepEqual(first.items[1].system.rules,[]);
  first.data.items.push({name:"local"});
  first.data.effects.push({name:"effect"});
  await run(data);
  world.user.create=false;
  for(let i=0;i<2;i++) await run(await animalPlan({...animal,hp:80}),target(actor));
  assert.equal(first.items.length,3);
  assert.equal(first.items[0].name,"local");
  assert.equal(first.effects.size,1);
  assert.equal(first.name,"Ash");
  assert.equal(first.system.attributes.hp.max,80);
  assert.equal(first.data.prototypeToken.texture.src,"t.png");
  assert.equal(second.system.attributes.hp.max,72);
  assert.equal(world.actors.size,8);
  assert.equal(world.actors.get("7").system.attributes.hp.max,72);
  first.writable=false;
  await assert.rejects(run(data,target(actor)),/Нет права/);
  first.writable=true;
  const before=first.toObject();
  second.failItems=true;
  await assert.rejects(run(data,target(actor)),/items/);
  assert.deepEqual(first.toObject(),before);
  second.data.flags[ID].slot=1;
  assert.throws(()=>previewRoster(data,target(actor),world),/Несколько NPC/);
});

function sandbox() {
  const world = {system:{id:"pf2e"},actors:new Map(),user:{create:true}};
  let id = 0;
  class Actor {
    constructor(data) {
      this.data = structuredClone({folder:"crew",ownership:{player:3},items:[],effects:[],...data});
      this.writable = true;
    }
    get type() { return this.data.type; }
    get name() { return this.data.name; }
    get system() { return this.data.system; }
    get items() { return Object.assign([...this.data.items],{size:this.data.items.length}); }
    get effects() { return {size:this.data.effects.length}; }
    getFlag(key,field) { return this.data.flags?.[key]?.[field]; }
    toObject() { return structuredClone(this.data); }
    canUserModify() { return this.writable; }
    static canUserCreate(user) { return user.create; }
    static async create(data) {
      if (!world.user.create || world.fail===data.name) throw Error("cancel");
      const actor = new Actor(data);
      actor.id = String(++id);
      world.actors.set(actor.id,actor);
      return actor;
    }
    async delete() { return world.actors.delete(this.id); }
    async update(changes) {
      if (!this.writable || (this.fail && this.fail===changes.name)) throw Error("cancel");
      Object.assign(this.data,structuredClone(changes));
      return this;
    }
    async createEmbeddedDocuments(kind, items) {
      if (this.failItems) throw Error("items");
      this.data.items.push(...structuredClone(items));
      return items;
    }
  }
  return {world,Actor};
}

function setup() {
  const {world,Actor} = sandbox();
  const run = (p,t=null,art={},rows=previewRoster(p,t,world))=>
    importActors(p,rows,t,world,Actor,art,{languages:{common:"Common"},creatureTraits:{gnome:"Gnome"}});
  return {world,run};
}

const petPlan = (...names)=>resolve(parse({...base,followers:[npc],
  familiar:{type:"Test",ability:"int",abilities:names.map(name=>({name}))}}),new Map());

test("native familiar belongs to the selected master, including copies and repeated imports", async () => {
  const {world,run} = setup();
  const {actor} = await run(await petPlan("First","Second"));
  const pet = world.actors.get("3");
  assert.equal(pet.type,"familiar");
  assert.deepEqual(pet.system.master,{id:actor.id,ability:"int"});
  assert.equal(pet.system.details.creature.value,"Test");
  assert.equal(pet.data.folder,actor.data.folder);
  assert.deepEqual(pet.data.ownership,actor.data.ownership);
  assert.equal(pet.data.prototypeToken.actorLink,true);
  assert.deepEqual(pet.items.map(i=>i.name),["First","Second"]);
  const copy = await run(await petPlan("New"));
  assert.equal(world.actors.get("6").system.master.id,copy.actor.id);
  pet.data.name = "Personal";
  pet.data.img = "custom.png";
  pet.data.effects.push({name:"local"});
  pet.data.items.push({type:"action",name:"Manual"});
  pet.data.items.push({type:"action",name:"Old",_stats:{compendiumSource:"Compendium.pf2e.familiar-abilities.Item.old"}});
  world.user.create = false;
  for (let i=0;i<2;i++) await run(await petPlan("Other"),target(actor));
  assert.equal(world.actors.size,6);
  assert.equal(pet.name,"Personal");
  assert.equal(pet.data.img,"custom.png");
  assert.equal(pet.effects.size,1);
  assert.deepEqual(pet.items.map(i=>i.name),["Manual","Other"]);
  await run(await plan(),target(actor));
  assert.equal(world.actors.get(pet.id),pet);
  assert.equal(world.actors.get("6").items[0].name,"New");
});

test("familiar name and uploaded images are isolated, optional and reversible", async () => {
  const {world,run} = setup();
  const make = name=>resolve(parse({...base,followers:[npc],familiar:{
    type:"Example",name,abilities:[{name:"Flier"}],art:{portrait:"/9j/AAAA",token:"iVBORw0KGgo="}
  }}),new Map());
  const {actor} = await run(await make("Ember"),null,{portrait:"hero.jpg",followers:{1:{token:"npc.png"}},
    familiar:{portrait:"ember.jpg",token:"ember.png"}});
  const pet = world.actors.get("3"), token=()=>pet.data.prototypeToken;
  assert.equal(actor.data.img,"hero.jpg");
  assert.equal(world.actors.get("2").data.prototypeToken.texture.src,"npc.png");
  assert.equal(pet.name,"Ember");
  assert.equal(pet.data.img,"ember.jpg");
  assert.equal(token().name,"Ember");
  assert.equal(token().texture.src,"ember.png");
  token().texture.scaleX=1.2;
  token().ring={enabled:true,custom:true};
  await run(await make("Spark"),target(actor),{familiar:{portrait:"spark.jpg"}});
  assert.equal(pet.name,"Spark");
  assert.equal(token().name,"Spark");
  assert.equal(pet.data.img,"spark.jpg");
  assert.equal(token().texture.src,"ember.png");
  assert.equal(token().ring.enabled,true);
  token().name="Local";
  await run(await make(undefined),target(actor),{familiar:{token:"spark.png"}});
  assert.equal(pet.name,"Spark");
  assert.equal(token().name,"Local");
  assert.deepEqual(token().texture,{scaleX:1.2,src:"spark.png"});
  assert.deepEqual(token().ring,{enabled:false,custom:true});
  assert.equal(pet.data.img,"spark.jpg");
  const before=target(pet).snapshot;
  await run(await make(undefined),target(actor));
  assert.equal(target(pet).snapshot,before);
  pet.failItems=true;
  await assert.rejects(run(await make("Wrong"),target(actor),{familiar:{portrait:"bad.jpg",token:"bad.png"}}),/items/);
  assert.equal(target(pet).snapshot,before);
});

test("ambiguous or stale native familiar, permission changes and rollback", async () => {
  const {world,run} = setup();
  const {actor} = await run(await plan(npc));
  const p = await petPlan("Changed"), t=target(actor);
  world.user.create = false;
  await assert.rejects(run(p,t),/создать/);
  world.user.create = true;
  const pet = await actor.constructor.create({type:"familiar",name:"Existing",system:{master:{id:actor.id}}});
  const before = target(pet).snapshot;
  const rows = previewRoster(p,t,world);
  pet.writable = false;
  await assert.rejects(run(p,t,{},rows),/изменить/);
  pet.writable = true;
  pet.system.master.id="other";
  await assert.rejects(run(p,t,{},rows),/изменился/);
  pet.system.master.id=actor.id;
  pet.failItems=true;
  await assert.rejects(run(p,t),/items/);
  assert.equal(target(pet).snapshot,before);
  assert.equal(target(actor).snapshot,t.snapshot);
  pet.failItems=false;
  p.name=actor.fail="Blocked";
  await assert.rejects(run(p,t),/cancel/);
  assert.equal(target(pet).snapshot,before);
  await actor.constructor.create(pet.toObject());
  assert.throws(()=>previewRoster(p,t,world),/несколько/);
  const fresh = setup();
  fresh.world.fail=p.familiar.name;
  await assert.rejects(fresh.run(p),/cancel/);
  assert.equal(fresh.world.actors.size,0);
});

test("old packets, unsafe NPC input and slot collisions", async () => {
  assert.deepEqual(parse(base).followers,[]);
  for (const bad of [{slot:0},{slot:5},{hp:99999},{art:{token:"https://example.invalid"}},
                     {skills:{"bad.input":23}},{damage:["arbitrary"]},{strikes:[{...npc.strikes[0],damage:"@actor"}]}]) {
    assert.throws(()=>parse({...base,followers:[{...npc,...bad}]}));
  }
  assert.throws(()=>parse({...base,followers:[npc,npc]}));
  assert.throws(()=>parse({...base,followers:[{...npc,active:true},{...second,active:true}]}));
  const {world,run} = setup();
  await run(await plan({...npc,flags:{bad:true},items:[{type:"script"}],abilities:["<p>@UUID[bad]</p>"]}));
  const row = world.actors.get("2").data;
  assert.equal(row.flags.bad,undefined);
  assert.ok(!row.items.some(i=>i.type==="script"));
  assert.ok(!row.system.details.publicNotes.includes("@UUID"));
});

test("copies get independent rosters even with identical names and roles", async () => {
  const {world,run} = setup();
  const art = {followers:{1:{portrait:"a.jpg",token:"t.png"},2:{portrait:"b.jpg"}}};
  const {actor} = await run(await plan({...npc,active:true},second),null,art);
  await run(await plan(npc,second));
  assert.equal(world.actors.size,6);
  const a = world.actors.get("2"), b = world.actors.get("3");
  assert.equal(a.type,"npc");
  assert.equal(a.data.img,"a.jpg");
  assert.equal(b.data.img,"b.jpg");
  assert.equal(a.getFlag(ID,"captain"),actor.id);
  assert.equal(a.getFlag(ID,"active"),true);
  assert.equal(a.system.details.languages.details,"Other");
  assert.equal(a.system.skills.religion.base,15);
  assert.equal(a.items[0].system.mod.value,16);
  assert.equal(a.items[1].system.damageRolls.energy.damage,"3");
  assert.equal(a.items[2].system.range.increment,10);
  assert.equal(a.items[3].system.damageRolls.base.damageType,"cold");
  assert.equal(a.system.perception.senses[0].type,"low-light-vision");
  assert.deepEqual(a.system.traits.value,["minion","gnome"]);
  a.data.folder = "custom";
  a.data.ownership = {friend:2};
  a.data.prototypeToken.texture.scaleX = 1.4;
  a.data.items.push({name:"local"});
  world.user.create = false;
  await run(await plan(second,{...npc,name:"New",hp:85}),target(actor));
  await run(await plan({...npc,name:"New",hp:85}),target(actor));
  assert.equal(world.actors.size,6);
  assert.equal(a.name,"New");
  assert.equal(a.system.attributes.hp.max,85);
  assert.equal(a.data.folder,"custom");
  assert.deepEqual(a.data.ownership,{friend:2});
  assert.deepEqual(a.data.prototypeToken.texture,{src:"t.png",scaleX:1.4});
  assert.equal(a.data.img,"a.jpg");
  assert.equal(a.items.size,12);
  assert.equal(a.items.filter(i=>i.name==="Energy Deflection").length,1);
  assert.equal(a.items.filter(i=>i.system?.damageRolls?.splash).length,2);
  assert.equal(world.actors.get("5").name,"Ash");
  assert.equal(world.actors.get("3"),b);
  await run(await plan(),target(actor));
  assert.equal(world.actors.size,6);
});

test("permissions, stale sheets and ambiguous links stop replacement", async () => {
  const {world,run} = setup();
  const {actor} = await run(await plan(npc));
  const t = target(actor), a = world.actors.get("2");
  const p = await plan(npc,second), rows = previewRoster(p,t,world);
  world.user.create = false;
  await assert.rejects(run(p,t),/создать/);
  world.user.create = true;
  a.writable = false;
  await assert.rejects(run(p,t),/изменить/);
  a.writable = true;
  a.data.name = "local";
  await assert.rejects(run(p,t,{},rows),/изменился/);
  await a.constructor.create(a.toObject());
  assert.throws(()=>previewRoster(p,t,world),/Несколько/);
  assert.equal(target(actor).snapshot,t.snapshot);
});

test("rollback both new and existing NPCs after a failed write", async () => {
  const {world,run} = setup();
  const p = await plan({...npc,name:"New"},{...second,name:"Extra"});
  world.fail = "Extra";
  await assert.rejects(run(p),/cancel/);
  assert.equal(world.actors.size,0);
  const {actor} = await run(await plan(npc));
  const a = [...world.actors.values()][1], before = target(a).snapshot;
  await assert.rejects(run(p,target(actor)),/cancel/);
  assert.equal(target(a).snapshot,before);
  world.fail = null;
  a.failItems = true;
  await assert.rejects(run(p,target(actor)),/items/);
  assert.equal(target(a).snapshot,before);
  a.failItems = false;
  p.name = actor.fail = "Broken";
  await assert.rejects(run(p,target(actor)),/cancel/);
  assert.equal(world.actors.size,2);
  assert.equal(target(a).snapshot,before);
  assert.equal(actor.name,base.name);
});
