import { describe, expect, it } from 'vitest';
import data from '../test/itemHistoryReads.json';
import { historyGap, isComplete, mergeReading, parseAgo, parseMoney, parseUtcMinute, readItemHistory, type HistoryEntry, type HistoryLog, type OcrLine } from './itemHistory';

const frames = data.frames as { frame: string; lines: OcrLine[] }[];
const read = (frame: string) => readItemHistory(frames.find(f => f.frame === frame)!.lines);
const shown = (e: HistoryEntry) => { const { key: _key, agoSeconds: _ago, ...rest } = e; return rest; };

describe('Item History reader on real Ally OCR (probe run 2)', () => {
  // Truth labelled by eye from the full-resolution frames (companion/fixtures/ocr/images/history-*.png).
  it('reads shelf sales with buyer, listed price and offer, and refuses an amount OCR dropped', () => {
    const r = read('f0096');
    expect(r).toMatchObject({ page: 1, pages: 24, totalActions: 600 });
    expect(r.entries.map(shown)).toEqual([
      { utcMinute: '2026-12-01T20:13Z', name: 'Military Hovercraft', mutations: ['Sapphire'], action: 'Sold', detail: 'Sold - Shelf Sale', channel: 'Shelf Sale',
        buyer: 'Shopper', price: 4089275.26, listedAt: 2733696, finalOfferPct: 50, stars: 1, conditionPct: 76, issues: [] },
      { utcMinute: '2026-12-01T19:57Z', name: 'Military Hovercraft', mutations: ['Sapphire', 'Pure'], action: 'Sold', detail: 'Sold - Shelf Sale', channel: 'Shelf Sale',
        buyer: 'Celebrity', price: 6881128.93, listedAt: 4100544, finalOfferPct: 68, stars: 1, conditionPct: 76, issues: [] },
      // In game: "Listed at $1,754,156.25"; the Ally's OCR lost the amount, so it is left out.
      { utcMinute: '2026-12-01T19:33Z', name: 'Nuke Bomb', mutations: ['Sandy'], action: 'Sold', detail: 'Sold - Shelf Sale', channel: 'Shelf Sale',
        buyer: 'Celebrity', price: 3013672.75, finalOfferPct: 72, stars: 2, conditionPct: 81, issues: ['listed price unreadable'] }
    ]);
    expect(r.entries[0].agoSeconds).toBe(34 * 60 + 49); // OCR read "34m 495 ago"
  });

  it('reads listings, unloads, moves, washing, quest hand-ins and copies', () => {
    expect(read('f0098').entries.map(e => [e.mutations.join(), e.name, e.action, e.detail, e.stars, e.conditionPct])).toEqual([
      ['Secret', 'Anti Aircraft Turret', 'Listed', 'Listed on shelf • Your shop', 2, 51],
      ['Sapphire', 'Missile Turret', 'Listed', 'Listed on shelf • Your shop', 2, 89],
      ['Sapphire', 'Military Hovercraft', 'Listed', 'Listed on shelf • Your shop', 1, 76]
    ]);
    expect(read('f0100').entries.map(e => [e.name, e.action, e.detail, e.utcMinute, e.conditionPct])).toEqual([
      ['Harvest Brew', 'Returned', 'Unloaded to inventory', '2026-12-01T18:47Z', 99],
      ['Pumpkin Tart', 'Returned', 'Unloaded to inventory', '2026-12-01T18:47Z', 99],
      ['Turkey Cookie', 'Returned', 'Unloaded to inventory', '2026-12-01T18:47Z', 99]
    ]);
    const p11 = read('f0124').entries;
    expect(p11.map(e => [e.name, e.action, e.detail, e.utcMinute])).toEqual([
      ['Wooden Certificate Of Authenticity', 'Moved', 'Moved to storage box', '2026-11-30T22:08Z'],
      ['Uranium Ore', 'Moved', 'Moved to storage box • 3 copies', '2026-11-30T22:08Z'],
      ['Multi-Fin Tactical Missile', 'Returned', 'Returned from washing', '2026-11-30T22:07Z']
    ]);
    expect(p11[1]).toMatchObject({ copies: 3, issues: ['condition unreadable'] }); // "100%" was read as "00%"
    expect(p11[1].conditionPct).toBeUndefined();
    const p17 = read('f0140').entries;
    expect(p17[1]).toMatchObject({ name: 'Rifleman Toy Soldier', mutations: ['Dirty'], action: 'Handed in', detail: 'Handed in for quest', conditionPct: 64 });
    expect(p17[2]).toMatchObject({ name: 'Cow Dominus', action: 'Sold', price: 107011.17, listedAt: 60900, finalOfferPct: 76, buyer: 'Celebrity', conditionPct: 53 });
  });

  it('skips rows cut off by the list edge instead of guessing them', () => {
    // Page 11's last row ([Silver] [Dirty] Engine Order Telegraph) has no timestamp on screen.
    expect(read('f0124').entries.some(e => e.name.includes('Engine Order'))).toBe(false);
    expect(read('f0124').partialRows).toBe(0);
    expect(read('f0118').partialRows).toBe(1); // its first row shows only a timestamp
  });

  it('never produces an out-of-range value across all 60 frames', () => {
    for (const f of frames) for (const e of readItemHistory(f.lines).entries) {
      expect(e.utcMinute).toMatch(/^2026-1[12]-\d{2}T\d{2}:\d{2}Z$/);
      if (e.conditionPct !== undefined) expect(e.conditionPct).toBeGreaterThanOrEqual(1);
      if (e.conditionPct !== undefined) expect(e.conditionPct).toBeLessThanOrEqual(100);
      if (e.stars !== undefined) expect([1, 2, 3]).toContain(e.stars);
      if (e.action === 'Sold' && isComplete(e)) expect(e.price).toBeGreaterThan(0);
      if (e.agoSeconds !== undefined) expect(e.agoSeconds).toBeLessThan(3 * 86400);
    }
  });

  it('keeps every readable timestamp consistent with its relative age', () => {
    // Each frame was captured within the recording, so (time of action + age) must agree across rows.
    for (const f of frames) {
      const entries = readItemHistory(f.lines).entries.filter(e => e.agoSeconds !== undefined);
      const captures = entries.map(e => Date.parse(e.utcMinute) / 1000 + e.agoSeconds!);
      if (captures.length > 1) expect(Math.max(...captures) - Math.min(...captures)).toBeLessThan(120);
    }
  });
});

describe('merging readings', () => {
  it('re-reading the same pages adds nothing, and incomplete rows go to review', () => {
    const log: HistoryLog = { entries: {} };
    let first = 0, review = 0;
    for (const f of frames) { const m = mergeReading(log, readItemHistory(f.lines)); first += m.added.length; review += m.review.length; }
    expect(first).toBeGreaterThan(100);
    expect(review).toBeGreaterThan(0);
    for (const f of frames) expect(mergeReading(log, readItemHistory(f.lines)).added).toHaveLength(0);
  });

  it('counts identical actions in the same minute without double counting', () => {
    const e = read('f0100').entries[0];
    const log: HistoryLog = { entries: {} };
    expect(mergeReading(log, { entries: [e, e], partialRows: 0 }).added).toHaveLength(2);
    expect(mergeReading(log, { entries: [e], partialRows: 0 }).added).toHaveLength(0);
    expect(mergeReading(log, { entries: [e, e, e], partialRows: 0 }).added).toHaveLength(1);
  });

  it('flags a gap when the oldest listed action is newer than the last one synced', () => {
    expect(historyGap('2026-11-30T20:00Z', '2026-11-30T20:40Z')).toBe(true);
    expect(historyGap('2026-12-01T18:00Z', '2026-11-30T20:40Z')).toBe(false);
    expect(historyGap(undefined, '2026-11-30T20:40Z')).toBe(false);
  });
});

describe('field parsers', () => {
  it('accept the known OCR confusions and refuse anything ambiguous', () => {
    expect(parseUtcMinute('34m 495 ago (1 Dec 2026, 20:13 uTC)')).toBe('2026-12-01T20:13Z');
    expect(parseUtcMinute('(30 Nov 2026, 22:08 LJTC)')).toBe('2026-11-30T22:08Z');
    expect(parseUtcMinute('O Dec 2026, 19:33 UTC)')).toBeNull();
    expect(parseUtcMinute('(1 Dec 2026, 1987 UTC)')).toBeNull();
    expect(parseUtcMinute('(31 Nov 2026, 10:00 UTC)')).toBeNull();
    expect(parseAgo('lh 15m Ils ago (1 Dec 2026)')).toBe(3600 + 15 * 60 + 11);
    expect(parseAgo('22h 41m SSS ago')).toBe(22 * 3600 + 41 * 60 + 55);
    expect(parseAgo('2317 7m ss ago')).toBeUndefined();
    expect(parseMoney('$1,038.67')).toBe(1038.67);
    expect(parseMoney('$23,izu.o.')).toBeNull();
  });
});
