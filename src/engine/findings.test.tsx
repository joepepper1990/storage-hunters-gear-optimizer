// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { makeEmptyData, makeInitialData } from '../defaults';
import { cleanup, click, render, waitFor } from '../test/dom';
import * as findingsModule from './findings';
import { importJson } from '../data/storage';
import { applyFinding, approvedPerStar, stopUsing } from './approvals';
import { perStarValue } from './potential';
import type { AppData, CertificateRollLog, GradeObservation } from '../types';
import { canUse, levelFor, researchFindings } from './findings';

afterEach(cleanup);
const obs = (from: number, to: number, k: number, i: number): GradeObservation =>
  ({ id: `g${i}`, date: '2026-12-01', itemName: 'Cap', fromStars: from, toStars: to, ratio: (1 + k * to) / (1 + k * from) });

describe('research findings', () => {
  it('climbs the ladder only as agreeing evidence grows', () => {
    expect(levelFor(0, true, [3, 6, 12])).toBe('Unknown');
    expect(levelFor(1, true, [3, 6, 12])).toBe('Hypothesis');
    expect(levelFor(3, true, [3, 6, 12])).toBe('Preliminary');
    expect(levelFor(6, true, [3, 6, 12])).toBe('Strong evidence');
    expect(levelFor(12, true, [3, 6, 12])).toBe('Confirmed');
    expect(levelFor(50, false, [3, 6, 12])).toBe('Hypothesis');
  });
  it('works out what a star adds from regrades, and says when regrades disagree', () => {
    const d = makeEmptyData();
    expect(researchFindings(d)[0]).toMatchObject({ level: 'Unknown', samples: 0 });
    d.gradeObservations = [obs(0, 1, 0.15, 1), obs(1, 2, 0.16, 2), obs(0, 3, 0.15, 3)];
    expect(researchFindings(d)[0]).toMatchObject({ level: 'Preliminary', samples: 3, answer: 'About +15% of base stats per star (regrades agree: 15% to 16%).' });
    d.gradeObservations.push(obs(0, 1, 0.3, 4));
    expect(researchFindings(d)[0]).toMatchObject({ level: 'Hypothesis', answer: 'Regrades disagree (15% to 30% per star), so stars may not add a fixed share.' });
  });
  it('checks authentication results against the range the certificate model assumes', () => {
    const d: AppData = makeInitialData();
    const row = d.authModel.find(m => m.enabled && m.min !== undefined && m.max !== undefined && m.max > m.min)!;
    const roll = (value: number, i: number): CertificateRollLog => ({ id: `r${i}`, date: '2026-12-01', certificateType: row.certificateType, ...(row.certificateInventoryType ? { certificateInventoryType: row.certificateInventoryType } : {}),
      itemId: 'x', itemName: 'Cap', slot: row.slot === 'Any' ? 'Head' : row.slot, previousAuthentication: 'None', previousValue: 0, newAuthentication: row.outcome, newValue: value,
      improvedBestSet: false, bestScoreBefore: 0, bestScoreAfter: 0 });
    d.rollLog = [roll(row.min!, 1), roll(row.max!, 2), roll(row.min!, 3)];
    const range = researchFindings(d).find(f => f.id.startsWith('auth-range'))!;
    expect(range).toMatchObject({ level: 'Preliminary', samples: 3 });
    expect(range.answer).toContain('all within the range the model assumes');
    d.rollLog.push(roll(row.max! + 50, 4));
    expect(researchFindings(d).find(f => f.id.startsWith('auth-range'))).toMatchObject({ level: 'Hypothesis' });
    expect(researchFindings(d).some(f => f.id.startsWith('auth-odds'))).toBe(true);
  });
  it('shows on the phone with its level', async () => {
    const { ResearchFindings } = await import('../components/ResearchFindings');
    const root = await render(<ResearchFindings data={makeEmptyData()} />);
    expect(root.textContent).toContain('How much does each star add to an item\'s stats? Unknown');
    expect(root.textContent).toContain('Evidence only');
  });
});

describe('using a finding', () => {
  it('uses a strong star value for grading advice until stopped', () => {
    const d = makeEmptyData();
    d.gradeObservations = [0.15, 0.16, 0.15, 0.16, 0.15, 0.16].map((k, i) => obs(0, 1, k, i));
    const star = researchFindings(d)[0];
    expect(star).toMatchObject({ level: 'Strong evidence', value: { perStar: 0.155 } });
    expect(canUse(star)).toBe(true);
    const used = applyFinding(d, star, '2026-12-03T12:00:00.000Z');
    expect(approvedPerStar(used)).toBe(0.155);
    expect(perStarValue(used.gradeObservations, approvedPerStar(used))).toEqual({ perStar: 0.155, from: 'approved' });
    expect(approvedPerStar(importJson(JSON.stringify(used)))).toBe(0.155); // kept through save and load
    expect(stopUsing(used, star.id).approvedFindings).toBeUndefined();
    // Too few, or disagreeing: nothing to use.
    d.gradeObservations = d.gradeObservations.slice(0, 3);
    expect(canUse(researchFindings(d)[0])).toBe(false);
  });
  it('widens a certificate range that results keep landing outside, and puts it back', () => {
    const d: AppData = makeInitialData();
    const row = d.authModel.find(m => m.enabled && m.min !== undefined && m.max !== undefined && m.max - m.min >= 4)!;
    const roll = (value: number, i: number): CertificateRollLog => ({ id: `r${i}`, date: '2026-12-01', certificateType: row.certificateType, ...(row.certificateInventoryType ? { certificateInventoryType: row.certificateInventoryType } : {}),
      itemId: 'x', itemName: 'Cap', slot: row.slot === 'Any' ? 'Head' : row.slot, previousAuthentication: 'None', previousValue: 0, newAuthentication: row.outcome, newValue: value,
      improvedBestSet: false, bestScoreBefore: 0, bestScoreAfter: 0 });
    d.rollLog = [row.min!, row.max! + 1, row.max! + 2, row.max! + 1, row.max! + 2].map(roll);
    const range = researchFindings(d).find(f => f.id.startsWith('auth-range'))!;
    expect(range).toMatchObject({ level: 'Strong evidence', value: { rows: [{ id: row.id, min: row.min, max: row.max! + 2 }] } });
    const used = applyFinding(d, range, '2026-12-03T12:00:00.000Z');
    expect(used.authModel.find(m => m.id === row.id)).toMatchObject({ min: row.min, max: row.max! + 2 });
    expect(researchFindings(used).find(f => f.id === range.id)!.answer).toContain('all within the range the model assumes');
    expect(stopUsing(used, range.id).authModel.find(m => m.id === row.id)).toMatchObject({ min: row.min, max: row.max });
    // A result far outside looks like a misread: evidence only.
    d.rollLog = [row.max! * 5 + 50, row.max! * 5 + 50, row.max! * 5 + 50, row.max! * 5 + 50].map(roll);
    expect(canUse(researchFindings(d).find(f => f.id.startsWith('auth-range'))!)).toBe(false);
  });
  it('offers Use this on the phone only for a strong finding', async () => {
    const { ResearchFindings } = await import('../components/ResearchFindings');
    const d = makeEmptyData();
    d.gradeObservations = [0.15, 0.16, 0.15, 0.16, 0.15, 0.16].map((k, i) => obs(0, 1, k, i));
    let saved: AppData | undefined;
    const root = await render(<ResearchFindings data={d} setData={next => { saved = next; }} />);
    expect(root.textContent).toContain('Grading advice and potential will use +15.5% per star.');
    await click([...root.querySelectorAll('button')].find(b => b.textContent === 'Use this')!);
    expect(approvedPerStar(saved!)).toBe(0.155);
    await cleanup();
    const again = await render(<ResearchFindings data={saved!} setData={() => {}} />);
    expect(again.textContent).toContain('In use since');
    expect([...again.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Stop using']);
  });
});

describe('Luck and mutations', () => {
  it('compares each group with the overall rate, sure only with many pickups', () => {
    const { luckMutationFindings } = findingsModule;
    expect(luckMutationFindings([])[0]).toMatchObject({ level: 'Unknown' });
    const f = luckMutationFindings([{ event: 'None', luck_band: '1,000–1,499%', arrivals: 200, mutated: 40 }, { event: 'Rain', luck_band: '1,000–1,499%', arrivals: 100, mutated: 50 }]);
    expect(f.map(x => [x.question, x.level, x.answer])).toEqual([
      ['No event, Luck 1,000–1,499%: how often is a pickup mutated?', 'Strong evidence', '20% of 200 pickups had a mutation (less often than the 30% overall).'],
      ['Rain, Luck 1,000–1,499%: how often is a pickup mutated?', 'Strong evidence', '50% of 100 pickups had a mutation (more often than the 30% overall).']]);
  });
  it('shows on the phone with the Luck panel breakdown', async () => {
    const { ResearchSummary } = await import('../components/ResearchSummary');
    const tables: Record<string, unknown[]> = {
      sh_research_counts: [{ kind: 'history', observations: 40, first_at: '', last_at: '' }], sh_research_mutations: [], sh_research_auth: [],
      sh_research_observations: [{ observed_at: '2026-12-01T17:02:00Z', data: { luck: 1234, sources: { 'Collection Book': 454, 'Golden Hour': 20.3 } } }],
      sh_research_luck_mutations: [{ event: 'None', luck_band: '1,000–1,499%', arrivals: 40, mutated: 10 }]
    };
    const query = (rows: unknown[]) => { const q: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok) };
      for (const m of ['select', 'order', 'limit', 'eq', 'not']) q[m] = () => q; return q; };
    const client = { from: (name: string) => query(tables[name] ?? []) } as never;
    const root = await render(<ResearchSummary client={client} />);
    await waitFor(() => expect(root.textContent).toContain('Where your Luck comes from'));
    expect(root.textContent).toContain('Collection Book: +454%');
    expect(root.textContent).toContain('Golden Hour: +20.3%');
    expect(root.textContent).toContain('Overall 1,234%.');
    expect(root.textContent).toContain('25% of 40 pickups had a mutation.');
  });
});
