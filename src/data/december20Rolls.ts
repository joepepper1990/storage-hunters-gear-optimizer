import { canonicalEffect } from '../authentication';
import { applyRecordedCertificateRoll, applyRollToItem, buildRecordedRoll } from '../engine/certificateRolls';
import { setCertificateTotals } from '../engine/certificateInventory';
import type { AppData, GearItem } from '../types';

const PREMIUM = 'Premium Certificate of Authenticity';
/** Premium certificates the owner has left after these rolls (they reported 7 after the first). */
export const PREMIUM_LEFT_20261220 = 6;

/** The owner's Premium certificate rolls of 20 Dec 2026, recorded once. Each piece is found by
 * its stats, since a device may know it under an older id. */
export interface OwnerRoll { id: string; date: string; effect: string; value: number; is: (g: GearItem) => boolean }
const ROLLS: OwnerRoll[] = [
  { id: 'roll-20261220-medic-golden-hour', date: '2026-12-20T20:20:00.000Z', effect: 'Golden Hour', value: 1,
    is: g => g.baseName === 'Medic Backpack' && g.slot === 'Back' && g.stats.luck === 125 && g.stats.arrowReduction === 26 },
  { id: 'roll-20261220-domino-mutated-luck', date: '2026-12-20T20:40:00.000Z', effect: 'Mutated Luck', value: 0,
    is: g => g.baseName === 'Winter Admin Domino Hat' && g.slot === 'Head' && g.stats.luck === 88 && g.stats.arrowReduction === 53 }
];

/** Applies each roll as if recorded in the app: the piece gains the authentication, one Premium
 * certificate is used and the roll joins the history. A roll already recorded, or a piece that
 * already has that effect, is left alone. When any roll is recorded, the Premium total is then set
 * to the count the owner reported. */
export function applyDecember20Rolls(data: AppData): AppData {
  return applyOwnerRolls(data, ROLLS, PREMIUM_LEFT_20261220);
}

/** Records the owner's reported Premium rolls (see applyDecember20Rolls), then lowers the Premium
 * total to premiumLeft if any roll was recorded. */
export function applyOwnerRolls(data: AppData, rolls: OwnerRoll[], premiumLeft: number): AppData {
  const rolled = rolls.reduce((current, roll) => {
    if (current.rollLog.some(r => r.id === roll.id)) return current;
    const matches = current.gear.filter(roll.is);
    if (matches.length !== 1) return current;
    const [item] = matches;
    if (item.authenticated && canonicalEffect(item.authentication.effect) === roll.effect) return current;
    const updated = { ...applyRollToItem(item, roll.effect, roll.value, PREMIUM), updatedAt: roll.date };
    // The last Premium batch with certificates left, as the quantity stepper removes them.
    const certificate = [...current.ownedCertificates].reverse().find(c => c.type === PREMIUM && c.quantity > 0);
    if (!certificate) return { ...current, gear: current.gear.map(g => g.id === item.id ? updated : g) };
    return applyRecordedCertificateRoll(current, certificate.id,
      buildRecordedRoll(current, certificate, item, updated, roll.effect, roll.value, roll.date, roll.id), updated);
  }, data);
  if (rolled === data) return data;
  // Only ever lowers the count, so no new batch (with a random id) is made.
  const left = rolled.ownedCertificates.filter(c => c.type === PREMIUM).reduce((n, c) => n + c.quantity, 0);
  return left <= premiumLeft ? rolled
    : { ...rolled, ownedCertificates: setCertificateTotals(rolled.ownedCertificates, { [PREMIUM]: premiumLeft }) };
}
