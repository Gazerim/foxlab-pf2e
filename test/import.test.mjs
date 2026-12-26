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
