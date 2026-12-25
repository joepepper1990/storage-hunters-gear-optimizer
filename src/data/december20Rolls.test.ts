import { describe, expect, it } from 'vitest';
import { makeInitialData } from '../defaults';
import { normalizeData } from './storage';
import { applyDecember20Rolls } from './december20Rolls';
import type { AppData } from '../types';

const P = 'Premium Certificate of Authenticity';
const premiums = (data: AppData) => data.ownedCertificates.filter(c => c.type === P).reduce((n, c) => n + c.quantity, 0);
const MEDIC = 'verified-20261220-g183', HAT = 'verified-20261220-g046';
/** The seed as it was before the rolls: schema 25, both pieces unauthenticated, 9 Premium. */
const beforeRolls = (): AppData => {
  const data = makeInitialData();
  const clean = (id: string) => { const g = data.gear.find(x => x.id === id)!; return { ...g, authenticated: false, authentication: { kind: 'Normal' as const, effect: '', value: 0 } }; };
  return { ...data, schemaVersion: 25 as unknown as 29, rollLog: [], gear: data.gear.map(g => g.id === MEDIC || g.id === HAT ? clean(g.id) : g),
    ownedCertificates: data.ownedCertificates.map(c => c.id === 'cert-totals-24-premium' ? { ...c, quantity: 8 } : c) };
};

describe('the Premium rolls of 20 Dec 2026 (schema 26)', () => {
  it('give the Medic Backpack Golden Hour 1% and the Winter Admin Domino Hat (Luck 88) Mutated Luck', () => {
    const data = makeInitialData();
    expect(data.gear.find(g => g.id === MEDIC)).toMatchObject({ authenticated: true, authentication: { kind: 'Premium', effect: 'Golden Hour', value: 1 } });
    expect(data.gear.find(g => g.id === HAT)).toMatchObject({ authenticated: true, authentication: { kind: 'Premium', effect: 'Mutated Luck' } });
    expect(data.gear.find(g => g.id === 'verified-20261220-g045')?.authenticated).toBe(false); // the other Domino Hat
    expect(premiums(data)).toBe(5); // and the Gingerbread Dominus roll of 24 Dec (schema 29)
    expect(data.rollLog.map(r => r.id)).toEqual(['roll-20261220-medic-golden-hour', 'roll-20261220-domino-mutated-luck', 'roll-20261224-gingerbread-mutated-luck']);
  });
  it('are recorded once when older data loads, and not again', () => {
    const migrated = normalizeData(beforeRolls());
    expect(migrated.schemaVersion).toBe(29);
    expect(premiums(migrated)).toBe(6);
    expect(migrated.rollLog).toHaveLength(2);
    expect(migrated.gear.find(g => g.id === MEDIC)?.authentication.effect).toBe('Golden Hour');
    expect(normalizeData(migrated)).toEqual(migrated);
    expect(applyDecember20Rolls(migrated)).toEqual(migrated);
  });
  it('leave a piece that already has the effect, and backups, alone', () => {
    const already = makeInitialData();
    const old = { ...already, schemaVersion: 25 as unknown as 29, rollLog: [] };
    expect(normalizeData(old).ownedCertificates).toEqual(already.ownedCertificates); // nothing recorded, so nothing changed
    expect(normalizeData(old).rollLog).toHaveLength(0);
    const restored = normalizeData(beforeRolls(), { preserveInventory: true });
    expect(premiums(restored)).toBe(9);
    expect(restored.gear.find(g => g.id === MEDIC)?.authenticated).toBe(false);
  });
});
