import 'server-only';

import { randomUUID } from 'node:crypto';
import { createAuditLog } from '@/lib/audit';
import { sendEmailWithResult, type EmailSendResult } from '@/lib/email/send-email';

type AuthEmailAction = 'user.password-reset-requested' | 'user.verification-requested';

export async function sendAuthEmailAndRecord(input: {
  action: AuthEmailAction;
  userId: string;
  to: string;
  subject: string;
  message: { html: string; text: string };
}): Promise<EmailSendResult> {
  const deliveryCorrelationId = randomUUID();
  const result = await sendEmailWithResult({ to: input.to, subject: input.subject, ...input.message });
  const auditRecorded = await createAuditLog({
    action: input.action,
    targetType: 'user',
    targetId: input.userId,
    meta: {
      emailSent: result.accepted,
      deliveryCorrelationId,
      provider: result.provider,
      providerHttpStatus: result.httpStatus,
      providerMessageId: result.providerMessageId,
      failureCode: result.failureCode,
    },
    userId: input.userId,
  });

  if (!auditRecorded) {
    console.error('[auth-email] delivery audit write failed', {
      action: input.action,
      deliveryCorrelationId,
      provider: result.provider,
      accepted: result.accepted,
      failureCode: result.failureCode,
    });
  }
  return result;
}
