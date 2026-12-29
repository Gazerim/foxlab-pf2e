import test from "node:test";
import assert from "node:assert/strict";
import {ID,tiers} from "../import.mjs";
import {abilities,equipShield,getShield} from "../abilities.mjs";
import {registerFollowerEffects,useFollowerAction} from "../effects.mjs";

const data = (type,tier)=>({
  type,tier,damage:["fire","acid"],strikes:[{name:"Energy blast",damage:"3d6+4"}],
  system:{details:{level:{value:14}},traits:{size:{value:"sm"}},abilities:{dex:{mod:1},int:{mod:4}}}
});

test("actions, reactions, and native rules track role and advancement",()=>{
  const roster = {Medic:"Battle Medicine",Scout:"Precision Damage",Sharpshooter:"Take Aim",
    Shieldbearer:"Shield Block",Adept:"Spellshaped Blast",Berserker:"Berserker’s Fury"};
  for (const [role,first] of Object.entries(roster)) {
    for (const [i,tier] of tiers.entries()) {
      const items = abilities(data(role,tier));
      assert.ok(items.some(a=>a.name===first));
      assert.equal(new Set(items.map(a=>a.name)).size,items.length);
      assert.ok(items.every(a=>a.type==="action" && a.system.description.value));
      assert.equal(items.some(a=>a.system.actionType.value==="reaction"),
        role==="Shieldbearer" || role==="Adept" && i>=2 || role==="Berserker" && i===3);
      if (role==="Medic") {
        const bleed = items.find(a=>a.name==="Persistent Bleed");
        assert.equal(!!bleed,i>=1);
        if (bleed) {
          const [normal,critical] = bleed.system.rules;
          assert.equal(normal.value,i===3?2:1);
          assert.deepEqual(normal.predicate,["check:outcome:success"]);
          assert.equal(critical.critical,true);
          assert.equal(critical.diceNumber,normal.value);
        }
      }
      if (role==="Scout") {
        const dice = items[0].system.rules[0];
        assert.equal(dice.dieSize,i>=2?"d6":"d4");
        assert.deepEqual(dice.predicate,["target:condition:off-guard"]);
      }
      if (role==="Adept") {
        const wave = items.find(a=>a.name==="Energy Wave");
        assert.equal(!!wave,i===3);
        if (wave) assert.match(wave.system.description.value,/@Check\[reflex\|dc:32.*@Damage\[3d6\+4\[acid\]/);
      }
    }
  }
});

test("the installed shield is copied, scaled, and held",async()=>{
  assert.equal(await getShield({packs:new Map()}),undefined);
  const original = {_id:"shield",system:{hp:{max:20}}};
  const source = await getShield({packs:new Map([["pf2e.equipment-srd",{
    getDocument:async id=>id==="Yr9yCuJiAlFh3QEB"?{type:"shield",toObject:()=>original}:null}]])});
  const copy = equipShield(data("Shieldbearer","Exceptional"),source);
  assert.equal(copy.system.hardness,10);
  assert.equal(copy.system.equipped.handsHeld,1);
  assert.equal(copy.system.hp.value,100);
  assert.equal(copy._id,undefined);
  assert.equal(original.system.hp.max,20);
});

function fixture(role,tier="Exceptional") {
  let seq = 0;
  const world = {system:{id:"pf2e"},actors:new Map([["cap",{uuid:"Actor.cap",combatant:{initiative:15}}]]),
    user:{id:"alice",targets:new Set()},time:{worldTime:12}};
  const doc = source=>Object.assign(source,{id:String(++seq),getFlag:(id,key)=>source.flags?.[id]?.[key]});
  const action = abilities(data(role,tier)).map(doc);
  const actor = doc({type:"npc",uuid:"Actor.test",flags:{[ID]:{captain:"cap",role,tier,damage:["fire","acid"]}},
    items:new Map(action.map(i=>[i.id,i])),itemTypes:{action,effect:[],melee:[]},
    canUserModify:()=>true,system:{actions:[]},
    async createEmbeddedDocuments(_,sources) {
      for (const source of sources) this.itemTypes.effect.push(doc({...source,update(fields){Object.assign(this,fields);}}));
    },
    async deleteEmbeddedDocuments(_,ids) { this.itemTypes.effect=this.itemTypes.effect.filter(e=>!ids.includes(e.id)); }
  });
  const use = (key,value)=>useFollowerAction(actor,action.find(a=>a.getFlag(ID,"use")===key),value,world);
  return {actor,use,world,doc};
}

test("only the chosen strike gets Take Aim, with its requested attack penalty",async()=>{
  const {actor,use,doc} = fixture("Sharpshooter");
  const variants = [0,1,2].map(index=>({roll:({options})=>({index,options})}));
  actor.system.actions.push({item:doc({flags:{[ID]:{strike:"shortbow"}}}),variants});
  assert.deepEqual(await use("aim",2),{index:2,options:["foxlab:take-aim"]});
  assert.deepEqual(await use("follow",1),{index:1,options:[]});
  await assert.rejects(use("aim",6));
  actor.items.clear();
  await assert.rejects(use("aim",0));
});

test("effects require a single writable target and refresh only the originating follower's effect",async()=>{
  const {use,world} = fixture("Sharpshooter");
  const {actor:target} = fixture("Medic");
  await assert.rejects(use("hinder",-5));
  world.user.targets.add({actor:target});
  target.canUserModify=()=>false;
  await assert.rejects(use("hinder",-5));
  assert.equal(target.itemTypes.effect.length,0);
  target.canUserModify=()=>true;
  await use("hinder",-5);
  await use("hinder",-10);
  assert.equal(target.itemTypes.effect.length,1);
  const system = target.itemTypes.effect[0].system;
  assert.equal(system.start.initiative,15);
  assert.equal(system.rules[0].value,-10);
  assert.deepEqual(system.rules[0].selector,["all-speeds"]);
  world.user.targets.add({actor:target});
  await assert.rejects(use("hinder",-5));
});

test("Fury triggers once per injury and is consumed separately from Reckless Attack",async t=>{
  const {use,actor,world} = fixture("Berserker");
  const hooks = {};
  registerFollowerEffects({on:(name,cb)=>hooks[name]=cb});
  globalThis.game=world;
  t.after(()=>delete globalThis.game);
  const hit = (id,extra={})=>hooks.updateActor(actor,{},{damageTaken:3,...extra},id);
  await hit("someone");
  await hit("alice",{damageUndo:true});
  await hit("alice",{diff:false});
  assert.equal(actor.itemTypes.effect.length,0);
  await hit("alice");
  await hit("alice");
  assert.equal(actor.itemTypes.effect.length,1);
  assert.equal(actor.itemTypes.effect[0].system.rules[1].value,4);
  await use("reckless");
  const roll = (type,options)=>hooks.createChatMessage({actor,flags:{pf2e:{context:{type,options}}}},{},"alice");
  const kinds = ()=>actor.itemTypes.effect.map(e=>e.getFlag(ID,"kind"));
  await roll("attack-roll",[]);
  assert.deepEqual(kinds(),["fury","exposed","reckless"]);
  await roll("attack-roll",["foxlab:reckless"]);
  assert.deepEqual(kinds(),["fury","exposed"]);
  await roll("damage-roll",["foxlab:fury"]);
  assert.deepEqual(kinds(),["exposed"]);
  assert.equal(actor.itemTypes.effect[0].system.rules[0].key,"GrantItem");
});

test("medicine DC, resistance immunity and energy choices are bounded",async()=>{
  const medic = fixture("Medic","Experienced");
  medic.actor.getStatistic=skill=>({roll:params=>[skill,params.dc.value]});
  assert.deepEqual(await medic.use("medicine",20),["medicine",20]);
  await assert.rejects(medic.use("medicine",30));
  const {use,actor,doc} = fixture("Adept");
  await use("deflect");
  assert.equal(actor.itemTypes.effect[0].system.duration.value,10);
  await assert.rejects(use("deflect"));
  await assert.rejects(use("energy","force"));
  actor.itemTypes.melee.push(doc({flags:{[ID]:{energy:"energy"}},
    system:{traits:{value:["thrown","acid"]},damageRolls:{base:{},energy:{}}}}));
  let updates;
  actor.updateEmbeddedDocuments=(_,changes)=>{updates=changes;};
  await use("energy","fire");
  assert.equal(updates[0]["system.damageRolls.energy.damageType"],"fire");
  assert.equal(updates[0]["system.damageRolls.base.damageType"],undefined);
  assert.deepEqual(updates[0]["system.traits.value"],["thrown","fire"]);
});
