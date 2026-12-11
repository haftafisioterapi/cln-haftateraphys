import { z } from 'zod';

export const backupTypeSchema = z.enum(['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM']);

export const createBackupSchema = z.object({
  type: backupTypeSchema,
  notes: z.string().trim().max(500).optional().default(''),
  idempotencyKey: z
    .string()
    .trim()
    .min(16, 'Idempotency key tidak valid.')
    .max(128, 'Idempotency key terlalu panjang.'),
});

export const jobIdSchema = z.object({
  jobId: z.string().uuid('ID backup tidak valid.'),
});

export const retryBackupSchema = z.object({
  jobId: z.string().uuid('ID backup tidak valid.'),
  idempotencyKey: z.string().trim().min(16).max(128),
});

export const deleteBackupSchema = z.object({
  jobId: z.string().uuid('ID backup tidak valid.'),
  confirmation: z.string().trim(),
});

export const downloadBackupSchema = z.object({
  jobId: z.string().uuid('ID backup tidak valid.'),
});

export const scheduleFrequencySchema = z.enum(['EVERY_6_HOURS', 'EVERY_12_HOURS', 'DAILY', 'WEEKLY']);

export const saveScheduleSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(3, 'Nama jadwal minimal 3 karakter.').max(80),
  type: backupTypeSchema,
  frequency: scheduleFrequencySchema,
  hour: z.coerce.number().int().min(0).max(23),
  weekday: z.coerce.number().int().min(0).max(6).default(0),
  enabled: z.boolean(),
  retentionDays: z.coerce.number().int().min(1).max(3650),
  acknowledgeActivation: z.boolean().optional().default(false),
});

export const toggleScheduleSchema = z.object({
  id: z.string().uuid(),
  enabled: z.boolean(),
  acknowledgeActivation: z.boolean().optional().default(false),
});

export const retentionPolicySchema = z.object({
  dailyDays: z.coerce.number().int().min(1).max(3650),
  weeklyWeeks: z.coerce.number().int().min(1).max(520),
  monthlyMonths: z.coerce.number().int().min(1).max(120),
  minimumVerifiedCopies: z.coerce.number().int().min(1).max(10),
  failedArtifactDays: z.coerce.number().int().min(1).max(365),
  confirmation: z.string().optional().default(''),
});

export const runRetentionSchema = z.object({
  dryRun: z.boolean(),
  confirmation: z.string().optional().default(''),
});

export const restoreRequestSchema = z.object({
  backupJobId: z.string().uuid(),
  kind: z.enum(['TEST', 'PRODUCTION']),
  reason: z.string().trim().min(10, 'Alasan minimal 10 karakter.').max(500),
  idempotencyKey: z.string().trim().min(16).max(128),
});

export const restoreDecisionSchema = z.object({
  restoreId: z.string().uuid(),
  decision: z.enum(['APPROVE', 'REJECT']),
  reason: z.string().trim().max(500).optional().default(''),
});

export const exportHistorySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
