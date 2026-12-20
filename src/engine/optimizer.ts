import type { AlgorithmSettings, CombinationResult, GearItem, ItemAnalysis, Slot } from '../types';
import { arrowBandDistance, arrowEffective, combineStats, energyEffective, zoneEffective } from './scoring';
import { analyseGearRetention, arrowDistance, dynamicLuck, enumerableGear, ENUMERATION_PRUNE_ABOVE, mainCombination, defaultDynamicState, compareAuctionSecondary, compareGoalStats } from './gearLoadouts';

export function evaluateCombination(head: GearItem, back: GearItem, wrist: GearItem, settings: AlgorithmSettings): CombinationResult {
  return mainCombination(head, back, wrist, settings, 'Neutral', defaultDynamicState(settings));
}

/** Every Head x Back x Wrist set ranked by the Main priority; the best `limit` are returned.
 * Sets are ranked on plain numbers and only the returned ones are built in full, so a large
 * inventory stays within the companion engine's memory limit. */
export function optimise(gear: GearItem[], settings: AlgorithmSettings, limit = 100, pruneAbove = ENUMERATION_PRUNE_ABOVE): CombinationResult[] {
  const usable = enumerableGear(gear, settings, pruneAbove);
  const heads = usable.filter(i => i.slot === 'Head');
  const backs = usable.filter(i => i.slot === 'Back');
  const wrists = usable.filter(i => i.slot === 'Wrist');
  const cap = Math.max(0, Math.floor(limit));
  if (!heads.length || !backs.length || !wrists.length || !cap) return [];
  const state = defaultDynamicState(settings), baseline = dynamicLuck([], 'Neutral', state);
  const own = new Map(usable.map(item => [item, combineStats([item])]));
  const everything = cap >= heads.length * backs.length * wrists.length;
  const kept: Ranked[] = [];
  const scratch: Ranked = { head: heads[0], back: backs[0], wrist: wrists[0], stats: { ...own.get(heads[0])! }, score: { total: 0 } };
  for (const head of heads) for (const back of backs) for (const wrist of wrists) {
    const a = own.get(head)!, b = own.get(back)!, c = own.get(wrist)!, stats = scratch.stats;
    stats.luck = a.luck + b.luck + c.luck; stats.energy = a.energy + b.energy + c.energy; stats.tip = a.tip + b.tip + c.tip;
    stats.walk = a.walk + b.walk + c.walk; stats.vehicle = a.vehicle + b.vehicle + c.vehicle; stats.recovery = a.recovery + b.recovery + c.recovery;
    stats.zone = a.zone + b.zone + c.zone; stats.arrowReduction = a.arrowReduction + b.arrowReduction + c.arrowReduction; stats.npc = a.npc + b.npc + c.npc;
    const extra = head.authenticated || back.authenticated || wrist.authenticated ? dynamicLuck([head, back, wrist], 'Neutral', state) : baseline;
    // The same sum, in the same order, as mainCombination's total.
    scratch.score.total = (stats.luck + extra) * settings.luckWeight + arrowEffective(stats.arrowReduction, settings) * settings.arrowWeight
      + zoneEffective(stats.zone, settings) * settings.zoneWeight + energyEffective(stats.energy, settings) * settings.energyWeight
      + stats.recovery * settings.recoveryWeight;
    stats.luck += extra;
    scratch.head = head; scratch.back = back; scratch.wrist = wrist;
    if (!everything && kept.length === cap && compareCombination(scratch, kept[cap - 1], settings) >= 0) continue;
    const entry: Ranked = { head, back, wrist, stats: { ...stats }, score: { total: scratch.score.total } };
    if (everything) { kept.push(entry); continue; }
    let lo = 0, hi = kept.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (compareCombination(entry, kept[mid], settings) < 0) hi = mid; else lo = mid + 1; }
    kept.splice(lo, 0, entry);
    if (kept.length > cap) kept.pop();
  }
  if (everything) kept.sort((x, y) => compareCombination(x, y, settings));
  return kept.map(entry => evaluateCombination(entry.head, entry.back, entry.wrist, settings));
}

/** Exact Home slider range over every set, unpruned and without building results: the Luck
 * range among the sets nearest the Arrow goal, and the highest combined Arrow. */
export function setRange(gear: GearItem[], settings: AlgorithmSettings): { min: number; max: number; arrow: number } | undefined {
  const usable = gear.filter(i => !i.needsReview);
  const slot = (s: Slot) => usable.filter(i => i.slot === s).map(item => ({ item, stats: combineStats([item]) }));
  const heads = slot('Head'), backs = slot('Back'), wrists = slot('Wrist');
  if (!heads.length || !backs.length || !wrists.length) return undefined;
  const state = defaultDynamicState(settings), baseline = dynamicLuck([], 'Neutral', state);
  let best = Infinity, min = Infinity, max = -Infinity, arrow = -Infinity;
  for (const h of heads) for (const b of backs) for (const w of wrists) {
    const reduction = h.stats.arrowReduction + b.stats.arrowReduction + w.stats.arrowReduction;
    const dynamic = h.item.authenticated || b.item.authenticated || w.item.authenticated
      ? dynamicLuck([h.item, b.item, w.item], 'Neutral', state) : baseline;
    const luck = h.stats.luck + b.stats.luck + w.stats.luck + dynamic;
    const distance = arrowBandDistance(reduction, settings);
    if (reduction > arrow) arrow = reduction;
    if (distance < best - 1e-9) { best = distance; min = max = luck; }
    else if (Math.abs(distance - best) < 1e-9) { if (luck < min) min = luck; if (luck > max) max = luck; }
  }
  return { min, max, arrow };
}

/** What the Main ranking reads from a set. */
type Ranked = Pick<CombinationResult, 'head' | 'back' | 'wrist' | 'stats'> & { score: { total: number } };

function combinationKey(value:Ranked):string {
  return [value.head.id,value.back.id,value.wrist.id].join('|');
}

/** Same Main priority as the loadout engine: distance to the Arrow band first, then score. */
function compareCombination(a:Ranked,b:Ranked,settings:AlgorithmSettings):number {
  const distance=(c:Ranked)=>arrowDistance(c.stats,settings);
  return (settings.goalMode==='luck'?compareGoalStats(a.stats,b.stats,settings):distance(a)-distance(b) || b.score.total-a.score.total || compareAuctionSecondary(a.stats,b.stats)) || combinationKey(a).localeCompare(combinationKey(b));
}

function insertRanked(list: CombinationResult[], value: CombinationResult, limit: number, settings: AlgorithmSettings) {
  const index=list.findIndex(existing=>compareCombination(value,existing,settings)<0);
  if(index<0)list.push(value);else list.splice(index,0,value);
  if (list.length > limit) list.pop();
}

/** Compatibility helper for diagnostics. User-facing specialist loadouts are now defined in gearLoadouts.ts. */
export function specialistLoadout(gear: GearItem[], key: keyof CombinationResult['stats'], settings: AlgorithmSettings): CombinationResult | undefined {
  const usable = enumerableGear(gear, settings, Infinity);
  const heads = usable.filter(i => i.slot === 'Head');
  const backs = usable.filter(i => i.slot === 'Back');
  const wrists = usable.filter(i => i.slot === 'Wrist');
  let best: CombinationResult | undefined;
  for (const h of heads) for (const b of backs) for (const w of wrists) {
    const c = evaluateCombination(h, b, w, settings);
    const metric = key === 'arrowReduction' ? arrowEffective(c.stats.arrowReduction, settings) : c.stats[key];
    const bestMetric = best ? (key === 'arrowReduction' ? arrowEffective(best.stats.arrowReduction, settings) : best.stats[key]) : -Infinity;
    if (!best || metric > bestMetric || (metric === bestMetric && c.score.total > best.score.total)) best = c;
  }
  return best;
}

/** Retention is now derived from the union of Main, contextual and specialist loadouts. */
export function analyseItems(gear: GearItem[], _best: CombinationResult | undefined, settings: AlgorithmSettings): ItemAnalysis[] {
  return analyseGearRetention(gear, settings);
}

export function slotItems(gear: GearItem[], slot: Slot) { return gear.filter(g => g.slot === slot); }
