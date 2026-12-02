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

describe('AUCTION WON', () => {
  it('reads the lot and winning bid from real Windows OCR lines', async () => {
    const won = (await import('../test/auctionWonReads.json')).default;
    const { readAuctionWon } = await import('./screenReads');
    expect(readAuctionWon(won.frames[0].lines, '2026-12-01T20:40Z')).toEqual({ source: 'auction-won', lot: 'Plastic Crate', bid: 95000, key: 'auction|2026-12-01T20:40Z|plastic crate|95000' });
    expect(readAuctionWon(won.frames[0].lines.slice(1), '2026-12-01T20:40Z')).toBeUndefined();
  });
});
