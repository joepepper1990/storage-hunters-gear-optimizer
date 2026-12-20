/**
 * Grading potential: would grading an item put it into the Best Set?
 *
 * Each star raises an item's stats by the same share of its base stats (displayed = base ×
 * (1 + k × stars)). k comes from recorded regrades; until there are any, the game's own help
 * text is used ("3 Star boosts passives by 50%", so k = 1/6). The whole inventory is
 * re-optimised at each grade with the same rules as the Best Set (120% Arrow, then Luck).
 */
import { certificateAdvisable } from '../authentication';
import type { AlgorithmSettings, AppData, GearItem, GearStats, GradeObservation, OwnedCertificate } from '../types';
import { analyseCertificate, compareCertificateTargets, type CertificateTargetDecision } from './certificateDecision';
import { optimise } from './optimizer';
import { estimateStarValue } from './regrade';

/** k from the game's help text: 3 stars add 50%. */
export const STATED_PER_STAR = 0.5 / 3;

export function perStarValue(observations: GradeObservation[], approved?: number): { perStar: number; from: 'approved' | 'regrades' | 'game help' } {
  // A value the owner chose to use (Settings → Research) comes first.
  if (approved !== undefined) return { perStar: approved, from: 'approved' };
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

/** The surer chance of getting into the Best Set first (its lower bound, then its upper), then the certificate engine's own order. */
const likelier = (a: CertificateTargetDecision, b: CertificateTargetDecision) => b.selectedNeutralChanceLowerPct - a.selectedNeutralChanceLowerPct
  || b.selectedNeutralChanceUpperPct - a.selectedNeutralChanceUpperPct || compareCertificateTargets(a, b);

export interface AuthenticatePotential { certificate: OwnedCertificate; target: CertificateTargetDecision }

/**
 * The owned certificate most likely to lift this item into the Best Set when used on it, judged
 * by the certificate engine (every outcome equally likely, the whole inventory re-optimised), or
 * undefined when no owned certificate could. Certificates of the same type, grade and mutation
 * roll the same, so each kind is analysed once.
 */
export function authenticatePotential(data: AppData, itemId: string): AuthenticatePotential | undefined {
  let best: AuthenticatePotential | undefined;
  const done = new Set<string>();
  for (const cert of data.ownedCertificates.filter(c => c.quantity > 0 && certificateAdvisable(c.type))) {
    const kind = `${cert.type}|${cert.gradeStars ?? ''}|${cert.mutation ?? ''}`;
    if (done.has(kind)) continue;
    done.add(kind);
    const target = analyseCertificate(data, cert, undefined, itemId).targets[0];
    if (target && (!best || likelier(target, best.target) < 0)) best = { certificate: cert, target };
  }
  return best && best.target.selectedNeutralChanceUpperPct > 0 ? best : undefined;
}
