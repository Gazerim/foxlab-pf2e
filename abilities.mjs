import {ID, tiers, energy as energyTypes} from "./import.mjs";

// Only these templates generate HTML, roll formulas, and rule elements.
// The packet's free-form ability summaries are never executed.
const icons = {1:"OneAction",2:"TwoActions",free:"FreeAction",reaction:"Reaction",passive:"Passive"};
const offense = "offensive", defense = "defensive", utility = "interaction";
const note = (outcome,text,selector="ranged-strike-attack-roll") =>
  ({key:"Note",selector:[selector],outcome:[outcome],text});

export function abilities(f) {
  const items = [];
  const tier = tiers.indexOf(f.tier);
  const veteran = tier>=2, exceptional = tier===3;
  const level = f.system.details.level.value;
  const types = [...new Set(f.damage.filter(t=>energyTypes.includes(t)))];
  function add(name,cost,category,description,{rules=[],traits=[],use}={}) {
    const system = {
      actionType:{value:typeof cost==="number"?"action":cost}, actions:{value:typeof cost==="number"?cost:null},
      category, description:{value:"<p>"+description+"</p>"}, traits:{value:traits}, rules
    };
    items.push({name,type:"action",img:"systems/pf2e/icons/actions/"+icons[cost]+".webp",system,
      ...(use?{flags:{[ID]:{use}}}:{})});
  }
  switch (f.type) {
    case "Berserker":
      add("Berserker’s Fury","passive",offense,
        "Получив урон, берсерк получает бонус состояния +"+(tier+1)+" к следующему броску урона до конца следующего хода капитана. Повторный урон обновляет срок.",
        {use:"fury"});
      if (veteran) add("Reckless Attack","free",offense,
        "<strong>Раз в ход, когда капитан отдаёт приказ.</strong> Бонус обстоятельства +1 к следующей атаке в этот ход. Берсерк застигнут врасплох до начала следующего хода капитана.",
        {use:"reckless"});
      if (exceptional) add("Share the Pain","reaction",offense,
        "После приказа доступна одна реакция до начала следующего хода капитана. Если противник в пределах досягаемости критически попал по берсерку, нанесите ему ответный удар фальшионом.",
        {use:"riposte"});
      break;
    case "Medic": {
      const checks = ["15 · @Damage[2d8[healing]]"];
      if (tier) checks.push("20 · @Damage[2d8+10[healing]]");
      if (veteran) checks.push("30 · @Damage[2d8+30[healing]]");
      add("Battle Medicine",1,utility,
        "Нужны инструменты лекаря. Выберите СЛ Медицины. При успехе восстановите ПЗ, при критическом успехе замените 2d8 на 4d8. Критический провал наносит @Damage[1d8[untyped]]. Цель получает иммунитет к этому лечению данного медика на сутки. Состояние wounded сохраняется.</p><p>"+
        checks.join(" · ")+"</p><p>Критический успех · "+checks.map(c=>c.replace("2d8","4d8")).join(" · "),
        {traits:["healing","manipulate"],use:"medicine"});
      if (tier) {
        const amount = exceptional?2:1;
        add("Persistent Bleed","passive",offense,
          "Скальпель вызывает продолжительное кровотечение. Попадание · "+amount+", критическое попадание · "+amount+"d6.",{rules:[
            {key:"FlatModifier",selector:["scalpel-damage"],damageCategory:"persistent",damageType:"bleed",
              value:amount,predicate:["check:outcome:success"]},
            {key:"DamageDice",selector:["scalpel-damage"],category:"persistent",damageType:"bleed",
              diceNumber:amount,dieSize:"d6",critical:true}
          ]});
        add("Repeat Treatment","passive",utility,
          "Можно применить Battle Medicine к временно невосприимчивой цели раз в "+(exceptional?"час.":"день."));
      }
      if (veteran) add("Medic’s Treatment",1,utility,
        "С инструментами лекаря выберите у соседнего существа clumsy, enfeebled, sickened или stupefied. Проверка противодействия Медициной против СЛ источника, ранг "+Math.floor(level/2)+". При успехе снизьте значение на 1, при критическом успехе на 2, при критическом провале увеличьте на 1. Не действует на артефакты, эффекты выше 20-го уровня и непрерывно действующие причины.",
        {use:"treatment"});
      if (exceptional) add("Quick Treatment",1,utility,
        "Раз в раунд. Переместитесь (Stride) и сразу примените Administer First Aid, Battle Medicine, Medic’s Treatment или Treat Poison.");
      break;
    }
    case "Scout": {
      const dieSize = veteran?"d6":"d4";
      add("Precision Damage","passive",offense,
        "Удары по цели, застигнутой врасплох (off-guard), наносят дополнительно 1"+dieSize+" точного урона.",{rules:[
          {key:"DamageDice",category:"precision",diceNumber:1,dieSize,selector:["strike-damage"],predicate:["target:condition:off-guard"]},
          {key:"RollOption",option:"target:condition:off-guard",toggleable:"totm",label:"PF2E.SpecificRule.TOTMToggle.OffGuard"}
        ]});
      add("Scout","passive",utility,"Разведка не занимает активность исследования капитана."+
        (exceptional?" Одновременно выполняются Avoid Notice и Search.":""),{traits:["exploration"]});
      if (tier) add("Search","passive",utility,"Поиск не занимает активность исследования капитана.",{traits:["exploration"]});
      if (veteran) add("Exploit Injury",1,offense,
        "Сразу после успешного удара в ближнем бою по застигнутой врасплох цели. Цель остаётся off-guard до конца следующего хода капитана.",{use:"exploit"});
      if (exceptional) add("Avoid Notice","passive",utility,"При разведке двигайтесь скрытно и одновременно ищите опасности.",{traits:["exploration"]});
      break;
    }
    case "Sharpshooter":
      add("Take Aim",2,offense,"Удар из короткого лука с бонусом обстоятельства +2 к атаке."+
        (veteran?" Игнорируйте сокрытие (concealed) цели.":""),{use:"aim",rules:[
          {key:"FlatModifier",selector:["ranged-strike-attack-roll"],type:"circumstance",value:2,predicate:["foxlab:take-aim"]}
        ]});
      if (tier) add("Hindering Shot","passive",offense,
        "После нанесения урона дальним ударом цель получает штраф обстоятельства ко всем скоростям на 1 раунд. Попадание −5 футов, критическое попадание −10 футов.",
        {use:"hinder",rules:[note("success","Если цель получила урон, снизьте все скорости на 5 футов на 1 раунд."),
          note("criticalSuccess","Если цель получила урон, снизьте все скорости на 10 футов на 1 раунд.")]});
      if (exceptional) add("Following Shot","free",offense,
        "Раз в ход после критического попадания из дальнобойного оружия с перезарядкой 0. Повторите удар с тем же штрафом за несколько атак. Новый удар учитывается для дальнейших атак.",
        {use:"follow",rules:[note("criticalSuccess","Можно повторить выстрел с тем же штрафом за несколько атак.")]});
      break;
    case "Shieldbearer": {
      const [hardness,hp] = shieldStats(tier);
      add("Raise a Shield",1,defense,"Поднимите исправный щит до начала следующего хода. Бонус обстоятельства +2 к КБ. Прочность "+
        hardness+", ПЗ "+hp+", порог поломки "+hp/2+".",{use:"shield"});
      add("Shield Block","reaction",defense,
        "После приказа доступна реакция до начала следующего хода капитана. При поднятом щите уменьшите физический урон от атаки на "+hardness+
        ". Остаток получают и щит, и защищаемое существо. Можно защитить "+(veteran?"себя или соседнего союзника.":tier?"себя или капитана рядом.":"только себя."));
      if (veteran) add("Bulwark","passive",defense,
        "При спасброске Рефлекса против наносящего урон эффекта используйте +3 вместо Ловкости. В комплекте есть инструменты для ремонта.",
        {rules:[{key:"FlatModifier",selector:["reflex"],value:3-f.system.abilities.dex.mod,predicate:["damaging-effect"]}]});
      if (exceptional) add("Extra Shield Block","passive",defense,"После приказа доступна вторая реакция Shield Block только для собственной защиты.");
      break;
    }
    case "Adept": {
      add("Spellshaped Blast",2,offense,
        "Выполните один из трёх усиленных ударов Energy blast. Выберите два улучшения из трёх — fatal d8, дистанция 120 футов, урон брызгами по числу костей урона. Выбранный тип энергии действует на обычный и усиленные выстрелы"+
        (veteran?", а также на дополнительный урон кинжала.":".")+" Доступно · "+types.join(", ")+".",{use:"energy"});
      if (tier) add("Investigate","passive",utility,"Исследование улик не занимает активность исследования капитана.",{traits:["exploration"]});
      if (veteran) {
        add("Energy Deflection","reaction",defense,
          "Адепт или союзник в пределах 10 футов получает урон. Сопротивление только этому урону · "+level+" для "+types.join(", ")+
          ", иначе "+Math.floor(level/2)+" для "+energyTypes.filter(t=>!types.includes(t)).join(", ")+
          ". После защиты цель невосприимчива к этой реакции адепта 1 минуту.",{traits:["arcane"],use:"deflect"});
        add("Infused Dagger","passive",offense,"Удары кинжалом уже включают "+(exceptional?5:3)+" ед. урона выбранного типа.");
      }
      if (exceptional) {
        const damage = f.strikes.find(s=>s.name==="Energy blast")?.damage;
        add("Energy Wave",2,offense,"Выберите @Template[cone|distance:15] или @Template[cone|distance:30]. Базовый @Check[reflex|dc:"+
          (14+level+f.system.abilities.int.mod)+"|basic:true]. "+(damage?types.map(t=>"@Damage["+damage+"["+t+"]]").join(" · "):"Урон как у Energy blast.")+
          " Повторное применение через [[/r 1d6]] раундов.",{use:"wave"});
      }
    }
  }
  if (veteran || f.ancestry==="Sprite") add("Magical Strikes","passive",offense,
    "Удары считаются магическими при преодолении сопротивлений.");
  return items;
}

const shieldStats = tier=>[[5,20],[6,40],[8,64],[10,100]][tier];

export async function getShield(world) {
  try {
    const shield = await world.packs?.get("pf2e.equipment-srd")?.getDocument("Yr9yCuJiAlFh3QEB");
    if (shield?.type==="shield") return shield.toObject();
  } catch { /* Missing or inaccessible pack. Keep the action and warn in the report. */ }
}

export function equipShield(f, source) {
  const shield = structuredClone(source);
  delete shield._id;
  const [hardness,hp] = shieldStats(tiers.indexOf(f.tier));
  Object.assign(shield.system, {hardness, hp:{value:hp,max:hp}, acBonus:2, equipped:{carryType:"held",handsHeld:1},
    size:f.system.traits.size.value,description:{value:"<p>Прочность "+hardness+" · ПЗ "+hp+" · Порог поломки "+hp/2+"</p>"}});
  return shield;
}
