import { describe, expect, it } from 'vitest';
import data from '../test/itemScreenReads.json';
import { knownSlots } from '../data/screenshotImport';
import { makeEmptyData, makeInitialData, ZERO_STATS } from '../defaults';
import type { AppData } from '../types';
import { makeCurrentGear } from '../data/currentCollection';
import { addToInbox, proposeScreenItems, resolveProposal, screenItemKey } from './historyChanges';
import { readDetailPanel, readItemLabels, snapName, type ColouredLine } from './screenReads';

const labels = data.labels as { frame: string; lines: ColouredLine[] }[];
const panels = data.panels as { frame: string; lines: ColouredLine[]; stars: number }[];
const NOW = '2026-12-02T21:00:00.000Z';
/** The inventory as it stood when run2 was recorded (1 December): the 21 November gear. */
function inventory(): AppData { return { ...makeInitialData(), gear: makeCurrentGear() }; }
const slots = (d: AppData) => { const s = knownSlots(d); s.set('military radio backpack', 'Back'); return s; };
const label = (frame: string, d = inventory()) =>
  readItemLabels(labels.find(f => f.frame === frame)!.lines, slots(d), [...d.gear.map(g => g.baseName), 'Military Radio Backpack']);

describe('item labels seen while playing (real Ally OCR from run 2)', () => {
  it('reads an auction pickup with its stats, condition and rarity', () => {
    expect(label('run2-f0359')).toEqual([{ source: 'label', value: 9000, draft: expect.objectContaining({
      kind: 'gear', baseName: 'Bullet Sash', slot: 'Back', mutation: 'None', conditionPct: 75, stars: 0,
      stats: { ...ZERO_STATS, arrowReduction: 28 }, authentication: { kind: 'None', effect: '', value: 0 }, warnings: [] }) }]);
  });
  it('uses the colour for the sign and snaps a clipped name to a known one', () => {
    // "-2% Tip Chance" is red: it hurts. The name was read as "Military Radio Backpac•".
    expect(label('run2-f0264')[0].draft).toMatchObject({ baseName: 'Military Radio Backpack', conditionPct: 78,
      stats: { ...ZERO_STATS, energy: 19, tip: -2 } });
  });
  it('ignores every label without a stat box (cases, drones, slime, lamps…) and clipped labels', () => {
    for (const f of labels.filter(f => !['run2-f0359', 'run2-f0264'].includes(f.frame))) expect(label(f.frame), f.frame).toEqual([]);
  });
  it('snaps only when the reading is a clear prefix of one known name', () => {
    expect(snapName('Military Radio Backpac•', ['Military Radio Backpack', 'Military Stopwatch Wristband'])).toBe('Military Radio Backpack');
    expect(snapName('Bullet Sash', ['Bullet Sash'])).toBe('Bullet Sash');
    expect(snapName('Tactical', ['Tactical Vest', 'Tactical Mask'])).toBe('Tactical');
  });
});

describe('Gavel detail panels in the inventory (real Ally OCR, stars counted from pixels)', () => {
  const panel = (frame: string) => { const p = panels.find(f => f.frame === frame)!; return readDetailPanel(p.lines, p.stars); };
  it('reads every mutation boost, the stars and the condition', () => {
    expect(panel('run2-f0062')?.draft).toEqual({ kind: 'gavel', stars: 2, conditionPct: 74, warnings: [], noCharm: true,
      modifiers: [{ mutation: 'Secret', boostPct: 39 }, { mutation: 'Hologram', boostPct: 57 }] });
    expect(panel('run2-f0066')?.draft).toMatchObject({ stars: 2, conditionPct: 75, modifiers: [{ mutation: 'Void', boostPct: 147 }, { mutation: 'Gold', boostPct: 146 }] });
    expect(panel('run2-f0068')?.draft).toMatchObject({ stars: 1, conditionPct: 57, modifiers: [{ mutation: 'Void', boostPct: 86 }] });
    expect(panel('run2-f0070')?.draft).toMatchObject({ stars: 2, conditionPct: 98, modifiers: [{ mutation: 'Secret', boostPct: 73 }] });
  });
  it('reads a certificate panel as a certificate (added only when its type and grade are not recorded)', () => {
    expect(panel('run2-f0017')?.draft).toMatchObject({ kind: 'certificate', type: 'Wooden Certificate of Authenticity', conditionPct: 74 });
  });
});

describe('screen items → proposals on the phone', () => {
  const seen = (frame: string, d: AppData) => label(frame, d).map(i => ({ ...i, seenAt: '2026-12-01T21:05Z' }));

  it('offers a new pickup to add, and adding it puts it in the inventory with its stats', () => {
    const d = inventory();
    const [p] = proposeScreenItems(d, seen('run2-f0359', d));
    expect(p).toMatchObject({ kind: 'item', status: 'matched', target: 'gear' });
    expect(p.summary).toBe('New: Bullet Sash (75% condition): +28% Bid Arrow reduction. Add it to your inventory?');
    const next = resolveProposal(addToInbox(d, [p]), p.id, 'confirm', NOW);
    expect(next.gear).toHaveLength(d.gear.length + 1);
    expect(next.gear.at(-1)).toMatchObject({ baseName: 'Bullet Sash', slot: 'Back', conditionPct: 75, gradeStars: 0, stats: { ...ZERO_STATS, arrowReduction: 28 } });
    // Seen again after adding: nothing to propose.
    expect(proposeScreenItems(next, seen('run2-f0359', next))).toEqual([]);
  });

  it('asks for the slot of a wearable it has never seen, and adds it there', () => {
    const d = makeEmptyData();
    const items = readItemLabels(labels.find(f => f.frame === 'run2-f0264')!.lines, new Map(), []).map(i => ({ ...i, seenAt: '2026-12-01T21:05Z' }));
    const [p] = proposeScreenItems(d, items);
    expect(p.status).toBe('needs-slot');
    const inbox = addToInbox(d, [p]);
    expect(resolveProposal(inbox, p.id, 'confirm', NOW)).toBe(inbox); // no slot chosen: nothing happens
    expect(resolveProposal(inbox, p.id, 'confirm', NOW, 'Back').gear).toMatchObject([{ slot: 'Back', stats: { energy: 19, tip: -2 } }]);
  });

  it('asks "another copy or has yours changed?" when it matches a recorded copy with different details', () => {
    const d = inventory();
    const first = resolveProposal(addToInbox(d, proposeScreenItems(d, seen('run2-f0359', d))), proposeScreenItems(d, seen('run2-f0359', d))[0].id, 'confirm', NOW);
    const sash = first.gear.at(-1)!;
    // Later a Bullet Sash with the same stats is seen at 80% condition: a second copy, or the same one repaired.
    const later = seen('run2-f0359', first).map(i => ({ ...i, draft: { ...i.draft, conditionPct: 80 } }));
    const [p] = proposeScreenItems(first, later);
    expect(p).toMatchObject({ status: 'ambiguous', existingId: sash.id, changes: ['Condition: 75% → 80%'] });
    const inbox = addToInbox(first, [p]);
    const updated = resolveProposal(inbox, p.id, 'confirm', NOW, 'update');
    expect(updated.gear).toHaveLength(first.gear.length);
    expect(updated.gear.find(g => g.id === sash.id)).toMatchObject({ conditionPct: 80 });
    expect(resolveProposal(inbox, p.id, 'confirm', NOW, 'new').gear).toHaveLength(first.gear.length + 1);
  });

  it('keeps a graded copy\'s stars when its label is matched, since labels never show the grade', () => {
    const d = inventory();
    const added = resolveProposal(addToInbox(d, proposeScreenItems(d, seen('run2-f0359', d))), proposeScreenItems(d, seen('run2-f0359', d))[0].id, 'confirm', NOW);
    const sash = added.gear.at(-1)!;
    const graded = { ...added, gear: added.gear.map(g => g.id === sash.id ? { ...g, gradeStars: 2 } : g) };
    const later = seen('run2-f0359', graded).map(i => ({ ...i, draft: { ...i.draft, conditionPct: 80 } }));
    const [p] = proposeScreenItems(graded, later);
    expect(p.changes).toEqual(['Condition: 75% → 80%']);
    const inbox = addToInbox(graded, [p]);
    expect(resolveProposal(inbox, p.id, 'confirm', NOW, 'update').gear.find(g => g.id === sash.id)).toMatchObject({ gradeStars: 2, conditionPct: 80 });
    expect(resolveProposal(inbox, p.id, 'confirm', NOW, 'new').gear.at(-1)).toMatchObject({ gradeStars: 0, conditionPct: 80 });
  });

  it('a Gavel from a panel is added once, and the same panel seen again gives the same id', () => {
    const d = makeEmptyData();
    const p0 = panels.find(f => f.frame === 'run2-f0062')!;
    const item = readDetailPanel(p0.lines, p0.stars)!;
    expect(screenItemKey(item)).toBe(screenItemKey(readDetailPanel(p0.lines, p0.stars)!));
    const [p] = proposeScreenItems(d, [{ ...item, seenAt: '2026-12-01T20:45Z' }]);
    const next = resolveProposal(addToInbox(d, [p]), p.id, 'confirm', NOW);
    expect(next.trophies).toMatchObject([{ gradeStars: 2, conditionPct: 74, modifiers: [{ mutation: 'Secret', boostPct: 39 }, { mutation: 'Hologram', boostPct: 57 }] }]);
    expect(proposeScreenItems(next, [{ ...item, seenAt: '2026-12-01T20:46Z' }])).toEqual([]);
  });
});
