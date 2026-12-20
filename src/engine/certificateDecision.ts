import type { AppData, AuthModelEntry, GearItem, GearStats, MainAuctionContext, OwnedCertificate, Slot } from '../types';
import { canonicalEffect, certificateAdvisable, certificateFamily, currentPool } from '../authentication';
import {
  buildGearLoadouts,
  auctionUtilityOf, buildCompanionLoadouts, companionFront, dynamicLuckCache, type CompanionPair,
  compareGoalStats,
  compareAuctionSecondary,
  gradeRerollExpectedValueGainPct,
  LUCKY_GRADING,
  mainAuctionUtility,
  mutationLuckForItem,
  type DynamicScenario
} from './gearLoadouts';
import { catalogueRowsFor } from './authModel';
import { algorithmIssues } from './settingsValidation';
import { MODEL_ASSUMPTIONS } from './modelAssumptions';
import { arrowNeeded, CALCULATED_RANK_EFFECTS, isUnwanted, preferenceOrder, preferenceRank, wantedChance, wantedEffects } from './certificatePolicy';
import { arrowTargetBand, combineStats, effectiveItemStats } from './scoring';

/**
 * Certificate decisions sit on top of the one authoritative loadout engine. For every
 * outcome a certificate can roll on an item, the item is rebuilt with that roll, put back
 * into the inventory, and the Neutral, Day, Night and Rain auction sets are re-optimised
 * (Head x Back x Wrist) with the Arrow band ranked first. A roll counts as an improvement
 * only when that complete re-optimised result is better than doing nothing.
 *
 * Effect selection assumes equal probability for each canonical outcome on a slot;
 * this is a model assumption, not independently verified game odds.
 * Roll history and range priors only shape how strong a roll is, never which effect.
 */

export type CertificateDecisionVerdict = 'USE' | 'CONSIDER' | 'HOLD' | 'DO NOT USE';

/** Dynamic sensitivity states. Cautious decides safety, central only orders candidates,
 * favourable shows upside. None of them is a claimed average game state. */
export interface StateRange { cautious: number; central: number; favourable: number }

export interface CertificateOutcomeDefinition {
  effect: string;
  slot: Slot | 'Any';
  min?: number;
  typical?: number;
  max?: number;
  confidence: number;
  modeledMechanic: boolean;
  modelEntryId: string;
}

export interface ResultingLoadout {
  context: MainAuctionContext;
  head: GearItem;
  back: GearItem;
  wrist: GearItem;
  arrow: number;
  inBand: boolean;
  arrowDistance?: number;
  objectiveDistance?: number;
  goalSecondary?: number;
  recovery?: number;
  tip?: number;
  npc?: number;
  luck: number;
  zone: number;
  energy: number;
}

export interface CalculatedRank {
  effect: string;
  defaultRank?: number;
  calculatedRank?: number;
  /** Calculated Luck contribution, only when the mechanic makes it computable. */
  contribution?: number;
  reason: string;
}

export interface CertificateTargetDecision {
  item: GearItem;
  verdict: CertificateDecisionVerdict;
  /** Share of equally likely outcomes this profile wants (context-sensitive for Arrow). */
  wantedChancePct: number;
  /** Share of outcomes that are real but unwanted; they stay in the odds and the downside. */
  unwantedOutcomePct: number;
  arrowNeeded: boolean;
  currentArrow: number;
  currentArrowInBand: boolean;
  /** Distribution-free chance bounds for the selected Neutral best set, with fixed bonuses.
   * Each effect has mass 1/N; no roll-strength distribution is assumed. */
  selectedNeutralChanceLowerPct: number;
  selectedNeutralChanceUpperPct: number;
  /** Chance the best re-optimised loadout improves, per dynamic state (resolved outcomes only). */
  improveChancePct: StateRange;
  /** Conservative lower bounds of improveChancePct after numerical integration error. */
  improveChanceLowerPct: StateRange;
  /** Upper bound including unresolved outcomes that could help. */
  improveChanceUpperPct: number;
  worseChancePct: StateRange;
  /** Cautious-state worse chance, including unresolved outcomes that replace a valued authentication. */
  worseChanceUpperPct: number;
  safeInCautious: boolean;
  /** Resolved-only mean change of the Neutral auction set, per state. */
  expectedMainChangePct: StateRange;
  /** Resolved-only mean of the largest auction-set gain, per state; orders candidates. */
  expectedBestGainPct: StateRange;
  unresolvedOutcomeMassPct: number;
  unresolvedEffects: string[];
  numericalProbabilityErrorPct: number;
  outcomeLikelihoods: Array<{ effect: string; probability: number }>;
  /** Per outcome: its equal probability, whether it is wanted, and how often it improves. */
  outcomes: OutcomeSummary[];
  confidencePct: number;
  currentAuthentication?: { effect: string; value: number; rank?: { rank: number; of: number; higher: string[] }; calculated: boolean };
  /** Best roll; its loadout is from the cautious state when it helps there, else the central one. */
  bestRoll?: { effect: string; label: string; gainPct: number; loadout: ResultingLoadout; state: 'cautious' | 'central'; preference: number };
  calculatedRanks: CalculatedRank[];
  reasons: string[];
}

export interface OutcomeSummary {
  effect: string;
  probability: number;
  wanted: boolean;
  unresolved: boolean;
  /** Conditional on this effect: 100 only when every supported strength wins;
   * an unproved or unknown strength keeps the upper bound at 100. */
  selectedNeutralChanceLowerPct: number;
  selectedNeutralChanceUpperPct: number;
  /** Share of this outcome's roll strengths that improve the best loadout, per state. */
  improvePct: StateRange;
  /** Largest central-state gain any strength of this outcome reaches (%). */
  bestGainPct: number;
}

export interface OwnedCertificateDecision {
  certificate: OwnedCertificate;
  verdict: CertificateDecisionVerdict;
  recommendedTarget?: CertificateTargetDecision;
  targets: CertificateTargetDecision[];
  modelNotes: string[];
}

type RollSupport = {
  value:number;
  weight:number;
  unresolved:boolean;
  label?:string;
  /** Continuous-prior quadrature only; empirical samples never carry integration error. */
  integrationCellMass?:number;
  interval?: { min:number; max:number };
};

type Loadouts = ReturnType<typeof buildGearLoadouts>;
type Loadout = NonNullable<Loadouts['main']>;
type Baselines = Record<DynamicScenario, Loadouts>;

const STATES: DynamicScenario[] = ['low', 'central', 'high'];
const AUCTION_KEYS = ['main', 'day', 'night', 'rain'] as const;

/** Effects whose loadout contribution is fully mapped (some, by design, at zero). */
const MODELLED_MECHANICS = new Set([
  'Luck','Bid Recovery','Bid Arrow Speed','Bid Zone Width','Energy Drink Time','Tip Chance','NPC Offers Bonus','Walkspeed',
  'Sunny','Nocturnal','Overcharged','Raindrop','Time Keeper','Connected',
  'Mutated Luck','Golden Hour','Drought Breaker','Club Pact','Temporal Split',
  'Auto X-Ray','Grade Re-Roll','Luck Frenzy','Featherweight','Second Chance','Steady Hand'
]);

const CONFIDENCE_VALUE:Record<AuthModelEntry['confidence'],number>={
  Unknown:.20, Low:.40, Medium:.65, High:.82, Empirical:.95
};

/** Roll-strength prior strength only; it never affects which effect is rolled. */
const PRIOR_STRENGTH=MODEL_ASSUMPTIONS.certificate.priorStrength;

export { gradeRerollExpectedValueGainPct, mutationLuckForItem, LUCKY_GRADING, mainAuctionUtility };

function outcomesFor(data:AppData,cert:OwnedCertificate,slot:Slot):CertificateOutcomeDefinition[] {
  return catalogueRowsFor(data.authModel,cert.type,slot).map(entry=>({
    effect:entry.outcome,
    slot:entry.slot,
    min:entry.min,
    typical:entry.typical,
    max:entry.max,
    confidence:CONFIDENCE_VALUE[entry.confidence],
    modeledMechanic:MODELLED_MECHANICS.has(entry.outcome),
    modelEntryId:entry.id
  }));
}

/** Equal probability across the canonical pool: 1 / number of outcomes, whatever the history. */
export function certificateOutcomeLikelihoods(_data:AppData,cert:OwnedCertificate,slot:Slot):Array<{effect:string;probability:number}> {
  const pool=currentPool(cert.type,slot);
  return pool.map(effect=>({effect,probability:1/pool.length}));
}

function rollMatchesCertificate(r:AppData['rollLog'][number],cert:OwnedCertificate):boolean {
  if(r.certificateInventoryType)return r.certificateInventoryType===cert.type;
  if(cert.type==='Wooden Certificate of Authenticity')return r.certificateType==='Normal Certificate of Authenticity';
  if(cert.type==='Premium Certificate of Authenticity')return r.certificateType==='Premium Certificate of Authenticity';
  if(cert.type==='Limited Certificate of Authenticity')return r.certificateType==='Limited Certificate of Authenticity';
  return false;
}

/** Only fully matching grade + mutation observations are exact evidence.
 * Unknown metadata has limited transferability; explicit mismatches are excluded.
 */
function evidenceWeight(roll:AppData['rollLog'][number],cert:OwnedCertificate):number {
  if(!rollMatchesCertificate(roll,cert))return 0;
  let weight=1;
  if(cert.gradeStars===undefined||roll.certificateGradeStars===undefined)weight*=.20;
  else if(cert.gradeStars!==roll.certificateGradeStars)return 0;
  const wanted=(cert.mutation??'').trim().toLowerCase();
  const observed=(roll.certificateMutation??'').trim().toLowerCase();
  if(wanted&&observed&&wanted!==observed)return 0;
  if(wanted!==observed)weight*=.20;
  return weight;
}

/** Remove roll-derived samples before treating a row as provenance-free legacy evidence.
 * Any rows aggregate every slot: even excluded grades/mutations and other slots
 * must be stripped here, then admitted only through evidenceWeight above.
 */
function modelOnlyObservations(row:AuthModelEntry,data:AppData):{values:number[];count:number} {
  const represented=data.rollLog.filter(r=>r.certificateType===row.certificateType&&
    (!row.certificateInventoryType||rollMatchesCertificate(r,{type:row.certificateInventoryType} as OwnedCertificate))&&
    (row.slot==='Any'||r.slot===row.slot)&&canonicalEffect(r.newAuthentication)===canonicalEffect(row.outcome));
  const values=(row.observedValues??[]).filter(Number.isFinite);
  for(const roll of represented){
    const index=values.findIndex(value=>Math.abs(value-roll.newValue)<1e-9);
    if(index>=0)values.splice(index,1);
  }
  return {values,count:Math.max(0,(row.observedSampleCount??0)-represented.length)};
}

function effectNeedsNumericMagnitude(effect:string):boolean {
  return ![
    'Mutated Luck','Golden Hour','Club Pact','Club Packed','Temporal Split',
    'Auto X-Ray','Featherweight','Second Chance','Steady Hand','Time Keeper',
    'Timekeeper','Connected','Walkspeed'
  ].includes(effect);
}

function normalizedPriorWeights(values:number[],min:number,max:number,typical?:number):number[] {
  if(typical===undefined||!Number.isFinite(typical)||typical<=min||typical>=max){
    return values.map(()=>1/values.length);
  }
  // Exact bin masses of the configured tent + .15 density, including bins
  // crossing an off-grid mode. Only utility evaluation uses midpoint nodes.
  const primitive=(value:number)=>value<=typical
    ?(value-min)**2/(2*(typical-min))
    :(typical-min)/2+(value-typical)-(value-typical)**2/(2*(max-typical));
  const width=(max-min)/values.length;
  const raw=values.map((_,i)=>.15*width+primitive(min+(i+1)*width)-primitive(min+i*width));
  const total=raw.reduce((a,b)=>a+b,0)||1;
  return raw.map(x=>x/total);
}

export function empiricalSupports(values:number[],mass:number):Array<{value:number;weight:number}> {
  if(!values.length||mass<=0)return [];
  // Aggregate equal values only: preserve every realised frequency and tail.
  const counts=new Map<number,number>();
  for(const value of values)counts.set(value,(counts.get(value)??0)+1);
  return [...counts].sort(([a],[b])=>a-b)
    .map(([value,count])=>({value,weight:mass*count/values.length}));
}

function rollSupports(def:CertificateOutcomeDefinition,data:AppData,slot:Slot,cert:OwnedCertificate,target?:GearItem,dense=false):RollSupport[] {
  // Fixed/state-controlled mechanics do not use the rolled number for auction value.
  // Golden Hour's owned value is a charging rate, not its +100 maximum Luck.
  if(!effectNeedsNumericMagnitude(def.effect)&&def.modeledMechanic){
    return [{value:0,weight:1,unresolved:false}];
  }
  const relevant=data.rollLog
    .filter(r=>r.slot===slot&&canonicalEffect(r.newAuthentication)===def.effect&&rollMatchesCertificate(r,cert)&&Number.isFinite(r.newValue));
  const exact=relevant.filter(r=>evidenceWeight(r,cert)===1);
  const partial=relevant.filter(r=>evidenceWeight(r,cert)>0&&evidenceWeight(r,cert)<1);
  // Exact observations carry empirical mass. Incomplete metadata is a weak
  // sensitivity signal, not equivalent to an exact same-grade/mutation roll.
  const observed=exact.map(r=>r.newValue);
  const legacyEntry=data.authModel.find(m=>m.id===def.modelEntryId);
  const legacyValues=observed.length||cert.gradeStars!==undefined||Boolean(cert.mutation)
    ?[]:legacyEntry?modelOnlyObservations(legacyEntry,data).values:[];
  const fallbackValues=partial.map(r=>r.newValue).concat(legacyValues);

  const mechanicUnknown=!def.modeledMechanic;

  if(def.min!==undefined&&def.max!==undefined&&Number.isFinite(def.min)&&Number.isFinite(def.max)){
    const min=Math.min(def.min,def.max);
    const max=Math.max(def.min,def.max);
    // Real observations outside the configured range are model-conflict evidence,
    // not data to silently discard. Include them in the empirical support.
    const exactMass=observed.length/(PRIOR_STRENGTH+observed.length);
    const weakMass=exactMass>0?0:Math.min(.15,fallbackValues.length/(PRIOR_STRENGTH*8+fallbackValues.length));
    const empiricalMass=exactMass+weakMass;
    const priorMass=1-empiricalMass;

    // Midpoint quadrature represents a continuous prior without inventing atoms
    // at legal extrema. Uniform prior nodes each carry 1% of prior mass.
    const count=min===max?1:dense?100:5;
    const priorValues=Array.from({length:count},(_,i)=>min+(max-min)*((i+.5)/count));
    const priorWeights=normalizedPriorWeights(priorValues,min,max,def.typical);
    const maxCellMass=min===max?0:priorMass*Math.max(...priorWeights);
    const prior:RollSupport[]=priorValues.map((value,i)=>({value,weight:priorMass*priorWeights[i],unresolved:mechanicUnknown,integrationCellMass:maxCellMass,
      ...(min===max?{}:{interval:{min:min+(max-min)*i/count,max:min+(max-min)*(i+1)/count}})}));
    // Zero-weight endpoint evaluations bound the monotone utility variation in
    // each numeric effect. They are bounds, never endpoint probability atoms.
    if(min!==max)prior.push(...[min,max].map(value=>({value,weight:0,unresolved:mechanicUnknown,integrationCellMass:maxCellMass})));
    const empirical:RollSupport[]=[
      ...empiricalSupports(observed,exactMass),
      ...empiricalSupports(fallbackValues,weakMass)
    ].map(x=>({...x,unresolved:mechanicUnknown}));
    if(def.effect==='Bid Arrow Speed'){
      const candidates=new Set<number>();
      for(const item of target?[target]:data.gear.filter(g=>g.slot===slot))for(const pair of companionPairs(data,item)){
        const needed=item.stats.arrowReduction+pair.arrow-data.settings.arrowTargetMin;
        if(needed>=min&&needed<=max)candidates.add(needed);
      }
      for(const value of candidates)prior.push({value,weight:0,unresolved:mechanicUnknown,integrationCellMass:maxCellMass});
    }
    return [...prior,...empirical].filter(x=>x.weight>1e-12||Boolean(x.integrationCellMass));
  }

  if(observed.length||fallbackValues.length){
    // Observations without a configured/legal range are evidence about realised values,
    // not proof of the full roll distribution. Keep the branch unresolved.
    return empiricalSupports(observed.length?observed:fallbackValues,1).map(x=>({...x,unresolved:true}));
  }

  const kind=certificateFamily(cert.type);
  const inventoryValues=data.gear
    .filter(g=>g.slot===slot&&g.authentication.kind===kind&&canonicalEffect(g.authentication.effect)===def.effect)
    .map(g=>g.authentication.value)
    .filter(v=>Number.isFinite(v)&&v!==0);
  if(inventoryValues.length){
    // Existing owned examples can inform plausible magnitude, but cannot establish
    // the complete future roll range on their own.
    const supports=empiricalSupports(inventoryValues,1);
    return supports.map(x=>({...x,unresolved:true}));
  }

  return [{
    value:0,
    weight:1,
    unresolved:true,
    label:def.modeledMechanic
      ?def.effect+' magnitude unresolved'
      :def.effect+' mechanic is not yet mapped into loadout utility'
  }];
}

function replaceAuthentication(item:GearItem,cert:OwnedCertificate,effect:string,value:number):GearItem {
  const kind=certificateFamily(cert.type);
  return {...item,authenticated:true,authentication:{kind,effect,value}};
}


function pct(after:number|undefined,before:number|undefined):number {
  const a=after??0;
  const b=before??0;
  if(Math.abs(b)<1e-9)return a-b;
  return (a-b)/Math.abs(b)*100;
}

/** Moving nearer to or further from the Arrow band outranks any score change, so it is
 * the largest possible change, with its sign. At equal distance the change is the score change. */
export const ARROW_BAND_CHANGE_PCT=100;

function auctionChangePct(after:Loadout|undefined,before:Loadout|undefined):number {
  if(!after||!before)return after?ARROW_BAND_CHANGE_PCT:before?-ARROW_BAND_CHANGE_PCT:0;
  if(Math.abs((after.objectiveDistance??after.arrowDistance)-(before.objectiveDistance??before.arrowDistance))>1e-9)return (after.objectiveDistance??after.arrowDistance)<(before.objectiveDistance??before.arrowDistance)?ARROW_BAND_CHANGE_PCT:-ARROW_BAND_CHANGE_PCT;
  if(Math.abs(after.utility-before.utility)>1e-9)return pct(after.utility,before.utility);
  const fields=['zone','recovery','energy','tip','npc'] as const;
  for(const field of fields)if(Math.abs(after.stats[field]-before.stats[field])>1e-9)return pct(after.stats[field],before.stats[field]);
  return pct(after.stats.luck,before.stats.luck);
}

/** A replacement changes only trios containing the target. Reuse the best unaffected
 * trio for each auction set instead of enumerating it for every roll value. */
function mergeLoadouts(a:Loadouts,b:Loadouts):Loadouts {
  const out:Loadouts={};
  for(const key of AUCTION_KEYS){
    const x=a[key],y=b[key];
    if(!x||!y){out[key]=x??y;continue;}
    const id=(v:Loadout)=>[v.head.id,v.back.id,v.wrist.id].join('|');
    // Same order as buildGearLoadouts: Arrow band distance, utility, robust Main score, IDs.
    const order=(x.objectiveDistance??x.arrowDistance)-(y.objectiveDistance??y.arrowDistance)||y.utility-x.utility||compareAuctionSecondary(x.stats,y.stats)||y.stats.luck-x.stats.luck||y.mainUtility-x.mainUtility||id(x).localeCompare(id(y));
    out[key]=order<=0?x:y;
  }
  return out;
}

function auctionOnly(loadouts:Loadouts):Loadouts {
  return {main:loadouts.main,day:loadouts.day,night:loadouts.night,rain:loadouts.rain};
}

const auctionSettings=(data:AppData)=>({...data.settings,drinkPriority:0,gradingPriority:0,shopPriority:0});
function auctionLoadouts(gear:GearItem[],data:AppData,state:DynamicScenario):Loadouts {
  return auctionOnly(buildGearLoadouts(gear,auctionSettings(data),state));
}
/** Work shared by every target within one analysis call. Nothing is kept between calls, so an
 * inventory edited in place is always read afresh. */
interface AnalysisScope { data:AppData; pairs:Map<Slot,PairInfo[]>; fronts:Map<Slot,CompanionPair[]> }
let scope:AnalysisScope|undefined;
function scoped<T>(data:AppData,run:()=>T):T {
  if(scope)return run();
  scope={data,pairs:new Map(),fronts:new Map()};
  try{return run();}finally{scope=undefined;}
}
function companionsFor(data:AppData,slot:Slot):CompanionPair[] {
  const shared=scope?.data===data?scope:undefined;
  const cached=shared?.fronts.get(slot);if(cached)return cached;
  const pairs=companionFront(data.gear.filter(g=>g.slot!==slot),slot,auctionSettings(data));
  shared?.fronts.set(slot,pairs);
  return pairs;
}

interface StateOutcome {
  /** Signed change of the Neutral set (±100 when the Arrow band distance changes). */
  mainChange:number;
  /** Largest valid gain across Neutral, Day, Night and Rain (0 when none). */
  bestGain:number;
  bestContext:typeof AUCTION_KEYS[number];
  improves:boolean;
  worse:boolean;
}

/** One complete hypothetical: is the best re-optimised set better than doing nothing? */
function judge(before:Loadouts,after:Loadouts,data:AppData,eligible:boolean):StateOutcome {
  const tolerance=data.settings.mainMaterialLossPct;
  const main=auctionChangePct(after.main,before.main);
  // Neutral is the primary safeguard: never further from the band, never a material loss.
  const mainOK=Boolean(after.main&&before.main)&&(after.main!.objectiveDistance??after.main!.arrowDistance)<=(before.main!.objectiveDistance??before.main!.arrowDistance)+1e-9&&main>=-tolerance-1e-9;
  let bestGain=0,bestContext:StateOutcome['bestContext']='main',anyLower=false;
  for(const key of AUCTION_KEYS){
    const x=after[key],y=before[key];
    const change=auctionChangePct(x,y);
    if(change<-1e-4)anyLower=true;
    // A contextual gain counts only while that set stays as close to the band as before
    // (inside it whenever an in-band set exists, since sets rank by band distance first).
    const bandOK=Boolean(x&&y)&&(x!.objectiveDistance??x!.arrowDistance)<=(y!.objectiveDistance??y!.arrowDistance)+1e-9;
    if(bandOK&&change>bestGain+1e-12){bestGain=change;bestContext=key;}
  }
  const gain=bestGain>1e-4;
  return {
    mainChange:main,bestGain,bestContext,
    improves:eligible&&mainOK&&gain&&!anyLower,
    worse:!mainOK||anyLower
  };
}

type Branch = {
  p:number;
  effect:string;
  value:number;
  integrationGroup?:string;
  integrationCellMass:number;
  unresolved:boolean;
  potential:boolean;
  confidence:number;
  label:string;
  states?:Record<DynamicScenario,StateOutcome>;
  next?:Record<DynamicScenario,Loadouts>;
  edges?: [Record<DynamicScenario,StateOutcome>,Record<DynamicScenario,StateOutcome>];
  certified?:boolean;
  mainLower?:number;
};

/** Cell probability bounds: endpoints certify monotone regions; every unproved cell
 * contributes its entire probability mass to uncertainty, even if all samples agree. */
function integrationError(branches:Branch[],pick:(b:Branch)=>number):number {
  return branches.reduce((sum,b)=>{
    if(!b.edges||b.unresolved||b.p<=0)return sum;
    if(!b.certified)return sum+b.p;
    const mid=pick(b),values=b.edges.map(states=>pick({...b,states}));
    return sum+b.p*Math.max(...values.map(value=>Math.abs(value-mid)));
  },0);
}

/** Every pair from the other two slots, with its summed stats worked out once per inventory. */
interface PairInfo { items:[GearItem,GearItem]; own:GearStats; arrow:number }
function companionPairs(data:AppData,item:GearItem):PairInfo[] {
  const shared=scope?.data===data?scope:undefined;
  const cached=shared?.pairs.get(item.slot);if(cached)return cached;
  const slots=(['Head','Back','Wrist'] as Slot[]).filter(slot=>slot!==item.slot);
  const first=data.gear.filter(g=>!g.needsReview&&g.slot===slots[0]),second=data.gear.filter(g=>!g.needsReview&&g.slot===slots[1]);
  const own=new Map(first.concat(second).map(g=>[g,combineStats([g])]));
  const pairs=first.flatMap(a=>second.map(b=>{
    const x=own.get(a)!,y=own.get(b)!;
    return {items:[a,b] as [GearItem,GearItem],arrow:effectiveItemStats(a).arrowReduction+effectiveItemStats(b).arrowReduction,
      own:{luck:x.luck+y.luck,energy:x.energy+y.energy,tip:x.tip+y.tip,walk:x.walk+y.walk,vehicle:x.vehicle+y.vehicle,
        recovery:x.recovery+y.recovery,zone:x.zone+y.zone,arrowReduction:x.arrowReduction+y.arrowReduction,npc:x.npc+y.npc}};
  }));
  shared?.pairs.set(item.slot,pairs);
  return pairs;
}

/** Arrow is nonmonotone across its band. Certify only cells in which no affected
 * trio crosses either edge, and either an in-band trio exists throughout or every
 * affected trio is on the same side. Mixed-side envelopes remain uncertain. */
function certifiedCell(data:AppData,item:GearItem,effect:string,min:number,max:number):boolean {
  if(data.settings.goalMode==='luck')return false;
  if(effect!=='Bid Arrow Speed')return true;
  const band=arrowTargetBand(data.settings);
  let inside=false,below=false,above=false;
  for(const pair of companionPairs(data,item)){
    const base=item.stats.arrowReduction+pair.arrow;
    const lo=base-max,hi=base-min;
    if(lo>=band.min&&hi<=band.max)inside=true;
    else if(hi<band.min)below=true;
    else if(lo>band.max)above=true;
    else return false;
  }
  return inside||!(below&&above);
}

/** Lower utility bound for an uncertified Arrow cell. Each individual trio's utility
 * is monotone in numeric Arrow; its minimum is at an endpoint. The chosen optimum
 * can never have utility below the minimum of every candidate. Band losses are -100. */
function cellMainLower(data:AppData,item:GearItem,cert:OwnedCertificate,effect:string,min:number,max:number,before:Loadout,unaffected:Loadouts):number {
  if(data.settings.goalMode==='luck')return -Infinity;
  let floor=unaffected.main?.utility??Infinity;
  // mainAuctionUtility([...pair, changed]) for every pair, with the stats summed in the same order.
  const setLuck=dynamicLuckCache('Neutral','low'),pairs=companionPairs(data,item);
  for(const value of [min,max]){
    const changed=replaceAuthentication(item,cert,effect,value),c=combineStats([changed]);
    for(const {items:[first,second],own:p} of pairs){
      const stats:GearStats={luck:p.luck+c.luck,energy:p.energy+c.energy,tip:p.tip+c.tip,walk:p.walk+c.walk,vehicle:p.vehicle+c.vehicle,
        recovery:p.recovery+c.recovery,zone:p.zone+c.zone,arrowReduction:p.arrowReduction+c.arrowReduction,npc:p.npc+c.npc};
      floor=Math.min(floor,auctionUtilityOf(stats.luck+setLuck([first,second,changed]),stats,data.settings));
    }
  }
  return Math.min(-ARROW_BAND_CHANGE_PCT,pct(floor,before.utility));
}

/** An unaffected optimum is an exact safety witness for arbitrary replacement effects. */
function noLoss(before:Loadouts,after:Loadouts):boolean {
  return AUCTION_KEYS.every(key=>{
    const a=after[key],b=before[key];
    return Boolean(a&&b)&&((a!.objectiveDistance??a!.arrowDistance)<(b!.objectiveDistance??b!.arrowDistance)-1e-9||
      (Math.abs((a!.objectiveDistance??a!.arrowDistance)-(b!.objectiveDistance??b!.arrowDistance))<=1e-9&&(a!.utility>b!.utility+1e-9||Math.abs(a!.utility-b!.utility)<=1e-9&&(compareAuctionSecondary(a!.stats,b!.stats)||b!.stats.luck-a!.stats.luck)<=0)));
  });
}

const NATIVE_STAT_LABEL:Record<string,string>={luck:'Luck',zone:'Bid Zone Width',energy:'Energy Drink Time',arrowReduction:'Bid Arrow',recovery:'Bid Recovery',tip:'Tip Chance',npc:'NPC Offers',walk:'Walkspeed',vehicle:'Vehicle'};

/** Focused targets the accessory's strongest native stat. Its exact boost is unresolved, so
 * only the target is reported, never an invented amount. */
export function focusedTarget(item:GearItem):{stat:keyof GearItem['stats'];label:string;value:number}|undefined {
  const entries=(Object.entries(item.stats) as Array<[keyof GearItem['stats'],number]>)
    .filter(([,value])=>value>0)
    .sort((a,b)=>b[1]-a[1]);
  if(!entries.length)return undefined;
  const [stat,value]=entries[0];
  return {stat,label:NATIVE_STAT_LABEL[stat]??stat,value};
}

function focusedHelps(item:GearItem,needArrow:boolean):boolean {
  const target=focusedTarget(item);
  return Boolean(target&&(['luck','zone','energy'].includes(target.stat)||(needArrow&&target.stat==='arrowReduction')));
}

/** Unresolved magnitudes are never valued at zero: a wanted one may help (upper bound). */
function unresolvedPotential(effect:string,item:GearItem,needArrow:boolean):boolean {
  if(isUnwanted(effect))return false;
  if(effect==='Focused')return focusedHelps(item,needArrow);
  return true;
}

/** These effects have no strength-dependent contribution in Neutral with the fixed
 * bonuses used by the current best set. Removing the old bonus is still evaluated. */
const FIXED_NEUTRAL_EFFECTS=new Set([
  'Sunny','Nocturnal','Raindrop','Overcharged','Drought Breaker','Luck Frenzy',
  'Intermission','Jestered','Potion Drinker','Mining Haven','Extra Cleaner','Grade Re-Roll'
]);

/** Bounds over the entire strength support, never quadrature weights or frequencies.
 * With a monotone stat, the re-optimised maximum is bounded by its endpoint optima.
 * Arrow requires the existing interval proof unless the objective is a minimum. */
function selectedNeutralBounds(
  data:AppData,cert:OwnedCertificate,item:GearItem,def:CertificateOutcomeDefinition,
  wins:(value:number)=>boolean
):{lower:number;upper:number} {
  const exact=(value:number)=>{const chance=wins(value)?100:0;return {lower:chance,upper:chance};};
  if(FIXED_NEUTRAL_EFFECTS.has(def.effect)||!effectNeedsNumericMagnitude(def.effect)&&def.modeledMechanic)return exact(0);
  if(!def.modeledMechanic)return {lower:0,upper:100};
  if(def.min===undefined||def.max===undefined||!Number.isFinite(def.min)||!Number.isFinite(def.max))return {lower:0,upper:100};
  // Out-of-range evidence widens the support; it never becomes a probability atom.
  const observations=data.rollLog.filter(r=>r.slot===item.slot&&canonicalEffect(r.newAuthentication)===def.effect&&evidenceWeight(r,cert)>0)
    .map(r=>r.newValue).concat(data.authModel.find(m=>m.id===def.modelEntryId)?.observedValues??[]).filter(Number.isFinite);
  const min=Math.min(def.min,def.max,...observations),max=Math.max(def.min,def.max,...observations);
  if(min===max)return exact(min);
  const proved=data.settings.goalMode!=='luck'&&(def.effect!=='Bid Arrow Speed'||data.settings.arrowPolicy==='minimum'||certifiedCell(data,item,def.effect,min,max));
  if(!proved)return {lower:0,upper:100};
  const endpoints=[wins(min),wins(max)];
  return {lower:endpoints.every(Boolean)?100:0,upper:endpoints.some(Boolean)?100:0};
}

function resultingLoadout(loadouts:Loadouts,key:typeof AUCTION_KEYS[number],data:AppData):ResultingLoadout|undefined {
  const l=loadouts[key];
  if(!l)return undefined;
  return {
    context:l.context??'Neutral',head:l.head,back:l.back,wrist:l.wrist,
    arrow:l.stats.arrowReduction,inBand:l.arrowDistance<=1e-9,arrowDistance:l.arrowDistance,objectiveDistance:l.objectiveDistance,goalSecondary:data.settings.goalMode==='luck'?(data.settings.arrowPolicy==='minimum'?-Math.abs(l.stats.luck-(data.settings.luckTarget??l.stats.luck)):-l.arrowDistance):l.stats.luck,
    recovery:l.stats.recovery,tip:l.stats.tip,npc:l.stats.npc,
    luck:l.stats.luck,zone:l.stats.zone,energy:l.stats.energy
  };
}

function compareResultingLoadouts(a:ResultingLoadout,b:ResultingLoadout):number {
  const distance=(l:ResultingLoadout)=>l.arrowDistance??(l.inBand?0:Number.MAX_VALUE);
  return (a.objectiveDistance??distance(a))-(b.objectiveDistance??distance(b))||(b.goalSecondary??b.luck)-(a.goalSecondary??a.luck)||b.zone-a.zone||
    (b.recovery??0)-(a.recovery??0)||b.energy-a.energy||
    (b.tip??0)-(a.tip??0)||(b.npc??0)-(a.npc??0)||b.luck-a.luck;
}

function calculatedRanks(
  item:GearItem,cert:OwnedCertificate,pool:string[],needArrow:boolean,branches:Branch[]
):CalculatedRank[] {
  const family=certificateFamily(cert.type);
  const order=wantedEffects(family,item.slot,needArrow);
  const out:CalculatedRank[]=[];
  if(pool.includes('Focused')){
    const target=focusedTarget(item);
    const defaultRank=order.indexOf('Focused')+1||undefined;
    // Rank Focused where its target stat's own effect sits: dominant Luck (always-on) goes
    // first, Zone or Energy take that effect's place, anything else is not a wanted result.
    const calculatedRank=!target?undefined:target.stat==='luck'?1
      :target.stat==='zone'?order.indexOf('Bid Zone Width')+1||undefined
      :target.stat==='energy'?order.indexOf('Energy Drink Time')+1||undefined
      :target.stat==='arrowReduction'&&needArrow?1:undefined;
    out.push({
      effect:'Focused',defaultRank,calculatedRank,
      reason:target
        ?`Focused targets this item's strongest native stat: ${target.label} (+${Math.round(target.value*10)/10} native). The size of the boost is unresolved, so no amount is assumed.`
        :'This item has no positive native stat for Focused to boost.'
    });
  }
  if(pool.includes('Mutated Luck')){
    const branch=branches.find(b=>b.effect==='Mutated Luck'&&b.next);
    const main=branch?.next?.low.main;
    const contribution=main?[main.head,main.back,main.wrist].reduce((sum,g)=>sum+mutationLuckForItem(g),0):undefined;
    out.push({
      effect:'Mutated Luck',defaultRank:order.indexOf('Mutated Luck')+1||undefined,contribution,
      reason:main
        ?`Mutated Luck adds +${contribution} Luck from the mutations in the proposed trio (${[main.head,main.back,main.wrist].map(g=>(g.mutation||'none')).join(' / ')}).`
        :'Mutated Luck is calculated from the mutations on the equipped trio.'
    });
  }
  return out;
}

function targetDecision(data:AppData,cert:OwnedCertificate,item:GearItem,baselines:Baselines):CertificateTargetDecision|undefined {
  const base=baselines.low;
  if(!base.main)return undefined;
  const defs=outcomesFor(data,cert,item.slot);
  if(!defs.length)return undefined;
  const pool=defs.map(d=>d.effect);
  // These effects add nonnegative Luck or auction-irrelevant utility without changing
  // native Arrow/Zone/stats. A clean item cannot get worse from any of these outcomes,
  // even if an outcome's exact magnitude is unpublished. Replacing an existing bonus
  // does not qualify: that loss must still be tested against the complete loadouts.
  const nonnegativeAdditions=new Set(['Mutated Luck','Golden Hour','Drought Breaker',
    'Luck Frenzy','Featherweight','Auto X-Ray','Grade Re-Roll','Club Pact','Temporal Split',
    'Second Chance','Steady Hand','Intermission','Jestered','Potion Drinker','Mining Haven','Extra Cleaner']);
  const safeAddition=data.settings.goalMode!=='luck'&&(!item.authenticated||item.authentication.kind==='None')&&pool.every(effect=>nonnegativeAdditions.has(effect));
  const p=1/pool.length;
  const needArrow=arrowNeeded(base.main.stats,data.settings);
  const family=certificateFamily(cert.type);

  const unaffectedGear=data.gear.filter(g=>g.id!==item.id);
  const unaffected={} as Record<DynamicScenario,Loadouts>;
  // Removing a piece that is in no best set and tied with none leaves every set unchanged.
  const involved=(sets:Loadouts)=>Object.values(sets).some(set=>set&&(set.tiedItemIds.has(item.id)||[set.head,set.back,set.wrist].some(g=>g.id===item.id)));
  for(const state of STATES)unaffected[state]=involved(baselines[state])?auctionLoadouts(unaffectedGear,data,state):baselines[state];
  // Every set tried below holds the changed piece, so only companion pairs that no other pair
  // beats outright can win (exact: see companionFront). They are found once per slot.
  const pairs=companionsFor(data,item.slot);

  const branches:Branch[]=[];
  const neutralBounds=new Map<string,{lower:number;upper:number}>();
  for(const def of defs){
    const eligible=!isUnwanted(def.effect);
    const evaluated=new Map<number,{next:Record<DynamicScenario,Loadouts>;states:Record<DynamicScenario,StateOutcome>;selectedNeutralImproves:boolean}>();
    const evaluate=(value:number)=>{
      const cached=evaluated.get(value);if(cached)return cached;
      const changed=replaceAuthentication(item,cert,def.effect,value);
      const next={} as Record<DynamicScenario,Loadouts>,states={} as Record<DynamicScenario,StateOutcome>;
      let selectedNeutralImproves=false;
      const built=buildCompanionLoadouts(changed,pairs,auctionSettings(data),STATES);
      for(const [index,state] of STATES.entries()){
        const affected=auctionOnly(built[index]);
        next[state]=mergeLoadouts(unaffected[state],affected);
        states[state]=judge(baselines[state],next[state],data,eligible);
        if(state==='low'){
          // Use exactly the current set's Arrow/Luck/Zone/secondary ordering. This
          // probability is independent of wanted effects and contextual safeguards.
          const a=unaffected.low.main,b=affected.main;
          const best=!a?b:!b?a:compareGoalStats(a.stats,b.stats,data.settings)<=0?a:b;
          selectedNeutralImproves=Boolean(best&&compareGoalStats(best.stats,base.main!.stats,data.settings)<-1e-9);
        }
      }
      const result={next,states,selectedNeutralImproves};evaluated.set(value,result);return result;
    };
    neutralBounds.set(def.effect,selectedNeutralBounds(data,cert,item,def,value=>evaluate(value).selectedNeutralImproves));
    for(const support of rollSupports(def,data,item.slot,cert,item)){
      const branch:Branch={
        p:p*support.weight,effect:def.effect,value:support.value,
        integrationGroup:support.integrationCellMass?def.effect:undefined,
        integrationCellMass:p*(support.integrationCellMass??0),
        unresolved:support.unresolved,
        potential:support.unresolved&&unresolvedPotential(def.effect,item,needArrow),
        confidence:Math.max(.05,def.confidence-(cert.gradeStars!==undefined?.04:.08)-(support.unresolved?.15:0)),
        label:def.effect+(support.unresolved?' — '+(support.label??'strength unresolved'):support.value?' '+(Math.round(support.value*10)/10)+'%':'')
      };
      if(!support.unresolved){
        const result=evaluate(support.value);
        branch.next=result.next;branch.states=result.states;
        if(support.interval){
          const {min,max}=support.interval;
          branch.edges=[evaluate(min).states,evaluate(max).states];
          branch.certified=certifiedCell(data,item,def.effect,min,max);
          branch.mainLower=branch.certified
            ?Math.min(...branch.edges.map(states=>states.low.mainChange))
            :cellMainLower(data,item,cert,def.effect,min,max,base.main!,unaffected.low);
        }
      }
      branches.push(branch);
    }
  }
  if(!branches.length)return undefined;
  const total=branches.reduce((s,b)=>s+b.p,0)||1;
  for(const b of branches){b.p/=total;b.integrationCellMass/=total;}

  const resolved=branches.filter(b=>!b.unresolved);
  const resolvedMass=resolved.reduce((s,b)=>s+b.p,0);
  const unresolvedMass=1-resolvedMass;
  const mass=(f:(b:Branch)=>boolean)=>Math.min(100,resolved.filter(f).reduce((s,b)=>s+b.p,0)*100);
  const err=(f:(b:Branch)=>boolean)=>100*integrationError(branches,b=>f(b)?1:0);
  const range=(f:(o:StateOutcome)=>number):StateRange=>({
    cautious:f2(o=>f(o),'low'),central:f2(o=>f(o),'central'),favourable:f2(o=>f(o),'high')
  });
  function f2(f:(o:StateOutcome)=>number,state:DynamicScenario){return resolvedMass>1e-12?resolved.reduce((s,b)=>s+b.p*f(b.states![state]),0)/resolvedMass:0;}

  const improve=(state:DynamicScenario)=>(b:Branch)=>Boolean(b.states?.[state].improves);
  const worse=(state:DynamicScenario)=>(b:Branch)=>Boolean(b.states?.[state].worse);
  const improveChancePct:StateRange={cautious:mass(improve('low')),central:mass(improve('central')),favourable:mass(improve('high'))};
  const improveChanceLowerPct:StateRange={
    cautious:Math.max(0,improveChancePct.cautious-err(improve('low'))),
    central:Math.max(0,improveChancePct.central-err(improve('central'))),
    favourable:Math.max(0,improveChancePct.favourable-err(improve('high')))
  };
  const worseChancePct:StateRange={cautious:mass(worse('low')),central:mass(worse('central')),favourable:mass(worse('high'))};
  const potentialMass=branches.filter(b=>b.unresolved&&b.potential).reduce((s,b)=>s+b.p,0)*100;
  const unresolvedAtRisk=(safeAddition||STATES.every(state=>noLoss(baselines[state],unaffected[state])))?0:Math.max(0,unresolvedMass)*100;
  const worseChanceUpperPct=Math.min(100,worseChancePct.cautious+err(worse('low'))+unresolvedAtRisk);
  const improveChanceUpperPct=Math.min(100,Math.max(improveChancePct.cautious,improveChancePct.central,improveChancePct.favourable)+Math.max(...STATES.map(state=>err(improve(state))))+potentialMass);
  const expectedMainChangePct=range(o=>o.mainChange);
  const expectedBestGainPct=range(o=>o.improves?o.bestGain:0);
  const numericalProbabilityErrorPct=Math.max(...STATES.flatMap(s=>[err(improve(s)),err(worse(s))]));

  const confidence=Math.max(0,Math.min(100,branches.reduce((s,b)=>s+b.p*b.confidence,0)*100*Math.max(.35,1-unresolvedMass*100/140)));

  const use=MODEL_ASSUMPTIONS.certificate.use, consider=MODEL_ASSUMPTIONS.certificate.consider;
  const expectedMainLower=unresolvedAtRisk>1e-9?-Infinity:resolved.reduce((sum,b)=>sum+b.p*(b.mainLower??b.states!.low.mainChange),0);
  // Outcome probabilities are unpublished: never let assumed equal odds certify safety.
  // Safety follows either from a nonnegative addition to a clean item or a complete unaffected backup.
  const safeInCautious=safeAddition||STATES.every(state=>noLoss(baselines[state],unaffected[state]));
  const possible=resolved.some(b=>STATES.some(state=>b.states?.[state].improves));
  const boundedSmallLoss=unresolvedAtRisk<=1e-9&&resolved.every(b=>b.certified!==false&&STATES.every(state=>{
    const safe=(outcome:StateOutcome|undefined)=>outcome&&!outcome.worse&&outcome.mainChange>=-data.settings.mainMaterialLossPct;
    return safe(b.states?.[state])&&(!b.edges||b.edges.every(edge=>safe(edge[state])));
  }));
  let verdict:CertificateDecisionVerdict='HOLD';
  if(possible&&safeInCautious)verdict='USE';
  else if(possible&&boundedSmallLoss)verdict='CONSIDER';
  else if(!safeInCautious&&item.authenticated)verdict='DO NOT USE';

  // Pick the best resulting auction set, not the first sampled roll that helps.
  // Use the player's selected bonuses when that state improves; sensitivity is fallback.
  let best:Branch|undefined;
  let bestResult:ResultingLoadout|undefined;
  const selectedStateAvailable=resolved.some(branch=>branch.states?.low.improves);
  for(const branch of resolved){
    const state:DynamicScenario=selectedStateAvailable?'low':'central';
    if(!branch.states?.[state].improves)continue;
    const result=resultingLoadout(branch.next![state],branch.states[state].bestContext,data);
    if(!result)continue;
    const order=bestResult?compareResultingLoadouts(result,bestResult):-1;
    if(!best||order<0||order===0&&preferenceOrder(family,item.slot,branch.effect)<preferenceOrder(family,item.slot,best.effect)){
      best=branch;bestResult=result;
    }
  }
  const bestState:'cautious'|'central'=best?.states!.low.improves?'cautious':'central';
  const bestLoadout=best?(bestState==='cautious'
    ?resultingLoadout(best.next!.low,best.states!.low.bestContext,data)
    :resultingLoadout(best.next!.central,best.states!.central.bestContext,data)):undefined;

  const existing=canonicalEffect(item.authentication.effect);
  const currentAuthentication=item.authenticated&&existing?{
    effect:existing,value:item.authentication.value,
    rank:preferenceRank(family,item.slot,existing,needArrow),
    calculated:CALCULATED_RANK_EFFECTS.has(existing)
  }:undefined;
  const wanted=wantedChance(cert.type,item.slot,needArrow)*100;
  const band=arrowTargetBand(data.settings);

  return {
    item,verdict,
    wantedChancePct:wanted,
    unwantedOutcomePct:pool.filter(isUnwanted).length/pool.length*100,
    arrowNeeded:needArrow,
    currentArrow:base.main.stats.arrowReduction,
    currentArrowInBand:base.main.arrowDistance<=1e-9,
    selectedNeutralChanceLowerPct:Math.min(100,[...neutralBounds.values()].reduce((sum,b)=>sum+p*b.lower,0)),
    selectedNeutralChanceUpperPct:Math.min(100,[...neutralBounds.values()].reduce((sum,b)=>sum+p*b.upper,0)),
    improveChancePct,improveChanceLowerPct,improveChanceUpperPct,
    worseChancePct,worseChanceUpperPct,safeInCautious,
    expectedMainChangePct,expectedBestGainPct,
    unresolvedOutcomeMassPct:unresolvedMass*100,
    unresolvedEffects:[...new Set(branches.filter(b=>b.unresolved).map(b=>b.effect))],
    numericalProbabilityErrorPct,
    outcomeLikelihoods:pool.map(effect=>({effect,probability:p})),
    outcomes:pool.map(effect=>{
      const own=resolved.filter(b=>b.effect===effect);
      const ownMass=own.reduce((sum,b)=>sum+b.p,0);
      const share=(state:DynamicScenario)=>ownMass>1e-12?Math.min(100,own.filter(b=>b.states![state].improves).reduce((sum,b)=>sum+b.p,0)/ownMass*100):0;
      return {
        effect,probability:p,
        wanted:wantedEffects(family,item.slot,needArrow).includes(effect),
        unresolved:branches.some(b=>b.effect===effect&&b.unresolved),
        selectedNeutralChanceLowerPct:neutralBounds.get(effect)!.lower,
        selectedNeutralChanceUpperPct:neutralBounds.get(effect)!.upper,
        improvePct:{cautious:share('low'),central:share('central'),favourable:share('high')},
        bestGainPct:Math.max(0,...own.map(b=>b.states!.central.improves?b.states!.central.bestGain:0))
      };
    }),
    confidencePct:confidence,
    currentAuthentication,
    bestRoll:best&&bestLoadout?{effect:best.effect,label:best.label,gainPct:best.states!.central.bestGain,loadout:bestLoadout,state:bestState,preference:preferenceOrder(family,item.slot,best.effect)}:undefined,
    calculatedRanks:calculatedRanks(item,cert,pool,needArrow,branches),
    reasons:[
      `The model assumes every one of the ${pool.length} possible outcomes is equally likely (${(p*100).toFixed(1)}% each).`,
      `Each roll is put back into the inventory and the Neutral, Day, Night and Rain sets are re-optimised with the ${band.min}% Bid Arrow minimum first.`,
      'A roll improves things only if a re-optimised set gains, every set stays as close to the Arrow band, and the Neutral set loses no more than '+data.settings.mainMaterialLossPct+'%.',
      'Cautious, central and favourable dynamic states are shown as a range; none of them is a claimed average.',
      item.authenticated?'Replaces the current authentication: '+(existing||'unspecified')+'.':'Clean target: no current authentication is lost.',
      unresolvedMass>1e-6?'Some outcome strengths are unresolved; they are kept out of the resolved figures and widen the range instead of counting as zero.':'Every outcome has a mapped strength.'
    ]
  };
}

/**
 * Conditional "Reroll Number": the effect is fixed and only its strength is redrawn,
 * compared with keeping the current roll. The current roll must be excluded from training.
 */
export function analyseConditionalNumberReroll(
  data:AppData,
  roll:AppData['rollLog'][number],
  cert:OwnedCertificate
):{improveChancePct:number;improveChanceLowerPct:number;improveChanceUpperPct:number;worseChancePct:number;worseChanceUpperPct:number;resolvedMassPct:number;unresolvedMassPct:number;modelNote:string}|undefined {
  if(algorithmIssues(data.settings).length)return undefined;
  const original=data.gear.find(g=>g.id===roll.itemId);
  if(!original)return undefined;
  const def=outcomesFor(data,cert,original.slot).find(d=>d.effect===canonicalEffect(roll.newAuthentication));
  if(!def)return undefined;
  const supports=rollSupports(def,data,original.slot,cert,original,true);
  if(!supports.length)return undefined;
  const baseline=auctionLoadouts(data.gear,data,'low');
  if(!baseline.main)return undefined;
  let resolvedMass=0,improve=0,worse=0,improveError=0,worseError=0;
  const evaluated=new Map<number,StateOutcome>();
  const evaluate=(value:number)=>{
    const old=evaluated.get(value);if(old)return old;
    const hypothetical=replaceAuthentication(original,cert,def.effect,value);
    const result=judge(baseline,auctionLoadouts(data.gear.map(item=>item.id===original.id?hypothetical:item),data,'low'),data,!isUnwanted(def.effect));
    evaluated.set(value,result);return result;
  };
  for(const support of supports){
    if(support.unresolved)continue;
    const result=evaluate(support.value);
    resolvedMass+=support.weight;
    if(result.improves)improve+=support.weight;
    if(result.worse)worse+=support.weight;
    if(support.interval){
      const {min,max}=support.interval;
      const edges=[evaluate(min),evaluate(max)];
      const certified=certifiedCell(data,original,def.effect,min,max);
      if(!certified||edges.some(edge=>edge.improves!==result.improves))improveError+=support.weight;
      if(!certified||edges.some(edge=>edge.worse!==result.worse))worseError+=support.weight;
    }
  }
  return {
    improveChancePct:improve*100,
    improveChanceLowerPct:Math.max(0,(improve-improveError)*100),
    improveChanceUpperPct:Math.min(100,(improve+improveError+Math.max(0,1-resolvedMass))*100),
    worseChancePct:worse*100,worseChanceUpperPct:Math.min(100,(worse+worseError)*100),
    resolvedMassPct:resolvedMass*100,unresolvedMassPct:Math.max(0,1-resolvedMass)*100,
    modelNote:'Same authentication effect only, using conservative interval bounds in the cautious state. Equal effect odds and strength distributions are assumptions; the current roll is excluded from training.'
  };
}

/** Safety verdict first, then the actual resulting Arrow/Luck/Zone set.
 * Unknown effect odds and roll-strength priors never determine recommendation order.
 * Certificate tier is not a preference; the queue conserves rarer tiers only on exact ties. */
export function compareCertificateTargets(a:CertificateTargetDecision,b:CertificateTargetDecision):number {
  const vr=(v:CertificateDecisionVerdict)=>({USE:0,CONSIDER:1,HOLD:2,'DO NOT USE':3}[v]);
  const x=a.bestRoll?.loadout,y=b.bestRoll?.loadout;
  const resultOrder=x&&y?compareResultingLoadouts(x,y):x?-1:y?1:0;
  const stateRank=(t:CertificateTargetDecision)=>t.bestRoll?.state==='central'?1:0;
  return vr(a.verdict)-vr(b.verdict)||stateRank(a)-stateRank(b)||resultOrder||
    (b.bestRoll?.gainPct??0)-(a.bestRoll?.gainPct??0)||
    (a.bestRoll?.preference??99)-(b.bestRoll?.preference??99)||a.item.id.localeCompare(b.item.id);
}

function baselinesFor(data:AppData):Baselines {
  return {low:auctionLoadouts(data.gear,data,'low'),central:auctionLoadouts(data.gear,data,'central'),high:auctionLoadouts(data.gear,data,'high')};
}

export function analyseCertificate(data:AppData,cert:OwnedCertificate,sharedBaselines?:Baselines,targetId?:string):OwnedCertificateDecision {
  return scoped(data,()=>analyseCertificateIn(data,cert,sharedBaselines,targetId));
}
function analyseCertificateIn(data:AppData,cert:OwnedCertificate,sharedBaselines?:Baselines,targetId?:string):OwnedCertificateDecision {
  if(algorithmIssues(data.settings).length)return {certificate:cert,verdict:'HOLD',targets:[],modelNotes:['Invalid algorithm settings: '+algorithmIssues(data.settings).join('; ')]};
  const baselines=sharedBaselines??baselinesFor(data);
  const targets=data.gear
    .filter(item=>!item.needsReview&&!item.metadataUncertain?.includes('authentication'))
    .filter(item=>!targetId||item.id===targetId)
    .map(item=>targetDecision(data,cert,item,baselines))
    .filter((x):x is CertificateTargetDecision=>Boolean(x))
    .sort(compareCertificateTargets);
  const recommendedTarget=targets[0];
  return {
    certificate:cert,
    verdict:recommendedTarget?.verdict??'HOLD',
    recommendedTarget,
    targets,
    modelNotes:[
      'Outcome pools use the current catalogue; equal effect probabilities are a model assumption, not independently verified game odds.',
      'Displayed improvement probability bounds compare the current Neutral best set with fixed bonuses; unknown strength distributions are not assigned probabilities.',
      'Roll history only informs roll strength, never which effect is rolled.',
      'Every roll is judged by re-optimising the complete Head + Back + Wrist sets with the Arrow band first.',
      'HOLD is a first-class option with zero guaranteed change.'
    ]
  };
}

export function analyseOwnedCertificates(data:AppData):OwnedCertificateDecision[] {
  return scoped(data,()=>analyseOwnedIn(data));
}
function analyseOwnedIn(data:AppData):OwnedCertificateDecision[] {
  const owned=data.ownedCertificates.filter(c=>c.quantity>0&&certificateAdvisable(c.type));
  if(algorithmIssues(data.settings).length)return owned.map(cert=>analyseCertificate(data,cert));
  const baselines=baselinesFor(data);
  const cache=new Map<string,OwnedCertificateDecision>();
  return owned.map(cert=>{
    const catalogueSignature=data.authModel
      .filter(m=>m.certificateInventoryType===cert.type)
      .map(m=>[m.id,m.slot,m.outcome,m.min,m.typical,m.max,m.confidence,m.observedSampleCount].join(':'))
      .sort().join('|');
    const key=cert.type+'|'+String(cert.gradeStars??'')+'|'+String(cert.mutation??'')+'|'+catalogueSignature;
    const cached=cache.get(key);
    if(cached)return {...cached,certificate:cert};
    const decision=analyseCertificate(data,cert,baselines);
    cache.set(key,decision);
    return decision;
  });
}
