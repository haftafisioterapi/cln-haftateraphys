import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { createAuditLog, sendEmailWithResult } = vi.hoisted(() => ({
  createAuditLog: vi.fn(),
  sendEmailWithResult: vi.fn(),
}));

vi.mock('@/lib/audit', () => ({ createAuditLog }));
vi.mock('@/lib/email/send-email', () => ({ sendEmailWithResult }));

import { sendAuthEmailAndRecord } from '@/lib/auth/email-delivery';

const input = {
  action: 'user.password-reset-requested' as const,
  userId: 'synthetic-user-id',
  to: 'qa-recipient@example.test',
  subject: 'Synthetic password reset',
  message: {
    html: '<a href="https://example.invalid/reset?token=private-reset-token">Reset</a>',
    text: 'Reset link contains private-reset-token',
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  createAuditLog.mockResolvedValue(true);
  sendEmailWithResult.mockResolvedValue({
    provider: 'brevo', accepted: true, httpStatus: 201,
    providerMessageId: '<synthetic-provider-message>', failureCode: null,
  });
});

describe('auth email delivery audit', () => {
  it('records provider acceptance and correlation metadata without email or reset content', async () => {
    const result = await sendAuthEmailAndRecord(input);

    expect(result).toMatchObject({ accepted: true, provider: 'brevo', httpStatus: 201 });
    const auditInput = createAuditLog.mock.calls[0]?.[0] as { meta: Record<string, unknown> };
    expect(auditInput.meta).toMatchObject({
      emailSent: true, provider: 'brevo', providerHttpStatus: 201,
      providerMessageId: '<synthetic-provider-message>', failureCode: null,
    });
    expect(typeof auditInput.meta.deliveryCorrelationId).toBe('string');
    const safeAudit = JSON.stringify(auditInput);
    expect(safeAudit).not.toContain(input.to);
    expect(safeAudit).not.toContain('private-reset-token');
    expect(safeAudit).not.toContain(input.message.html);
  });

  it('records provider failure without throwing or changing the generic auth callback outcome', async () => {
    sendEmailWithResult.mockResolvedValue({
      provider: 'brevo', accepted: false, httpStatus: 401,
      providerMessageId: null, failureCode: 'provider_rejected',
    });

    const result = await sendAuthEmailAndRecord(input);

    expect(result).toMatchObject({ accepted: false, httpStatus: 401, failureCode: 'provider_rejected' });
    expect(createAuditLog.mock.calls[0]?.[0]).toMatchObject({
      action: 'user.password-reset-requested',
      meta: { emailSent: false, providerHttpStatus: 401, failureCode: 'provider_rejected' },
    });
  });

  it('keeps the callback resolved when best-effort audit persistence fails and logs no recipient or token', async () => {
    createAuditLog.mockResolvedValue(false);
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(sendAuthEmailAndRecord(input)).resolves.toMatchObject({ accepted: true });

    expect(errorLog).toHaveBeenCalledOnce();
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain(input.to);
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain('private-reset-token');
  });
});
