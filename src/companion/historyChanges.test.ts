import { describe, expect, it } from 'vitest';
import data from '../test/itemHistoryReads.json';
import { makeEmptyData, makeInitialData, ZERO_STATS } from '../defaults';
import type { AppData, GearItem } from '../types';
import { historyKey, mergeReading, readItemHistory, type HistoryEntry, type HistoryLog, type OcrLine } from './itemHistory';
import { applyProposal, proposeChanges } from './historyChanges';

const NOW = '2026-12-02T09:00:00.000Z';
const gear = (id: string, baseName: string, extra: Partial<GearItem> = {}): GearItem => ({
  id, baseName, name: baseName, slot: 'Head', stats: { ...ZERO_STATS }, authenticated: false,
  authentication: { kind: 'None', effect: '', value: 0 }, favourite: false, createdAt: '', updatedAt: '', ...extra
});
const entry = (e: Partial<HistoryEntry>): HistoryEntry => {
  const full: HistoryEntry = { key: '', utcMinute: '2026-12-01T20:00Z', name: 'Cow Dominus', mutations: [], action: 'Sold', detail: 'Sold - Shelf Sale', issues: [], ...e };
  return { ...full, key: historyKey(full) };
};
const one = (e: HistoryEntry) => [{ entry: e, count: 1 }];
function inventory(items: GearItem[]): AppData { const d = makeEmptyData(); d.gear = items; return d; }

describe('Item History → proposals', () => {
  it('matches a sale to the one owned copy with the same name, mutations, stars and condition', () => {
    const d = inventory([gear('a', 'Cow Dominus', { mutation: 'Gold', conditionPct: 86 }), gear('b', 'Cow Dominus', { conditionPct: 53 })]);
    const [p] = proposeChanges(d, one(entry({ conditionPct: 53, price: 107011.17 })));
    expect(p).toMatchObject({ kind: 'remove', target: 'gear', status: 'matched', candidateIds: ['b'] });
    expect(p.summary).toBe('Cow Dominus: sold for $107,011.17. Remove it from your inventory?');
    expect(applyProposal(d, p, NOW).gear.map(g => g.id)).toEqual(['a']);
  });

  it('asks the owner to choose when several copies fit, and never removes the wrong one', () => {
    const d = inventory([gear('a', 'Tactical Vest'), gear('b', 'Tactical Vest')]);
    const [p] = proposeChanges(d, one(entry({ name: 'Tactical Vest' })));
    expect(p).toMatchObject({ status: 'ambiguous', candidateIds: ['a', 'b'] });
    expect(applyProposal(d, p, NOW)).toBe(d); // no choice made: nothing changes
    expect(applyProposal(d, p, NOW, 'elsewhere')).toBe(d);
    expect(applyProposal(d, p, NOW, 'b').gear.map(g => g.id)).toEqual(['a']);
  });

  it('treats different mutation tags as different copies', () => {
    const d = inventory([gear('a', 'Steampunk Goggle', { mutation: 'Diamond + Silver' })]);
    expect(proposeChanges(d, one(entry({ name: 'Steampunk Goggle', mutations: ['Silver', 'Diamond'] })))[0].status).toBe('matched');
    expect(proposeChanges(d, one(entry({ name: 'Steampunk Goggle', mutations: ['Diamond'] })))[0].status).toBe('not-owned');
    expect(proposeChanges(d, one(entry({ name: 'Steampunk Goggle' })))[0].status).toBe('not-owned');
  });

  it('updates stars after grading, keeping stats and noting they need re-reading', () => {
    const d = inventory([gear('a', 'Toxic Bucket Hat', { mutation: 'Exclusive', gradeStars: 0, stats: { ...ZERO_STATS, tip: 4.8, walk: 16 } })]);
    const [p] = proposeChanges(d, one(entry({ name: 'Toxic Bucket Hat', mutations: ['Exclusive'], action: 'Returned', detail: 'Returned from grading', stars: 1 })));
    expect(p).toMatchObject({ kind: 'grade', status: 'matched', stars: 1 });
    const next = applyProposal(d, p, NOW).gear[0];
    expect(next).toMatchObject({ gradeStars: 1, updatedAt: NOW, stats: d.gear[0].stats });
    expect(next.reviewNotes).toContain('stats not yet re-read');
  });

  it('flags arrivals of tracked items without inventing their stats', () => {
    const d = inventory([gear('a', 'Kevlar Shield')]);
    const [p] = proposeChanges(d, one(entry({ name: 'Kevlar Shield', action: 'Returned', detail: 'Unloaded to inventory' })));
    expect(p).toMatchObject({ kind: 'new-item', status: 'not-owned', candidateIds: [] });
    expect(applyProposal(d, p, NOW)).toBe(d);
  });

  it('ignores untracked items, moves and listings, and entries with unread fields', () => {
    const d = inventory([gear('a', 'Cow Dominus')]);
    expect(proposeChanges(d, [
      ...one(entry({ name: 'Turkey Cookie' })),
      ...one(entry({ action: 'Moved', detail: 'Moved to storage box' })),
      ...one(entry({ action: 'Listed', detail: 'Listed on shelf • Your shop' })),
      ...one(entry({ issues: ['price unreadable'] }))
    ])).toEqual([]);
  });

  it('handles Gavels by their mutation tags and loose charms by type', () => {
    const d = makeEmptyData();
    d.trophies = [{ id: 'g1', name: 'Gavel Trophy', modifiers: [{ mutation: 'Corrupted', boostPct: 12 }], conditionPct: 70, favourite: false, createdAt: '', updatedAt: '' }];
    d.looseCharms = [{ type: 'Star', value: 1 }, { type: 'Clover', value: 13 }];
    const [g] = proposeChanges(d, one(entry({ name: 'Gavel Trophy', mutations: ['Corrupted'], conditionPct: 70, price: 188.43 })));
    expect(g).toMatchObject({ target: 'gavel', status: 'matched', candidateIds: ['g1'] });
    expect(applyProposal(d, g, NOW).trophies).toEqual([]);
    const [c] = proposeChanges(d, one(entry({ name: 'Star Charm', action: 'Handed in', detail: 'Handed in for quest' })));
    expect(c).toMatchObject({ target: 'charm', status: 'matched' });
    expect(applyProposal(d, c, NOW).looseCharms).toEqual([{ type: 'Clover', value: 13 }]);
  });

  it('gives identical actions separate ids and skips ones already resolved', () => {
    const d = inventory([gear('a', 'Tactical Vest'), gear('b', 'Tactical Vest')]);
    const e = entry({ name: 'Tactical Vest' });
    const twice = proposeChanges(d, [{ entry: e, count: 2 }]);
    expect(twice.map(p => p.id)).toEqual([`${e.key}#0`, `${e.key}#1`]);
    expect(proposeChanges(d, [{ entry: e, count: 2 }], new Set([`${e.key}#0`])).map(p => p.id)).toEqual([`${e.key}#1`]);
  });

  it('on the real run-2 history, proposes only removals and arrivals of tracked items', () => {
    const log: HistoryLog = { entries: {} };
    for (const f of data.frames) mergeReading(log, readItemHistory(f.lines as OcrLine[]));
    const d = makeInitialData();
    const proposals = proposeChanges(d, Object.values(log.entries));
    expect(proposals.length).toBeGreaterThan(5);
    for (const p of proposals) {
      expect(['remove', 'new-item']).toContain(p.kind);
      expect(['gear', 'gavel']).toContain(p.target);
      if (p.status === 'matched') expect(p.candidateIds).toHaveLength(1);
    }
    // Cow Dominus was sold without a mutation at 53%; the recorded copy is Gold at 86%, so it is not matched.
    expect(proposals.find(p => p.entry.name === 'Cow Dominus')?.status).toBe('not-owned');
  });
});
