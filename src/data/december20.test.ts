import { describe, expect, it } from 'vitest';
import { makeInitialData } from '../defaults';
import type { GearItem } from '../types';
import evidence from '../../docs/audits/2026-12-20-gear-inventory.json';
import { makeCurrentGear } from './currentCollection';
import { exportJson, importJson, normalizeData } from './storage';
import { effectiveItemStats } from '../engine/scoring';
import { mutationLuckForItem } from '../engine/gearLoadouts';

const byPhoto = (gear: GearItem[], source: string) => {
  const row = evidence.items.find(r => r.source === source)!;
  return gear.find(g => g.sourceImage === row.photos.join('; '))!;
};

describe('20 December complete gear inventory', () => {
  const gear = makeInitialData().gear;

  it('seeds all 230 pieces of 20 Dec (97 Head, 84 Back, 49 Wrist) and the 2 Head pieces of 24 Dec', () => {
    expect(makeInitialData().schemaVersion).toBe(29);
    expect(gear).toHaveLength(232);
    expect(new Set(gear.map(g => g.id)).size).toBe(232);
    expect(['Head', 'Back', 'Wrist'].map(s => gear.filter(g => g.slot === s).length)).toEqual([99, 84, 49]);
    expect(gear.some(g => g.needsReview)).toBe(false);
  });

  it('shows exactly the photographed stats for every piece, authentication counted once', () => {
    for (const row of evidence.items) {
      const shown = effectiveItemStats(byPhoto(gear, row.source));
      for (const [key, value] of Object.entries(row.displayedStats)) expect(shown[key as keyof typeof shown], `${row.source} ${key}`).toBeCloseTo(value as number, 6);
    }
  });

  it('encodes the blue authentication lines', () => {
    expect(byPhoto(gear, 'G071')).toMatchObject({ baseName: 'Luxury Backpack', authentication: { kind: 'Normal', effect: 'Bid Arrow Speed', value: -21 } });
    expect(byPhoto(gear, 'G150')).toMatchObject({ baseName: 'Reactor Fedora', authentication: { kind: 'Premium', effect: 'Mutated Luck' } });
    expect(byPhoto(gear, 'G052').authentication).toMatchObject({ kind: 'Premium', effect: 'Golden Hour', value: 1.2 });
    const focused = byPhoto(gear, 'G064');
    expect(focused.stats.luck).toBe(80);
    expect(focused.authentication).toMatchObject({ effect: 'Focused', value: 28, statDeltas: { luck: 23 } });
    expect(effectiveItemStats(focused).luck).toBe(103);
  });

  it('carries the photo corrections, stars and condition', () => {
    expect(byPhoto(gear, 'G200').stats.luck).toBe(36);
    expect(byPhoto(gear, 'G155').stats.recovery).toBe(8.6);
    expect(byPhoto(gear, 'G179')).toMatchObject({ baseName: 'Halloween Boombox', displayedValue: 210924 });
    expect(byPhoto(gear, 'G181')).toMatchObject({ mutation: 'Firefly; Spotless', displayedValue: 126441 });
    expect(byPhoto(gear, 'G001')).toMatchObject({ gradeStars: 1, gradeStarColour: 'orange', conditionPct: 82 });
    expect(byPhoto(gear, 'G139').displayedValue).toBeUndefined();
    expect(byPhoto(gear, 'G005')).toMatchObject({ baseName: 'Crypto Necklace', mutation: 'Secret; Corrupted; Pure', stats: expect.objectContaining({ luck: 121, arrowReduction: -3, npc: 5.9 }) });
  });

  it('counts the strongest mutation for Mutated Luck however the tags are written', () => {
    expect(mutationLuckForItem(byPhoto(gear, 'G164'))).toBe(20); // Diamond; Silver
    expect(mutationLuckForItem(byPhoto(gear, 'G005'))).toBe(45); // Secret; Corrupted; Pure
    expect(mutationLuckForItem({ ...gear[0], mutation: 'Diamond Silver' })).toBe(20);
    expect(mutationLuckForItem({ ...gear[0], mutation: 'Gold + Void' })).toBe(40);
  });
});

describe('schema 25 replaces stored gear with the complete inventory once', () => {
  const schema24 = () => {
    const d = { ...makeInitialData(), schemaVersion: 24, gear: makeCurrentGear() };
    const luxury = d.gear.find(g => g.baseName === 'Luxury Backpack')!;
    Object.assign(luxury, { id: 'my-luxury', favourite: true, createdAt: '2020-01-01', location: 'storage' });
    return d;
  };

  it('keeps matched identities, favourites and details, and removes pieces no longer owned', () => {
    const old = schema24();
    const next = normalizeData(old as never);
    expect(next.schemaVersion).toBe(29);
    expect(next.gear).toHaveLength(232); // and the 2 pieces of 24 Dec
    const luxury = next.gear.find(g => g.id === 'my-luxury')!;
    expect(luxury).toMatchObject({ favourite: true, createdAt: '2020-01-01', location: 'storage', authentication: { effect: 'Bid Arrow Speed', value: -21 } });
    for (const gone of ['Motorbike Helmet', 'Red Beret', 'Rider Helmet', 'Snorkeling Goggles']) expect(next.gear.some(g => g.baseName === gone)).toBe(false);
    expect(next.ownedCertificates).toEqual(old.ownedCertificates);
    expect(next.trophies).toEqual(old.trophies);
    expect(next.settings).toEqual(old.settings);
    // Matched pieces keep stored stars and condition the photos could not show.
    const matched = next.gear.filter(g => !g.id.startsWith('verified-20261220-') && !g.id.startsWith('owner-20261224-'));
    expect(matched.length).toBeGreaterThan(40);
    for (const item of matched) {
      const before = old.gear.find(g => g.id === item.id)!;
      const row = evidence.items.find(r => r.photos.join('; ') === item.sourceImage)!;
      if (row.gradeStars === null && before.gradeStars !== undefined) expect(item.gradeStars, item.baseName).toBe(before.gradeStars);
      if (row.conditionPct === null && before.conditionPct !== undefined) expect(item.conditionPct, item.baseName).toBe(before.conditionPct);
    }
  });

  it('keeps the identity of a lone copy whose stats changed since it was recorded', () => {
    const old = schema24();
    const seed = makeInitialData().gear, count = (gear: GearItem[], name: string) => gear.filter(g => g.baseName === name).length;
    const lone = old.gear.find(g => !g.authenticated && count(old.gear, g.baseName) === 1 && count(seed, g.baseName) === 1)!;
    Object.assign(lone, { id: 'my-lone', favourite: true, stats: { ...lone.stats, luck: lone.stats.luck + 7 } });
    const next = normalizeData(old as never).gear;
    expect(next.filter(g => g.baseName === lone.baseName)).toHaveLength(1);
    expect(next.find(g => g.baseName === lone.baseName)).toMatchObject({ id: 'my-lone', favourite: true });
    // Three Tactical Masks recorded and one photographed: only the photographed one stays.
    expect(count(next, 'Tactical Mask')).toBe(count(seed, 'Tactical Mask'));
  });

  it('never runs again, and backup restores keep their own gear', () => {
    const next = normalizeData(schema24() as never);
    const edited = { ...next, gear: next.gear.slice(5) };
    expect(normalizeData(JSON.parse(exportJson(edited))).gear).toEqual(edited.gear);
    const backup = { ...makeInitialData(), schemaVersion: 24, gear: makeCurrentGear().slice(0, 3) };
    expect(importJson(JSON.stringify(backup)).gear).toHaveLength(3);
  });

});
