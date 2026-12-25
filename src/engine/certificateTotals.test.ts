import { describe, expect, it } from 'vitest';
import { makeEmptyData, makeInitialData, ZERO_STATS } from '../defaults';
import { CERTIFICATE_TOTALS_24, normalizeData } from '../data/storage';
import type { AppData, OwnedCertificate } from '../types';
import { analyseOwnedCertificates } from './certificateDecision';
import { setCertificateTotals } from './certificateInventory';
import { certificateFamily, currentPool } from '../authentication';
import { applyRollToItem, authModelTypeForOwnedCertificate } from './certificateRolls';
import { screenshotCertificates } from '../data/screenshotEquipment';

const cert = (id: string, type: OwnedCertificate['type'], quantity: number, extra: Partial<OwnedCertificate> = {}): OwnedCertificate => ({ id, type, quantity, ...extra });
const total = (certs: OwnedCertificate[], type: OwnedCertificate['type']) => certs.filter(c => c.type === type).reduce((n, c) => n + c.quantity, 0);
const W = 'Wooden Certificate of Authenticity', R = 'Ripped Certificate of Authenticity', P = 'Premium Certificate of Authenticity',
  L = 'Limited Certificate of Authenticity', T = 'Thanksgiving Certificate of Authenticity';

describe('setting certificate totals', () => {
  it('leaves a type already at its total alone', () => {
    const certs = [cert('w1', W, 4, { gradeStars: 2 }), cert('w2', W, 6)];
    expect(setCertificateTotals(certs, { [W]: 10 })).toEqual(certs);
  });
  it('reduces from the last batch backwards, keeping graded batches first in the list', () => {
    const out = setCertificateTotals([cert('w1', W, 4, { gradeStars: 2 }), cert('w2', W, 6), cert('w3', W, 3, { mutation: 'Gold' })], { [W]: 5 });
    expect(out.map(c => [c.id, c.quantity])).toEqual([['w1', 4], ['w2', 1], ['w3', 0]]);
  });
  it('adds the difference to the ungraded batch, or makes one', () => {
    expect(setCertificateTotals([cert('p1', P, 2, { gradeStars: 1 }), cert('p2', P, 1)], { [P]: 9 }).map(c => [c.id, c.quantity])).toEqual([['p1', 2], ['p2', 7]]);
    expect(setCertificateTotals([cert('p1', P, 2, { gradeStars: 1 })], { [P]: 9 }, () => 'new')).toEqual([cert('p1', P, 2, { gradeStars: 1 }), cert('new', P, 7)]);
  });
});

describe('the owner\'s totals of 20 Dec 2026 (schema 24)', () => {
  const older = (certs: OwnedCertificate[]) => ({ ...makeEmptyData(), schemaVersion: 23, ownedCertificates: certs }) as unknown as AppData;
  it('are applied once to older data', () => {
    const data = normalizeData(older([cert('w1', W, 30, { gradeStars: 0 }), cert('r1', R, 1), cert('l1', L, 9)]));
    expect(data.schemaVersion).toBe(29);
    for (const [type, n] of Object.entries(CERTIFICATE_TOTALS_24)) expect(total(data.ownedCertificates, type as OwnedCertificate['type']), type).toBe(type === P ? 5 : n); // Premium rolls (schemas 26 and 29)
    expect(data.ownedCertificates.find(c => c.id === 'w1')).toMatchObject({ gradeStars: 0, quantity: 21 });
    expect(data.ownedCertificates.find(c => c.type === T)).toMatchObject({ id: 'cert-totals-24-thanksgiving', quantity: 3 });
    expect(normalizeData(data)).toEqual(data); // current data is not changed again
    const edited = { ...data, ownedCertificates: setCertificateTotals(data.ownedCertificates, { [W]: 20 }) };
    expect(total(normalizeData(edited).ownedCertificates, W)).toBe(20);
  });
  it('are not applied to a backup restore', () => {
    const restored = normalizeData(older([cert('w1', W, 30)]), { preserveInventory: true });
    expect(restored.ownedCertificates).toEqual([expect.objectContaining({ id: 'w1', quantity: 30 })]);
  });
});

describe('a Thanksgiving certificate', () => {
  const piece = (id: string, slot: 'Head' | 'Back' | 'Wrist', luck: number, arrowReduction: number) => ({ id, name: id, baseName: id, slot, stats: { ...ZERO_STATS, luck, arrowReduction },
    authenticated: false, authentication: { kind: 'None' as const, effect: '', value: 0 }, favourite: false, createdAt: '', updatedAt: '' });
  it('is the Certificate of Alienticity: it rolls the six Alien effects on every slot', () => {
    for (const slot of ['Head', 'Back', 'Wrist'] as const)
      expect(currentPool(T, slot)).toEqual(['Haggler', 'Anti-Gravity Field', 'Safecracker', 'Grade Re-Roll', 'Exhibitor', 'Rush']);
    expect(certificateFamily(T)).toBe('Alien');
    expect(authModelTypeForOwnedCertificate(cert('t', T, 1))).toBe('Certificate of Alienticity');
    expect(applyRollToItem(piece('hat', 'Head', 10, 50), 'Haggler', 0, 'Certificate of Alienticity').authentication).toMatchObject({ kind: 'Alien', effect: 'Haggler' });
  });
  it('is advised on, and never improves auction Luck or Arrow', () => {
    const data: AppData = { ...makeEmptyData(), gear: [piece('hat', 'Head', 10, 50), piece('pack', 'Back', 20, 40), piece('band', 'Wrist', 30, 30)], ownedCertificates: [cert('t', T, 3)] };
    const [decision] = analyseOwnedCertificates(data);
    expect(decision.certificate.type).toBe(T);
    expect(decision.verdict).toBe('HOLD');
    for (const target of decision.targets) expect(target.improveChancePct).toEqual({ cautious: 0, central: 0, favourable: 0 });
  });
});

describe('a new device', () => {
  it('starts with the owner\'s totals, under the same ids the migration gives', () => {
    const fresh = makeInitialData();
    for (const [type, n] of Object.entries(CERTIFICATE_TOTALS_24)) expect(total(fresh.ownedCertificates, type as OwnedCertificate['type']), type).toBe(type === P ? 5 : n); // Premium rolls (schemas 26 and 29)
    expect(fresh.ownedCertificates.find(c => c.type === T)).toMatchObject({ id: 'cert-totals-24-thanksgiving', quantity: 3 });
    expect(normalizeData(fresh).ownedCertificates).toEqual(fresh.ownedCertificates);
    const migrated = normalizeData({ ...makeEmptyData(), schemaVersion: 23, ownedCertificates: screenshotCertificates() } as unknown as AppData);
    expect(migrated.ownedCertificates).toEqual(fresh.ownedCertificates);
  });
});

describe('Golden Hour', () => {
  it('rolls a 0.5–2% charging rate, filled into stored rows that have no range', () => {
    const row = (d: AppData) => d.authModel.find(m => m.certificateInventoryType === P && m.outcome === 'Golden Hour')!;
    const fresh = makeInitialData();
    expect(row(fresh)).toMatchObject({ min: 0.5, max: 2 });
    const blank = { ...fresh, authModel: fresh.authModel.map(m => m === row(fresh) ? { ...m, min: undefined, max: undefined } : m) };
    expect(row(normalizeData(blank))).toMatchObject({ min: 0.5, max: 2 });
    const edited = { ...fresh, authModel: fresh.authModel.map(m => m === row(fresh) ? { ...m, min: 1, max: 3 } : m) };
    expect(row(normalizeData(edited))).toMatchObject({ min: 1, max: 3 });
  });
});

