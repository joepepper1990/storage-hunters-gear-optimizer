import { describe, expect, it } from 'vitest';
import { makeEmptyData, ZERO_STATS } from '../defaults';
import luck from '../test/luckPanelReads.json';
import screens from '../test/itemScreenReads.json';
import grids from '../test/gridReads.json';
import type { AppData, GavelTrophy, GearItem } from '../types';
import { autoApply, undoApplied } from './autoApply';
import { readGrid } from './gridReads';
import { addToInbox, proposeScreenItems, resolveProposal } from './historyChanges';
import { researchRecords } from './research';
import { readDetailPanel, readLuckPanel } from './screenReads';
import { wornPieces } from './seenChanges';

const MIN = '2026-12-01T17:02Z';
const luckFrame = (name: string) => luck.frames.find(f => f.frame === name)!.lines;
const panel = (name: string) => { const p = screens.panels.find(f => f.frame === name)!; return readDetailPanel(p.lines, p.stars)!; };
const grid = (name: string) => grids.grids.find(f => f.frame === name)!.lines;

describe('the Luck panel', () => {
  it('reads the overall Luck and each source row, pairing names with the % on their row', () => {
    expect(readLuckPanel(luckFrame('run1-f0266'), MIN)).toEqual({ source: 'luck-panel', overall: 1234, sources: { 'Collection Book': 454, 'Net Worth': 345 },
      key: `luck|${MIN}|1234|Collection Book:454,Net Worth:345` });
    // Scrolled down: every source, no overall number (Friends' % is cut off in the first frame, so it is left out there).
    expect(readLuckPanel(luckFrame('run1-f0267'), MIN)).toMatchObject({ sources: { 'Collection Book': 454, 'Net Worth': 345, Friends: 0, Accessories: 164,
      'Golden Hour': 20.3, Museum: 44, Club: 0 } });
    expect(readLuckPanel(luckFrame('run1-f0267'), MIN)!.overall).toBeUndefined();
  });
  it('gives nothing on other screens', () => {
    expect(readLuckPanel(luckFrame('run1-f0083'), MIN)).toBeUndefined();
  });
  it('becomes a research context record', () => {
    const item = { ...readLuckPanel(luckFrame('run1-f0266'), MIN)!, seenAt: MIN };
    expect(researchRecords({ entries: {} } as never, [item])).toEqual([{ key: `c|${item.key}`, kind: 'context', observedAt: '2026-12-01T17:02:00Z',
      data: { luck: 1234, sources: { 'Collection Book': 454, 'Net Worth': 345 } } }]);
  });
});

const gavel = (id: string, mods: Array<[string, number]>, extra: Partial<GavelTrophy> = {}): GavelTrophy => ({ id, name: id, modifiers: mods.map(([mutation, boostPct]) => ({ mutation, boostPct })),
  favourite: false, createdAt: '', updatedAt: '', ...extra });

describe('the charm beside a Gavel panel', () => {
  it('reads a Star and a Stopwatch charm', () => {
    expect(panel('run2-f0064').draft).toMatchObject({ kind: 'gavel', charm: { type: 'Star', value: 1 } });
    expect(panel('run2-f0068').draft).toMatchObject({ kind: 'gavel', charm: { type: 'Stopwatch', value: 25 } });
    expect(panel('run2-f0062').draft).not.toHaveProperty('charm'); // no charm text beside it
  });
  it('gives a recorded Gavel the charm its panel shows, automatically, keeping its name, with an Undo', () => {
    const d: AppData = { ...makeEmptyData(), trophies: [gavel('Void Gavel', [['Void', 86]], { conditionPct: 57, gradeStars: 1, charm: { type: 'Magnifier', value: 0 } })] };
    const item = { ...panel('run2-f0068'), seenAt: '2026-12-01T03:33Z' };
    const proposals = proposeScreenItems(d, [item]);
    expect(proposals.map(p => [p.status, p.summary])).toEqual([['matched', 'Void Gavel: now has a Stopwatch 25% charm (was Magnifier).']]);
    const done = autoApply(addToInbox(d, proposals), '2026-12-01T03:34:00.000Z');
    expect(done.trophies[0]).toMatchObject({ name: 'Void Gavel', charm: { type: 'Stopwatch', value: 25 }, conditionPct: 57 });
    expect(done.companionInbox!.applied!.map(a => a.summary)).toEqual(['Void Gavel: now has a Stopwatch 25% charm (was Magnifier).']);
    expect(undoApplied(done, done.companionInbox!.applied![0].id).trophies).toEqual(d.trophies);
    expect(proposeScreenItems(done, [item])).toEqual([]); // recorded now
  });
  it('asks before removing a recorded charm when the panel shows none (the OCR could have missed its text)', () => {
    const d: AppData = { ...makeEmptyData(), trophies: [gavel('Hologram Gavel', [['Secret', 39], ['Hologram', 57]], { conditionPct: 74, gradeStars: 2, charm: { type: 'Mosaic', value: 10 } })] };
    expect(panel('run2-f0062').draft).toMatchObject({ noCharm: true });
    const proposals = proposeScreenItems(d, [{ ...panel('run2-f0062'), seenAt: '2026-12-01T03:30Z' }]);
    expect(proposals.map(p => [p.status, p.confirm, p.summary])).toEqual([['matched', true, 'Hologram Gavel: its panel shows no charm. Remove the Mosaic +10% charm from its record?']]);
    const inbox = autoApply(addToInbox(d, proposals), '2026-12-01T03:31:00.000Z');
    expect(inbox.trophies[0].charm).toEqual({ type: 'Mosaic', value: 10 }); // waits for Joe
    expect(inbox.companionInbox!.proposals.map(p => p.id)).toEqual([proposals[0].id]);
    const yes = resolveProposal(inbox, proposals[0].id, 'confirm', '2026-12-01T03:32:00.000Z');
    expect(yes.trophies[0]).toMatchObject({ name: 'Hologram Gavel', conditionPct: 74 });
    expect(yes.trophies[0].charm).toBeUndefined();
    expect(proposeScreenItems(yes, [{ ...panel('run2-f0062'), seenAt: '2026-12-01T03:33Z' }])).toEqual([]); // no charm recorded: nothing to ask
  });
  it('asks when something else differs too', () => {
    const d: AppData = { ...makeEmptyData(), trophies: [gavel('Void Gavel', [['Void', 86]], { conditionPct: 60, gradeStars: 1 })] };
    expect(proposeScreenItems(d, [{ ...panel('run2-f0068'), seenAt: '2026-12-01T03:33Z' }]).map(p => [p.status, p.changes]))
      .toEqual([['ambiguous', ['Condition: 60% → 57%', 'Charm: None → Stopwatch 25%']]]);
  });
});

const gear = (id: string, baseName: string, slot: GearItem['slot'], extra: Partial<GearItem> = {}): GearItem => ({ id, baseName, name: baseName, slot, stats: { ...ZERO_STATS },
  authenticated: false, authentication: { kind: 'None', effect: '', value: 0 }, favourite: false, createdAt: '', updatedAt: '', ...extra });

describe('the EQUIPPED badge', () => {
  it('marks the worn cell on the Accessories tab (EQUIPPED, or HIDDEN when worn but not shown)', () => {
    expect(readGrid(grid('run1-f0083'), []).filter(i => i.worn).map(i => i.name)).toEqual(['Spec Ops Dominus']);
    expect(readGrid(grid('run1-f0113'), []).filter(i => i.worn).map(i => `${i.tags.join('+')} ${i.name}`)).toEqual(['Diamond Jellyfish Wristband']);
    expect(readGrid(grid('run2-f0011'), []).some(i => i.worn)).toBe(false);
  });
  it('records the worn piece of each slot, the latest badge winning', () => {
    const d: AppData = { ...makeEmptyData(), gear: [gear('spec', 'Spec Ops Dominus', 'Head'), gear('cow', 'Cow Dominus', 'Head'),
      gear('jelly', 'Jellyfish Wristband', 'Wrist', { mutation: 'Diamond' })] };
    const at = (seenAt: string) => <T extends object>(i: T) => ({ ...i, seenAt });
    const seen = [...readGrid(grid('run1-f0083'), []).map(at('2026-12-01T07:55Z')), ...readGrid(grid('run1-f0113'), []).map(at('2026-12-01T08:10Z'))];
    expect(wornPieces(d, seen)).toEqual({ Head: { id: 'spec', seenAt: '2026-12-01T07:55Z' }, Wrist: { id: 'jelly', seenAt: '2026-12-01T08:10Z' } });
    const later = { ...d, companionInbox: { proposals: [], resolved: [], wornPieces: { Head: { id: 'cow', seenAt: '2026-12-01T09:00Z' } } } };
    expect(wornPieces(later, seen).Head).toEqual({ id: 'cow', seenAt: '2026-12-01T09:00Z' }); // an older badge does not undo a newer one
  });
});
