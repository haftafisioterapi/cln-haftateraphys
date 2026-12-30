import { z } from 'zod';

export const backupTypeSchema = z.enum(['DATABASE', 'DOCUMENTS', 'FULL_SYSTEM']);

const backupDateSchema = z.string().date();

export function validateBackupHistoryDates(from = '', to = '') {
  const invalidDate = [from, to].some((value) => value && !backupDateSchema.safeParse(value).success);
  const reversed = Boolean(from && to && from > to);
  return invalidDate || reversed ? { from: '', to: '', invalid: true } : { from, to, invalid: false };
}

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

export const scheduleFrequencySchema = z.enum(['EVERY_4_HOURS', 'EVERY_6_HOURS', 'EVERY_12_HOURS', 'DAILY', 'WEEKLY']);

export const saveScheduleSchema = z.object({
  id: z.string().uuid().optional(),
  updatedAt: z.string().datetime().optional(),
  name: z.string().trim().min(3, 'Nama jadwal minimal 3 karakter.').max(80),
  type: backupTypeSchema,
  frequency: scheduleFrequencySchema,
  hour: z.coerce.number().int().min(0).max(23),
  weekday: z.coerce.number().int().min(0).max(6).default(0),
  enabled: z.boolean(),
  retentionDays: z.coerce.number().int().min(1).max(3650),
  acknowledgeActivation: z.boolean().optional().default(false),
}).refine((schedule) => !schedule.id || Boolean(schedule.updatedAt), {
  message: 'Versi jadwal wajib disertakan saat mengubah jadwal.',
});

export const toggleScheduleSchema = z.object({
  id: z.string().uuid(),
  enabled: z.boolean(),
  updatedAt: z.string().datetime(),
  acknowledgeActivation: z.boolean().optional().default(false),
});

export const RETENTION_LIMITS = {
  dailyDays: 3650,
  weeklyWeeks: 520,
  monthlyMonths: 120,
  minimumVerifiedCopies: 10,
  failedArtifactDays: 365,
} as const;

export const retentionPolicySchema = z.object({
  dailyDays: z.coerce.number().int().min(1).max(RETENTION_LIMITS.dailyDays),
  weeklyWeeks: z.coerce.number().int().min(1).max(RETENTION_LIMITS.weeklyWeeks),
  monthlyMonths: z.coerce.number().int().min(1).max(RETENTION_LIMITS.monthlyMonths),
  minimumVerifiedCopies: z.coerce.number().int().min(1).max(RETENTION_LIMITS.minimumVerifiedCopies),
  failedArtifactDays: z.coerce.number().int().min(1).max(RETENTION_LIMITS.failedArtifactDays),
  confirmation: z.string().optional().default(''),
});

export const runRetentionSchema = z.object({
  dryRun: z.boolean(),
  confirmation: z.string().optional().default(''),
});

export const restoreRequestSchema = z.object({
  backupJobId: z.string().uuid(),
  kind: z.enum(['TEST', 'PRODUCTION']),
  targetIdentifier: z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{2,79}$/,
    'Gunakan identitas target 3–80 karakter berupa huruf, angka, tanda hubung, atau garis bawah.').optional(),
  reason: z.string().trim().min(10, 'Alasan minimal 10 karakter.').max(500),
  idempotencyKey: z.string().trim().min(16).max(128),
}).refine(({ kind, targetIdentifier }) => kind === 'TEST' || Boolean(targetIdentifier), {
  message: 'Identitas target pemulihan produksi wajib diisi.',
});

export const restoreDecisionSchema = z.object({
  restoreId: z.string().uuid(),
  decision: z.enum(['APPROVE', 'REJECT', 'CANCEL']),
  reason: z.string().trim().max(500).optional().default(''),
}).refine(({ decision, reason }) => decision === 'APPROVE' || reason.length >= (decision === 'CANCEL' ? 10 : 5), {
  message: 'Isi alasan pembatalan minimal 10 karakter atau alasan penolakan minimal 5 karakter.',
});

export const revokeRestoreApprovalSchema = z.object({
  restoreId: z.string().uuid(),
  reason: z.string().trim().min(10, 'Alasan pencabutan minimal 10 karakter.').max(500),
  password: z.string().min(1, 'Masukkan kata sandi untuk autentikasi ulang.').max(1024),
  code: z.string().regex(/^\d{6}$/, 'Kode autentikator harus terdiri dari 6 digit.'),
});

export const exportHistorySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
