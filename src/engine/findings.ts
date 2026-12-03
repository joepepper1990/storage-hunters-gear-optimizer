/**
 * Research findings: what the recorded evidence says, with how sure it is.
 *
 * Ladder: Unknown (nothing seen) → Hypothesis (one observation, or results that disagree) →
 * Preliminary → Strong evidence → Confirmed, by how many observations agree. A finding is
 * evidence only: the optimiser keeps its current rules (a star's value from regrades, the
 * owner's equal-odds assumption for certificates) whatever level a finding reaches.
 */
import type { AppData, CertificateRollLog } from '../types';
import { rollModelWarnings } from './certificateRolls';

export type FindingLevel = 'Unknown' | 'Hypothesis' | 'Preliminary' | 'Strong evidence' | 'Confirmed';
export const FINDING_LEVELS: FindingLevel[] = ['Unknown', 'Hypothesis', 'Preliminary', 'Strong evidence', 'Confirmed'];

export interface Finding {
  id: string;
  study: 'Grading' | 'Authentication';
  question: string;
  /** One plain sentence. */
  answer: string;
  level: FindingLevel;
  samples: number;
}

/** The level for `n` observations; `steps` are the counts needed for Preliminary, Strong evidence and Confirmed. */
export function levelFor(n: number, agree: boolean, steps: [number, number, number]): FindingLevel {
  if (n === 0) return 'Unknown';
  if (!agree || n < steps[0]) return 'Hypothesis';
  return n >= steps[2] ? 'Confirmed' : n >= steps[1] ? 'Strong evidence' : 'Preliminary';
}

const pct = (v: number) => `${Math.round(v * 1000) / 10}%`;
const tier = (r: CertificateRollLog) => (r.certificateInventoryType ?? r.certificateType).replace(/ Certificate of Authenticity$/, '');

function gradingFindings(data: AppData): Finding[] {
  // displayed = base × (1 + k × stars), so each regrade gives k = (ratio − 1) / (to − ratio × from).
  const ks = data.gradeObservations.filter(o => o.toStars !== o.fromStars)
    .map(o => (o.ratio - 1) / (o.toStars - o.ratio * o.fromStars)).filter(k => Number.isFinite(k) && k > 0 && k < 1).sort((a, b) => a - b);
  const question = 'How much does each star add to an item\'s stats?';
  if (!ks.length) return [{ id: 'grading-star', study: 'Grading', question, level: 'Unknown', samples: 0,
    answer: 'No regrade with stats read before and after yet. The Ally records one when a graded item\'s new stats are read.' }];
  const mid = ks[ks.length >> 1], spread = ks[ks.length - 1] - ks[0];
  // Displayed stats are rounded, so regrades that land within 3 points of each other agree.
  const agree = spread <= 0.03;
  return [{ id: 'grading-star', study: 'Grading', question, samples: ks.length, level: levelFor(ks.length, agree, [3, 6, 12]),
    answer: ks.length === 1 ? `One regrade says about +${pct(mid)} of base stats per star.`
      : agree ? `About +${pct(mid)} of base stats per star (regrades agree: ${pct(ks[0])} to ${pct(ks[ks.length - 1])}).`
        : `Regrades disagree (${pct(ks[0])} to ${pct(ks[ks.length - 1])} per star), so stars may not add a fixed share.` }];
}

function authenticationFindings(data: AppData): Finding[] {
  const out: Finding[] = [];
  const rolls = data.rollLog.filter(r => r.newAuthentication && Number.isFinite(r.newValue));
  const groups = new Map<string, CertificateRollLog[]>();
  for (const r of rolls) {
    const key = `${tier(r)}|${r.newAuthentication}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  // Ranges: do results stay within the range the certificate model assumes?
  for (const [key, group] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    const [name, effect] = key.split('|');
    const values = group.map(r => r.newValue).sort((a, b) => a - b);
    const outside = group.filter(r => rollModelWarnings(data.authModel, r).some(w => /below|above/.test(w))).length;
    const unknown = group.filter(r => rollModelWarnings(data.authModel, r).some(w => /No catalogue row/.test(w))).length;
    const range = values[0] === values[values.length - 1] ? `${values[0]}%` : `${values[0]}% to ${values[values.length - 1]}%`;
    out.push({ id: `auth-range|${key}`, study: 'Authentication', question: `${name}: what does ${effect} roll?`, samples: group.length,
      level: levelFor(group.length, outside === 0 && unknown === 0, [3, 8, 20]),
      answer: unknown ? `Seen ${group.length}× (${range}), but the certificate model has no ${effect} row for it.`
        : outside ? `Seen ${group.length}× (${range}); ${outside === 1 ? 'one result is' : `${outside} results are`} outside the range the model assumes.`
          : `Seen ${group.length}× (${range}), all within the range the model assumes.` });
  }
  // Odds: are outcomes as equally likely as assumed? Needs many rolls per certificate.
  const byTier = new Map<string, CertificateRollLog[]>();
  for (const r of rolls) byTier.set(tier(r), [...(byTier.get(tier(r)) ?? []), r]);
  for (const [name, group] of byTier) {
    const outcomes = new Set(data.authModel.filter(m => m.enabled && m.certificateType === group[0].certificateType
      && (!m.certificateInventoryType || !group[0].certificateInventoryType || m.certificateInventoryType === group[0].certificateInventoryType)).map(m => m.outcome.toLowerCase()));
    if (outcomes.size < 2) continue;
    const counts = new Map<string, number>();
    for (const r of group) counts.set(r.newAuthentication.toLowerCase(), (counts.get(r.newAuthentication.toLowerCase()) ?? 0) + 1);
    const n = group.length, p = 1 / outcomes.size, sd = Math.sqrt(n * p * (1 - p));
    // Each outcome within three standard deviations of an equal share counts as agreeing with equal odds.
    const agree = [...outcomes].every(o => Math.abs((counts.get(o) ?? 0) - n * p) <= 3 * sd + 1);
    out.push({ id: `auth-odds|${name}`, study: 'Authentication', question: `${name}: is each of its ${outcomes.size} outcomes equally likely?`, samples: n,
      level: levelFor(n, agree, [outcomes.size * 3, outcomes.size * 10, outcomes.size * 30]),
      answer: agree ? `${n} rolls so far fit equal odds (1 in ${outcomes.size} each).`
        : `${n} rolls do not fit equal odds: some outcomes come up far more often than 1 in ${outcomes.size}.` });
  }
  if (!out.length) out.push({ id: 'auth-none', study: 'Authentication', question: 'What do certificates roll, and how often?', samples: 0, level: 'Unknown',
    answer: 'No authentication results recorded yet. The Ally records each one it sees.' });
  return out;
}

export function researchFindings(data: AppData): Finding[] {
  return [...gradingFindings(data), ...authenticationFindings(data)];
}
