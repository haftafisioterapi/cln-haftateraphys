import { describe, expect, it } from 'vitest';
import { runCommand, type PostgresProcessEvidence } from '@/lib/backup/postgres';

describe('database subprocess timeout', () => {
  it('waits for SIGTERM shutdown before rejecting so caller cleanup cannot race a live child', async () => {
    const child = 'process.on("SIGTERM",()=>setTimeout(()=>process.exit(0),250)); setInterval(()=>{},1000)';
    const startedAt = Date.now();
    await expect(runCommand(process.execPath, ['-e', child], { timeoutMs: 1_000 })).rejects.toThrow('melebihi batas waktu');
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1_150);
  });

  it('returns safe process metadata and SQLSTATE without leaking raw stderr', async () => {
    const holder: { value: Omit<PostgresProcessEvidence, 'environmentKeys'> | null } = { value: null };
    const source = `process.stderr.write('FATAL: SQL state: 28P01 password authentication failed for "neondb_owner" at postgres://user:private-password@private-host/db'); process.exit(2)`;
    const result = await runCommand(process.execPath, ['-e', source], { onProcess: (value) => { holder.value = value; } });

    expect(result.code).toBe(2);
    expect(holder.value).toMatchObject({ stage: 'completed', exitCode: 2, signal: null, sqlState: '28P01' });
    expect(holder.value?.safeMessage).toContain('Autentikasi database ditolak');
    expect(holder.value?.safeMessage).not.toContain('private-password');
    expect(holder.value?.safeMessage).not.toContain('private-host');
    expect(holder.value?.safeMessage).not.toContain('neondb_owner');
    expect(holder.value?.stderrLineKinds).toEqual(['SERVER_FATAL']);
    expect(holder.value?.stderrByteCount).toBeGreaterThan(0);
    expect(JSON.stringify(holder.value)).not.toContain('private-password');
    expect(JSON.stringify(holder.value)).not.toContain('private-host');
  });

  it('captures executable resolution failures without exposing paths', async () => {
    const holder: { value: Omit<PostgresProcessEvidence, 'environmentKeys'> | null } = { value: null };
    await expect(runCommand('hafta-missing-postgres-command', [], { onProcess: (value) => { holder.value = value; } }))
      .rejects.toThrow();

    expect(holder.value).toMatchObject({ stage: 'spawn', exitCode: null, spawnErrorCode: 'ENOENT' });
    expect(holder.value?.safeMessage).toBe('Executable PostgreSQL tidak dapat dijalankan.');
  });
});
