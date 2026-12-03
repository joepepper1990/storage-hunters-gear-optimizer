/**
 * Grading potential: would grading an item put it into the Best Set?
 *
 * Each star raises an item's stats by the same share of its base stats (displayed = base ×
 * (1 + k × stars)). k comes from recorded regrades; until there are any, the game's own help
 * text is used ("3 Star boosts passives by 50%", so k = 1/6). The whole inventory is
 * re-optimised at each grade with the same rules as the Best Set (120% Arrow, then Luck).
 */
import type { AlgorithmSettings, GearItem, GearStats, GradeObservation } from '../types';
import { optimise } from './optimizer';
import { estimateStarValue } from './regrade';

/** k from the game's help text: 3 stars add 50%. */
export const STATED_PER_STAR = 0.5 / 3;

export function perStarValue(observations: GradeObservation[]): { perStar: number; from: 'regrades' | 'game help' } {
  const learned = estimateStarValue(observations);
  return learned ? { perStar: learned.perStar, from: 'regrades' } : { perStar: STATED_PER_STAR, from: 'game help' };
}

/** The item's stats at `stars`, from its stats at its current grade. */
export function statsAtGrade(item: GearItem, stars: number, perStar: number): GearStats {
  const factor = (1 + perStar * stars) / (1 + perStar * (item.gradeStars ?? 0));
  return Object.fromEntries(Object.entries(item.stats).map(([k, v]) => [k, Math.round(v * factor * 100) / 100])) as unknown as GearStats;
}

/**
 * The lowest grade above the item's current one at which it would be in the Best Set, or
 * undefined when even 3★ would not put it there (or it is there already).
 */
export function gradePotential(gear: GearItem[], settings: AlgorithmSettings, itemId: string, perStar: number): number | undefined {
  const item = gear.find(g => g.id === itemId);
  if (!item || item.needsReview) return undefined;
  const inBest = (pool: GearItem[]) => { const b = optimise(pool, settings, 1)[0]; return Boolean(b) && [b.head.id, b.back.id, b.wrist.id].includes(itemId); };
  if (inBest(gear)) return undefined;
  for (let stars = (item.gradeStars ?? 0) + 1; stars <= 3; stars++) {
    const graded = { ...item, gradeStars: stars, stats: statsAtGrade(item, stars, perStar) };
    if (inBest(gear.map(g => g.id === itemId ? graded : g))) return stars;
  }
  return undefined;
}
