import { describe, expect, it } from 'vitest';
import { makeInitialData } from '../defaults';
import { importJson, normalizeData } from './storage';
import { applyDecember24Rolls } from './december24Rolls';
import type { AppData } from '../types';

const P = 'Premium Certificate of Authenticity';
const ID = 'owner-20261224-gingerbread-dominus';
const ROLL = 'roll-20261224-gingerbread-mutated-luck';
const premiums = (data: AppData) => data.ownedCertificates.filter(c => c.type === P).reduce((n, c) => n + c.quantity, 0);
/** A schema-28 save from before the roll: the Gingerbread unauthenticated and 6 Premium left. */
const beforeRoll = (): AppData => {
  const data = makeInitialData();
  return { ...data, schemaVersion: 28 as unknown as 29, rollLog: data.rollLog.filter(r => r.id !== ROLL),
    gear: data.gear.map(g => g.id === ID ? { ...g, authenticated: false, authentication: { kind: 'None' as const, effect: '', value: 0 } } : g),
    ownedCertificates: data.ownedCertificates.map(c => c.id === 'cert-totals-24-premium' ? { ...c, quantity: c.quantity + 1 } : c) };
};

describe('the Premium roll of 24 Dec 2026 (schema 29)', () => {
  it('gives the Gingerbread Dominus Mutated Luck and leaves 5 Premium', () => {
    const data = makeInitialData();
    expect(data.gear.find(g => g.id === ID)).toMatchObject({ authenticated: true, authentication: { kind: 'Premium', effect: 'Mutated Luck' } });
    expect(premiums(data)).toBe(5);
    expect(data.rollLog.at(-1)?.id).toBe(ROLL);
  });
  it('is recorded once when a schema-28 save loads, and not again', () => {
    const old = beforeRoll();
    expect(premiums(old)).toBe(6);
    const migrated = normalizeData(old);
    expect(migrated.schemaVersion).toBe(29);
    expect(premiums(migrated)).toBe(5);
    expect(migrated.gear.find(g => g.id === ID)?.authentication.effect).toBe('Mutated Luck');
    expect(migrated.rollLog.filter(r => r.id === ROLL)).toHaveLength(1);
    expect(normalizeData(migrated)).toEqual(migrated);
    expect(applyDecember24Rolls(migrated)).toEqual(migrated);
  });
  it('leaves a piece that already has Mutated Luck, and backups, alone', () => {
    const already = { ...makeInitialData(), schemaVersion: 28 as unknown as 29, rollLog: [] };
    const next = normalizeData(already);
    expect(next.rollLog).toHaveLength(0);
    expect(next.ownedCertificates).toEqual(already.ownedCertificates);
    const restored = importJson(JSON.stringify(beforeRoll()));
    expect(restored.gear.find(g => g.id === ID)?.authenticated).toBe(false);
    expect(premiums(restored)).toBe(6);
  });
});
