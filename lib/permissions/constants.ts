export const PERMISSIONS = {
  // Patient domain
  PATIENT_LIST: 'patient:list',
  PATIENT_READ: 'patient:read',
  PATIENT_CREATE: 'patient:create',
  PATIENT_UPDATE_DEMOGRAPHICS: 'patient:update-demographics',
  PATIENT_ASSIGN: 'patient:assign',
  PATIENT_ARCHIVE: 'patient:archive',
  PATIENT_EXPORT: 'patient:export',
  PATIENT_COMPLETE_PROGRAM: 'patient:complete-program',

  // Intake
  INTAKE_READ: 'intake:read',
  INTAKE_CREATE_OWN: 'intake:create-own',
  INTAKE_UPDATE_OWN_DRAFT: 'intake:update-own-draft',
  INTAKE_REVIEW: 'intake:review',
  INTAKE_REQUEST_REVISION: 'intake:request-revision',
  INTAKE_ACCEPT: 'intake:accept',
  INTAKE_ARCHIVE: 'intake:archive',

  // Assessment
  ASSESSMENT_READ: 'assessment:read',
  ASSESSMENT_CREATE: 'assessment:create',
  ASSESSMENT_UPDATE_DRAFT: 'assessment:update-draft',
  ASSESSMENT_FINALIZE: 'assessment:finalize',
  ASSESSMENT_AMEND: 'assessment:amend',

  // Treatment plan
  TREATMENT_PLAN_READ: 'treatment-plan:read',
  TREATMENT_PLAN_CREATE: 'treatment-plan:create',
  TREATMENT_PLAN_UPDATE_DRAFT: 'treatment-plan:update-draft',
  TREATMENT_PLAN_FINALIZE: 'treatment-plan:finalize',
  TREATMENT_PLAN_AMEND: 'treatment-plan:amend',

  // Therapy sessions
  SESSION_READ: 'session:read',
  SESSION_CREATE: 'session:create',
  SESSION_UPDATE_DRAFT: 'session:update-draft',
  SESSION_FINALIZE: 'session:finalize',
  SESSION_AMEND: 'session:amend',

  // Documents
  DOCUMENT_LIST: 'document:list',
  DOCUMENT_UPLOAD: 'document:upload',
  DOCUMENT_READ: 'document:read',
  /** Pasien membaca/mengunduh dokumen miliknya yang dibagikan (patient_visible). */
  DOCUMENT_READ_OWN: 'document:read-own',
  DOCUMENT_DOWNLOAD: 'document:download',
  DOCUMENT_ARCHIVE: 'document:archive',

  // Appointments
  APPOINTMENT_LIST: 'appointment:list',
  APPOINTMENT_READ: 'appointment:read',
  APPOINTMENT_CREATE: 'appointment:create',
  APPOINTMENT_UPDATE: 'appointment:update',
  APPOINTMENT_CANCEL: 'appointment:cancel',
  APPOINTMENT_RESCHEDULE: 'appointment:reschedule',
  APPOINTMENT_COMPLETE: 'appointment:complete',

  // Internal calendar events
  CALENDAR_EVENT_READ: 'calendar-event:read',
  CALENDAR_EVENT_MANAGE: 'calendar-event:manage',

  // Progress
  PROGRESS_READ: 'progress:read',
  PROGRESS_READ_OWN: 'progress:read-own',

  // Consent lifecycle
  CONSENT_READ: 'consent:read',
  CONSENT_READ_OWN: 'consent:read-own',
  CONSENT_GRANT_OWN: 'consent:grant-own',
  CONSENT_WITHDRAW_OWN: 'consent:withdraw-own',
  CONSENT_MANAGE_POLICY: 'consent:manage-policy',

  // Backup & disaster recovery (SUPER_ADMIN governance only)
  BACKUP_VIEW: 'backup:view',
  BACKUP_CREATE: 'backup:create',
  BACKUP_CANCEL: 'backup:cancel',
  BACKUP_RETRY: 'backup:retry',
  BACKUP_DOWNLOAD: 'backup:download',
  BACKUP_VERIFY: 'backup:verify',
  BACKUP_SCHEDULE_VIEW: 'backup:schedule:view',
  BACKUP_SCHEDULE_MANAGE: 'backup:schedule:manage',
  BACKUP_RETENTION_MANAGE: 'backup:retention:manage',
  BACKUP_DELETE: 'backup:delete',
  BACKUP_RESTORE_TEST: 'backup:restore:test',
  BACKUP_RESTORE_REQUEST: 'backup:restore:request',
  BACKUP_RESTORE_APPROVE: 'backup:restore:approve',
  BACKUP_RESTORE_PRODUCTION: 'backup:restore:production',
  BACKUP_AUDIT_VIEW: 'backup:audit:view',

  // Administration
  USER_CREATE: 'user:create',
  USER_LIST: 'user:list',
  USER_READ: 'user:read',
  USER_SUSPEND: 'user:suspend',
  USER_REACTIVATE: 'user:reactivate',
  ROLE_ASSIGN: 'role:assign',
  PERMISSION_MANAGE: 'permission:manage',
  AUDIT_READ: 'audit:read',
  SETTINGS_MANAGE: 'settings:manage',
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
