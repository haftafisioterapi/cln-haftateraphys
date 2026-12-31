import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const actor = vi.hoisted(() => ({ id: '', role: 'USER' as string, unauthenticated: false }));

vi.mock('@/lib/auth/require-session', () => ({
  requireSession: vi.fn(async () => {
    if (actor.unauthenticated) throw new Error('Unauthenticated');
    return { session: { user: { id: actor.id, name: 'Synthetic Workflow Account', email: 'workflow+synthetic@example.invalid' } }, role: actor.role };
  }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { eq } from 'drizzle-orm';
import { getDb, closeDisposablePostgresDatabase } from '@/db';
import { appointments, consents, homeProgramItems, homePrograms, notifications, patientAssignments, patientDocuments, patientIntakes, patients, profiles, therapyProgressRecords, treatmentPlans, users } from '@/db/schema';
import { startNewPatientIntake, savePatientIntake } from '@/server/actions/patient-intakes';
import { grantMyConsent } from '@/server/actions/consents';
import { assignPatientTherapist } from '@/server/actions/patient-assignment';
import { createAppointment, updateAppointment } from '@/server/actions/appointments';
import { finalizeTherapyProgress, saveTherapyProgress, updateTherapyProgress } from '@/server/actions/therapy-progress';
import { completeAppointmentSession } from '@/server/actions/therapy-completion';
import { saveTreatmentPlan } from '@/server/actions/treatment-plans';
import { saveHomeProgram } from '@/server/actions/home-programs';
import { uploadDocument } from '@/server/actions/documents';
import { getDocumentForDownload } from '@/server/queries/documents';
import { getScopedTherapyProgress } from '@/server/queries/therapy-progress';
import { getOwnHomeProgram } from '@/server/queries/home-programs';
import { getOwnTreatmentPlan } from '@/server/queries/treatment-plans';
import { deleteObjectFrom, getObjectFrom, iterateObjects } from '@/lib/storage/r2';

const validPdfBytes = new TextEncoder().encode('%PDF-1.4\n% Synthetic clinical document\n%%EOF\n');

function disposableStorageConfig() {
  return {
    accountId: process.env.R2_ACCOUNT_ID!, accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!, bucket: process.env.R2_BUCKET_NAME!,
    endpoint: process.env.R2_ENDPOINT!,
  };
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

const patientUserId = process.env.HAFTA_CLINICAL_PATIENT_ID ?? '';
const otherPatientUserId = process.env.HAFTA_CLINICAL_OTHER_PATIENT_ID ?? '';
const therapistId = process.env.HAFTA_CLINICAL_THERAPIST_ID ?? '';
const adminId = process.env.HAFTA_CLINICAL_ADMIN_ID ?? '';
const superAdminId = process.env.HAFTA_CLINICAL_SUPERADMIN_ID ?? '';
const staffId = process.env.HAFTA_CLINICAL_STAFF_ID ?? '';

function useActor(id: string, role: string) {
  actor.id = id;
  actor.role = role;
  actor.unauthenticated = false;
}

describe.skipIf(process.env.HAFTA_RUN_DISPOSABLE_PG !== '1')('connected clinical workflow on disposable PostgreSQL', () => {
  let patientId = '';
  let otherPatientId = '';
  let intakeId = '';
  let appointmentId = '';
  let completedAppointmentId = '';
  let progressId = '';
  let documentId = '';

  beforeAll(() => {
    expect(process.env.HAFTA_RUN_DISPOSABLE_PG).toBe('1');
    expect(process.env.HAFTA_LOCAL_RECOVERY_E2E).toBe('1');
    expect([patientUserId, otherPatientUserId, therapistId, adminId, superAdminId, staffId].every(Boolean)).toBe(true);
  });

  beforeEach(() => {
    actor.unauthenticated = false;
  });

  it('runs signup-backed patient intake, consent, assignment, appointment, care plan, progress and document lifecycle with persisted readback', async () => {
    const db = getDb();
    const [patientUser] = await db.select({ id: users.id, emailVerified: users.emailVerified }).from(users).where(eq(users.id, patientUserId)).limit(1);
    const [otherUser] = await db.select({ id: users.id }).from(users).where(eq(users.id, otherPatientUserId)).limit(1);
    expect(patientUser?.id).toBe(patientUserId);
    expect(patientUser?.emailVerified).toBe(true);
    expect(otherUser?.id).toBe(otherPatientUserId);
    await db.insert(profiles).values({ userId: patientUserId, displayName: 'Synthetic Workflow Patient', accountType: 'USER' }).onConflictDoNothing();
    await db.insert(profiles).values({ userId: otherPatientUserId, displayName: 'Synthetic Other Patient', accountType: 'USER' }).onConflictDoNothing();

    // Patient registration is the real Better Auth signup performed by the shared E2E harness.
    useActor(patientUserId, 'USER');
    expect(await startNewPatientIntake()).toEqual({ success: true });
    const [createdPatient] = await db.select().from(patients).where(eq(patients.userId, patientUserId)).limit(1);
    expect(createdPatient).toBeTruthy();
    patientId = createdPatient!.id;
    const [otherPatient] = await db.select().from(patients).where(eq(patients.userId, otherPatientUserId)).limit(1);
    expect(otherPatient).toBeTruthy();
    otherPatientId = otherPatient!.id;
    const intake = {
      chiefComplaint: 'Synthetic shoulder discomfort during overhead reach', affectedArea: 'Shoulder',
      onsetDescription: 'Started after a synthetic exercise session', triggeringEvent: 'Repeated overhead movement',
      aggravatingFactors: 'Reaching above shoulder height', relievingFactors: 'Rest', dailyLimitations: 'Difficulty reaching a high shelf',
      previousInjuryHistory: 'None reported in synthetic fixture', surgeryHistory: 'None reported', relevantMedicalHistory: 'Synthetic test history',
      currentMedication: 'None reported', allergies: 'None reported', patientGoal: 'Return to comfortable overhead movement',
      photos: [], dataAccuracyAcknowledged: true, privacyConsent: true, mediaConsent: false,
    };
    await savePatientIntake(intake, 'submit');
    const [persistedIntake] = await db.select().from(patientIntakes).where(eq(patientIntakes.patientId, patientId)).limit(1);
    expect(persistedIntake?.status).toBe('SUBMITTED');
    expect(persistedIntake?.chiefComplaint).toBe(intake.chiefComplaint);
    intakeId = persistedIntake!.id;

    await grantMyConsent('CLINICAL_SERVICE');
    const [consent] = await db.select().from(consents).where(eq(consents.patientId, patientId)).limit(1);
    expect(consent?.status).toBe('GRANTED');
    expect(consent?.capturedBy).toBe(patientUserId);

    useActor(adminId, 'ADMIN');
    expect(await assignPatientTherapist({ patientId, therapistUserId: therapistId })).toEqual({ ok: true });
    const [assignment] = await db.select().from(patientAssignments).where(eq(patientAssignments.patientId, patientId)).limit(1);
    expect(assignment?.staffUserId).toBe(therapistId);

    useActor(therapistId, 'THERAPIST');
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const today = `${parts.find((part) => part.type === 'year')!.value}-${parts.find((part) => part.type === 'month')!.value}-${parts.find((part) => part.type === 'day')!.value}`;
    const tomorrowDate = new Date(`${today}T12:00:00+07:00`);
    tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
    const tomorrowParts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(tomorrowDate);
    const tomorrow = `${tomorrowParts.find((part) => part.type === 'year')!.value}-${tomorrowParts.find((part) => part.type === 'month')!.value}-${tomorrowParts.find((part) => part.type === 'day')!.value}`;
    await createAppointment({ patientId, therapistId, scheduledDate: tomorrow, startTime: '10:00', durationMinutes: 30, type: 'INITIAL_ASSESSMENT' });
    const [createdAppointment] = await db.select().from(appointments).where(eq(appointments.patientId, patientId)).limit(1);
    expect(createdAppointment?.status).toBe('SCHEDULED');
    appointmentId = createdAppointment!.id;
    await updateAppointment({ appointmentId, patientId, therapistId, scheduledDate: tomorrow, startTime: '11:00', durationMinutes: 30, type: 'INITIAL_ASSESSMENT' });
    const [rescheduled] = await db.select().from(appointments).where(eq(appointments.id, appointmentId)).limit(1);
    expect(rescheduled?.startTime).toBe('11:00');
    await createAppointment({ patientId, therapistId, scheduledDate: today, startTime: '23:59', durationMinutes: 15, type: 'FOLLOW_UP' });
    const appointmentsForPatient = await db.select().from(appointments).where(eq(appointments.patientId, patientId));
    const toComplete = appointmentsForPatient.find((item) => String(item.scheduledDate).slice(0, 10) === today);
    expect(toComplete).toBeTruthy();
    if (!toComplete) throw new Error('Same-day appointment was not persisted.');
    completedAppointmentId = toComplete.id;
    const transitionResult = await completeAppointmentSession({ appointmentId: completedAppointmentId, note: 'Synthetic visit completed.' });
    expect(transitionResult.ok).toBe(true);
    const [completedAppointment] = await db.select().from(appointments).where(eq(appointments.id, completedAppointmentId)).limit(1);
    expect(completedAppointment?.status).toBe('COMPLETED');

    const progress = await saveTherapyProgress({
      patientId, appointmentId: completedAppointmentId, painScore: 3, rangeOfMotionScore: 6, strengthScore: 7, functionScore: 6,
      anamnesis: 'Synthetic assessment history', physicalExamination: 'Anatomy: shoulder flexion and abduction assessed with synthetic values.',
      diagnosis: 'Synthetic functional limitation', treatment: 'Progressive mobility and strengthening', evaluation: 'Initial baseline recorded',
      followUpPlan: 'Reassess next visit', summary: 'Synthetic clinical assessment', patientVisible: 1,
    });
    expect(progress.ok).toBe(true);
    if (!progress.ok) throw new Error(progress.error);
    progressId = progress.id;
    const [persistedProgress] = await db.select().from(therapyProgressRecords).where(eq(therapyProgressRecords.id, progressId)).limit(1);
    expect(persistedProgress?.physicalExamination).toContain('shoulder flexion');
    const updatedProgress = await updateTherapyProgress({
      recordId: progressId, patientId, appointmentId: completedAppointmentId, painScore: 2, rangeOfMotionScore: 7,
      strengthScore: 7, functionScore: 7, physicalExamination: 'Anatomy: shoulder flexion and abduction reassessed with synthetic values.',
      diagnosis: 'Synthetic functional limitation', treatment: 'Progressive mobility and strengthening',
      summary: 'Synthetic clinical assessment updated', patientVisible: 1, status: 'DRAFT',
    });
    expect(updatedProgress.ok).toBe(true);
    const [updatedRecord] = await db.select().from(therapyProgressRecords).where(eq(therapyProgressRecords.id, progressId)).limit(1);
    expect(updatedRecord?.summary).toBe('Synthetic clinical assessment updated');

    const plan = await saveTreatmentPlan({ patientId, goals: 'Improve comfortable overhead reach', interventions: 'Mobility and progressive strengthening', patientVisible: true, status: 'ACTIVE' });
    expect(plan.ok).toBe(true);
    if (!plan.ok) throw new Error(`Treatment plan action failed: ${plan.error}`);
    const [persistedPlan] = await db.select().from(treatmentPlans).where(eq(treatmentPlans.id, plan.id)).limit(1);
    expect(persistedPlan?.status).toBe('ACTIVE');
    const program = await saveHomeProgram({ patientId, patientVisible: true, items: [{ name: 'Wall slide', instruction: 'Slide upward within comfortable range', sets: 2, repetitions: 8 }] });
    expect(program.ok).toBe(true);
    if (!program.ok) throw new Error(`Home program action failed: ${program.error}`);
    const [persistedProgram] = await db.select().from(homePrograms).where(eq(homePrograms.id, program.id)).limit(1);
    expect(persistedProgram?.status).toBe('ACTIVE');
    const [programItem] = await db.select().from(homeProgramItems).where(eq(homeProgramItems.homeProgramId, program.id)).limit(1);
    expect(programItem?.name).toBe('Wall slide');

    const form = new FormData();
    form.set('patientId', patientId);
    form.set('documentType', 'EXAM_RESULT');
    form.set('recordId', progressId);
    form.set('patientVisible', 'on');
    form.set('file', new File([validPdfBytes], 'synthetic-result.pdf', { type: 'application/pdf' }));
    const uploaded = await uploadDocument(form);
    expect(uploaded.ok).toBe(true);
    if (!uploaded.ok) throw new Error(uploaded.error);
    if (!uploaded.documentId) throw new Error('Document upload returned no document identity.');
    documentId = uploaded.documentId;
    const [persistedDocument] = await db.select().from(patientDocuments).where(eq(patientDocuments.id, documentId)).limit(1);
    expect(persistedDocument?.patientVisible).toBe(1);

    useActor(patientUserId, 'USER');
    const downloadable = await getDocumentForDownload(documentId);
    expect(downloadable.id).toBe(documentId);
    const object = await getObjectFrom(disposableStorageConfig(), downloadable.storageKey);
    expect(Buffer.from(await object.arrayBuffer())).toEqual(Buffer.from(validPdfBytes));
    useActor(therapistId, 'THERAPIST');
    expect(await finalizeTherapyProgress(progressId)).toEqual({ ok: true });
    useActor(patientUserId, 'USER');
    const ownProgress = await getScopedTherapyProgress({ page: 1, pageSize: 20 });
    expect(ownProgress.items.some((item) => item.id === progressId)).toBe(true);
    expect((await getOwnTreatmentPlan())?.goals).toBe('Improve comfortable overhead reach');
    expect((await getOwnHomeProgram())?.items.some((item) => item.name === 'Wall slide')).toBe(true);

    const patientNotifications = await db.select().from(notifications).where(eq(notifications.userId, patientUserId));
    expect(patientNotifications.length).toBeGreaterThan(0);
    expect(patientNotifications.some((item) => item.title === 'Sesi terapi selesai')).toBe(true);
    expect(intakeId).toBeTruthy();
  }, 60_000);

  it('enforces role, assignment, patient ownership, unauthenticated, and document object boundaries without unauthorized writes', async () => {
    expect(patientId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(otherPatientId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(documentId).toMatch(/^[0-9a-f-]{36}$/i);
    const db = getDb();
    const input = { patientId, painScore: 1, rangeOfMotionScore: 1, strengthScore: 1, functionScore: 1, summary: 'Unauthorized synthetic write' };
    const before = await db.select().from(therapyProgressRecords).where(eq(therapyProgressRecords.patientId, patientId));

    useActor(therapistId, 'THERAPIST');
    const assignedPositive = await saveTherapyProgress({ ...input, summary: 'Assigned therapist synthetic update' });
    expect(assignedPositive.ok).toBe(true);

    useActor(staffId, 'STAFF');
    const staffResult = await saveTherapyProgress(input);
    expect(staffResult.ok).toBe(false);
    useActor(superAdminId, 'SUPER_ADMIN');
    const superAdminResult = await saveTherapyProgress(input);
    expect(superAdminResult.ok).toBe(false);
    useActor(therapistId, 'THERAPIST');
    const unassignedResult = await saveTherapyProgress({ ...input, patientId: otherPatientId });
    expect(unassignedResult.ok).toBe(false);
    useActor(patientUserId, 'USER');
    await expect(savePatientIntake({} as never, 'submit')).rejects.toThrow();
    useActor(patientUserId, 'USER');
    const ownDocument = await getDocumentForDownload(documentId);
    expect(ownDocument.id).toBe(documentId);
    useActor(otherPatientUserId, 'USER');
    const deniedDocument = await getDocumentForDownload(documentId).then(() => false, () => true);
    expect(deniedDocument).toBe(true);
    const deniedProgress = await getScopedTherapyProgress({ page: 1, pageSize: 50, patientId });
    expect(deniedProgress.items.some((item) => item.id === progressId)).toBe(false);

    actor.unauthenticated = true;
    await expect(startNewPatientIntake()).rejects.toThrow('Unauthenticated');

    const after = await db.select().from(therapyProgressRecords).where(eq(therapyProgressRecords.patientId, patientId));
    expect(after.length).toBe(before.length + 1); // only assigned therapist's positive control wrote.

    useActor(therapistId, 'THERAPIST');
    const storageConfig = disposableStorageConfig();
    const documentRowsBefore = await db.select().from(patientDocuments).where(eq(patientDocuments.patientId, patientId));
    const keysBefore = new Set<string>();
    for await (const object of iterateObjects(storageConfig, `patients/${patientId}/`)) keysBefore.add(object.key);
    const rejectedUploads: Array<{ name: string; type: string; bytes: Uint8Array }> = [
      { name: 'unsupported.txt', type: 'text/plain', bytes: new TextEncoder().encode('plain text') },
      { name: 'mismatch.txt', type: 'application/pdf', bytes: validPdfBytes },
      { name: 'malformed.pdf', type: 'application/pdf', bytes: new TextEncoder().encode('not a document') },
      { name: 'truncated.png', type: 'image/png', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) },
      { name: 'oversized.pdf', type: 'application/pdf', bytes: new Uint8Array(10 * 1024 * 1024 + 1) },
    ];
    for (const item of rejectedUploads) {
      const uploadForm = new FormData();
      uploadForm.set('patientId', patientId);
      uploadForm.set('documentType', 'EXAM_RESULT');
      uploadForm.set('file', new File([toArrayBuffer(item.bytes)], item.name, { type: item.type }));
      expect((await uploadDocument(uploadForm)).ok, item.name).toBe(false);
    }

    useActor(staffId, 'STAFF');
    const forbiddenForm = new FormData();
    forbiddenForm.set('patientId', patientId);
    forbiddenForm.set('documentType', 'EXAM_RESULT');
    forbiddenForm.set('file', new File([validPdfBytes], 'forbidden.pdf', { type: 'application/pdf' }));
    expect((await uploadDocument(forbiddenForm)).ok).toBe(false);

    useActor(therapistId, 'THERAPIST');
    const crossPatientForm = new FormData();
    crossPatientForm.set('patientId', otherPatientId);
    crossPatientForm.set('documentType', 'EXAM_RESULT');
    crossPatientForm.set('file', new File([validPdfBytes], 'cross-patient.pdf', { type: 'application/pdf' }));
    expect((await uploadDocument(crossPatientForm)).ok).toBe(false);

    const documentRowsAfter = await db.select().from(patientDocuments).where(eq(patientDocuments.patientId, patientId));
    expect(documentRowsAfter).toHaveLength(documentRowsBefore.length);
    const keysAfter: string[] = [];
    for await (const object of iterateObjects(storageConfig, `patients/${patientId}/`)) keysAfter.push(object.key);
    expect(new Set(keysAfter)).toEqual(keysBefore);

    // Client-supplied storage paths are ignored; the application still assigns a
    // patient-scoped key derived from the trusted patient ID and a random ID.
    const traversalProbe = new FormData();
    traversalProbe.set('patientId', patientId);
    traversalProbe.set('documentType', 'EXAM_RESULT');
    traversalProbe.set('storageKey', '../../outside.pdf');
    traversalProbe.set('file', new File([validPdfBytes], 'safe.pdf', { type: 'application/pdf' }));
    const traversalResult = await uploadDocument(traversalProbe);
    expect(traversalResult.ok).toBe(true);
    if (!traversalResult.ok || !traversalResult.documentId) throw new Error('Traversal probe upload failed unexpectedly.');
    const [safeDocument] = await db.select().from(patientDocuments).where(eq(patientDocuments.id, traversalResult.documentId)).limit(1);
    expect(safeDocument?.storageKey).toMatch(new RegExp(`^patients/${patientId}/[0-9a-f-]+\\.pdf$`, 'i'));

    useActor(adminId, 'ADMIN');
    expect(await assignPatientTherapist({ patientId, therapistUserId: therapistId })).toEqual({ ok: true });
    expect(patientId).not.toBe(otherPatientId);
  }, 30_000);

  afterAll(async () => {
    try {
      if (!patientId) return;
      const db = getDb();
      const uploadedDocuments = await db.select({ storageKey: patientDocuments.storageKey })
        .from(patientDocuments).where(eq(patientDocuments.patientId, patientId));
      const storageConfig = {
        accountId: process.env.R2_ACCOUNT_ID!, accessKeyId: process.env.R2_ACCESS_KEY_ID!,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!, bucket: process.env.R2_BUCKET_NAME!, endpoint: process.env.R2_ENDPOINT!,
      };
      for (const document of uploadedDocuments) await deleteObjectFrom(storageConfig, document.storageKey);
      await db.transaction(async (tx) => {
        await tx.delete(patientDocuments).where(eq(patientDocuments.patientId, patientId));
        await tx.delete(therapyProgressRecords).where(eq(therapyProgressRecords.patientId, patientId));
        await tx.delete(treatmentPlans).where(eq(treatmentPlans.patientId, patientId));
        const programs = await tx.select({ id: homePrograms.id }).from(homePrograms).where(eq(homePrograms.patientId, patientId));
        for (const program of programs) {
          await tx.delete(homeProgramItems).where(eq(homeProgramItems.homeProgramId, program.id));
        }
        await tx.delete(homePrograms).where(eq(homePrograms.patientId, patientId));
        await tx.delete(appointments).where(eq(appointments.patientId, patientId));
        await tx.delete(patientAssignments).where(eq(patientAssignments.patientId, patientId));
        await tx.delete(consents).where(eq(consents.patientId, patientId));
        await tx.delete(patientIntakes).where(eq(patientIntakes.patientId, patientId));
        await tx.delete(notifications).where(eq(notifications.userId, patientUserId));
        await tx.delete(patients).where(eq(patients.id, patientId));
      });
    } finally {
      await closeDisposablePostgresDatabase();
    }
  });
});
