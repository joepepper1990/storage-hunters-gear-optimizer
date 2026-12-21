// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { makeEmptyData, ZERO_STATS } from '../defaults';
import { buildGearLoadouts } from '../engine/gearLoadouts';
import { cleanup, render } from '../test/dom';
import type { GearItem } from '../types';
import { GradeAdvice } from './GradeAdvice';

afterEach(cleanup);
const gear = (id: string, slot: GearItem['slot'], stars: number | undefined, extra: Partial<GearItem['stats']>): GearItem => ({
  id, baseName: id, name: id, slot, stats: { ...ZERO_STATS, ...extra }, authenticated: false, gradeStars: stars,
  authentication: { kind: 'None', effect: '', value: 0 }, favourite: false, createdAt: '', updatedAt: ''
});

describe('what to grade', () => {
  it('puts ungraded Best Set pieces first and says what washing is known to do', async () => {
    const d = makeEmptyData();
    d.gear = [gear('Cap', 'Head', 0, { arrowReduction: 60, luck: 20 }), gear('Pack', 'Back', 2, { arrowReduction: 40, luck: 10 }), gear('Band', 'Wrist', undefined, { arrowReduction: 30 })];
    const root = await render(<GradeAdvice data={d} loadouts={buildGearLoadouts(d.gear, d.settings, 'low')} />);
    const lines = [...root.querySelectorAll('li strong')].map(s => s.textContent);
    expect(lines[0]).toBe('Grade: Cap');
    expect(lines).toHaveLength(1); // 2★ is kept: a regrade loses a star (36%) more often than it gains one (10%)
    expect(root.textContent).toContain('grading gives 1★ 36% · 2★ 54% · 3★ 10%');
    expect(root.textContent).toContain('1 item in your Best Set has no star grade recorded (Band)');
    expect(root.textContent).toContain('only known to change an item\'s sale value');
  });
});
