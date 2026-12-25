import type { OwnedCertificate } from '../types';

/** Takes n Premium certificates from the last Premium batches with any left, as the roll recorder does. */
function usePremiums(certificates: OwnedCertificate[], n: number): OwnedCertificate[] {
  const out = certificates.map(c => ({ ...c }));
  for (let used = 0; used < n; used++) {
    const batch = [...out].reverse().find(c => c.type === 'Premium Certificate of Authenticity' && c.quantity > 0);
    if (batch) batch.quantity--;
  }
  return out;
}
/** Test helper: the certificates after the Premium rolls of 20 Dec 2026 (6 left of 9). */
export function withDecember20PremiumsUsed(certificates: OwnedCertificate[]): OwnedCertificate[] {
  return usePremiums(certificates, 3);
}
/** Test helper: the certificates after every recorded Premium roll, to 24 Dec 2026 (5 left of 9). */
export function withRecordedPremiumsUsed(certificates: OwnedCertificate[]): OwnedCertificate[] {
  return usePremiums(certificates, 4);
}
export const DECEMBER20_ROLL_IDS = ['roll-20261220-medic-golden-hour', 'roll-20261220-domino-mutated-luck'];
export const DECEMBER24_ROLL_IDS = ['roll-20261224-gingerbread-mutated-luck'];
