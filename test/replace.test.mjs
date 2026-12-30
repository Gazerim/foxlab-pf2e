import test from "node:test";
import assert from "node:assert/strict";
import {ID, canReplace, checkTarget, parse, replace, replacementBlocker, resolve} from "../import.mjs";

const raw = {
  format:"foxlab-pf2e/1", id:"01234567-89ab-cdef-0123-456789abcdef", name:"Aster", revision:5,
  level:3, identity:{class:"Fighter"}, skills:{Athletics:2}, feats:[], spells:[],
  equipment:[{name:"Shield",quantity:1}], review:[]
};

function plan() {
  const data = parse(raw);
  data.matched = data.entries.map(e => ({...e,source:{type:e.kind, name:e.name, system:{}}}));
  return data;
}

class Character {
  constructor(data) {
    this.source = structuredClone(data);
    this.id = data._id;
    this.type = data.type;
    this.calls = [];
    this.editable = true;
  }
  static create() { throw Error("Must not create a world actor"); }
  get system() { return this.source.system; }
  get items() { return {size:this.source.items.length, some:f=>this.source.items.some(f)}; }
  get effects() { return new Map(this.source.effects.map(i=>[i._id,i])); }
  toObject() { return structuredClone(this.source); }
  canUserModify(user, action) { return this.editable && action==="update" && !!user.owner; }
  async update(fields,opts) {
    assert.equal(opts.diff,false);
    assert.equal(opts.recursive,false);
    this.calls.push("update");
    if (this.cancel || (this.failRestore && this.calls.length>1)) return;
    Object.assign(this.source,structuredClone(fields));
    return this;
  }
  async createEmbeddedDocuments(kind, [data], options={}) {
    this.calls.push(data.name);
    if (data.name===this.fail) throw Error("write failed");
    if (data.name===this.skip) return [];
    const item = options.keepId ? {...data,id:data._id} : {...data,_id:"generated-"+this.source.items.length};
    this.source.items.push(item);
    return [{...item,id:item._id}];
  }
}

function setup() {
  const source = {
    _id:"worldActor", type:"character", name:"Before", folder:"party", sort:740,
    ownership:{default:0,owner:3}, flags:{pf2e:{old:true}, module:{setting:true}, [ID]:{revision:2}},
    system:{skills:{arcana:{rank:3}}, _migration:{version:15}, details:{biography:"private"}},
    img:"before.jpg", prototypeToken:{name:"Before",actorLink:true, sight:{enabled:true},
      texture:{src:"before.png",scaleX:0.9},ring:{enabled:true}},
    items:[{_id:"blade",name:"Sword"}], effects:[{_id:"buff"}]
  };
  const actor = new Character(source);
  const target = {actor,snapshot:JSON.stringify(actor.toObject())};
  const other = new Character({...source,_id:"other",name:raw.name,flags:{[ID]:{character:raw.id}}});
  const world = {system:{id:"pf2e"},actors:new Map([[actor.id,actor],[other.id,other]]),user:{owner:true}};
  return {actor,other,target,world,source};
}

test("replacement preserves an exhausted innate spell",async()=>{
  const {actor,target,world}=setup();
  const data=parse({...raw,equipment:[{name:"Charm",quantity:1,equipped:true}],
    itemSpells:[{name:"Darkness",item:1,rank:2,tradition:"occult",uses:2,remaining:0}]});
  data.matched=data.entries.map(e=>({...e,source:{type:e.kind,name:e.name,system:{}}}));
  data.matched.find(e=>e.innate).innate.origin="Charm";
  await replace(data,target,world);
  assert.deepEqual(actor.source.items.find(i=>i.type==="spell").system.location.uses,{max:2,value:0});
});

test("replacing Focus Points uses the new value and restores the snapshot on update failure",async()=>{
  const {actor,target,world}=setup();
  const update=actor.update.bind(actor);
  let fail=false;
  actor.update=async (patch,opts)=>{
    if ("system.resources.focus.value" in patch) {
      if (fail) return null;
      actor.system.resources.focus.value=patch["system.resources.focus.value"];
      return actor;
    }
    const result=await update(patch,opts);
    actor.system.resources??={focus:{max:3,value:3}};
    return result;
  };
  const incoming=value=>({...plan(),focusPoints:{max:3,value}});
  await replace(incoming(0),target,world);
  assert.equal(actor.system.resources.focus.value,0);
  const before=actor.toObject();
  const again={actor,snapshot:JSON.stringify(before)};
  fail=true;
  await assert.rejects(replace(incoming(2),again,world),/восстановлен/);
  assert.deepEqual(actor.toObject(),before);
  fail=false;
  await replace(incoming(3),again,world);
  assert.deepEqual(actor.system.resources.focus,{max:3,value:3});
});

test("replacement applies spent and restored spontaneous slots and rolls back a failed write",async()=>{
  const {actor,target,world}=setup();
  const incoming=spent=>{
    const data=parse({...raw,identity:{class:"Sorcerer"},slots:[5,3],equipment:[],spontaneous:[
      {source:"Sorcerer",slots:[5,3],spent:[0,spent],spells:[],ability:"cha",tradition:"primal"}]});
    data.matched=data.entries.map(e=>({...e,source:{type:e.kind,name:e.name,system:{}}}));
    return data;
  };
  await replace(incoming(3),target,world);
  const used=actor.toObject();
  assert.equal(used.items[1].system.slots.slot1.value,0);
  actor.fail="foxLab · Spells";
  const again={actor,snapshot:JSON.stringify(used)};
  await assert.rejects(replace(incoming(0),again,world),/восстановлен/);
  assert.deepEqual(actor.toObject(),used);
  actor.fail=null;
  await replace(incoming(0),again,world);
  assert.equal(actor.toObject().items[1].system.slots.slot1.value,3);
});

test("replacement maps preparation to fresh spell IDs and restores the snapshot on failed slot writes",async()=>{
  const {actor,target,world}=setup();
  const packet={...raw,identity:{class:"Witch"},equipment:[],skills:{},spells:["Bolt"],slots:[0,2],
    memorized:{tradition:"primal",standard:[[],[1,1]]}};
  const incoming=()=>{
    const p=parse(packet);
    p.matched=p.entries.map(e=>({...e,uuid:e.name,source:{type:e.kind,name:e.name,system:{}}}));
    return p;
  };
  let seq=0, fail=false;
  actor.createEmbeddedDocuments=async (_, [data])=>{
    const item={...structuredClone(data),id:"fresh"+(++seq)};
    actor.source.items.push(item);
    return [{...item,update:async patch=>{
      if (fail) return null;
      item.system.slots.slot1.prepared=patch["system.slots.slot1.prepared"];
      return item;
    }}];
  };
  await replace(incoming(),target,world);
  const first=actor.toObject();
  packet.memorized.expended=[{group:"standard",rank:1,slot:2}];
  await replace(incoming(),{actor,snapshot:JSON.stringify(first)},world);
  const second=actor.toObject();
  const [,group,spell]=second.items;
  assert.equal(second.items.length,3);
  assert.notEqual(spell.id,first.items[2].id);
  assert.equal(group.system.tradition.value,"primal");
  assert.deepEqual(group.system.slots.slot1.prepared.map(row=>row.id),[spell.id,spell.id]);
  assert.deepEqual(group.system.slots.slot1.prepared.map(row=>row.expended),[false,true]);
  delete packet.memorized.expended;
  fail=true;
  await assert.rejects(replace(incoming(),{actor,snapshot:JSON.stringify(second)},world),/восстановлен/);
  assert.deepEqual(actor.toObject(),second);
  fail=false;
  await replace(incoming(),{actor,snapshot:JSON.stringify(second)},world);
  assert.deepEqual(actor.toObject().items[1].system.slots.slot1.prepared.map(row=>row.expended),[false,false]);
});

test("replacement writes a formula book separately from inventory",async()=>{
  const {actor,target,world}=setup();
  const book={formulas:[{uuid:"Compendium.Test.Sample"}]};
  const incoming=plan();
  incoming.system.crafting=book;
  await replace(incoming,target,world);
  assert.deepEqual(actor.system.crafting,book);
  assert.deepEqual(actor.toObject().items.map(i=>i.name),["Fighter","Shield"]);
});

test("replace the exact directory actor, preserving world links, ownership, unrelated flags and token settings", async()=>{
  const {actor,other,target,world,source} = setup();
  const result = await replace(plan(),target,world,{portrait:"new.jpg",token:"new.png"});
  assert.equal(result.actor,actor);
  const updated = actor.toObject();
  assert.equal(world.actors.size,2);
  assert.deepEqual(other.calls,[]);
  for (const key of ["_id","type","folder","sort","ownership"]) assert.deepEqual(updated[key],source[key]);
  assert.equal(updated.name,raw.name);
  assert.deepEqual(updated.system.skills,{athletics:{rank:2}});
  assert.equal(updated.system.details.biography,undefined);
  assert.deepEqual(updated.system._migration,source.system._migration);
  assert.deepEqual(updated.items.map(i=>i.name),["Fighter","Shield"]);
  assert.deepEqual(updated.effects,[]);
  assert.deepEqual(updated.flags[ID],{character:raw.id,revision:raw.revision});
  assert.deepEqual(updated.flags.module,source.flags.module);
  assert.equal(updated.flags.pf2e.old,undefined);
  assert.equal(updated.img,"new.jpg");
  assert.deepEqual(updated.prototypeToken,{...source.prototypeToken,name:raw.name,
    texture:{src:"new.png",scaleX:0.9},ring:{enabled:false}});
  await replace(plan(),{actor,snapshot:JSON.stringify(updated)},world);
  assert.deepEqual(actor.toObject(),updated);
});

test("cancelled initial write and unavailable core compendia leave old contents intact", async()=>{
  const {actor,target,world,source} = setup();
  const partial = plan();
  partial.matched.shift();
  assert.ok(replacementBlocker(partial));
  await assert.rejects(replace(partial,target,world));
  assert.deepEqual(actor.calls,[]);
  actor.cancel = true;
  await assert.rejects(replace(plan(),target,world),/отменил/);
  assert.deepEqual(actor.calls,["update"]);
  assert.deepEqual(actor.toObject(),source);
});

test("reject non-world targets, changed documents and revoked permissions without falling back to create", async()=>{
  for (const invalidate of [
    ({world})=>{world.user.owner=false;}, ({world})=>{world.system.id="dnd5e";},
    ({actor})=>{actor.type="npc";}, ({actor})=>{actor.isToken=true;}, ({actor})=>{actor.pack="pack";},
    ({world,actor})=>world.actors.delete(actor.id),
    ({world,actor})=>world.actors.set(actor.id,new Character(actor.toObject()))
  ]) {
    const state=setup();
    invalidate(state);
    assert.equal(canReplace(state.actor,state.world),false);
    await assert.rejects(replace(plan(),state.target,state.world));
    assert.deepEqual(state.actor.calls,[]);
  }
  const {actor,target,world} = setup();
  actor.source.items[0].name="Edited while choosing";
  assert.throws(()=>checkTarget(target,world),/изменился/);
  await assert.rejects(replace(plan(),target,world),/изменился/);
  assert.deepEqual(actor.calls,[]);
});

test("restore the full original snapshot on both thrown and cancelled item writes", async()=>{
  for (const cause of ["fail","skip"]) {
    const {actor,target,world,source} = setup();
    actor[cause]="Shield";
    await assert.rejects(replace(plan(),target,world,{token:"after.png"}),/восстановлен/);
    assert.deepEqual(actor.calls,["update","Fighter","Shield","update"]);
    assert.deepEqual(actor.toObject(),source);
  }
});

test("keep a downloadable backup when recovery cannot be written",async()=>{
  const {actor,target,world} = setup();
  actor.fail="Shield";
  actor.failRestore=true;
  await assert.rejects(replace(plan(),target,world),error=>error.backup===target.snapshot);
});

test("use the directory context hook even for an owner without permission to create an actor",async t=>{
  const {actor,world} = setup();
  const hooks = new Map();
  globalThis.Hooks = {once:()=>{},on:(key,handler)=>hooks.set(key,handler)};
  globalThis.game = world;
  t.after(()=>{delete globalThis.Hooks;delete globalThis.game;});
  await import("../module.mjs");
  const handler=hooks.get("getActorContextOptions");
  const entries = [];
  handler({collection:new Map()},entries);
  assert.equal(entries.length,0);
  handler({collection:world.actors},entries);
  handler({collection:world.actors},entries);
  assert.equal(entries.length,1);
  assert.equal(entries[0].name,"Import from foxLab");
  const row = {dataset:{entryId:actor.id}};
  assert.ok(entries[0].condition(row));
  assert.equal(entries[0].condition({dataset:{entryId:"missing"}}),false);
  actor.editable=false;
  assert.equal(entries[0].condition(row),false);
});

test("gear replacement rewires identical weapons in this actor and rolls back a failed write", async()=>{
  const {actor,world,target}=setup();
  const packet={...raw,identity:{},equipment:[
    {name:"Knife",quantity:1,equipped:true,gear:{weaponRunes:{potency:1,striking:1,property:["Flaming"]}}},
    {name:"Knife",quantity:1,equipped:true},
    {name:"Doubling Rings",quantity:1,equipped:true,invested:true,gear:{pair:[1,2]}}
  ]};
  const docs=[{_id:"one",name:"Knife",type:"weapon"},{_id:"two",name:"Doubling Rings",type:"equipment"}];
  const packs=new Map([["pf2e.equipment-srd",{getIndex:async()=>docs,getDocuments:async()=>docs.map(d=>({
    id:d._id,uuid:"Compendium.example."+d._id,type:d.type,toObject:()=>({...d,system:{}})}))}]]);
  const fresh=()=>resolve(parse(packet),packs);
  await replace(await fresh(),target,world);
  const old=actor.toObject();
  await replace(await fresh(),{actor,snapshot:JSON.stringify(old)},world);
  const now=actor.toObject();
  const [first,second,rings]=now.items;
  assert.equal(now.items.length,3);
  assert.notEqual(first.id,old.items[0].id);
  assert.deepEqual(rings.flags[ID].gear.pair,[first.id,second.id]);
  assert.deepEqual(first.system.runes.property,["flaming"]);
  actor.fail="Doubling Rings";
  await assert.rejects(replace(await fresh(),{actor,snapshot:JSON.stringify(now)},world),/восстановлен/);
  assert.deepEqual(actor.toObject(),now);
});
