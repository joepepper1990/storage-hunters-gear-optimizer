import { generateGearName } from '../naming';
import type { AppData, GavelTrophy, GearItem, GearStats } from '../types';

const DATE = '2026-12-24T00:00:00.000Z';
const ZERO: GearStats = { luck: 0, energy: 0, tip: 0, walk: 0, vehicle: 0, recovery: 0, zone: 0, arrowReduction: 0, npc: 0 };

/** The owner's two new pieces of 24 Dec 2026, from their tooltips. Stats are the totals the game shows
 * (the "+N% from Secret/Gold" part is already in them), as in the 20 Dec audit. */
export function december24Gear(): GearItem[] {
  const rows: Array<Pick<GearItem, 'id' | 'baseName' | 'mutation' | 'rarity' | 'gradeStars' | 'conditionPct' | 'displayedValue'> & { stats: Partial<GearStats> }> = [
    { id: 'owner-20261224-crypto-necklace', baseName: 'Crypto Necklace', mutation: 'Secret; Gold; Pure', rarity: 'Epic',
      gradeStars: 3, conditionPct: 72, displayedValue: 2168496, stats: { luck: 190 } },
    { id: 'owner-20261224-gingerbread-dominus', baseName: 'Gingerbread Dominus', mutation: 'Gold; Limited', rarity: 'Mythical',
      gradeStars: 3, conditionPct: 53, displayedValue: 233856, stats: { luck: 166, arrowReduction: 82 } }
  ];
  return rows.map(row => {
    const stats = { ...ZERO, ...row.stats };
    const authentication = { kind: 'None' as const, effect: '', value: 0 };
    return { ...row, slot: 'Head', stats, authenticated: false, authentication, gradeStarColour: 'gold', location: 'inventory',
      name: generateGearName(row.baseName, stats, false, authentication), favourite: false, createdAt: DATE, updatedAt: DATE };
  });
}

/** The owner's new Rainbow +153% gavel of 24 Dec 2026 (3★, no charm), in the inventory. */
export function december24Gavel(): GavelTrophy {
  return { id: 'owner-20261224-gavel-rainbow-153', name: 'Gavel Trophy [Rainbow]', modifiers: [{ mutation: 'Rainbow', boostPct: 153 }],
    displayedValue: 8120, conditionPct: 53, gradeStars: 3, location: 'inventory', favourite: false, createdAt: DATE, updatedAt: DATE };
}

const STAT_KEYS = Object.keys(ZERO) as Array<keyof GearStats>;
const signature = (t: GavelTrophy) => t.modifiers.map(m => `${m.mutation}:${m.boostPct}`).sort().join('|');

/** Adds each new item unless the owner already has it (same id, or the same piece and stats). */
export function appendDecember24Items(data: AppData): AppData {
  const gear = december24Gear().filter(next => !data.gear.some(g => g.id === next.id
    || (g.slot === next.slot && g.baseName === next.baseName && STAT_KEYS.every(k => (g.stats[k] ?? 0) === next.stats[k]))));
  const gavel = december24Gavel();
  const trophies = data.trophies ?? [];
  const addGavel = !trophies.some(t => t.id === gavel.id || signature(t) === signature(gavel));
  if (!gear.length && !addGavel) return data;
  return { ...data, gear: [...data.gear, ...gear], trophies: addGavel ? [...trophies, gavel] : trophies };
}
