import { describe, expect, it } from 'vitest';
import { computeNextRun, scheduleHours } from '@/lib/backup/scheduler';
import { saveScheduleSchema } from '@/lib/validators/backup';
import { getFullSystemRpoPolicyNote } from '@/lib/observability/superadmin-health';

function schedule(overrides: Partial<Parameters<typeof computeNextRun>[0]> = {}) {
  return {
    frequency: 'DAILY' as const,
    hour: 2,
    weekday: 0,
    timezone: 'Asia/Jakarta',
    ...overrides,
  };
}

describe('backup schedule calculation (Asia/Jakarta)', () => {
  it('advances through all six WIB slots, including midnight and year rollover', () => {
    const four = schedule({ frequency: 'EVERY_4_HOURS', hour: 0 });
    expect(scheduleHours(four)).toEqual([0, 4, 8, 12, 16, 20]);
    expect(scheduleHours({ ...four, hour: 21 })).toEqual([1, 5, 9, 13, 17, 21]);
    expect(scheduleHours(schedule())).toEqual([]);
    let from = new Date('2026-12-31T00:00:00+07:00');
    for (const hour of [21, 1, 5, 9, 13, 17]) {
      const next = computeNextRun(four, from);
      expect(next.getTime() - from.getTime()).toBe(4 * 3_600_000);
      expect(next.getUTCHours()).toBe(hour);
      from = next;
    }
    expect(from.toISOString()).toBe('2026-12-31T17:00:00.000Z');
    expect(computeNextRun(four, new Date('2026-12-30T10:37:41+07:00')).toISOString())
      .toBe('2026-12-30T05:00:00.000Z');
  });

  it('accepts four-hour creation and versioned edits without implying verified recovery', () => {
    const four = { ...schedule({ frequency: 'EVERY_4_HOURS', hour: 0 }), type: 'DATABASE',
      name: 'Database setiap 4 jam', enabled: false, retentionDays: 30 };
    expect(saveScheduleSchema.safeParse(four).success).toBe(true);
    const edit = { ...four, id: 'b393774d-6c71-4ba0-9252-9608300ead61' };
    expect(saveScheduleSchema.safeParse(edit).success).toBe(false);
    expect(saveScheduleSchema.safeParse({ ...edit, updatedAt: '2026-12-30T00:00:00Z' }).success).toBe(true);
    expect(getFullSystemRpoPolicyNote({ rpoHours: 6, enabledSchedules: [
      four, { ...schedule(), type: 'FULL_SYSTEM' },
    ] })).toContain('Database dijadwalkan setiap 4 jam');
  });

  it('computes the next daily 02:00 WIB as 19:00 UTC on the previous day', () => {
    const from = new Date('2026-12-12T00:00:00Z'); // 07:00 WIB
    expect(computeNextRun(schedule(), from).toISOString()).toBe('2026-12-12T19:00:00.000Z');
  });

  it('moves to tomorrow when the local hour already passed', () => {
    const from = new Date('2026-12-12T20:00:00Z'); // 03:00 WIB Dec 13
    expect(computeNextRun(schedule(), from).toISOString()).toBe('2026-12-13T19:00:00.000Z');
  });

  it('computes 6-hour boundaries from the configured hour', () => {
    const from = new Date('2026-12-12T00:00:00Z'); // 07:00 WIB
    expect(computeNextRun(schedule({ frequency: 'EVERY_6_HOURS', hour: 0 }), from).toISOString()).toBe(
      '2026-12-12T05:00:00.000Z',
    ); // 12:00 WIB
  });

  it.each([
    ['EVERY_4_HOURS', '2026-12-11T21:00:00.000Z'],
    ['EVERY_6_HOURS', '2026-12-11T19:00:00.000Z'],
    ['EVERY_12_HOURS', '2026-12-12T01:00:00.000Z'],
  ] as const)('keeps %s intervals after WIB midnight for an evening anchor', (frequency, next) => {
    const from = new Date('2026-12-11T18:00:00Z');
    expect(computeNextRun(schedule({ frequency, hour: 20 }), from).toISOString()).toBe(next);
  });

  it('computes the next weekly occurrence', () => {
    const from = new Date('2026-12-10T00:00:00Z'); // Thursday 07:00 WIB
    const next = computeNextRun(schedule({ frequency: 'WEEKLY', weekday: 0, hour: 2 }), from);
    // Sunday 2026-12-13 02:00 WIB = Saturday 19:00 UTC
    expect(next.toISOString()).toBe('2026-12-12T19:00:00.000Z');
    expect(next.getTime()).toBeGreaterThan(from.getTime());
  });

  it('rejects custom cron until it is implemented', () => {
    expect(() => computeNextRun(schedule({ frequency: 'CUSTOM_CRON' }), new Date('2026-12-12T00:00:00Z'))).toThrow(
      /CUSTOM_CRON/,
    );
  });
});
