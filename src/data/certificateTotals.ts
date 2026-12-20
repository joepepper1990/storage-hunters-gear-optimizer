import { setCertificateTotals } from '../engine/certificateInventory';
import type { AppData } from '../types';

/** What the owner reported owning on 20 Dec 2026 ("paper" is Ripped). */
export const CERTIFICATE_TOTALS_24 = { 'Wooden Certificate of Authenticity': 21, 'Ripped Certificate of Authenticity': 2,
  'Premium Certificate of Authenticity': 9, 'Limited Certificate of Authenticity': 9, 'Thanksgiving Certificate of Authenticity': 3 } as const;

/** The schema-24 totals applied to a list of certificates (new batches get fixed ids, the same on every device). */
export const withCertificateTotals24 = (certs: AppData['ownedCertificates']) =>
  setCertificateTotals(certs, CERTIFICATE_TOTALS_24, type => `cert-totals-24-${type.split(' ')[0].toLowerCase()}`);
