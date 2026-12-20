import type {
  AlgorithmSettings, Slot, CombinationResult, GearItem, GearLoadoutMembership, GearLoadoutName,
  GearStats, ItemAnalysis, MainAuctionContext, ScoreBreakdown
} from '../types';
import { algorithmIssues } from './settingsValidation';
import { arrowBandDistance, arrowEffective, arrowTargetBand, combineStats, effectiveItemStats, energyEffective, scoreStandalone, zoneEffective } from './scoring';
import { MODEL_ASSUMPTIONS } from './modelAssumptions';
import { hasUnknownEffect } from './effects';
import { futureSweep, hasSafeReplacement } from './retention';
import { canonicalEffect } from '../authentication';

export type DynamicScenario = 'low' | 'central' | 'high';

export interface DynamicState {
  droughtbreakerStacks: number;
  goldenHourLuck: number;
  luckFrenzyUptime: number;
  /** Base Luck supplied by an active Energy Drink before Overcharged is applied. */
  drinkLuckBoost: number;
  label: string;
}

export interface GearLoadoutResult {
  name: GearLoadoutName;
  context?: MainAuctionContext;
  head: GearItem;
  back: GearItem;
  wrist: GearItem;
  stats: GearStats;
  utility: number;
  mainUtility: number;
  /** Points of combined Bid Arrow outside the required band (0 = inside). Smaller ranks
   * before `utility` for auction sets and before `mainUtility` as every tie-break. */
  arrowDistance: number;
  objectiveDistance?: number;
  tiedItemIds: Set<string>;
  rationale: string;
}

export interface GearLoadoutCollection {
  main?: GearLoadoutResult;
  day?: GearLoadoutResult;
  night?: GearLoadoutResult;
  rain?: GearLoadoutResult;
  drink?: GearLoadoutResult;
  grading?: GearLoadoutResult;
  shop?: GearLoadoutResult;
}

export const LUCKY_GRADING = true;

const MUTATED_LUCK: Record<string, number> = {
  Silver:5, Gold:10, Corrupted:15, Diamond:20, Gem:25, Chrome:30,
  Hologram:35, Void:40, Secret:45, Rainbow:60, Onyx:75
};


const LUCKY_GRADES = [
  // Lucky Grading gamepass: Replica 0%, 1★ 36%, 2★ 54%, 3★ 10%.
  {p:.36,value:1.05,eligible:true},
  {p:.54,value:1.35,eligible:false},
  {p:.10,value:2.00,eligible:false}
] as const;

const PRESET_STATES: Record<DynamicScenario,DynamicState> = {
  low:{droughtbreakerStacks:0,goldenHourLuck:100,luckFrenzyUptime:0,drinkLuckBoost:0,label:'Robust baseline'},
  central:{...MODEL_ASSUMPTIONS.dynamic.central,label:'Central sensitivity · Drink 2'},
  high:{...MODEL_ASSUMPTIONS.dynamic.high,label:'High sensitivity · Drink 3'}
};

export const RETENTION_DYNAMIC_STATES: DynamicState[] = [
  PRESET_STATES.low,
  ...[0,5].flatMap(droughtbreakerStacks=>
    [0,100].flatMap(goldenHourLuck=>
      [0,1].flatMap(luckFrenzyUptime=>
        [0,50,150,300].map(drinkLuckBoost=>({
          droughtbreakerStacks,goldenHourLuck,luckFrenzyUptime,drinkLuckBoost,
          label:'DB '+droughtbreakerStacks+' · GH '+goldenHourLuck+' · Frenzy '+(luckFrenzyUptime?'active':'inactive')+' · Drink '+drinkLuckBoost
        }))
      )
    )
  ),
  PRESET_STATES.central
];

export function gradeRerollExpectedValueGainPct(rollPct:number):number {
  const baseline=LUCKY_GRADES.reduce((s,g)=>s+g.p*g.value,0);
  const gain=LUCKY_GRADES.filter(g=>g.eligible).reduce((s,g)=>s+g.p*(rollPct/100)*(baseline-g.value),0);
  return baseline>0?gain/baseline*100:0;
}

const mutationContributions=new Map<string,number>();
export function mutationLuckForItem(item:GearItem):number {
  const key=item.mutation??'';
  const cached=mutationContributions.get(key);if(cached!==undefined)return cached;
  // Tags are stored as 'Diamond + Silver', 'Diamond Silver' or 'Diamond; Silver': the strongest one counts.
  const value=((item.mutation??'').match(/[^+;,\s]+/g)??[]).reduce((best,name)=>Math.max(best,MUTATED_LUCK[name]??0),0);
  if(mutationContributions.size<1000)mutationContributions.set(key,value);
  return value;
}

export function resolveDynamicState(input:DynamicScenario|DynamicState='low'):DynamicState {
  return typeof input==='string'?PRESET_STATES[input]:input;
}

/** One authenticated piece's dynamic Luck in a context and state. NaN stands for Mutated Luck,
 * which depends on every mutation in the set. */
function itemDynamicLuck(item:GearItem,context:MainAuctionContext,state:DynamicState):number {
  const effect=item.authentication.effect.trim();
  const value=Number(item.authentication.value)||0;
  if(effect==='Mutated Luck')return NaN;
  if(effect==='Droughtbreaker'||effect==='Drought Breaker')return value*state.droughtbreakerStacks;
  if(effect==='Golden Hour')return state.goldenHourLuck;
  if(effect==='Intermission')return Math.min(125,Math.max(0,(state as DynamicState & {intermissionLuck?:number}).intermissionLuck??0));
  if(effect==='Luck Frenzy')return value*state.luckFrenzyUptime;
  if(effect==='Overcharged'&&state.drinkLuckBoost>0)return state.drinkLuckBoost*(Math.max(0,value)/100);
  if(effect==='Sunny'&&context==='Day')return value;
  if(effect==='Nocturnal'&&context==='Night')return value;
  if(effect==='Raindrop'&&context==='Rain')return value;
  return 0;
}

export function dynamicLuck(
  items:GearItem[],
  context:MainAuctionContext='Neutral',
  dynamic:DynamicScenario|DynamicState='low'
):number {
  const state=resolveDynamicState(dynamic);
  // An active drink is a shared baseline, independent of authentication count.
  let luck=state.drinkLuckBoost;
  if(!items.some(item=>item.authenticated))return luck;
  for(const item of items){
    if(!item.authenticated)continue;
    const own=itemDynamicLuck(item,context,state);
    luck+=Number.isNaN(own)?items.reduce((sum,g)=>sum+mutationLuckForItem(g),0):own;
  }
  return luck;
}

/** dynamicLuck for many sets in one context and state, each piece's share worked out once. */
export function dynamicLuckCache(context:MainAuctionContext,dynamic:DynamicScenario|DynamicState) {
  const state=resolveDynamicState(dynamic),own=new Map<GearItem,number>(),mutation=new Map<GearItem,number>();
  const ownOf=(g:GearItem)=>{let v=own.get(g);if(v===undefined){v=itemDynamicLuck(g,context,state);own.set(g,v);}return v;};
  const mutationOf=(g:GearItem)=>{let v=mutation.get(g);if(v===undefined){v=mutationLuckForItem(g);mutation.set(g,v);}return v;};
  return (items:GearItem[])=>{
    let luck=state.drinkLuckBoost;
    for(const item of items){
      if(!item.authenticated)continue;
      const v=ownOf(item);
      luck+=Number.isNaN(v)?items.reduce((sum,g)=>sum+mutationOf(g),0):v;
    }
    return luck;
  };
}

export function mainAuctionUtility(
  items:GearItem[],
  settings:AlgorithmSettings,
  context:MainAuctionContext='Neutral',
  dynamic:DynamicScenario|DynamicState='low',
  stats:GearStats=combineStats(items)
):number {
  return auctionUtilityOf(stats.luck+dynamicLuck(items,context,dynamic),stats,settings);
}
/** The Main auction utility for combined stats whose Luck, dynamic Luck included, is `luck`. */
export function auctionUtilityOf(luck:number,stats:GearStats,settings:AlgorithmSettings):number {
  return luck*settings.luckWeight
    + arrowEffective(stats.arrowReduction,settings)*settings.arrowWeight
    + zoneEffective(stats.zone,settings)*settings.zoneWeight
    + energyEffective(stats.energy,settings)*settings.energyWeight
    + stats.recovery*settings.recoveryWeight;
}

export function mainCombination(
  head:GearItem, back:GearItem, wrist:GearItem, settings:AlgorithmSettings,
  context:MainAuctionContext='Neutral', dynamic:DynamicScenario|DynamicState='low'
):CombinationResult {
  const items=[head,back,wrist];
  const stats=combineStats(items);
  const extraLuck=dynamicLuck(items,context,dynamic);
  const luck=(stats.luck+extraLuck)*settings.luckWeight;
  const arrow=arrowEffective(stats.arrowReduction,settings)*settings.arrowWeight;
  const zone=zoneEffective(stats.zone,settings)*settings.zoneWeight;
  const recovery=stats.recovery*settings.recoveryWeight;
  const energy=energyEffective(stats.energy,settings)*settings.energyWeight;
  const total=luck+arrow+zone+energy+recovery;
  const passive=extraLuck*settings.luckWeight;
  const score:ScoreBreakdown={
    core:total-passive, passive, total,
    luck, arrow, zone, recovery,
    npc:0, energy, tip:0, vehicle:0, walk:0,
    passiveDetails: extraLuck?[{label:'Dynamic / contextual Luck',score:passive}]:[],
    hasUnknownProtectedPassive:false, hasProvisionalPassive:false
  };
  const displayedStats={...stats,luck:stats.luck+extraLuck};
  return {
    head,back,wrist,stats:displayedStats,score,
    wastedArrow:Math.max(0,stats.arrowReduction-arrowTargetBand(settings).max),
    penalisedArrow:0,
    wastedEnergy:Math.max(0,stats.energy-settings.energyCeiling)
  };
}

function gradeRerollValue(items:GearItem[]):number {
  return items.reduce((sum,item)=>sum+(item.authenticated&&item.authentication.effect.trim()==='Grade Re-Roll'
    ?gradeRerollExpectedValueGainPct(Math.max(0,item.authentication.value)):0),0);
}
function shopValue(stats:GearStats,settings:AlgorithmSettings):number {
  return stats.tip*settings.shopTipWeight+stats.npc*settings.shopNpcWeight;
}

/** Specialist loadouts in the order they are considered after Main Auction.
 * Priority 0 means ignore: no loadout, no retention protection, no certificate goal.
 * Equal priorities keep the default order Drink Prep -> Grading -> Shop / Idle.
 */
export type SpecialistName='Drink Prep'|'Grading'|'Shop / Idle';
export function activeSpecialists(settings:AlgorithmSettings):SpecialistName[] {
  const all:Array<[SpecialistName,number]>=[
    ['Drink Prep',settings.drinkPriority],
    ['Grading',settings.gradingPriority],
    ['Shop / Idle',settings.shopPriority]
  ];
  return all.filter(([name,priority])=>priority>0&&(name!=='Shop / Idle'||settings.shopTipWeight>0||settings.shopNpcWeight>0))
    .map((entry,index)=>({entry,index}))
    .sort((a,b)=>b.entry[1]-a.entry[1]||a.index-b.index)
    .map(x=>x.entry[0]);
}
function drinkValue(stats:GearStats,settings:AlgorithmSettings):number {
  return energyEffective(stats.energy,settings);
}

/** One evaluated trio. Combined stats and the robust Main tie-break are computed once
 * and shared by every loadout, instead of once per loadout utility. */
interface Trio { items:GearItem[]; stats:GearStats; main:number; dist:number; key:string; authenticated:boolean }

/** Auction priority: being inside the Bid Arrow band (70-90% by default) comes before
 * everything else; outside it, the set nearer the band wins, whichever side it is on.
 * Combined Arrow is unaffected by dynamic Luck states and contexts, so this is per trio. */
export function arrowDistance(stats:Pick<GearStats,'arrowReduction'>,settings:AlgorithmSettings):number {
  return arrowBandDistance(stats.arrowReduction,settings);
}

/** The last adjusted slider owns the primary objective. */
export function goalDistance(stats:GearStats,settings:AlgorithmSettings):number {
  if(settings.arrowPolicy==='minimum')return arrowDistance(stats,settings);
  return settings.goalMode==='luck' && Number.isFinite(settings.luckTarget)
    ? Math.abs(stats.luck-settings.luckTarget!) : arrowDistance(stats,settings);
}
export function compareGoalStats(a:GearStats,b:GearStats,settings:AlgorithmSettings):number {
  return compareGoalLuck(a,a.luck,b,b.luck,settings);
}
/** compareGoalStats where each side's Luck is given separately (`la`, `lb`). */
function compareGoalLuck(a:GearStats,la:number,b:GearStats,lb:number,settings:AlgorithmSettings):number {
  const target=settings.luckTarget!;
  if(settings.arrowPolicy==='minimum')return arrowDistance(a,settings)-arrowDistance(b,settings) ||
    (settings.goalMode==='luck'&&Number.isFinite(target)?Math.abs(la-target)-Math.abs(lb-target):lb-la) || compareAuctionSecondary(a,b) || lb-la;
  const luckGoal=settings.goalMode==='luck' && Number.isFinite(target);
  const ga=luckGoal?Math.abs(la-target):arrowDistance(a,settings),gb=luckGoal?Math.abs(lb-target):arrowDistance(b,settings);
  return ga-gb ||
    (settings.goalMode==='luck'?arrowDistance(a,settings)-arrowDistance(b,settings):lb-la) || compareAuctionSecondary(a,b) || (settings.goalMode==='luck'?lb-la:0);
}

export function inArrowBand(stats:Pick<GearStats,'arrowReduction'>,settings:AlgorithmSettings):boolean {
  return arrowDistance(stats,settings)<=1e-9;
}

/** Effects whose Luck or grading value depends on the other items, the context or the
 * dynamic state, so an item carrying one is never pruned. */
const CONTEXTUAL_EFFECTS=new Set(['Mutated Luck','Droughtbreaker','Drought Breaker','Golden Hour','Intermission',
  'Luck Frenzy','Overcharged','Sunny','Nocturnal','Raindrop','Grade Re-Roll']);
const contextualEffect=(item:GearItem)=>item.authenticated&&CONTEXTUAL_EFFECTS.has(item.authentication.effect.trim());
const PRUNE_KEYS=['luck','arrowReduction','zone','recovery','energy','tip','npc'] as const;
/** Sets are pruned when there are more than this many Head x Back x Wrist combinations
 * (0: always; Infinity: never, for brute-force checks). Pruning never changes a result. */
export const ENUMERATION_PRUNE_ABOVE=0;
const SLOT_ORDER:Slot[]=['Head','Back','Wrist'];

interface PruneRules { strict:boolean[]; luckTarget:boolean; arrowBand:boolean }
/** When a piece (or companion pair) may be dropped because another beats it in every set. */
function pruneRules(settings:AlgorithmSettings):PruneRules|undefined {
  const nonNegative=[settings.luckWeight,settings.arrowWeight,settings.zoneWeight,settings.energyWeight,settings.recoveryWeight,
    settings.shopTipWeight,settings.shopNpcWeight,settings.zoneMultiplier2,settings.zoneMultiplier3,settings.energySecondStageMultiplier];
  if(nonNegative.some(w=>!(Number.isFinite(w)&&w>=0)))return undefined;
  const luckTarget=settings.goalMode==='luck'&&Number.isFinite(settings.luckTarget);
  // A strict gain must decide every ranking that is built. Auction rankings compare Luck and then
  // Bid Zone, Recovery, Energy, Tip and NPC; specialist sets break ties on the Main utility.
  const strictKeys:Array<typeof PRUNE_KEYS[number]>=[];
  if(activeSpecialists(settings).length){
    if(!luckTarget&&settings.luckWeight>0)strictKeys.push('luck');
    if(settings.recoveryWeight>0)strictKeys.push('recovery');
    if(settings.zoneWeight>0&&settings.zoneMultiplier2>0&&settings.zoneMultiplier3>0)strictKeys.push('zone');
  } else {
    if(!luckTarget)strictKeys.push('luck');
    strictKeys.push('zone','recovery','energy','tip','npc');
  }
  if(!strictKeys.length)return undefined;
  return {strict:PRUNE_KEYS.map(k=>strictKeys.includes(k)),luckTarget,arrowBand:settings.arrowPolicy!=='minimum'};
}
const pruneVector=(item:GearItem)=>{const st=combineStats([item]);return PRUNE_KEYS.map(k=>st[k]);};

/** Usable pieces worth enumerating. A piece is dropped only when a same-slot piece beats it in
 * every set it could join: at least as good on every scored stat and Mutated Luck contribution,
 * and strictly better on a stat every set ranking sees. A dropped piece never carries a
 * contextual effect, so no Best Set, tie or specialist set changes. Exact equals are both kept.
 * Non-monotone goals (a Luck target, an Arrow band) need equality on that stat instead. */
export function enumerableGear(gear:GearItem[],settings:AlgorithmSettings,pruneAbove=ENUMERATION_PRUNE_ABOVE):GearItem[] {
  const usable=gear.filter(g=>!g.needsReview);
  const count=(slot:string)=>usable.filter(g=>g.slot===slot).length;
  if(pruneAbove>0&&count('Head')*count('Back')*count('Wrist')<=pruneAbove)return usable;
  const rules=pruneRules(settings);
  if(!rules)return usable;
  const {strict,luckTarget,arrowBand}=rules;
  const dropped=new Set<GearItem>();
  for(const slot of SLOT_ORDER){
    const pieces=usable.filter(g=>g.slot===slot);
    if(pieces.length<2)continue;
    const vectors=pieces.map(pruneVector);
    const mutation=pieces.map(mutationLuckForItem), contextual=pieces.map(contextualEffect);
    const beats=(y:number,x:number)=>{
      const a=vectors[y],b=vectors[x];
      let better=false;
      for(let k=0;k<a.length;k++){if(a[k]<b[k])return false;if(strict[k]&&a[k]>b[k])better=true;}
      if(!better||mutation[y]<mutation[x])return false;
      if(luckTarget&&(a[0]!==b[0]||contextual[y]||mutation[y]!==mutation[x]))return false;
      return !arrowBand||a[1]===b[1];
    };
    for(let x=0;x<pieces.length;x++){
      if(contextual[x])continue;
      for(let y=0;y<pieces.length;y++)if(y!==x&&beats(y,x)){dropped.add(pieces[x]);break;}
    }
  }
  return dropped.size?usable.filter(g=>!dropped.has(g)):usable;
}

/** Companions for a piece in `slot`: one piece from each other slot (in Head, Back, Wrist
 * order). A pair is dropped when another pair beats it whatever the piece in `slot` is: the same
 * rule as enumerableGear, applied to the pair's combined stats. Each stat must be identical
 * piece by piece or clearly larger (by more than 1e-6), so rounding in a different order of
 * addition can never turn a dropped pair into a tie. */
export type CompanionPair=[GearItem,GearItem];
export function companionFront(gear:GearItem[],slot:Slot,settings:AlgorithmSettings):CompanionPair[] {
  const [s1,s2]=SLOT_ORDER.filter(s=>s!==slot);
  const usable=enumerableGear(gear.filter(g=>g.slot!==slot),settings);
  const first=usable.filter(g=>g.slot===s1),second=usable.filter(g=>g.slot===s2);
  const pairs:CompanionPair[]=first.flatMap(a=>second.map(b=>[a,b] as CompanionPair));
  const rules=pruneRules(settings);
  if(!rules||pairs.length<2)return pairs;
  const {strict,luckTarget,arrowBand}=rules;
  const vector=new Map(usable.map(g=>[g,pruneVector(g)]));
  const info=pairs.map(([a,b])=>({a:vector.get(a)!,b:vector.get(b)!,luck:vector.get(a)![0]+vector.get(b)![0],
    mutation:mutationLuckForItem(a)+mutationLuckForItem(b),contextual:contextualEffect(a)||contextualEffect(b)}));
  const beats=(q:typeof info[number],p:typeof info[number])=>{
    let better=false;
    for(let k=0;k<q.a.length;k++){
      if(q.a[k]===p.a[k]&&q.b[k]===p.b[k])continue;
      if(!((q.a[k]+q.b[k])-(p.a[k]+p.b[k])>1e-6))return false;
      if(luckTarget&&k===0)return false;
      if(arrowBand&&k===1)return false;
      if(strict[k])better=true;
    }
    if(!better||q.mutation<p.mutation)return false;
    return !luckTarget||(!q.contextual&&q.mutation===p.mutation);
  };
  // A pair can only be beaten by one with at least its Luck, so check those first.
  const byLuck=info.map((_,i)=>i).sort((x,y)=>info[y].luck-info[x].luck);
  return pairs.filter((_,p)=>{
    if(info[p].contextual)return true;
    for(const q of byLuck){
      if(info[q].luck<info[p].luck-1e-6)break;
      if(q!==p&&beats(info[q],info[p]))return false;
    }
    return true;
  });
}

function makeTrios(triples:Iterable<[GearItem,GearItem,GearItem]>,settings:AlgorithmSettings,ownStats=new Map<GearItem,GearStats>()):Trio[] {
  // Each item's stats (authentication included) are worked out once per call, not once per trio.
  const own=(item:GearItem)=>{ let stats=ownStats.get(item); if(!stats){stats=combineStats([item]);ownStats.set(item,stats);} return stats; };
  const sum=(a:GearStats,b:GearStats,c:GearStats):GearStats=>({
    luck:a.luck+b.luck+c.luck, energy:a.energy+b.energy+c.energy, tip:a.tip+b.tip+c.tip, walk:a.walk+b.walk+c.walk,
    vehicle:a.vehicle+b.vehicle+c.vehicle, recovery:a.recovery+b.recovery+c.recovery, zone:a.zone+b.zone+c.zone,
    arrowReduction:a.arrowReduction+b.arrowReduction+c.arrowReduction, npc:a.npc+b.npc+c.npc
  });
  const out:Trio[]=[];
  // Dynamic Luck needs an authenticated piece; without one it is the same for every set.
  const plain=dynamicLuck([],'Neutral','low'),setLuck=dynamicLuckCache('Neutral','low');
  for(const items of triples){
    const [h,b,w]=items,stats=sum(own(h),own(b),own(w)),authenticated=h.authenticated||b.authenticated||w.authenticated;
    out.push({items,stats,main:auctionUtilityOf(stats.luck+(authenticated?setLuck(items):plain),stats,settings),
      dist:arrowDistance(stats,settings),key:h.id+'|'+b.id+'|'+w.id,authenticated});
  }
  return out;
}

function allTrios(gear:GearItem[],settings:AlgorithmSettings,pruneAbove=ENUMERATION_PRUNE_ABOVE):Trio[] {
  const usable=enumerableGear(gear,settings,pruneAbove);
  const heads=usable.filter(g=>g.slot==='Head'), backs=usable.filter(g=>g.slot==='Back'), wrists=usable.filter(g=>g.slot==='Wrist');
  if(!heads.length||!backs.length||!wrists.length)return [];
  const triples:Array<[GearItem,GearItem,GearItem]>=[];
  for(const h of heads)for(const b of backs)for(const w of wrists)triples.push([h,b,w]);
  return makeTrios(triples,settings);
}

function makeResult(
  name:GearLoadoutName, trios:Trio[], utility:(trio:Trio,luck:number)=>number,
  settings:AlgorithmSettings, context?:MainAuctionContext, rationale='', requirePositive=false,
  dynamic:DynamicScenario|DynamicState='low', auction=false
):GearLoadoutResult|undefined {
  if(!trios.length)return undefined;
  // Auction sets: distance to the Arrow band first, then utility. Specialists: utility
  // first. Ties then fall to the Main priority (band distance, robust Main score), then IDs.
  const plain=dynamicLuck([],context??'Neutral',dynamic);
  const setLuck=dynamicLuckCache(context??'Neutral',dynamic);
  if(auction&&settings.goalMode!==undefined){
    // Auction sets rank on their stats alone: find the best and its ties without scoring every set.
    const luck=trios.map(t=>t.stats.luck+(t.authenticated?setLuck(t.items):plain));
    let b=0;
    for(let i=1;i<trios.length;i++){
      const c=compareGoalLuck(trios[i].stats,luck[i],trios[b].stats,luck[b],settings);
      if(c<0||(c===0&&trios[i].key.localeCompare(trios[b].key)<0))b=i;
    }
    const tiedItemIds=new Set<string>();
    for(let i=0;i<trios.length;i++)if(compareGoalLuck(trios[i].stats,luck[i],trios[b].stats,luck[b],settings)===0)for(const g of trios[i].items)tiedItemIds.add(g.id);
    const top=trios[b],stats={...top.stats,luck:luck[b]};
    const u=settings.goalMode==='luck'?(settings.arrowPolicy==='minimum'?-Math.abs(stats.luck-(settings.luckTarget??stats.luck)):-top.dist):utility(top,stats.luck);
    return {
      name,context,head:top.items[0],back:top.items[1],wrist:top.items[2],
      stats:{...top.stats,luck:top.stats.luck+dynamicLuck(top.items,context??'Neutral',dynamic)},utility:u,mainUtility:top.main,
      arrowDistance:top.dist,objectiveDistance:goalDistance(stats,settings),tiedItemIds,rationale
    };
  }
  const scored=trios.map(trio=>{
    const stats={...trio.stats,luck:trio.stats.luck+(trio.authenticated?dynamicLuck(trio.items,context??'Neutral',dynamic):plain)};
    return {trio,stats,u:auction&&settings.goalMode==='luck'?(settings.arrowPolicy==='minimum'?-Math.abs(stats.luck-(settings.luckTarget??stats.luck)):-trio.dist):utility(trio,stats.luck),rank:auction?goalDistance(stats,settings):0};
  });
  const tie=(x:Trio,y:Trio)=> compareAuctionSecondary(x.stats,y.stats);
  const better=(x:typeof scored[number],y:typeof scored[number])=>
    auction&&settings.goalMode!==undefined?(compareGoalStats(x.stats,y.stats,settings)||x.trio.key.localeCompare(y.trio.key))<0:
    x.rank!==y.rank?x.rank<y.rank:x.u!==y.u?x.u>y.u:auction&&tie(x.trio,y.trio)!==0?tie(x.trio,y.trio)<0:x.trio.dist!==y.trio.dist?x.trio.dist<y.trio.dist
      :x.trio.main!==y.trio.main?x.trio.main>y.trio.main:x.trio.key.localeCompare(y.trio.key)<0;
  let best=scored[0];
  for(const x of scored)if(better(x,best))best=x;
  if(requirePositive&&best.u<=1e-9)return undefined;
  const epsilon=1e-9;
  const tied=scored.filter(x=>auction&&settings.goalMode!==undefined?compareGoalStats(x.stats,best.stats,settings)===0:x.rank===best.rank&&x.trio.dist===best.trio.dist&&Math.abs(x.u-best.u)<=epsilon&&Math.abs(x.trio.main-best.trio.main)<=epsilon&&(!auction||tie(x.trio,best.trio)===0));
  const tiedItemIds=new Set(tied.flatMap(x=>x.trio.items.map(i=>i.id)));
  const items=best.trio.items,stats=best.trio.stats;
  return {
    name,context,head:items[0],back:items[1],wrist:items[2],
    stats:{...stats,luck:stats.luck+dynamicLuck(items,context??'Neutral',dynamic)},utility:best.u,mainUtility:best.trio.main,
    arrowDistance:best.trio.dist,objectiveDistance:best.rank,tiedItemIds,rationale
  };
}

export function buildGearLoadouts(
  gear:GearItem[], settings:AlgorithmSettings, dynamic:DynamicScenario|DynamicState='low',
  pruneAbove=ENUMERATION_PRUNE_ABOVE
):GearLoadoutCollection {
  return loadoutsFromTrios(allTrios(gear,settings,pruneAbove),settings,dynamic);
}

/** The same sets as buildGearLoadouts over `item` plus every other-slot piece, for each dynamic
 * state in turn, when `pairs` is companionFront of those pieces for item's slot (same settings). */
/** Each companion's own stats, kept with its pair list (pieces are not edited in place). */
const pairOwnStats=new WeakMap<CompanionPair[],Map<GearItem,GearStats>>();
export function buildCompanionLoadouts(
  item:GearItem, pairs:CompanionPair[], settings:AlgorithmSettings, dynamics:Array<DynamicScenario|DynamicState>
):GearLoadoutCollection[] {
  // Pairs hold the other two slots in Head, Back, Wrist order; the piece goes in its own place.
  const place=(a:GearItem,b:GearItem):[GearItem,GearItem,GearItem]=>item.slot==='Head'?[item,a,b]:item.slot==='Back'?[a,item,b]:[a,b,item];
  const triples=item.needsReview?[]:pairs.map(([a,b])=>place(a,b));
  let own=pairOwnStats.get(pairs);
  if(!own){own=new Map();pairOwnStats.set(pairs,own);}
  const trios=makeTrios(triples,settings,own);
  own.delete(item);
  const candidates=auctionCandidates(trios,settings);
  return dynamics.map(dynamic=>loadoutsFromTrios(trios,settings,dynamic,candidates));
}

/** Auction sets compare Arrow band distance first whenever the goal is not a Luck target inside
 * a band. That distance does not depend on context or dynamic state, so only the sets closest to
 * the band can be best or tied with the best. */
function auctionCandidates(trios:Trio[],settings:AlgorithmSettings):Trio[] {
  if(settings.goalMode===undefined)return trios;
  if(settings.arrowPolicy!=='minimum'&&settings.goalMode==='luck'&&Number.isFinite(settings.luckTarget))return trios;
  let closest=Infinity;
  for(const t of trios)if(t.dist<closest)closest=t.dist;
  return trios.filter(t=>t.dist===closest);
}

function loadoutsFromTrios(trios:Trio[],settings:AlgorithmSettings,dynamic:DynamicScenario|DynamicState,candidates=auctionCandidates(trios,settings)):GearLoadoutCollection {
  if(dynamic==='low')dynamic=defaultDynamicState(settings);
  const specialists=activeSpecialists(settings);
  // The set's Luck already includes its dynamic Luck for this context and state.
  const auction=(t:Trio,luck:number)=>auctionUtilityOf(luck,t.stats,settings);
  return {
    main:makeResult('Main Auction',candidates,auction,settings,'Neutral','Meet the Arrow minimum first, then maximise Luck, then Bid Zone. Other auction stats break equal choices.',false,dynamic,true),
    day:makeResult('Day Auction',candidates,auction,settings,'Day','Main Auction with Sunny effects active.',false,dynamic,true),
    night:makeResult('Night Auction',candidates,auction,settings,'Night','Main Auction with Nocturnal effects active.',false,dynamic,true),
    rain:makeResult('Rain Auction',candidates,auction,settings,'Rain','Main Auction with Raindrop effects active.',false,dynamic,true),
    drink:specialists.includes('Drink Prep')?makeResult('Drink Prep',trios,t=>drinkValue(t.stats,settings),settings,undefined,'Temporary set used while consuming an Energy Drink; Energy duration matters. Overcharged is auction-time Luck and is evaluated in Main sensitivity states instead.',true):undefined,
    grading:specialists.includes('Grading')?makeResult('Grading',trios,t=>gradeRerollValue(t.items),settings,undefined,'Temporary grading set; Lucky Grading is owned and Grade Re-Roll is valued against that distribution.',true):undefined,
    shop:specialists.includes('Shop / Idle')?makeResult('Shop / Idle',trios,t=>shopValue(t.stats,settings),settings,undefined,'Optional selling set for deliberate shop/idle sessions; Tip Chance and NPC Offers matter.',true):undefined
  };
}

export function membershipsForItem(
  item:GearItem, loadouts:GearLoadoutCollection, scenario?:string
):GearLoadoutMembership[] {
  const memberships:GearLoadoutMembership[]=[];
  const entries=Object.values(loadouts).filter(Boolean) as GearLoadoutResult[];
  for(const loadout of entries){
    if(loadout.tiedItemIds.has(item.id)){
      const selected=[loadout.head.id,loadout.back.id,loadout.wrist.id].includes(item.id);
      memberships.push({loadout:loadout.name,context:loadout.context,scenario,tied:!selected,selected});
    }
  }
  return memberships;
}

/** Short reasons shown beside each item; the engine behind them is not shown. */
export type RetentionReason =
  | 'Current Best Set' | 'Tied with Best Set' | 'High Luck alternative' | 'High Arrow alternative'
  | 'Useful Luck/Arrow balance' | 'Valuable authentication' | 'Valuable mutation' | 'Focused potential'
  | 'Unconfirmed stats — verify in game' | 'Locked by you' | 'Strong future certificate target' | 'Needed for a full set' | 'Not needed in any best set';

const VALUABLE_EFFECTS = new Set(['Sunny','Nocturnal','Overcharged','Raindrop','Focused','Mutated Luck','Golden Hour','Drought Breaker','Luck Frenzy','Featherweight']);

function buildMembershipMap(gear:GearItem[],settings:AlgorithmSettings):Map<string,GearLoadoutMembership[]> {
  const map=new Map<string,GearLoadoutMembership[]>();
  for(const state of RETENTION_DYNAMIC_STATES){
    const loadouts=buildGearLoadouts(gear,settings,state);
    // Only auction sets protect items; there are no user-facing specialist sets.
    const auction={main:loadouts.main,day:loadouts.day,night:loadouts.night,rain:loadouts.rain};
    for(const item of gear){
      for(const membership of membershipsForItem(item,auction,state.label)){
        const list=map.get(item.id)??[];
        if(!list.some(m=>m.loadout===membership.loadout))list.push(membership);
        map.set(item.id,list);
      }
    }
  }
  return map;
}

/**
 * Equip / Keep / Safe to discard for every item, with one short reason each.
 *
 * KEEP when the item is in or tied with the Best Set, belongs to any optimal Neutral, Day,
 * Night or Rain set in any dynamic state, is a favourite, carries an effect whose value is
 * unresolved, or could become part of the best set if one new piece arrived in another slot
 * (see retention.ts). SAFE TO DISCARD additionally requires a componentwise same-slot
 * replacement proof valid with arbitrary companions. Unproven alternatives are kept. Items targeted
 * by a certificate are kept by the screens, which know the certificate queue.
 */
export function analyseGearRetention(gear:GearItem[],settings:AlgorithmSettings):ItemAnalysis[] {
  const issues=algorithmIssues(settings);
  if(issues.length)return gear.map(item=>({item,verdict:'KEEP',
    reason:'Invalid settings: '+issues.join('; '),
    standalone:scoreStandalone(item,settings),currentlyEquipped:false,loadoutMemberships:[]}));
  const best=buildGearLoadouts(gear,settings,'low').main;
  const bestIds=new Set(best?[best.head.id,best.back.id,best.wrist.id]:[]);
  const bestInSlot=(slot:GearItem['slot'])=>best?[best.head,best.back,best.wrist].find(g=>g.slot===slot):undefined;
  const memberships=buildMembershipMap(gear,settings);
  // Samples are explanatory only; the exact replacement proof governs disposal.
  const sweep={plain:new Set<string>(),mutation:new Set<string>()};
  return gear.map(item=>{
    const standalone=scoreStandalone(item,settings);
    const loadoutMemberships=memberships.get(item.id)??[];
    const result=(verdict:ItemAnalysis['verdict'],reason:RetentionReason)=>({item,verdict,reason,standalone,currentlyEquipped:verdict==='EQUIP',loadoutMemberships});
    const effect=item.authenticated?canonicalEffect(item.authentication.effect):'';
    if(item.needsReview)return result('KEEP','Unconfirmed stats — verify in game');
    if(bestIds.has(item.id))return result('EQUIP','Current Best Set');
    if(best?.tiedItemIds.has(item.id))return result('KEEP','Tied with Best Set');
    if(item.favourite)return result('KEEP','Locked by you');
    if(hasUnknownEffect(item))return result('KEEP',effect==='Focused'?'Focused potential':'Valuable authentication');
    const profile=():RetentionReason=>{
      const current=bestInSlot(item.slot);
      if(!current)return 'Useful Luck/Arrow balance';
      const a=effectiveItemStats(item),b=effectiveItemStats(current);
      if(a.luck>b.luck+1e-9&&a.arrowReduction<b.arrowReduction-1e-9)return 'High Luck alternative';
      if(a.arrowReduction>b.arrowReduction+1e-9&&a.luck<b.luck-1e-9)return 'High Arrow alternative';
      return 'Useful Luck/Arrow balance';
    };
    if(loadoutMemberships.length)return result('KEEP',VALUABLE_EFFECTS.has(effect)?'Valuable authentication':profile());
    if(sweep.plain.has(item.id))return result('KEEP',VALUABLE_EFFECTS.has(effect)?'Valuable authentication':profile());
    // Kept only once a Premium certificate gives Heads Mutated Luck: a Head is then itself
    // the certificate target; a Back or Wrist is kept for the Luck its mutation would add.
    if(sweep.mutation.has(item.id))return result('KEEP',item.slot==='Head'?'Strong future certificate target':'Valuable mutation');
    // Without a full Head + Back + Wrist set nothing can be proven unnecessary yet.
    if(!best)return result('KEEP','Needed for a full set');
    if(hasSafeReplacement(item,gear,settings))return result('SAFE TO DISCARD','Not needed in any best set');
    if(VALUABLE_EFFECTS.has(effect))return result('KEEP','Valuable authentication');
    if(mutationLuckForItem(item)>mutationLuckForItem(bestInSlot(item.slot)??item))return result('KEEP',item.slot==='Head'?'Strong future certificate target':'Valuable mutation');
    return result('KEEP',profile());
  });
}

/** The owner's selected effect assumptions, shared by screens and calculations. */
export function defaultDynamicState(settings:AlgorithmSettings):DynamicState & {intermissionLuck:number} {
  return {droughtbreakerStacks:0,goldenHourLuck:100,luckFrenzyUptime:0,drinkLuckBoost:0,intermissionLuck:0,label:'Fixed auction bonuses'};
}
/** Lower is better. No secondary stat can buy away a point of Luck. */
export function compareAuctionSecondary(a:GearStats,b:GearStats):number {
  return b.zone-a.zone || b.recovery-a.recovery || b.energy-a.energy || b.tip-a.tip || b.npc-a.npc;
}
