import { describe, expect, it } from 'vitest';
import {
  enterBackupCleanupBudget,
  getBackupOperationTimeout,
  hasBackupExecutionBudget,
  runWithBackupExecutionBudget,
} from '@/lib/backup/execution-budget';

describe('Vercel backup execution budget', () => {
  it('caps worker operations and preserves a separate cleanup window', async () => {
    const outsideBudget = getBackupOperationTimeout(400_000);
    expect(outsideBudget).toBe(400_000);
    expect(hasBackupExecutionBudget()).toBe(false);

    await runWithBackupExecutionBudget(async () => {
      expect(hasBackupExecutionBudget()).toBe(true);
      expect(getBackupOperationTimeout(400_000)).toBeLessThanOrEqual(240_000);
      expect(getBackupOperationTimeout(400_000)).toBeGreaterThan(0);

      enterBackupCleanupBudget();
      expect(getBackupOperationTimeout(400_000)).toBeLessThanOrEqual(45_000);
      expect(getBackupOperationTimeout(400_000)).toBeGreaterThan(0);
    });
  });
});
