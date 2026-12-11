import { describe, expect, it } from 'vitest';
import {
  ADMIN_TREND_ACTIONS,
  SECURITY_TREND_ACTIONS,
  classifyAuditActivity,
  getAuditEventPresentation,
  isSecuritySensitiveAction,
  mustRemainIndividual,
} from '@/lib/observability/audit-events';

describe('audit activity classification', () => {
  it('classifies successful login as its own series', () => {
    expect(classifyAuditActivity('user.login')).toBe('login');
  });

  it('classifies security-sensitive administration as security, not administration', () => {
    for (const action of ['role.assign', 'user.suspend', 'settings.update', 'user.session.revoke']) {
      expect(classifyAuditActivity(action), action).toBe('security');
    }
  });

  it('classifies non-sensitive administration as admin', () => {
    expect(classifyAuditActivity('user.create')).toBe('admin');
    expect(classifyAuditActivity('backup.requested')).toBe('admin');
  });

  it('classifies clinical and unknown events as other', () => {
    expect(classifyAuditActivity('progress.finalize')).toBe('other');
    expect(classifyAuditActivity('user.logout')).toBe('other');
    expect(classifyAuditActivity('unknown.action')).toBe('other');
  });

  it('keeps the security and admin buckets disjoint to avoid double counting', () => {
    const overlap = SECURITY_TREND_ACTIONS.filter((action) => ADMIN_TREND_ACTIONS.includes(action));
    expect(overlap).toEqual([]);
  });

  it('classifies every declared bucket action consistently', () => {
    for (const action of SECURITY_TREND_ACTIONS) {
      expect(classifyAuditActivity(action), action).toBe('security');
    }
    for (const action of ADMIN_TREND_ACTIONS) {
      expect(classifyAuditActivity(action), action).toBe('admin');
    }
  });

  it('does not classify failed logins because the application does not record them', () => {
    // Bukti eksplisit: tidak ada action login gagal pada taksonomi. Dashboard
    // tidak boleh menampilkan series "login gagal" dengan nilai nol.
    expect(classifyAuditActivity('user.login.failed')).toBe('other');
  });
});

describe('audit event presentation', () => {
  it('marks irreversible or security-sensitive events', () => {
    expect(isSecuritySensitiveAction('role.assign')).toBe(true);
    expect(isSecuritySensitiveAction('user.delete')).toBe(true);
    expect(isSecuritySensitiveAction('backup.verification.failed')).toBe(true);
    expect(isSecuritySensitiveAction('appointment.create')).toBe(false);
  });

  it('never groups security-sensitive events in the dashboard summary', () => {
    expect(mustRemainIndividual('role.assign')).toBe(true);
    expect(mustRemainIndividual('user.login')).toBe(false);
  });

  it('provides Indonesian labels for events actually written by the app', () => {
    const written = [
      'user.login',
      'user.suspend',
      'user.reactivate',
      'role.assign',
      'settings.update',
      'backup.requested',
      'backup.completed',
      'backup.failed',
      'backup.verified',
      'restore.requested',
      'restore.completed',
      'restore.failed',
      'user.session.revoke',
      'progress.finalize',
    ];
    for (const action of written) {
      const presentation = getAuditEventPresentation(action);
      expect(presentation.description, action).not.toBe('Aktivitas terrekam');
      expect(presentation.phrase.length, action).toBeGreaterThan(0);
    }
  });

  it('falls back safely for unknown actions without inventing detail', () => {
    const presentation = getAuditEventPresentation('future.event');
    expect(presentation.description).toBe('Aktivitas terrekam');
    expect(presentation.securitySensitive).toBe(false);
  });
});
