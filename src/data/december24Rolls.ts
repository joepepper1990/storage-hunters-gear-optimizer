import type { AppData } from '../types';
import { applyOwnerRolls, type OwnerRoll } from './december20Rolls';

/** Premium certificates the owner has left after the Gingerbread Dominus roll. */
export const PREMIUM_LEFT_20261224 = 5;

/** The owner's Premium roll of 24 Dec 2026: Mutated Luck on the Gingerbread Dominus (Luck 166, Arrow 82). */
const ROLLS: OwnerRoll[] = [
  { id: 'roll-20261224-gingerbread-mutated-luck', date: '2026-12-24T23:30:00.000Z', effect: 'Mutated Luck', value: 0,
    is: g => g.baseName === 'Gingerbread Dominus' && g.slot === 'Head' && g.stats.luck === 166 && g.stats.arrowReduction === 82 }
];

export function applyDecember24Rolls(data: AppData): AppData {
  return applyOwnerRolls(data, ROLLS, PREMIUM_LEFT_20261224);
}
