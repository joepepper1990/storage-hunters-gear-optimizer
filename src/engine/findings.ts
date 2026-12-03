/**
 * Research findings: what the recorded evidence says, with how sure it is.
 *
 * Ladder: Unknown (nothing seen) → Hypothesis (one observation, or results that disagree) →
 * Preliminary → Strong evidence → Confirmed, by how many observations agree. A finding is
 * evidence only: the optimiser keeps its current rules (a star's value from regrades, the
 * owner's equal-odds assumption for certificates) whatever level a finding reaches.
 */
import type { AppData, CertificateRollLog } from '../types';
import { matchingModelEntry, rollModelWarnings } from './certificateRolls';

export type FindingLevel = 'Unknown' | 'Hypothesis' | 'Preliminary' | 'Strong evidence' | 'Confirmed';
export const FINDING_LEVELS: FindingLevel[] = ['Unknown', 'Hypothesis', 'Preliminary', 'Strong evidence', 'Confirmed'];

export interface Finding {
  id: string;
  study: 'Grading' | 'Authentication' | 'Luck and mutations';
  question: string;
  /** One plain sentence. */
  answer: string;
  level: FindingLevel;
  samples: number;
  /** What using the finding would change: a star's value, or catalogue rows widened to the range seen. */
  value?: { perStar: number } | { rows: Array<{ id: string; min: number; max: number }> };
}

/** A finding the owner can choose to use: strong enough, and it would change something. */
export const canUse = (f: Finding) => Boolean(f.value) && (f.level === 'Strong evidence' || f.level === 'Confirmed');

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
  const median = Math.round((ks.length % 2 ? mid : (ks[(ks.length >> 1) - 1] + mid) / 2) * 10000) / 10000;
  return [{ id: 'grading-star', study: 'Grading', question, samples: ks.length, level: levelFor(ks.length, agree, [3, 6, 12]),
    ...(agree ? { value: { perStar: median } } : {}),
    answer: ks.length === 1 ? `One regrade says about +${pct(mid)} of base stats per star.`
      : agree ? `About +${pct(median)} of base stats per star (regrades agree: ${pct(ks[0])} to ${pct(ks[ks.length - 1])}).`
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
    // Outside the model's range: using the finding widens each catalogue row to what was seen.
    const rows = new Map<string, { id: string; min: number; max: number }>();
    if (outside && !unknown) for (const r of group) {
      const row = matchingModelEntry(data.authModel, r)!;
      const was = rows.get(row.id) ?? { id: row.id, min: row.min ?? r.newValue, max: row.max ?? r.newValue };
      rows.set(row.id, { id: row.id, min: Math.min(was.min, r.newValue), max: Math.max(was.max, r.newValue) });
    }
    // Rows the evidence does not need widening drop out (another tier/slot's rolls may share the effect).
    const widen = [...rows.values()].filter(w => { const row = data.authModel.find(m => m.id === w.id)!; return w.min !== row.min || w.max !== row.max; });
    // Wider by more than the effect's whole range is more likely a misread than a wider range: those stay evidence only.
    const believable = widen.every(w => { const row = data.authModel.find(m => m.id === w.id)!; const span = (row.max ?? w.max) - (row.min ?? w.min);
      return w.max - w.min <= Math.max(2 * span, 1); });
    out.push({ id: `auth-range|${key}`, study: 'Authentication', question: `${name}: what does ${effect} roll?`, samples: group.length,
      // Inside the range, each result agrees with the model. Outside it, the finding is that the range is wider, as sure as
      // the results outside it are many (one could be a misread), and only if they look like a wider range rather than misreads.
      level: outside ? levelFor(outside, believable && !unknown, [2, 4, 8]) : levelFor(group.length, unknown === 0, [3, 8, 20]),
      ...(widen.length && believable ? { value: { rows: widen } } : {}),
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

/** One row of the sh_research_luck_mutations view: pickups by event and the Luck seen before them. */
export interface LuckMutationRow { event: string; luck_band: string; arrivals: number; mutated: number }

/**
 * How often pickups had a mutation, by event and Luck band, each compared with the rate over all
 * pickups. A group differs when its rate is more than two standard errors from the overall one.
 * Evidence only: nothing here changes the optimiser.
 */
export function luckMutationFindings(rows: LuckMutationRow[]): Finding[] {
  const total = rows.reduce((n, r) => n + r.arrivals, 0), mutated = rows.reduce((n, r) => n + r.mutated, 0);
  if (!total) return [{ id: 'luck-none', study: 'Luck and mutations', question: 'Does Luck or an event change how often pickups are mutated?', samples: 0, level: 'Unknown',
    answer: 'No pickups recorded with a Luck reading yet. The Ally pairs each pickup with the Luck it last saw.' }];
  const p = mutated / total;
  const bands = ['Under 1,000%', '1,000–1,499%', '1,500% and over', 'Unknown'];
  return [...rows].sort((a, b) => (a.event === 'None' ? -1 : 0) - (b.event === 'None' ? -1 : 0) || a.event.localeCompare(b.event) || bands.indexOf(a.luck_band) - bands.indexOf(b.luck_band))
    .map(r => {
      const rate = r.arrivals ? r.mutated / r.arrivals : 0;
      const se = Math.sqrt(p * (1 - p) / Math.max(r.arrivals, 1));
      const differs = Math.abs(rate - p) > 2 * se && r.arrivals < total;
      const where = `${r.event === 'None' ? 'No event' : r.event}, Luck ${r.luck_band === 'Unknown' ? 'not read' : r.luck_band}`;
      return { id: `luck|${r.event}|${r.luck_band}`, study: 'Luck and mutations' as const, question: `${where}: how often is a pickup mutated?`, samples: r.arrivals,
        level: levelFor(r.arrivals, true, [30, 100, 300]),
        answer: `${pct(rate)} of ${r.arrivals} pickups had a mutation${r.arrivals === total ? '.' : differs
          ? ` (${rate > p ? 'more' : 'less'} often than the ${pct(p)} overall).` : ` (about the same as the ${pct(p)} overall).`}` };
    });
}
