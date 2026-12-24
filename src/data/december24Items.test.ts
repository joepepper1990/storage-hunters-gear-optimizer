import { describe, expect, it } from 'vitest';
import { makeInitialData } from '../defaults';
import { exportJson, importJson, normalizeData } from './storage';
import { appendDecember24Items, december24Gavel, december24Gear } from './december24Items';

const NEW_IDS = ['owner-20261224-crypto-necklace', 'owner-20261224-gingerbread-dominus'];
const schema27 = () => {
  const d = makeInitialData();
  return { ...d, schemaVersion: 27 as unknown as 28, gear: d.gear.filter(g => !NEW_IDS.includes(g.id)),
    trophies: d.trophies.filter(t => t.id !== december24Gavel().id) };
};

describe('24 December new items (schema 28)', () => {
  it('records the tooltips: total displayed stats, tags, stars, value and condition', () => {
    const [necklace, dominus] = december24Gear();
    expect(necklace).toMatchObject({ baseName: 'Crypto Necklace', slot: 'Head', mutation: 'Secret; Gold; Pure', gradeStars: 3,
      conditionPct: 72, displayedValue: 2168496, authenticated: false });
    expect(necklace.stats).toMatchObject({ luck: 190, arrowReduction: 0 });
    expect(dominus).toMatchObject({ baseName: 'Gingerbread Dominus', slot: 'Head', mutation: 'Gold; Limited', gradeStars: 3,
      conditionPct: 53, displayedValue: 233856 });
    expect(dominus.stats).toMatchObject({ luck: 166, arrowReduction: 82 });
    expect(december24Gavel()).toMatchObject({ modifiers: [{ mutation: 'Rainbow', boostPct: 153 }], gradeStars: 3,
      displayedValue: 8120, conditionPct: 53, location: 'inventory' });
    expect(december24Gavel().charm).toBeUndefined();
  });

  it('adds the three items to a schema-27 save once, keeping everything else', () => {
    const old = schema27();
    const next = normalizeData(old as never);
    expect(next.schemaVersion).toBe(28);
    expect(next.gear.map(g => g.id)).toEqual([...old.gear.map(g => g.id), ...NEW_IDS]);
    expect(next.trophies.map(t => t.id)).toEqual([...old.trophies.map(t => t.id), december24Gavel().id]);
    expect(next.ownedCertificates).toEqual(old.ownedCertificates);
    expect(next.looseCharms).toEqual(old.looseCharms);
    const again = normalizeData(JSON.parse(exportJson(next)));
    expect(again.gear).toHaveLength(next.gear.length);
    expect(again.trophies).toHaveLength(next.trophies.length);
    // Sold later: never re-added on a reload.
    const sold = { ...next, gear: next.gear.filter(g => g.id !== NEW_IDS[0]) };
    expect(normalizeData(JSON.parse(exportJson(sold))).gear.some(g => g.id === NEW_IDS[0])).toBe(false);
  });

  it('does not duplicate a piece or gavel already entered by hand', () => {
    const old = schema27();
    const manual = { ...december24Gear()[1], id: 'my-gingerbread' };
    const gavel = { ...december24Gavel(), id: 'my-rainbow' };
    const next = appendDecember24Items({ ...old, gear: [...old.gear, manual], trophies: [...old.trophies, gavel] });
    expect(next.gear.filter(g => g.baseName === 'Gingerbread Dominus').map(g => g.id)).toEqual(['my-gingerbread']);
    expect(next.gear.some(g => g.id === NEW_IDS[0])).toBe(true);
    expect(next.trophies.filter(t => t.modifiers.some(m => m.boostPct === 153)).map(t => t.id)).toEqual(['my-rainbow']);
    expect(appendDecember24Items(next)).toBe(next);
  });

  it('leaves a backup restore as it was', () => {
    const old = schema27();
    const restored = importJson(JSON.stringify(old));
    expect(restored.gear.some(g => NEW_IDS.includes(g.id))).toBe(false);
    expect(restored.trophies.some(t => t.id === december24Gavel().id)).toBe(false);
  });
});
