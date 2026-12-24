import { AsyncLocalStorage } from 'node:async_hooks';

const PLATFORM_LIMIT_MS = 300_000;
const RESPONSE_RESERVE_MS = 15_000;
const CLEANUP_RESERVE_MS = 45_000;

type ExecutionBudget = {
  workDeadline: number;
  cleanupDeadline: number;
  cleanupMode: boolean;
};

const executionBudget = new AsyncLocalStorage<ExecutionBudget>();

export function hasBackupExecutionBudget(): boolean {
  return executionBudget.getStore() !== undefined;
}

export async function runWithBackupExecutionBudget<T>(operation: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  return executionBudget.run({
    workDeadline: startedAt + PLATFORM_LIMIT_MS - CLEANUP_RESERVE_MS - RESPONSE_RESERVE_MS,
    cleanupDeadline: startedAt + PLATFORM_LIMIT_MS - RESPONSE_RESERVE_MS,
    cleanupMode: false,
  }, operation);
}

/** Switch the failed job's remaining budget to bounded cleanup/status work. */
export function enterBackupCleanupBudget() {
  const budget = executionBudget.getStore();
  if (budget) {
    budget.cleanupMode = true;
    budget.cleanupDeadline = Math.min(budget.cleanupDeadline, Date.now() + CLEANUP_RESERVE_MS);
  }
}

export function getBackupOperationTimeout(requestedMs: number): number {
  const budget = executionBudget.getStore();
  if (!budget) return requestedMs;
  const deadline = budget.cleanupMode ? budget.cleanupDeadline : budget.workDeadline;
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error('BACKUP_WORKER_EXECUTION_BUDGET_EXHAUSTED');
  return Math.min(requestedMs, remaining);
}

export function createBackupOperationSignal(requestedMs: number): AbortSignal {
  try {
    return AbortSignal.timeout(getBackupOperationTimeout(requestedMs));
  } catch {
    return AbortSignal.abort(new Error('BACKUP_WORKER_EXECUTION_BUDGET_EXHAUSTED'));
  }
}
