import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type VercelConfiguration = {
  crons?: { path: string; schedule: string }[];
  schedules?: Record<string, unknown>;
  functions?: Record<string, { maxDuration?: number }>;
};

const config = JSON.parse(
  readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'),
) as VercelConfiguration;

describe('Vercel scheduled triggers', () => {
  it('keeps appointment reminders while leaving backup scheduling to GitHub Actions', () => {
    expect(config.crons).toContainEqual({
      path: '/api/cron/appointment-reminders',
      schedule: '0 1 * * *',
    });
    expect(config.schedules?.['backup-scheduler']).toBeUndefined();
    expect(config.functions?.['app/api/backup/worker/route.ts']?.maxDuration).toBe(300);
  });
});
