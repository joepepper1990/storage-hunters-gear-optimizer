import type { OwnedCertificate } from '../types';

/** Test helper: the certificates after the Premium rolls of 20 Dec 2026 (6 left of 9), taken
 * from the last Premium batches with any left, as applyDecember20Rolls takes them. */
export function withDecember20PremiumsUsed(certificates: OwnedCertificate[]): OwnedCertificate[] {
  const out = certificates.map(c => ({ ...c }));
  for (let used = 0; used < 3; used++) {
    const batch = [...out].reverse().find(c => c.type === 'Premium Certificate of Authenticity' && c.quantity > 0);
    if (batch) batch.quantity--;
  }
  return out;
}
export const DECEMBER20_ROLL_IDS = ['roll-20261220-medic-golden-hour', 'roll-20261220-domino-mutated-luck'];
