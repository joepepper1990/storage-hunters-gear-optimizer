import { describe, expect, it } from 'vitest';
import reads from '../test/totalBonusesReads.json';
import { readTotalBonuses } from './screenReads';

describe('TOTAL BONUSES (the worn set)', () => {
  it('reads the worn Arrow and Luck totals from real Windows OCR lines', () => {
    for (const f of reads.frames) expect(readTotalBonuses(f.lines)).toEqual({ source: 'totals', luck: 164, arrowReduction: 112, key: 'totals|164|112' });
  });
  it('returns nothing when either line is unclear', () => {
    const lines = reads.frames[0].lines;
    expect(readTotalBonuses(lines.filter(l => !l.Text.includes('Luck')))).toBeUndefined();
    expect(readTotalBonuses(lines.map(l => l.Text.includes('Arrow') ? { ...l, Text: '-11296 Bid Arrow Speed' } : l))).toBeUndefined();
    expect(readTotalBonuses(lines.filter(l => l.Text !== 'TOTAL BONUSES'))).toBeUndefined();
  });
});
