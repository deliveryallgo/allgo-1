import { describe, expect, it } from 'vitest';
import {
  calculateDiscountPercent,
  groupSlotsByDate,
  resolveTimelineSteps,
} from '../../libs/app-core/src/view-models';

describe('shared view-model helpers', () => {
  it('calculates discount percent only when mrp exceeds price', () => {
    expect(calculateDiscountPercent(80, 100)).toBe(20);
    expect(calculateDiscountPercent('50', '100')).toBe(50);
    expect(calculateDiscountPercent(100, 100)).toBe(0);
    expect(calculateDiscountPercent(100, undefined)).toBe(0);
    expect(calculateDiscountPercent(100, 0)).toBe(0);
  });

  it('resolves timeline completion flags', () => {
    const steps = resolveTimelineSteps(
      [
        { key: 'a', label: 'A' },
        { key: 'b', label: 'B' },
        { key: 'c', label: 'C' },
      ],
      'b',
    );
    expect(steps.map((s) => [s.completed, s.current])).toEqual([
      [true, false],
      [false, true],
      [false, false],
    ]);
    expect(resolveTimelineSteps([{ key: 'a', label: 'A' }], 'zzz')[0]).toMatchObject({
      completed: false,
      current: false,
    });
  });

  it('groups slots by local date, sorted, honouring minDate', () => {
    const slot = (id: string, iso: string) => ({
      id,
      label: id,
      startsAt: iso,
      endsAt: iso,
      isAvailable: true,
    });
    const groups = groupSlotsByDate(
      [
        slot('late', '2030-01-02T15:00:00'),
        slot('early', '2030-01-02T09:00:00'),
        slot('old', '2029-12-31T09:00:00'),
        slot('bad', 'not-a-date'),
      ],
      '2030-01-01T00:00:00',
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.date).toBe('2030-01-02');
    expect(groups[0]?.slots.map((s) => s.id)).toEqual(['early', 'late']);
  });
});
