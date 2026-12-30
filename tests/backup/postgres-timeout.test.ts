import { describe, expect, it } from 'vitest';
import { runCommand } from '@/lib/backup/postgres';

describe('database subprocess timeout', () => {
  it('waits for SIGTERM shutdown before rejecting so caller cleanup cannot race a live child', async () => {
    const child = 'process.on("SIGTERM",()=>setTimeout(()=>process.exit(0),250)); setInterval(()=>{},1000)';
    const startedAt = Date.now();
    await expect(runCommand(process.execPath, ['-e', child], { timeoutMs: 1_000 })).rejects.toThrow('melebihi batas waktu');
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1_150);
  });
});
