import { describe, expect, it } from 'vitest';
import { makeEmptyData, ZERO_STATS } from '../defaults';
import { importJson } from '../data/storage';
import type { AppData, GearItem } from '../types';
import { historyKey, type HistoryEntry } from './itemHistory';
import { addToInbox, proposeChanges, proposeScreenItems, resolveProposal, splitMutation, type CompanionProposal } from './historyChanges';
import { autoApply, changedNothing, isConfident, tidyInbox, undoApplied } from './autoApply';
import type { ScreenItem } from './screenReads';

const NOW = '2026-12-02T09:00:00.000Z';
const gear = (id: string, baseName: string, extra: Partial<GearItem> = {}): GearItem => ({
  id, baseName, name: baseName, slot: 'Back', stats: { ...ZERO_STATS }, authenticated: false,
  authentication: { kind: 'None', effect: '', value: 0 }, favourite: false, createdAt: '', updatedAt: '', ...extra
});
const entry = (e: Partial<HistoryEntry>): HistoryEntry => {
  const full: HistoryEntry = { key: '', utcMinute: '2026-12-01T20:00Z', name: 'Medic Backpack', mutations: [], action: 'Sold', detail: 'Sold - Quick Sell', issues: [], source: 'history', ...e };
  return { ...full, key: historyKey(full) };
};
const one = (e: HistoryEntry) => [{ entry: e, count: 1 }];
function inventory(items: GearItem[]): AppData { const d = makeEmptyData(); d.gear = items; return d; }

describe('matching records written by hand', () => {
  it('reads mutations written with "+", ";" or spaces as the same tags', () => {
    expect(splitMutation('Secret; Silver; Mint')).toEqual(['Secret', 'Silver', 'Mint']);
    expect(splitMutation('Firefly Spotless')).toEqual(['Firefly', 'Spotless']);
    expect(splitMutation('Gold + Sapphire + Fortified')).toEqual(['Gold', 'Sapphire', 'Fortified']);
    expect(splitMutation('None')).toEqual([]);
    const d = inventory([gear('a', 'Firefly Jar', { mutation: 'Firefly Spotless', conditionPct: 80 })]);
    expect(proposeChanges(d, one(entry({ name: 'Firefly Jar', mutations: ['Spotless', 'Firefly'], conditionPct: 80 })))[0].status).toBe('matched');
  });

  it('asks instead of guessing when only the condition differs (it wears down after recording)', () => {
    const d = inventory([gear('rc', 'Race Car Dominus', { mutation: 'Gold + Sapphire', gradeStars: 2, conditionPct: 91 })]);
    const [p] = proposeChanges(d, one(entry({ name: 'Race Car Dominus', mutations: ['Gold', 'Sapphire'], stars: 2, conditionPct: 71 })));
    expect(p).toMatchObject({ status: 'ambiguous', candidateIds: ['rc'], conditionDiffers: true });
    expect(isConfident(p)).toBe(false);
    // The owner can still confirm it: it is one copy to choose.
    const inbox = addToInbox(d, [p]);
    expect(resolveProposal(inbox, p.id, 'confirm', NOW, 'rc').gear).toEqual([]);
  });

  it('rules out a copy recorded at lower condition, or graded when the row shows no stars', () => {
    const d = inventory([gear('t', 'Tactical Vest', { gradeStars: 2, conditionPct: 65 }), gear('m', 'Military Stopwatch Wristband', { gradeStars: 3, conditionPct: 58 })]);
    // Condition only rises by washing, so 88% sold is not the copy recorded at 65%.
    expect(proposeChanges(d, one(entry({ name: 'Tactical Vest', conditionPct: 88, price: 1 })))[0].status).toBe('not-owned');
    // Item History prints "N Star" beside the condition: none shown means ungraded, not the 3★ copy.
    expect(proposeChanges(d, one(entry({ name: 'Military Stopwatch Wristband', conditionPct: 56, price: 2 })))[0].status).toBe('not-owned');
    expect(proposeChanges(d, one(entry({ name: 'Military Stopwatch Wristband', conditionPct: 56, stars: 3, price: 3 })))[0])
      .toMatchObject({ status: 'ambiguous', conditionDiffers: true, candidateIds: ['m'] });
    // A toast shows neither stars nor condition, so it still matches the graded copy.
    expect(proposeChanges(d, one(entry({ name: 'Military Stopwatch Wristband', source: 'toast', mutationsUnknown: true, price: 4 })))[0].candidateIds).toEqual(['m']);
  });

  it('prefers the copy with the same condition when there are several', () => {
    const d = inventory([gear('a', 'Medic Backpack', { conditionPct: 57 }), gear('b', 'Medic Backpack', { conditionPct: 52 })]);
    expect(proposeChanges(d, one(entry({ conditionPct: 52 })))[0]).toMatchObject({ status: 'matched', candidateIds: ['b'] });
  });
});

describe('automatic changes', () => {
  it('removes a sold copy that matches exactly, and Undo puts it back', () => {
    const d = inventory([gear('a', 'Medic Backpack', { conditionPct: 57, stats: { ...ZERO_STATS, luck: 30 } }), gear('b', 'Duck Valk')]);
    const next = autoApply(addToInbox(d, proposeChanges(d, one(entry({ conditionPct: 57, price: 5720.58 })))), NOW);
    expect(next.gear.map(g => g.id)).toEqual(['b']);
    expect(next.companionInbox!.proposals).toEqual([]);
    const [done] = next.companionInbox!.applied!;
    expect(done).toMatchObject({ kind: 'remove', at: NOW, summary: 'Removed: Medic Backpack: sold for $5,720.58.' });
    const undone = undoApplied(next, done.id);
    expect(undone.gear.map(g => g.id).sort()).toEqual(['a', 'b']);
    expect(undone.gear.find(g => g.id === 'a')!.stats.luck).toBe(30);
    expect(undone.companionInbox!.applied).toEqual([]);
    // Undone changes are not proposed again when Item History is read again.
    expect(autoApply(addToInbox(undone, proposeChanges(undone, one(entry({ conditionPct: 57, price: 5720.58 })), new Set(undone.companionInbox!.resolved))), NOW).gear).toHaveLength(2);
  });

  it('leaves a sale toast (no mutations or condition) and ambiguous matches for the owner', () => {
    const d = inventory([gear('a', 'Medic Backpack', { conditionPct: 57 })]);
    const toast = proposeChanges(d, one(entry({ mutationsUnknown: true, source: 'toast', price: 10 })));
    expect(toast[0].status).toBe('matched');
    const next = autoApply(addToInbox(d, toast), NOW);
    expect(next.gear).toHaveLength(1);
    expect(next.companionInbox!.proposals).toHaveLength(1);
  });

  it('does nothing when auto-apply is turned off', () => {
    const d = inventory([gear('a', 'Medic Backpack', { conditionPct: 57 })]);
    const off = { ...addToInbox(d, proposeChanges(d, one(entry({ conditionPct: 57 })))) };
    off.companionInbox = { ...off.companionInbox!, autoApply: false };
    expect(autoApply(off, NOW)).toBe(off);
  });

  it('adds a new accessory read in full from a label, clears its "open its panel" notice, and Undo removes it', () => {
    const d = inventory([gear('k', 'Kevlar Shield', { stats: { ...ZERO_STATS, luck: 10 } })]);
    const label: ScreenItem & { seenAt: string } = { source: 'label', seenAt: '2026-12-01T20:01Z', value: 9000,
      draft: { kind: 'gear', baseName: 'Kevlar Shield', mutation: 'Gold', slot: 'Back', stars: 0, conditionPct: 88,
        stats: { ...ZERO_STATS, luck: 41, arrowReduction: 20 }, authentication: { kind: 'None', effect: '', value: 0 } } as never };
    const notice = proposeChanges(d, one(entry({ name: 'Kevlar Shield', mutations: ['Gold'], action: 'Returned', detail: 'Unloaded to inventory' })));
    const inbox = addToInbox(d, [...notice, ...proposeScreenItems(d, [label])]);
    expect(inbox.companionInbox!.proposals).toHaveLength(2);
    const next = autoApply(inbox, NOW);
    expect(next.gear).toHaveLength(2);
    expect(next.gear[1]).toMatchObject({ baseName: 'Kevlar Shield', mutation: 'Gold', conditionPct: 88 });
    expect(next.companionInbox!.proposals).toEqual([]);
    const undone = undoApplied(next, next.companionInbox!.applied![0].id);
    expect(undone.gear.map(g => g.id)).toEqual(['k']);
  });

  it('waits for Item History before adding an item seen only on a label (it may not be yours yet)', () => {
    const d = inventory([]);
    const label: ScreenItem & { seenAt: string } = { source: 'label', seenAt: '2026-12-01T20:01Z',
      draft: { kind: 'gear', baseName: 'Bullet Sash', mutation: 'None', slot: 'Back', stars: 0, conditionPct: 75,
        stats: { ...ZERO_STATS, arrowReduction: 28 }, authentication: { kind: 'None', effect: '', value: 0 } } as never };
    const seen = autoApply(addToInbox(d, proposeScreenItems(d, [label])), NOW);
    expect(seen.gear).toEqual([]);
    expect(seen.companionInbox!.proposals).toHaveLength(1);
    // An arrival much later, or at another condition, is a different item.
    // A new name gives no review notice; the arrival in Item History itself is the evidence.
    const arrival = (e: Partial<HistoryEntry>) => one(entry({ name: 'Bullet Sash', action: 'Returned', detail: 'Unloaded to inventory', ...e }));
    expect(autoApply(seen, NOW, arrival({ utcMinute: '2026-12-02T03:00Z' })).gear).toEqual([]); // hours later: another item
    expect(autoApply(seen, NOW, arrival({ utcMinute: '2026-12-01T20:03Z', conditionPct: 31 })).gear).toEqual([]); // another condition
    const added = autoApply(seen, NOW, arrival({ utcMinute: '2026-12-01T20:03Z', conditionPct: 75 }));
    expect(added.gear.map(g => g.baseName)).toEqual(['Bullet Sash']);
    expect(added.companionInbox!.proposals).toEqual([]);
  });

  it('keeps the undo record through saving and loading', () => {
    const d = inventory([gear('a', 'Medic Backpack', { conditionPct: 57 })]);
    const next = autoApply(addToInbox(d, proposeChanges(d, one(entry({ conditionPct: 57 })))), NOW);
    const loaded = importJson(JSON.stringify(next));
    expect(loaded.companionInbox!.applied).toHaveLength(1);
    expect(undoApplied(loaded, loaded.companionInbox!.applied![0].id).gear.map(g => g.id)).toEqual(['a']);
  });
});

describe('where items are', () => {
  it('records moves to a storage box, the shelf and back, and washing', () => {
    let d = inventory([gear('a', 'Medic Backpack', { conditionPct: 57 }), gear('b', 'Medic Backpack', { conditionPct: 57 })]);
    const step = (e: Partial<HistoryEntry>) => { d = autoApply(addToInbox(d, proposeChanges(d, one(entry(e)), new Set(d.companionInbox?.resolved))), NOW); };
    step({ action: 'Moved', detail: 'Moved to storage box', conditionPct: 57 });
    expect(d.gear.map(g => g.location)).toEqual(['storage', undefined]);
    // The second identical copy moves next, not the same one again.
    step({ action: 'Moved', detail: 'Moved to storage box', conditionPct: 57, utcMinute: '2026-12-01T20:05Z' });
    expect(d.gear.map(g => g.location)).toEqual(['storage', 'storage']);
    step({ action: 'Returned', detail: 'Returned from storage box', conditionPct: 57, utcMinute: '2026-12-01T20:06Z' });
    expect(d.gear.map(g => g.location)).toEqual(['inventory', 'storage']);
    step({ action: 'Returned', detail: 'Returned from washing', conditionPct: 100, utcMinute: '2026-12-01T20:07Z' });
    expect(d.gear.filter(g => g.conditionPct === 100)).toHaveLength(1);
    expect(d.companionInbox!.applied!.map(a => a.summary)).toContain('Medic Backpack: washed, now 100% condition.');
    expect(d.companionInbox!.proposals).toEqual([]);
  });

  it('treats a plot pickup of a recorded item as a move, and of anything else as new', () => {
    const d = inventory([gear('a', 'Medic Backpack', { conditionPct: 57, location: 'shelf' })]);
    const [move] = proposeChanges(d, one(entry({ action: 'Returned', detail: 'Picked up from plot', conditionPct: 57 })));
    expect(move).toMatchObject({ kind: 'move', location: 'inventory', candidateIds: ['a'] });
    expect(proposeChanges(d, one(entry({ action: 'Returned', detail: 'Picked up from plot', conditionPct: 31 })))[0].kind).toBe('new-item');
  });

  it('keeps the location through saving and loading', () => {
    const d = inventory([gear('a', 'Medic Backpack', { location: 'storage' })]);
    expect(importJson(JSON.stringify(d)).gear[0].location).toBe('storage');
    expect(importJson(JSON.stringify({ ...d, gear: [{ ...d.gear[0], location: 'moon' }] })).gear[0].location).toBeUndefined();
  });
});

describe('clearing what never needed the owner', () => {
  it('records a sale of a copy that was never recorded as done, with nothing to undo', () => {
    const d = inventory([gear('a', 'Military Stopwatch Wristband', { mutation: 'Corrupted', gradeStars: 2, conditionPct: 69 })]);
    const [p] = proposeChanges(d, one(entry({ name: 'Military Stopwatch Wristband', mutations: ['Gold'], conditionPct: 82, price: 72933 })));
    expect(p.status).toBe('not-owned');
    const next = autoApply(addToInbox(d, [p]), NOW);
    expect(next.gear).toEqual(d.gear);
    expect(next.companionInbox!.proposals).toEqual([]);
    const [done] = next.companionInbox!.applied!;
    expect(done.summary).toBe('[Gold] Military Stopwatch Wristband: sold for $72,933 (not in your records, so nothing changed).');
    expect(changedNothing(done)).toBe(true);
    expect(next.companionInbox!.resolved).toContain(p.id);
  });

  it('drops a waiting grade that is already recorded, keeps "new" notices, and settles after one pass', () => {
    const d = inventory([gear('rc', 'Race Car Dominus', { mutation: 'None', gradeStars: 2, conditionPct: 91 }), gear('t', 'Tactical Vest', { gradeStars: 2, conditionPct: 65 })]);
    const graded = entry({ name: 'Race Car Dominus', action: 'Returned', detail: 'Returned from grading', stars: 2, conditionPct: 71 });
    const arrived = entry({ name: 'Tactical Vest', action: 'Returned', detail: 'Unloaded to inventory', conditionPct: 80 });
    // Made by an older version, before a grade already recorded was skipped.
    const stale: CompanionProposal = { id: `${graded.key}#0`, kind: 'grade', target: 'gear', status: 'not-owned', candidateIds: [], stars: 2, summary: 'old', entry: graded };
    const [notice] = proposeChanges(d, one(arrived));
    const before = addToInbox(d, [stale, notice]);
    const tidied = tidyInbox(before);
    expect(tidied.companionInbox!.proposals.map(p => p.kind)).toEqual(['new-item']);
    expect(tidied.companionInbox!.resolved).toContain(stale.id);
    expect(tidyInbox(tidied)).toBe(tidied);
    expect(autoApply(tidied, NOW)).toBe(tidied);
  });

  it('upgrades a waiting sale when its copy is now recorded', () => {
    const sold = entry({ name: 'Medic Backpack', conditionPct: 52, price: 6545.08 });
    const empty = inventory([gear('x', 'Medic Backpack', { mutation: 'Gold', conditionPct: 81 })]);
    const [p] = proposeChanges(empty, one(sold));
    expect(p.status).toBe('not-owned');
    const later = { ...addToInbox(empty, [p]) };
    later.gear = [...later.gear, gear('b', 'Medic Backpack', { conditionPct: 52 })];
    const tidied = tidyInbox(later);
    expect(tidied.companionInbox!.proposals[0]).toMatchObject({ id: p.id, status: 'matched', candidateIds: ['b'] });
    expect(autoApply(tidied, NOW).gear.map(g => g.id)).toEqual(['x']);
  });
});
