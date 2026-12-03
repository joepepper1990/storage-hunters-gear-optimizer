// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { makeEmptyData, makeInitialData } from '../defaults';
import { cleanup, render } from '../test/dom';
import type { AppData, CertificateRollLog, GradeObservation } from '../types';
import { levelFor, researchFindings } from './findings';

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
