import { describe, expect, it } from 'vitest';
import { computeNextRun } from '@/lib/backup/scheduler';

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
