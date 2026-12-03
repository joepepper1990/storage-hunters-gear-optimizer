// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { makeEmptyData, ZERO_STATS } from '../defaults';
import { cleanup, render } from '../test/dom';
import type { GavelTrophy, GearItem } from '../types';
import { gradePotential, perStarValue, STATED_PER_STAR, statsAtGrade } from './potential';

afterEach(cleanup);
const gear = (id: string, slot: GearItem['slot'], arrowReduction: number, luck: number, extra: Partial<GearItem> = {}): GearItem => ({ id, baseName: id, name: id, slot,
  stats: { ...ZERO_STATS, arrowReduction, luck }, authenticated: false, authentication: { kind: 'None', effect: '', value: 0 }, favourite: false, createdAt: '', updatedAt: '', ...extra });

describe('grading potential', () => {
  const d = makeEmptyData();
  d.gear = [gear('cap', 'Head', 60, 10), gear('pack', 'Back', 40, 0), gear('band', 'Wrist', 20, 0), gear('new', 'Head', 60, 8)];
  it('finds the lowest grade that puts an item into the Best Set', () => {
    expect(gradePotential(d.gear, d.settings, 'new', STATED_PER_STAR)).toBe(2);
    expect(gradePotential(d.gear, d.settings, 'cap', STATED_PER_STAR)).toBeUndefined(); // already in it
    expect(gradePotential([...d.gear.slice(0, 3), gear('weak', 'Head', 60, 2)], d.settings, 'weak', STATED_PER_STAR)).toBeUndefined();
  });
  it('scales stats from the current grade, using regrades once there are any', () => {
    expect(statsAtGrade(gear('x', 'Head', 60, 12, { gradeStars: 1 }), 3, 0.1)).toMatchObject({ luck: 14.18, arrowReduction: 70.91 });
    expect(perStarValue([])).toEqual({ perStar: STATED_PER_STAR, from: 'game help' });
    expect(perStarValue([{ id: 'g', date: '', itemName: 'x', fromStars: 0, toStars: 1, ratio: 1.12 }])).toMatchObject({ from: 'regrades' });
  });
});

describe('placed Gavels check', () => {
  const t = (id: string, location?: GavelTrophy['location']): GavelTrophy => ({ id, name: id, modifiers: [], favourite: false, createdAt: '', updatedAt: '', ...(location ? { location } : {}) });
  it('says whether the Gavels seen on the plot are the ones to display', async () => {
    const { PlacedCheck } = await import('../components/BestGavels');
    const best = [t('A', 'plot'), t('B', 'plot')];
    expect((await render(<PlacedCheck best={best} trophies={[...best, t('C')]} />)).textContent).toBe('These are the Gavels on your plot ✓');
    await cleanup();
    expect((await render(<PlacedCheck best={[best[0], t('C')]} trophies={[best[0], t('B', 'plot'), t('C')]} />)).textContent).toBe('On your plot, display C instead of B.');
    await cleanup();
    expect((await render(<PlacedCheck best={best} trophies={best.map(x => ({ ...x, location: undefined }))} />)).textContent).toBe('');
  });
});
