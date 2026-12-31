import { describe, expect, it } from 'vitest';
import { formatRelative } from '@/lib/observability/format';

describe('formatRelative', () => {
  it('renders deterministically when server and hydration share a serialized reference time', () => {
    const observedAt = '2026-12-30T13:00:00.000Z';
    const referenceAt = '2026-12-30T13:00:29.000Z';

    expect(formatRelative(observedAt, referenceAt)).toBe('baru saja');
    expect(formatRelative(observedAt, referenceAt)).toBe('baru saja');
  });

  it('updates correctly after crossing the relative-minute threshold', () => {
    const observedAt = '2026-12-30T13:00:00.000Z';

    expect(formatRelative(observedAt, '2026-12-30T13:00:29.000Z')).toBe('baru saja');
    expect(formatRelative(observedAt, '2026-12-30T13:00:31.000Z')).toBe('1 menit lalu');
  });

  it('keeps missing or invalid timestamps unavailable', () => {
    expect(formatRelative(null, '2026-12-30T13:00:00.000Z')).toBe('Belum tersedia');
    expect(formatRelative('invalid', '2026-12-30T13:00:00.000Z')).toBe('Belum tersedia');
    expect(formatRelative('2026-12-30T13:00:00.000Z', 'invalid')).toBe('Belum tersedia');
  });
});
