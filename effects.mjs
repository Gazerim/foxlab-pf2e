import {ID,energy,tiers} from "./import.mjs";

const flag = (doc,key)=>doc?.getFlag?.(ID,key);
const writable = (actor,world)=>actor && !actor.pack && actor.canUserModify(world.user,"update");
const follower = (actor,world)=>world.system.id==="pf2e" && actor?.type==="npc" &&
  flag(actor,"captain") && tiers.includes(flag(actor,"tier")) && writable(actor,world);
const offGuard = {key:"GrantItem",uuid:"Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg",inMemoryOnly:true};
const bonus = (domain,value,type="circumstance")=>({key:"FlatModifier",selector:[domain],value,type});
const marker = (domain,kind)=>({key:"RollOption",domain,option:"foxlab:"+kind});

function previous(target,actor,kind) {
  return target.itemTypes.effect.filter(e=>flag(e,"kind")===kind && flag(e,"source")===actor.uuid);
}

async function apply(world,actor,item,target,kind,name,rules,value=1,expiry="turn-end") {
  const origin = world.actors.get(flag(actor,"captain")) ?? actor;
  const system = {rules,duration:{value,unit:"rounds",expiry,sustained:false},tokenIcon:{show:true},
    context:{origin:{actor:origin.uuid,rollOptions:[]}}};
  const old = previous(target,actor,kind);
  if (old.length) {
    // Start the new duration at the captain's initiative, including repeated hits.
    system.start = {value:world.time.worldTime,initiative:origin.combatant?.initiative ?? world.combat?.combatant?.initiative ?? null};
    return old[0].update({name,system});
  }
  return target.createEmbeddedDocuments("Item",[{type:"effect",name,img:item.img,system,
    flags:{[ID]:{source:actor.uuid,kind}}}]);
}

function targetOf(world,actor,allowSelf) {
  const targets = Array.from(world.user.targets);
  const target = !targets.length && allowSelf ? actor : targets.length===1 && targets[0].actor;
  if (!target || !["character","npc"].includes(target.type)) throw Error("Выберите одну цель.");
  if (!writable(target,world)) throw Error("Нет права изменять цель. Попросите ведущего применить эффект.");
  return target;
}

function choices(actor,use) {
  const tier = tiers.indexOf(flag(actor,"tier"));
  switch (use) {
    case "aim": case "follow": return ["MAP 0","MAP −5","MAP −10"].map((label,i)=>[label,i]);
    case "riposte": return [["Фальшион"]];
    case "shield": return [["Поднять щит"]];
    case "medicine": return [15,20,30].slice(0,tier+1).map(n=>["СЛ "+n,n]);
    case "treatment": return [["Медицина"]];
    case "energy": return energy.filter(t=>flag(actor,"damage")?.includes(t)).map(t=>[t,t]);
    case "hinder": return [["−5 футов",-5],["−10 футов",-10]];
    case "exploit": return [["Off-guard"]];
    case "fury": return [["Получен урон"]];
    case "reckless": return [["Применить"]];
    case "wave": return [["Перезарядка 1d6"]];
    case "deflect": return [["Отметить иммунитет"]];
    default: return [];
  }
}

async function changeEnergy(actor,type) {
  const changes = [];
  for (const strike of actor.itemTypes.melee) {
    const key = flag(strike,"energy");
    if (!["base","energy"].includes(key) || !strike.system.damageRolls[key]) continue;
    const traits = strike.system.traits.value.filter(t=>!energy.includes(t));
    const update = {_id:strike.id,"system.traits.value":[...traits,type],
      ["system.damageRolls."+key+".damageType"]:type};
    if (strike.system.damageRolls.splash) update["system.damageRolls.splash.damageType"] = type;
    changes.push(update);
  }
  if (changes.length) await actor.updateEmbeddedDocuments("Item",changes);
}

export async function useFollowerAction(actor,item,value,world) {
  const use = flag(item,"use");
  if (!follower(actor,world) || item?.type!=="action" || actor.items.get(item.id)!==item ||
      !choices(actor,use).some(([,v])=>v===value)) throw Error("Проверьте права и обновите лист NPC.");
  const tier = tiers.indexOf(flag(actor,"tier"));
  switch (use) {
    case "aim": case "follow": case "riposte": {
      const weapon = use==="riposte"?"falchion":"shortbow";
      const strike = actor.system.actions.find(a=>flag(a.item,"strike")===weapon);
      if (!strike) throw Error("В листе нет нужной атаки.");
      return strike.variants[value ?? 0].roll({options:use==="aim"?["foxlab:take-aim"]:[]});
    }
    case "medicine": case "treatment":
      return actor.getStatistic("medicine").roll(value?{dc:{value}}:{});
    case "shield": return world.pf2e.actions.raiseAShield({actors:[actor]});
    case "energy": return changeEnergy(actor,value);
    case "hinder":
      return apply(world,actor,item,targetOf(world),use,"Hindering Shot "+value,[bonus("all-speeds",value)],1,"turn-start");
    case "exploit":
      return apply(world,actor,item,targetOf(world),use,"Exploit Injury · Off-guard",[offGuard]);
    case "fury":
      return apply(world,actor,item,actor,use,"Berserker’s Fury",[
        marker("damage",use),bonus("damage",tier+1,"status")]);
    case "reckless":
      await apply(world,actor,item,actor,"exposed","Reckless Attack · Off-guard",[offGuard],1,"turn-start");
      return apply(world,actor,item,actor,use,"Reckless Attack",[
        marker("attack-roll",use),bonus("attack-roll",1)],0);
    case "deflect": {
      const target = targetOf(world,actor,true);
      if (previous(target,actor,use).some(e=>!e.isExpired)) throw Error("Цель ещё невосприимчива к Energy Deflection этого адепта.");
      return apply(world,actor,item,target,use,"Energy Deflection · Иммунитет",[],10,"turn-start");
    }
    case "wave": {
      if (previous(actor,actor,use).some(e=>!e.isExpired)) throw Error("Energy Wave ещё перезаряжается.");
      const roll = await new Roll("1d6").evaluate();
      await roll.toMessage({flavor:"Energy Wave · Перезарядка"});
      return apply(world,actor,item,actor,use,"Energy Wave · Перезарядка",[],roll.total,"turn-start");
    }
  }
}

function renderActions(app,html) {
  const actor = app.actor;
  if (!follower(actor,game)) return;
  const root = html.querySelectorAll ? html : html[0];
  for (const row of root.querySelectorAll("li.item.action[data-item-id]")) {
    if (row.querySelector(".foxlab-controls")) continue;
    const item = actor.items.get(row.dataset.itemId);
    const buttons = choices(actor,flag(item,"use"));
    if (!buttons.length) continue;
    const group = document.createElement("div");
    group.className = "foxlab-controls";
    for (const [label,value] of buttons) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click",async event=>{
        event.preventDefault();
        event.stopPropagation();
        button.disabled = true;
        try { await useFollowerAction(actor,item,value,game); }
        catch (error) { ui.notifications.warn(error.message); }
        finally { button.disabled = false; }
      });
      group.append(button);
    }
    row.append(group);
  }
}

// Only the initiating client applies or consumes these effects. No socket or
// privileged writes on behalf of another user.
export function registerFollowerEffects(hooks) {
  hooks.on("renderActorSheet",renderActions);
  hooks.on("renderNPCSheetPF2e",renderActions);
  hooks.on("updateActor",async (actor,changes,options,userId)=>{
    if (userId!==game.user.id || !(options.damageTaken>0) || options.damageUndo ||
        options.diff===false || options.recursive===false || !follower(actor,game) || flag(actor,"role")!=="Berserker") return;
    const item = actor.itemTypes.action.find(i=>flag(i,"use")==="fury");
    if (item) try { await useFollowerAction(actor,item,undefined,game); }
    catch (error) { ui.notifications.warn(error.message); }
  });
  hooks.on("createChatMessage",async (message,options,userId)=>{
    const context = message.flags?.pf2e?.context;
    const kind = context?.type==="damage-roll"?"fury":context?.type==="attack-roll"?"reckless":null;
    if (userId!==game.user.id || !kind || !context.options?.includes("foxlab:"+kind)) return;
    const actor = message.actor;
    if (!follower(actor,game) || flag(actor,"role")!=="Berserker") return;
    const ids = previous(actor,actor,kind).map(e=>e.id);
    if (ids.length) try { await actor.deleteEmbeddedDocuments("Item",ids); }
    catch (error) { ui.notifications.warn(error.message); }
  });
}
