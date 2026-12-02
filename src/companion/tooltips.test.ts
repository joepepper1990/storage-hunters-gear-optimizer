import { describe, expect, it } from 'vitest';
import data from '../test/tooltipReads.json';
import { makeEmptyData, ZERO_STATS } from '../defaults';
import type { AppData, GearItem } from '../types';
import { addToInbox, proposeScreenItems, resolveProposal } from './historyChanges';
import { readTooltips, type ColouredLine } from './screenReads';

const tips = data.tooltips as { frame: string; lines: ColouredLine[] }[];
const read = (frame: string) => readTooltips(tips.find(t => t.frame === frame)!.lines, new Map());
const NOW = '2026-12-02T22:00:00.000Z';
const gear = (id: string, baseName: string, stats: Partial<GearItem['stats']>, extra: Partial<GearItem> = {}): GearItem => ({
  id, baseName, name: baseName, slot: 'Head', stats: { ...ZERO_STATS, ...stats }, authenticated: false,
  authentication: { kind: 'None', effect: '', value: 0 }, favourite: false, createdAt: '', updatedAt: '', ...extra
});
const withGear = (...items: GearItem[]): AppData => { const d = makeEmptyData(); d.gear = items; return d; };
const seen = (frame: string) => read(frame).map(i => ({ ...i, seenAt: '2026-12-01T18:30Z' }));

describe('inventory tooltips (real Ally OCR from run 1)', () => {
  it('reads name, stats with their colours and the authentication', () => {
    expect(read('run1-f0111')).toMatchObject([{ source: 'tooltip', draft: { baseName: 'Jellyfish Wristband', stats: { ...ZERO_STATS, arrowReduction: 32, luck: 54, walk: -1 },
      authentication: { effect: 'Energy Drink Time', value: 24 } } }]);
    expect(read('run1-f0103')[0]).toMatchObject({ mutationHint: 'Corrupted', draft: { stats: { ...ZERO_STATS, luck: 47, recovery: -4 } } });
  });
  it('skips Focused tooltips, whose shown stats are boosted', () => {
    expect(read('run1-f0102')).toEqual([]);
  });
  it('reads every recorded tooltip into at most one item', () => {
    for (const t of tips) expect(read(t.frame).length, t.frame).toBeLessThanOrEqual(1);
  });
});

describe('tooltip → "stats changed after grading, update them?"', () => {
  it('offers to update the one copy whose stats all moved by one factor, keeping everything else', () => {
    // Recorded before grading: +4.0% Tip / +13.3% Walk; the tooltip now shows +4.8% / +16% (×1.2).
    const hat = gear('hat', 'Toxic Bucket Hat', { tip: 4, walk: 13.3 }, { mutation: 'Exclusive', gradeStars: 1, conditionPct: 90 });
    const d = withGear(hat, gear('other', 'Toxic Bucket Hat', { luck: 30 }));
    const [p] = proposeScreenItems(d, seen('run1-f0099'));
    expect(p).toMatchObject({ refresh: true, existingId: 'hat', status: 'matched', changes: ['Tip Chance +4% → +4.8%', 'Walkspeed +13.3% → +16%'] });
    const next = resolveProposal(addToInbox(d, [p]), p.id, 'confirm', NOW);
    expect(next.gear.find(g => g.id === 'hat')).toMatchObject({ stats: { ...ZERO_STATS, tip: 4.8, walk: 16 }, mutation: 'Exclusive', gradeStars: 1, conditionPct: 90 });
  });
  it('after a regrade confirmed from Item History, the new stats are recorded as grading evidence', () => {
    const hat = gear('hat', 'Toxic Bucket Hat', { tip: 4, walk: 13.3 }, { gradeStars: 1, reviewNotes: 'Regraded from 0★ to 1★ (Item History 2026-12-01T18:20Z); stats not yet re-read.' });
    const d = withGear(hat);
    const [p] = proposeScreenItems(d, seen('run1-f0099'));
    const next = resolveProposal(addToInbox(d, [p]), p.id, 'confirm', NOW);
    expect(next.gradeObservations).toMatchObject([{ itemName: 'Toxic Bucket Hat', fromStars: 0, toStars: 1 }]);
    expect(next.gradeObservations[0].ratio).toBeCloseTo(1.2, 2);
    expect(next.gear[0].reviewNotes).toBeUndefined();
  });

  it('proposes nothing when a copy already shows these stats, when copies are indistinguishable, or when the change is not one factor', () => {
    expect(proposeScreenItems(withGear(gear('j', 'Jellyfish Wristband', { arrowReduction: 32, luck: 54, walk: -1 },
      { authenticated: true, authentication: { kind: 'Normal', effect: 'Energy Drink Time', value: 24 } })), seen('run1-f0111'))).toEqual([]);
    expect(proposeScreenItems(withGear(gear('a', 'Toxic Bucket Hat', { tip: 4, walk: 13.3 }), gear('b', 'Toxic Bucket Hat', { tip: 4, walk: 13.3 })), seen('run1-f0099'))).toEqual([]);
    expect(proposeScreenItems(withGear(gear('a', 'Toxic Bucket Hat', { tip: 4.8, walk: 9 })), seen('run1-f0099'))).toEqual([]);
  });
});
