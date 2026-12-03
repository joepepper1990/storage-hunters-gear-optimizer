import { describe, expect, it } from 'vitest';
import { makeEmptyData, ZERO_STATS } from '../defaults';
import reads from '../test/gridReads.json';
import type { AppData, GavelTrophy, GearItem } from '../types';
import { autoApply, tidyInbox, undoApplied } from './autoApply';
import { parseTags, readGrid, readPlacedGavels } from './gridReads';
import { addToInbox } from './historyChanges';
import { proposeSeen } from './seenChanges';

const frame = (kind: 'grids' | 'placed', name: string) => reads[kind].find(f => f.frame === name)!.lines;
const summary = (items: ReturnType<typeof readGrid>) => items.map(i => `${i.area} ${i.boosts ? i.boosts.map(b => `${b.mutation}+${b.boostPct}`).join(',') : i.tags.join('+')} ${i.name} $${i.value ?? ''}`);
const NAMES = ['Spec Ops Dominus', 'Cow Dominus', 'Bear Cap', 'Duck Valk', 'Jellyfish Wristband', 'Military Stopwatch Wristband', 'Military Bullet Wristband', 'Dark Heart Backpack'];

describe('grid cells', () => {
  it('reads a Storage Crate: Gavels by their boosts on the crate side, skipping misread tags and names', () => {
    expect(summary(readGrid(frame('grids', 'run2-f0011'), NAMES)).sort()).toEqual([
      'storage Hologram+124,Chrome+123,Diamond+34 Gavel Trophy $87091.2',
      'storage Hologram+157,Chrome+76 Gavel Trophy $10692',
      'storage Secret+39,Hologram+57 Gavel Trophy $45360',
      'storage Secret+73 Gavel Trophy $3348'
    ]); // "[void [Gold + 146%]" and the lone "[void" are incomplete, so those two Gavels are not used
  });
  it('tells the two sides of the crate apart', () => {
    const items = readGrid(frame('grids', 'run2-f0057'), NAMES);
    expect(items.filter(i => i.area === 'inventory').map(i => i.name)).toEqual(Array(4).fill('Gavel Trophy'));
    expect(summary(items.filter(i => i.area === 'storage'))).toEqual(['storage Exclusive Dark Heart Backpack $244650']);
  });
  it('reads the Accessories tab and ignores TOTAL BONUSES beside it', () => {
    expect(summary(readGrid(frame('grids', 'run1-f0083'), NAMES))).toEqual(['inventory  Spec Ops Dominus $965120', 'inventory  Cow Dominus $73800',
      'inventory Silver Bear Cap $23328', 'inventory  Duck Valk $29520']);
    expect(readGrid(frame('grids', 'run1-f0113'), NAMES).map(i => `${i.tags.join('+')} ${i.name}`))
      .toEqual(['Diamond Jellyfish Wristband', 'Gold Military Stopwatch Wristband', 'Silver+Cranberry Crush Military Bullet Wristband']);
    expect(readGrid(frame('grids', 'run1-f0083'), NAMES).every(i => i.accessoryTab)).toBe(true);
  });
  it('without the inventory keeps clean-looking names, and never reads the Items tab as anything else', () => {
    expect(readGrid(frame('grids', 'run1-f0083'), []).map(i => i.name)).toContain('Spec Ops Dominus');
    expect(readGrid(frame('grids', 'run1-f0003'), NAMES)).toEqual([]);
  });
  it('accepts only complete, known tags', () => {
    expect(parseTags('[Hologram +124%] [Chrom e +123%]')).toEqual([{ mutation: 'Hologram', boostPct: 124 }, { mutation: 'Chrome', boostPct: 123 }]);
    expect(parseTags('[void [Gold + 146%]')).toBeUndefined();
    expect(parseTags('[Firefl) potless]')).toBeUndefined();
    expect(parseTags('[Wobbly]')).toBeUndefined();
  });
});

describe('placed Gavels', () => {
  it('reads each tooltip with its charm', () => {
    expect(readPlacedGavels(frame('placed', 'run2-f0037')).map(g => [g.boosts, g.charm, g.clover])).toEqual([
      [[{ mutation: 'Secret', boostPct: 132 }, { mutation: 'Corrupted', boostPct: 91 }], { type: 'Mosaic', value: 13 }, undefined],
      [[{ mutation: 'Rainbow', boostPct: 67 }], { type: 'Clover', value: 27 }, { mutation: 'Rainbow', boostPct: 27 }]
    ]);
    expect(readPlacedGavels(frame('placed', 'run1-f0142')).map(g => [g.tags.join('+'), g.charm?.type])).toEqual([['Secret+Silver', 'Magnifier'], ['Rainbow+Tiny', 'Clover']]);
  });
  it('skips a tooltip with a boost line cut off, above or below', () => {
    expect(readPlacedGavels(frame('placed', 'run1-f0143')).map(g => g.tags.join('+'))).toEqual(['Secret+Silver']);
    expect(readPlacedGavels(frame('placed', 'run2-f0039')).map(g => g.tags.join('+'))).toEqual(['Secret+Silver']);
  });
});

const NOW = '2026-12-03T12:00:00.000Z';
const gavel = (id: string, mods: Array<[string, number]>, extra: Partial<GavelTrophy> = {}): GavelTrophy => ({ id, name: id, modifiers: mods.map(([mutation, boostPct]) => ({ mutation, boostPct })),
  favourite: false, createdAt: '', updatedAt: '', ...extra });
const gear = (id: string, baseName: string, extra: Partial<GearItem> = {}): GearItem => ({ id, baseName, name: baseName, slot: 'Head', stats: { ...ZERO_STATS },
  authenticated: false, authentication: { kind: 'None', effect: '', value: 0 }, favourite: false, createdAt: '', updatedAt: '', ...extra });

function inventory(): AppData {
  const d = makeEmptyData();
  d.trophies = [gavel('Hologram Gavel', [['Hologram', 124], ['Chrome', 123], ['Diamond', 34]]), gavel('Red Gavel #2', [['Secret', 132], ['Corrupted', 91]], { charm: { type: 'Mosaic', value: 10 } }),
    gavel('Silver Gavel', [['Secret', 113], ['Silver', 76]], { location: 'plot', charm: { type: 'Magnifier', value: 0 } })];
  d.gear = [gear('cap', 'Bear Cap', { mutation: 'Silver' }), gear('valk', 'Duck Valk', { mutation: 'Gold' }), gear('cow1', 'Cow Dominus'), gear('cow2', 'Cow Dominus', { displayedValue: 73800 })];
  return d;
}
const at = (seenAt: string) => <T extends object>(i: T) => ({ ...i, seenAt });

describe('where items are', () => {
  it('moves the one Gavel a crate cell fits into the storage crate, and notices one not recorded', () => {
    const d = inventory();
    const p = proposeSeen(d, readGrid(frame('grids', 'run2-f0011'), []).map(at('2026-12-01T20:30Z')));
    expect(p.filter(x => x.kind === 'move').map(x => [x.candidateIds[0], x.location, x.summary])).toEqual([['Hologram Gavel', 'storage', 'Hologram Gavel: in your storage crate.']]);
    expect(p.filter(x => x.kind === 'new-item').map(x => x.summary)).toContain('[Secret +39%] [Hologram +57%] Gavel Trophy: in your storage crate but not in your records. Open its panel in game so it can be read.');
  });
  it('uses only the latest sighting, so a Gavel taken back out stays in the inventory', () => {
    const d = inventory();
    const crate = readGrid(frame('grids', 'run2-f0011'), []).map(at('2026-12-01T20:30Z'));
    const out = readGrid(frame('grids', 'run2-f0057'), []).map(at('2026-12-01T20:35Z'));
    expect(proposeSeen(d, [...crate, ...out]).filter(x => x.kind === 'move')).toEqual([]);
  });
  it('picks between identical-looking copies by the value shown; an accessory read without tags is noticed only if none is recorded', () => {
    const d = inventory();
    const p = proposeSeen(d, readGrid(frame('grids', 'run1-f0083'), []).map(at('2026-12-01T18:30Z')));
    expect(p.map(x => x.summary)).toEqual(['Spec Ops Dominus: in your inventory but not in your records. Open its panel in game so it can be read.']);
    d.gear = d.gear.map(g => ({ ...g, location: 'storage' as const }));
    expect(proposeSeen(d, readGrid(frame('grids', 'run1-f0083'), []).map(at('2026-12-01T18:30Z'))).filter(x => x.kind === 'move').map(x => x.candidateIds[0]))
      .toEqual(['cow2', 'cap']); // Duck Valk: only a [Gold] copy is recorded, and the grid showed none
  });
  it('places a Gavel on the plot with the charm its tooltip shows, automatically and with an Undo', () => {
    const d = inventory();
    const inbox = addToInbox(d, proposeSeen(d, readPlacedGavels(frame('placed', 'run2-f0037')).map(at('2026-12-01T20:00Z'))));
    expect(inbox.companionInbox!.proposals.map(x => x.summary)).toEqual(['Red Gavel #2: placed on your plot, with a Mosaic Charm +13%.']);
    const done = autoApply(inbox, NOW);
    expect(done.trophies.find(t => t.id === 'Red Gavel #2')).toMatchObject({ location: 'plot', charm: { type: 'Mosaic', value: 13 } });
    expect(done.companionInbox!.applied!.map(a => a.summary)).toEqual(['Red Gavel #2: placed on your plot, with a Mosaic Charm +13%.']);
    const undone = undoApplied(done, done.companionInbox!.applied![0].id);
    expect(undone.trophies.find(t => t.id === 'Red Gavel #2')).toEqual(d.trophies[1]);
    // Already placed with that charm: nothing to do.
    expect(proposeSeen(done, readPlacedGavels(frame('placed', 'run1-f0142')).map(at('2026-12-01T21:00Z')))).toEqual([]);
  });
  it('drops a notice once the item is recorded', () => {
    const d = inventory();
    const inbox = addToInbox(d, proposeSeen(d, readGrid(frame('grids', 'run1-f0083'), []).map(at('2026-12-01T18:30Z'))));
    expect(tidyInbox(inbox)).toBe(inbox);
    const recorded = { ...inbox, gear: [...inbox.gear, gear('spec', 'Spec Ops Dominus')] };
    expect(tidyInbox(recorded).companionInbox!.proposals).toEqual([]);
  });
});
