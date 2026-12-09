import { supabaseAdmin } from '../config/supabase';
import { AppError, NotFoundError, ForbiddenError, ConflictError, ValidationError } from '../middleware/errorHandler';
import { logAudit } from '../utils/auditLogger';
import { createNotification, notifyAdmins } from '../utils/notifications';
import { ensureTeacherAssignedToClass, ensureTeacherAssignedToSubject, getTeacherRecordForUser } from './accessService';
import { calculateSubjectTotal } from '../utils/resultCalculations';
import { getClassBroadsheetStatus, planClassSubmissionRetry, planClassBroadsheetActions, planRevokedClassResubmission, getUnapprovedSubjectIds } from '../utils/classBroadsheetState';
import { getTeacherIdentities } from './classTeacherService';
import { buildApprovalRevocationUpdate, canRevokeBroadsheetApproval } from '../utils/broadsheetRevocation';

async function attachTeacherProfiles<T extends { teacher_id?: string }>(rows: T[]) {
  const identities = await getTeacherIdentities(rows.map((row) => row.teacher_id || ''));
  return rows.map((row) => {
    const identity = row.teacher_id ? identities.get(row.teacher_id) : null;
    return { ...row, teacher: identity ? { ...identity, profile: identity.profile } : null };
  });
}

interface SubmitBroadsheetInput {
  class_id: string;
  subject_id: string;
  session_id: string;
  term_id: string;
}

export async function submitBroadsheet(
  input: SubmitBroadsheetInput,
  teacherId: string,
  teacherUserId: string,
  options: { allowIncomplete?: boolean; classTeacherSubmission?: boolean } = {},
) {
  const teacher = await getTeacherRecordForUser(teacherUserId);
  await ensureTeacherAssignedToSubject(teacher.id, input.subject_id, input.class_id, input.session_id);

  const { data: classSubject, error: classSubjectError } = await supabaseAdmin
    .from('class_subject_assignments')
    .select('id')
    .eq('class_id', input.class_id)
    .eq('subject_id', input.subject_id)
    .eq('session_id', input.session_id)
    .eq('is_active', true)
    .single();

  if (classSubjectError || !classSubject) {
    throw new ForbiddenError('This subject is not assigned to the selected class');
  }

  const { data: enrolledStudents, error: enrollmentError } = await supabaseAdmin
    .from('enrollments')
    .select('student_id')
    .eq('class_id', input.class_id)
    .eq('session_id', input.session_id)
    .is('unenrolled_at', null);

  if (enrollmentError) throw new AppError('Failed to load enrolled students for submission', 500);
  const studentIds = (enrolledStudents || []).map((student) => student.student_id);

  if (studentIds.length === 0) {
    throw new ValidationError('No enrolled students were found for this class and session');
  }

  const { data: scoreRows, error: scoreError } = await supabaseAdmin
    .from('scores')
    .select('student_id, test1, test2, test3, examination')
    .eq('class_id', input.class_id)
    .eq('subject_id', input.subject_id)
    .eq('session_id', input.session_id)
    .eq('term_id', input.term_id)
    .in('student_id', studentIds);
  if (scoreError) throw new AppError('Failed to validate scores before submission', 500);

  const completedStudentIds = new Set((scoreRows || []).filter((row: any) => calculateSubjectTotal(row) !== null).map((row) => row.student_id));
  const missingStudentIds = studentIds.filter((studentId) => !completedStudentIds.has(studentId));

  if (missingStudentIds.length > 0 && !options.allowIncomplete) {
    throw new ValidationError('All four assessment components must be saved for every enrolled student before submission');
  }

  const { data: existing, error: existingError } = await supabaseAdmin
    .from('broadsheet_submissions')
    .select('*')
    .eq('class_id', input.class_id)
    .eq('subject_id', input.subject_id)
    .eq('session_id', input.session_id)
    .eq('term_id', input.term_id)
    .maybeSingle();
  if (existingError) throw new AppError('Failed to check the existing broadsheet submission', 500);

  if (existing) {
    if (existing.approval_revoked_at) {
      throw new ForbiddenError('A Super Admin revoked approval. Only Admin users may correct this broadsheet before it is approved again.');
    }
    if (existing.status === 'approved') {
      throw new ConflictError('This broadsheet has already been approved');
    }

    if (existing.teacher_id !== teacherId && !options.classTeacherSubmission) {
      throw new ForbiddenError('You cannot modify another teacher\'s broadsheet');
    }

    if (existing.status === 'submitted') return existing;

    const { data: updated, error } = await supabaseAdmin
      .from('broadsheet_submissions')
      .update({
        status: 'submitted',
        submitted_at: new Date().toISOString(),
        returned_at: null,
        return_reason: null,
        approved_at: null,
        approved_by: null,
      })
      .eq('id', existing.id)
      .in('status', ['draft', 'returned'])
      .select()
      .maybeSingle();

    if (error || !updated) {
      throw new ConflictError('This broadsheet changed while being submitted. Refresh and try again.');
    }

    if (!options.classTeacherSubmission) {
      await logAudit(teacherUserId, {
        action: 'broadsheet_submitted',
        entity_type: 'broadsheet',
        entity_id: updated.id,
        metadata: { class_id: input.class_id, subject_id: input.subject_id, term_id: input.term_id },
      });
      await notifyAdmins('Broadsheet Submitted', 'A broadsheet has been submitted for review.', 'success', '/broadsheets');
    }

    return updated;
  }

  const { data: created, error } = await supabaseAdmin
    .from('broadsheet_submissions')
    .insert({
      class_id: input.class_id,
      subject_id: input.subject_id,
      session_id: input.session_id,
      term_id: input.term_id,
      teacher_id: teacherId,
      status: 'submitted',
      submitted_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (error || !created) {
    console.error('Broadsheet submission error:', error);
    throw new AppError('Failed to submit broadsheet', 500);
  }

  if (!options.classTeacherSubmission) {
    await logAudit(teacherUserId, {
      action: 'broadsheet_submitted',
      entity_type: 'broadsheet',
      entity_id: created.id,
      metadata: { class_id: input.class_id, subject_id: input.subject_id, term_id: input.term_id },
    });
    await notifyAdmins('Broadsheet Submitted', 'A new broadsheet has been submitted for review.', 'success', '/broadsheets');
  }

  return created;
}

export async function submitClassBroadsheet(input: { class_id: string; session_id: string; term_id: string }, teacherId: string, teacherUserId: string) {
  await ensureTeacherAssignedToClass(teacherId, input.class_id, input.session_id);
  const { data: classTeacher, error: classTeacherError } = await supabaseAdmin.from('teacher_class_assignments')
    .select('id').eq('teacher_id', teacherId).eq('class_id', input.class_id).eq('session_id', input.session_id)
    .eq('is_class_teacher', true).is('unassigned_at', null).maybeSingle();
  if (classTeacherError || !classTeacher) throw new ForbiddenError('Only the assigned Class Teacher can submit the complete class broadsheet');

  const { data: term, error: termError } = await supabaseAdmin.from('terms')
    .select('assessment_stage, session_id').eq('id', input.term_id).eq('session_id', input.session_id).maybeSingle();
  if (termError) throw new AppError('Unable to verify the assessment stage', 500);
  if (!term || term.assessment_stage !== 'examination') throw new ConflictError('The complete class broadsheet can only be submitted during the Exams stage');

  const { data: subjects, error: subjectsError } = await supabaseAdmin.from('class_subject_assignments')
    .select('subject_id, subject:subjects(name)').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('is_active', true);
  if (subjectsError) throw new AppError('Unable to load active class subjects', 500);
  if (!subjects?.length) throw new ValidationError('No active subjects are assigned to this class');
  const subjectIds = subjects.map((assignment: any) => assignment.subject_id);
  const { data: existing, error: existingError } = await supabaseAdmin.from('broadsheet_submissions')
    .select('id, subject_id, status, teacher_id, submitted_at, approved_at, returned_at')
    .eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id).in('subject_id', subjectIds);
  if (existingError) throw new AppError('Unable to inspect existing class broadsheet submissions', 500);

  const retryPlan = planClassSubmissionRetry(subjectIds, existing || []);
  const subjectName = (subjectId: string) => (subjects as any[]).find((subject) => subject.subject_id === subjectId)?.subject?.name || subjectId;
  const newlySubmitted: string[] = [];
  const failed: Array<{ subject_id: string; subject_name: string; reason: string }> = retryPlan.requiringCorrection.map((item) => ({ ...item, subject_name: subjectName(item.subject_id) }));
  for (const subjectId of retryPlan.newlySubmittable) {
    try {
      await submitBroadsheet({ ...input, subject_id: subjectId }, teacherId, teacherUserId, { allowIncomplete: true, classTeacherSubmission: true });
      newlySubmitted.push(subjectId);
    } catch (error) {
      failed.push({ subject_id: subjectId, subject_name: subjectName(subjectId), reason: error instanceof Error ? error.message : 'Submission failed' });
    }
  }

  const { data: finalSubmissions, error: finalSubmissionsError } = await supabaseAdmin.from('broadsheet_submissions')
    .select('id, subject_id, status, teacher_id, submitted_at, approved_at, returned_at')
    .eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id).in('subject_id', subjectIds);
  if (finalSubmissionsError) throw new AppError('Unable to confirm the final class submission state', 500);
  const currentStatus = new Map((finalSubmissions || []).map((submission: any) => [submission.subject_id, submission.status]));
  const fullySubmitted = subjectIds.every((subjectId) => ['submitted', 'approved'].includes(currentStatus.get(subjectId) as string));
  const classStatus = getClassBroadsheetStatus(subjectIds, finalSubmissions || []);
  const result = {
    newly_submitted: newlySubmitted.map((subject_id) => ({ subject_id, subject_name: subjectName(subject_id) })),
    already_submitted: retryPlan.alreadySubmitted.map((subject_id) => ({ subject_id, subject_name: subjectName(subject_id) })),
    already_approved: retryPlan.alreadyApproved.map((subject_id) => ({ subject_id, subject_name: subjectName(subject_id) })),
    requiring_correction: failed,
    failed,
    fully_submitted: fullySubmitted,
    class_status: classStatus,
  };
  const auditLogged = await logAudit(teacherUserId, {
    action: 'class_broadsheet_submitted',
    entity_type: 'class_broadsheet',
    entity_id: input.class_id,
    old_value: { submissions: (existing || []).map((submission: any) => ({ id: submission.id, subject_id: submission.subject_id, status: submission.status, teacher_id: submission.teacher_id, submitted_at: submission.submitted_at, approved_at: submission.approved_at })) },
    new_value: { newly_submitted_subject_ids: newlySubmitted, already_submitted_subject_ids: retryPlan.alreadySubmitted, already_approved_subject_ids: retryPlan.alreadyApproved },
    metadata: { session_id: input.session_id, term_id: input.term_id, ...result, outcome: fullySubmitted ? 'submitted' : 'partial' },
  });
  let notificationError = false;
  try {
    await notifyAdmins(
      fullySubmitted ? 'Complete Class Broadsheet Submitted' : 'Class Broadsheet Needs Attention',
      fullySubmitted
        ? `The Class Teacher submitted the class broadsheet. ${newlySubmitted.length} new subject sheet(s); ${retryPlan.alreadySubmitted.length} were already submitted; ${retryPlan.alreadyApproved.length} already approved.`
        : `The class broadsheet is not fully submitted. ${failed.length} subject(s) need attention.`,
      fullySubmitted ? 'success' : 'warning',
      '/broadsheets',
    );
  } catch (error) {
    notificationError = true;
    console.error('Class broadsheet submission notification failed:', error);
  }
  return { class_id: input.class_id, session_id: input.session_id, term_id: input.term_id, ...result, audit_logged: auditLogged, notification_error: notificationError };
}

export async function returnBroadsheet(
  broadsheetId: string,
  returnReason: string,
  returnedBy: string,
  sendNotification = true,
) {
  const { data: existing, error: existingError } = await supabaseAdmin
    .from('broadsheet_submissions')
    .select('*')
    .eq('id', broadsheetId)
    .maybeSingle();

  if (existingError) throw new AppError('Failed to load broadsheet before return', 500);
  if (!existing) {
    throw new NotFoundError('Broadsheet not found');
  }

  if (existing.status !== 'submitted') {
    throw new ConflictError('Only submitted, unapproved broadsheets can be returned');
  }

  const { data: updated, error } = await supabaseAdmin
    .from('broadsheet_submissions')
    .update({
      status: 'returned',
      returned_at: new Date().toISOString(),
      return_reason: returnReason,
    })
    .eq('id', broadsheetId)
    .eq('status', 'submitted')
    .select()
    .maybeSingle();

  if (error || !updated) {
    if (error) throw new AppError('Failed to save broadsheet return status', 500);
    throw new ConflictError('This broadsheet changed before it could be returned. Refresh and retry.');
  }

  const auditLogged = await logAudit(returnedBy, {
    action: 'broadsheet_returned',
    entity_type: 'broadsheet',
    entity_id: broadsheetId,
    old_value: { status: existing.status },
    new_value: { status: updated.status, return_reason: returnReason },
    metadata: { reason: returnReason },
  });

  if (sendNotification) {
    const { data: teacher } = await supabaseAdmin
      .from('teachers')
      .select('user_id')
      .eq('id', existing.teacher_id)
      .single();
    if (teacher) {
      await createNotification({
        user_id: teacher.user_id,
        title: 'Broadsheet Returned',
        message: `Your broadsheet was returned with feedback: ${returnReason}`,
        notification_type: 'warning',
        link: '/broadsheets',
      });
    }
  }

  return { ...updated, audit_logged: auditLogged };
}

export async function approveBroadsheet(
  broadsheetId: string,
  approvedBy: string,
  sendNotification = true,
) {
  const { data: existing, error: existingError } = await supabaseAdmin
    .from('broadsheet_submissions')
    .select('*')
    .eq('id', broadsheetId)
    .maybeSingle();

  if (existingError) throw new AppError('Failed to load broadsheet before approval', 500);
  if (!existing) {
    throw new NotFoundError('Broadsheet not found');
  }

  if (existing.status !== 'submitted') {
    throw new ConflictError('Only submitted broadsheets can be approved');
  }

  const { data: enrollments, error: enrollmentError } = await supabaseAdmin.from('enrollments').select('student_id')
    .eq('class_id', existing.class_id).eq('session_id', existing.session_id).is('unenrolled_at', null);
  if (enrollmentError) throw new AppError('Failed to load students for broadsheet approval', 500);
  const studentIds = (enrollments || []).map((row: any) => row.student_id);
  if (studentIds.length === 0) throw new ValidationError('Cannot approve a broadsheet with no enrolled students');
  const { data: scores, error: scoreError } = await supabaseAdmin.from('scores').select('student_id, test1, test2, test3, examination')
    .eq('class_id', existing.class_id).eq('subject_id', existing.subject_id).eq('session_id', existing.session_id)
    .eq('term_id', existing.term_id).in('student_id', studentIds);
  if (scoreError) throw new AppError('Failed to validate scores for broadsheet approval', 500);
  const scoresByStudent = new Map((scores || []).map((score: any) => [score.student_id, score]));
  const incompleteCount = studentIds.filter((studentId: string) => calculateSubjectTotal(scoresByStudent.get(studentId)) === null).length;
  if (incompleteCount > 0) throw new ValidationError(`${incompleteCount} enrolled student(s) have missing or invalid score components`);

  const { data: updated, error } = await supabaseAdmin
    .from('broadsheet_submissions')
    .update({
      status: 'approved',
      approved_at: new Date().toISOString(),
      approved_by: approvedBy,
      approval_revoked_at: null,
      approval_revoked_by: null,
      approval_revocation_reason: null,
    })
    .eq('id', broadsheetId)
    .eq('status', 'submitted')
    .select()
    .maybeSingle();

  if (error || !updated) {
    if (error) throw new AppError('Failed to save broadsheet approval status', 500);
    throw new ConflictError('This broadsheet changed before it could be approved. Refresh and retry.');
  }

  const auditLogged = await logAudit(approvedBy, {
    action: 'broadsheet_approved',
    entity_type: 'broadsheet',
    entity_id: broadsheetId,
    old_value: { status: existing.status },
    new_value: { status: updated.status, approved_by: approvedBy },
  });

  if (sendNotification) {
    const { data: teacher } = await supabaseAdmin
      .from('teachers')
      .select('user_id')
      .eq('id', existing.teacher_id)
      .single();
    if (teacher) {
      await createNotification({
        user_id: teacher.user_id,
        title: 'Broadsheet Approved',
        message: 'Your broadsheet has been approved.',
        notification_type: 'success',
        link: '/broadsheets',
      });
    }
  }

  return { ...updated, audit_logged: auditLogged };
}

async function loadClassSubmissionContext(input: { class_id: string; session_id: string; term_id: string }, includeScoreData = true) {
  const { data: term, error: termError } = await supabaseAdmin.from('terms').select('id, session_id')
    .eq('id', input.term_id).eq('session_id', input.session_id).maybeSingle();
  if (termError) throw new AppError('Failed to verify the class submission term', 500);
  if (!term) throw new ValidationError('The selected term does not belong to this academic session');
  const { data: assigned, error: assignedError } = await supabaseAdmin.from('class_subject_assignments').select('subject_id, subject:subjects(name)')
    .eq('class_id', input.class_id).eq('session_id', input.session_id).eq('is_active', true);
  if (assignedError) throw new AppError('Failed to load class subjects for approval', 500);
  if (!assigned?.length) throw new ValidationError('No active subjects are assigned to this class');
  const { data: sheets, error } = await supabaseAdmin.from('broadsheet_submissions').select('id, subject_id, status, teacher_id, submitted_at, approved_at, returned_at, approval_revoked_at')
    .eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id);
  if (error) throw new AppError('Failed to load the complete class submission', 500);
  const subjectIds = assigned.map((item: any) => item.subject_id);
  let studentIds: string[] = [];
  let scores: any[] = [];
  if (includeScoreData) {
    const { data: enrollments, error: enrollmentError } = await supabaseAdmin.from('enrollments').select('student_id')
      .eq('class_id', input.class_id).eq('session_id', input.session_id).is('unenrolled_at', null);
    if (enrollmentError) throw new AppError('Failed to load enrolled students for class review', 500);
    studentIds = (enrollments || []).map((enrollment: any) => enrollment.student_id);
    const { data: scoreRows, error: scoreError } = studentIds.length
      ? await supabaseAdmin.from('scores').select('student_id, subject_id, test1, test2, test3, examination')
        .eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id)
        .in('student_id', studentIds).in('subject_id', subjectIds)
      : { data: [], error: null };
    if (scoreError) throw new AppError('Failed to load class scores for approval checks', 500);
    scores = scoreRows || [];
  }
  return { assigned, subjectIds, sheets: sheets || [], studentIds, scores };
}

async function notifyClassSubmissionTeachers(sheets: Array<{ teacher_id?: string }>, title: string, message: string, notificationType: 'success' | 'warning') {
  const teacherIds = [...new Set(sheets.map((sheet) => sheet.teacher_id).filter((id): id is string => Boolean(id)))];
  if (teacherIds.length === 0) return [] as string[];
  const { data: teachers, error } = await supabaseAdmin.from('teachers').select('user_id').in('id', teacherIds);
  if (error) return ['Unable to load notification recipients'];
  const results = await Promise.allSettled((teachers || []).map((teacher: any) => createNotification({
    user_id: teacher.user_id,
    title,
    message,
    notification_type: notificationType,
    link: '/broadsheets',
  })));
  return results.flatMap((result) => result.status === 'rejected' ? ['A teacher notification could not be delivered'] : []);
}

export async function approveClassBroadsheet(input: { class_id: string; session_id: string; term_id: string }, approvedBy: string) {
  const { assigned, subjectIds, sheets, studentIds, scores } = await loadClassSubmissionContext(input);
  const subjects = (assigned as any[]).map((item) => ({ subject_id: item.subject_id, subject_name: item.subject?.name || item.subject_id }));
  const plan = planClassBroadsheetActions(subjects, sheets, studentIds, scores);
  const approved: Array<{ subject_id: string; submission_id: string }> = [];
  const failed: Array<{ subject_id: string; subject_name: string; reason: string }> = [];
  const auditFailures: string[] = [];
  for (const candidate of plan.approvalCandidates) {
    try {
      const updated = await approveBroadsheet(candidate.submission_id, approvedBy, false);
      approved.push({ subject_id: candidate.subject_id, submission_id: candidate.submission_id });
      if (!updated.audit_logged) auditFailures.push(candidate.subject_id);
    } catch (error) {
      failed.push({ subject_id: candidate.subject_id, subject_name: candidate.subject_name, reason: error instanceof Error ? error.message : 'Approval failed' });
    }
  }
  const resultingStatuses = new Map(sheets.map((sheet: any) => [sheet.subject_id, sheet.status]));
  approved.forEach((item) => resultingStatuses.set(item.subject_id, 'approved'));
  const classStatus = getClassBroadsheetStatus(subjectIds, subjectIds.map((subject_id) => ({ subject_id, status: resultingStatuses.get(subject_id) || 'missing' })));
  const auditLogged = await logAudit(approvedBy, {
    action: 'class_broadsheet_approved',
    entity_type: 'class_broadsheet',
    entity_id: input.class_id,
    old_value: { submissions: sheets.map((sheet: any) => ({ id: sheet.id, subject_id: sheet.subject_id, status: sheet.status, teacher_id: sheet.teacher_id, submitted_at: sheet.submitted_at })) },
    new_value: { approved_subject_ids: approved.map((item) => item.subject_id), class_status: classStatus },
    metadata: { session_id: input.session_id, term_id: input.term_id, approved_subjects: approved, already_approved: plan.alreadyApproved, excluded: plan.approvalExcluded, failed, audit_failed_subject_ids: auditFailures, outcome: failed.length ? 'partial' : 'processed' },
  });
  const notificationSheets = approved.map((item) => sheets.find((sheet: any) => sheet.id === item.submission_id)).filter(Boolean) as Array<{ teacher_id?: string }>;
  const notificationErrors = await notifyClassSubmissionTeachers(notificationSheets, 'Complete Class Broadsheet Approved', 'Your submitted subject sheet in the complete class broadsheet has been approved.', 'success');
  return { class_id: input.class_id, session_id: input.session_id, term_id: input.term_id, class_status: classStatus, approved_subjects: approved, already_approved: plan.alreadyApproved, excluded: plan.approvalExcluded, failed, audit_failed_subject_ids: auditFailures, audit_logged: auditLogged, notification_errors: notificationErrors };
}

export async function revokeClassBroadsheetApproval(
  input: { class_id: string; session_id: string; term_id: string },
  reason: string,
  revokedBy: string,
  actorRole: string,
) {
  if (!canRevokeBroadsheetApproval(actorRole, 'approved')) {
    throw new ForbiddenError('Only a Super Admin can revoke broadsheet approval');
  }
  const { data: term, error: termError } = await supabaseAdmin.from('terms').select('id, session_id')
    .eq('id', input.term_id).eq('session_id', input.session_id).maybeSingle();
  if (termError) throw new AppError('Failed to verify the class broadsheet term', 500);
  if (!term) throw new ValidationError('The selected term does not belong to this academic session');

  const { data: assignments, error: assignmentError } = await supabaseAdmin.from('class_subject_assignments')
    .select('subject_id').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('is_active', true);
  if (assignmentError) throw new AppError('Failed to load active class subjects for approval revocation', 500);
  const subjectIds = [...new Set((assignments || []).map((item: any) => item.subject_id))];
  if (!subjectIds.length) throw new ValidationError('No active subjects are assigned to this class');

  const { data: approvedSheets, error: sheetError } = await supabaseAdmin.from('broadsheet_submissions')
    .select('*').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id)
    .in('subject_id', subjectIds).eq('status', 'approved');
  if (sheetError) throw new AppError('Failed to load approved class broadsheets', 500);
  if (!approvedSheets?.length) throw new ConflictError('There are no approved class broadsheets to revoke');

  const revokedAt = new Date().toISOString();
  const revoked: any[] = [];
  const failed: Array<{ submission_id: string; subject_id: string; reason: string }> = [];
  for (const sheet of approvedSheets) {
    if (!canRevokeBroadsheetApproval(actorRole, sheet.status)) continue;
    const { data: updated, error } = await supabaseAdmin.from('broadsheet_submissions')
      .update(buildApprovalRevocationUpdate(revokedBy, reason, revokedAt))
      .eq('id', sheet.id).eq('status', 'approved').select().maybeSingle();
    if (error) {
      failed.push({ submission_id: sheet.id, subject_id: sheet.subject_id, reason: 'Unable to revoke approval due to a database error' });
    } else if (!updated) {
      failed.push({ submission_id: sheet.id, subject_id: sheet.subject_id, reason: 'The broadsheet changed concurrently; refresh and retry' });
    } else {
      revoked.push({ submission_id: sheet.id, subject_id: sheet.subject_id, teacher_id: sheet.teacher_id });
    }
  }

  const auditLogged = await logAudit(revokedBy, {
    action: 'class_broadsheet_approval_revoked',
    entity_type: 'class_broadsheet',
    entity_id: input.class_id,
    old_value: { submissions: approvedSheets.map((sheet: any) => ({ id: sheet.id, subject_id: sheet.subject_id, status: sheet.status, approved_at: sheet.approved_at, approved_by: sheet.approved_by })) },
    new_value: { revoked_submission_ids: revoked.map((sheet) => sheet.submission_id), status: 'submitted' },
    metadata: { session_id: input.session_id, term_id: input.term_id, revoked_at: revokedAt, reason, failed, outcome: failed.length ? 'partial' : 'revoked' },
  });
  const notificationErrors = await notifyClassSubmissionTeachers(revoked, 'Class Broadsheet Approval Revoked', `A Super Admin revoked class broadsheet approval. Reason: ${reason}`, 'warning');
  return {
    class_id: input.class_id,
    session_id: input.session_id,
    term_id: input.term_id,
    revoked_at: revokedAt,
    revoked,
    already_not_approved: [],
    failed,
    audit_logged: auditLogged,
    notification_errors: notificationErrors,
  };
}

export async function resubmitRevokedClassBroadsheet(
  input: { class_id: string; session_id: string; term_id: string },
  submittedBy: string,
) {
  const { assigned, subjectIds, sheets, studentIds, scores } = await loadClassSubmissionContext(input);
  if (!sheets.some((sheet: any) => Boolean(sheet.approval_revoked_at))) {
    throw new ConflictError('This class broadsheet has not had its approval revoked');
  }

  const subjects = (assigned as any[]).map((item) => ({
    subject_id: item.subject_id,
    subject_name: item.subject?.name || item.subject_id,
  }));
  const plan = planRevokedClassResubmission(subjects, sheets, studentIds, scores);
  const newlySubmitted: Array<{ subject_id: string; subject_name: string; submission_id: string }> = [];
  const failed: Array<{ subject_id: string; subject_name: string; reason: string }> = [];

  for (const candidate of plan.candidates) {
    const { data: updated, error } = await supabaseAdmin.from('broadsheet_submissions')
      .update({
        status: 'submitted',
        submitted_at: new Date().toISOString(),
        returned_at: null,
        return_reason: null,
        approved_at: null,
        approved_by: null,
      })
      .eq('id', candidate.submission_id)
      .eq('status', 'returned')
      .not('approval_revoked_at', 'is', null)
      .select('id')
      .maybeSingle();

    if (error || !updated) {
      failed.push({
        subject_id: candidate.subject_id,
        subject_name: candidate.subject_name,
        reason: error ? 'Unable to resubmit this subject due to a database error' : 'The subject changed concurrently; refresh and retry',
      });
      continue;
    }
    newlySubmitted.push({ ...candidate, submission_id: updated.id });
  }

  const finalStatuses = new Map(sheets.map((sheet: any) => [sheet.subject_id, sheet.status]));
  newlySubmitted.forEach((item) => finalStatuses.set(item.subject_id, 'submitted'));
  const classStatus = getClassBroadsheetStatus(subjectIds, subjectIds.map((subject_id) => ({
    subject_id,
    status: finalStatuses.get(subject_id) || 'missing',
  })));
  const auditLogged = await logAudit(submittedBy, {
    action: 'revoked_class_broadsheet_resubmitted',
    entity_type: 'class_broadsheet',
    entity_id: input.class_id,
    old_value: { submissions: sheets.map((sheet: any) => ({ id: sheet.id, subject_id: sheet.subject_id, status: sheet.status, submitted_at: sheet.submitted_at })) },
    new_value: { submitted_subject_ids: newlySubmitted.map((item) => item.subject_id), class_status: classStatus },
    metadata: {
      session_id: input.session_id,
      term_id: input.term_id,
      submitted: newlySubmitted,
      already_submitted: plan.alreadySubmitted,
      already_approved: plan.alreadyApproved,
      excluded: plan.excluded,
      failed,
      outcome: failed.length ? 'partial' : 'resubmitted',
    },
  });
  await notifyAdmins(
    'Corrected Class Broadsheet Resubmitted',
    `An Admin resubmitted ${newlySubmitted.length} corrected subject sheet(s) for class-wide review.`,
    failed.length ? 'warning' : 'success',
    '/broadsheets',
  );

  return {
    class_id: input.class_id,
    session_id: input.session_id,
    term_id: input.term_id,
    class_status: classStatus,
    newly_submitted: newlySubmitted,
    already_submitted: plan.alreadySubmitted,
    already_approved: plan.alreadyApproved,
    excluded: plan.excluded,
    failed,
    audit_logged: auditLogged,
  };
}

export async function returnClassBroadsheet(input: { class_id: string; session_id: string; term_id: string }, returnReason: string, returnedBy: string) {
  const { assigned, subjectIds, sheets, studentIds, scores } = await loadClassSubmissionContext(input, false);
  const subjects = (assigned as any[]).map((item) => ({ subject_id: item.subject_id, subject_name: item.subject?.name || item.subject_id }));
  const plan = planClassBroadsheetActions(subjects, sheets, studentIds, scores);
  const returned: Array<{ subject_id: string; submission_id: string }> = [];
  const failed: Array<{ subject_id: string; subject_name: string; reason: string }> = [];
  const auditFailures: string[] = [];
  for (const candidate of plan.returnCandidates) {
    const submission = sheets.find((sheet: any) => sheet.id === candidate.submission_id);
    if (submission?.approval_revoked_at) {
      failed.push({ subject_id: candidate.subject_id, subject_name: candidate.subject_name, reason: 'Approval-revoked broadsheets require Admin correction and cannot be returned to teachers' });
      continue;
    }
    try {
      const updated = await returnBroadsheet(candidate.submission_id, returnReason, returnedBy, false);
      returned.push({ subject_id: candidate.subject_id, submission_id: candidate.submission_id });
      if (!updated.audit_logged) auditFailures.push(candidate.subject_id);
    } catch (error) {
      failed.push({ subject_id: candidate.subject_id, subject_name: candidate.subject_name, reason: error instanceof Error ? error.message : 'Return failed' });
    }
  }
  const resultingStatuses = new Map(sheets.map((sheet: any) => [sheet.subject_id, sheet.status]));
  returned.forEach((item) => resultingStatuses.set(item.subject_id, 'returned'));
  const classStatus = getClassBroadsheetStatus(subjectIds, subjectIds.map((subject_id) => ({ subject_id, status: resultingStatuses.get(subject_id) || 'missing' })));
  const auditLogged = await logAudit(returnedBy, {
    action: 'class_broadsheet_returned',
    entity_type: 'class_broadsheet',
    entity_id: input.class_id,
    old_value: { submissions: sheets.map((sheet: any) => ({ id: sheet.id, subject_id: sheet.subject_id, status: sheet.status, teacher_id: sheet.teacher_id, submitted_at: sheet.submitted_at })) },
    new_value: { returned_subject_ids: returned.map((item) => item.subject_id), class_status: classStatus },
    metadata: { session_id: input.session_id, term_id: input.term_id, returned_subjects: returned, already_approved: plan.alreadyApproved, excluded: plan.returnExcluded, failed, reason: returnReason, audit_failed_subject_ids: auditFailures, outcome: failed.length ? 'partial' : 'processed' },
  });
  const notificationSheets = returned.map((item) => sheets.find((sheet: any) => sheet.id === item.submission_id)).filter(Boolean) as Array<{ teacher_id?: string }>;
  const notificationErrors = await notifyClassSubmissionTeachers(notificationSheets, 'Complete Class Broadsheet Returned', `Your submitted subject sheet in the complete class broadsheet was returned: ${returnReason}`, 'warning');
  return { class_id: input.class_id, session_id: input.session_id, term_id: input.term_id, class_status: classStatus, returned_subjects: returned, already_approved: plan.alreadyApproved, excluded: plan.returnExcluded, failed, audit_failed_subject_ids: auditFailures, audit_logged: auditLogged, notification_errors: notificationErrors };
}

export async function getBroadsheets(filters?: {
  class_id?: string;
  subject_id?: string;
  session_id?: string;
  term_id?: string;
  teacher_id?: string;
  status?: string;
}) {
  let query = supabaseAdmin
    .from('broadsheet_submissions')
    .select(`
      *,
      class:classes(name),
      subject:subjects(name, code),
      session:academic_sessions(name),
      term:terms(name)
    `);

  if (filters?.class_id) query = query.eq('class_id', filters.class_id);
  if (filters?.subject_id) query = query.eq('subject_id', filters.subject_id);
  if (filters?.session_id) query = query.eq('session_id', filters.session_id);
  if (filters?.term_id) query = query.eq('term_id', filters.term_id);
  if (filters?.teacher_id) query = query.eq('teacher_id', filters.teacher_id);
  if (filters?.status) query = query.eq('status', filters.status);

  const { data, error } = await query.order('created_at', { ascending: false });

  if (error) {
    throw new AppError('Failed to fetch broadsheets', 500);
  }

  return attachTeacherProfiles(data || []);
}

export async function getClassBroadsheetReviews() {
  const submissions = await getBroadsheets();
  const groups = new Map<string, any>();
  for (const submission of submissions as any[]) {
    const key = `${submission.class_id}:${submission.session_id}:${submission.term_id}`;
    const group = groups.get(key) || {
      id: key,
      class_id: submission.class_id,
      session_id: submission.session_id,
      term_id: submission.term_id,
      class_name: submission.class?.name || '—',
      session_name: submission.session?.name || '—',
      term_name: submission.term?.name || '—',
      sheets: [],
      representative: submission,
    };
    group.sheets.push(submission);
    groups.set(key, group);
  }

  const { data: currentTerms, error: currentTermsError } = await supabaseAdmin.from('terms')
    .select('id, name, session_id, academic_sessions(name)')
    .eq('is_current', true).eq('assessment_stage', 'examination');
  if (currentTermsError) throw new AppError('Failed to load the current exam term for class review', 500);
  for (const term of currentTerms || []) {
    const { data: activeClasses, error: activeClassError } = await supabaseAdmin.from('class_subject_assignments')
      .select('class_id, class:classes(name)')
      .eq('session_id', term.session_id).eq('is_active', true);
    if (activeClassError) throw new AppError('Failed to load active classes for class broadsheet review', 500);
    const academicSession = Array.isArray(term.academic_sessions) ? term.academic_sessions[0] : term.academic_sessions;
    for (const assignment of activeClasses || []) {
      const key = `${assignment.class_id}:${term.session_id}:${term.id}`;
      if (groups.has(key)) continue;
      const classData = Array.isArray(assignment.class) ? assignment.class[0] : assignment.class;
      const name = classData?.name || '—';
      groups.set(key, {
        id: key,
        class_id: assignment.class_id,
        session_id: term.session_id,
        term_id: term.id,
        class_name: name,
        session_name: academicSession?.name || '—',
        term_name: term.name || '—',
        sheets: [],
        representative: {
          id: `preview:${key}`,
          class_id: assignment.class_id,
          session_id: term.session_id,
          term_id: term.id,
          class: { name },
          session: { name: academicSession?.name || '—' },
          term: { name: term.name || '—' },
          status: 'draft',
        },
      });
    }
  }
  if (groups.size === 0) return [];

  const contexts = [...groups.values()];
  const classIds = [...new Set(contexts.map((group) => group.class_id))];
  const sessionIds = [...new Set(contexts.map((group) => group.session_id))];
  const { data: assignments, error: assignmentError } = await supabaseAdmin.from('class_subject_assignments')
    .select('class_id, session_id, subject_id, subject:subjects(name, code)')
    .eq('is_active', true).in('class_id', classIds).in('session_id', sessionIds);
  if (assignmentError) throw new AppError('Failed to load active subjects for class broadsheet review', 500);

  const reviews = await Promise.all(contexts.map(async (group) => {
    const activeAssignments = (assignments || []).filter((item: any) => item.class_id === group.class_id && item.session_id === group.session_id);
    const subjectIds = [...new Set(activeAssignments.map((item: any) => item.subject_id))];
    const actualBySubject = new Map<string, any>(group.sheets.map((sheet: any) => [sheet.subject_id, sheet]));
    const { data: enrollments, error: enrollmentError } = await supabaseAdmin.from('enrollments').select('student_id')
      .eq('class_id', group.class_id).eq('session_id', group.session_id).is('unenrolled_at', null);
    if (enrollmentError) throw new AppError('Failed to load students for class broadsheet review', 500);
    const studentIds = (enrollments || []).map((item: any) => item.student_id);
    const { data: scores, error: scoreError } = studentIds.length && subjectIds.length
      ? await supabaseAdmin.from('scores').select('student_id, subject_id, test1, test2, test3, examination')
        .eq('class_id', group.class_id).eq('session_id', group.session_id).eq('term_id', group.term_id)
        .in('student_id', studentIds).in('subject_id', subjectIds)
      : { data: [], error: null };
    if (scoreError) throw new AppError('Failed to load scores for class broadsheet review', 500);
    const subjectDefinitions = activeAssignments.map((item: any) => ({
      subject_id: item.subject_id,
      subject_name: item.subject?.name || item.subject_id,
    }));
    const plan = planClassBroadsheetActions(subjectDefinitions, group.sheets, studentIds, scores || []);
    const resubmissionPlan = planRevokedClassResubmission(subjectDefinitions, group.sheets, studentIds, scores || []);
    const approvalReasons = new Map(plan.approvalExcluded.map((item) => [item.subject_id, item.reason]));
    const approvalCandidateIds = new Set(plan.approvalCandidates.map((item) => item.subject_id));
    const returnCandidateIds = new Set(plan.returnCandidates.map((item) => item.subject_id));
    const subjects = subjectDefinitions.map((subject: any) => {
      const submission = actualBySubject.get(subject.subject_id) || null;
      return {
        ...subject,
        status: submission?.status || 'missing',
        submission,
        can_approve: approvalCandidateIds.has(subject.subject_id),
        can_return: returnCandidateIds.has(subject.subject_id) && !submission?.approval_revoked_at,
        approval_exclusion_reason: approvalReasons.get(subject.subject_id) || null,
      };
    });
    const activeSubjectIds = subjectDefinitions.map((subject: any) => subject.subject_id);
    return {
      ...group,
      subjects,
      status: getClassBroadsheetStatus(activeSubjectIds, group.sheets),
      can_approve: subjects.some((subject: any) => subject.can_approve),
      can_reapprove_revoked: subjects.some((subject: any) => Boolean(subject.submission?.approval_revoked_at)),
      can_return: subjects.some((subject: any) => subject.can_return),
      can_revoke_approval: subjects.some((subject: any) => subject.status === 'approved'),
      can_resubmit_revoked: resubmissionPlan.candidates.length > 0,
      resubmittable_count: resubmissionPlan.candidates.length,
      resubmission_excluded: resubmissionPlan.excluded,
      eligible_approval_count: plan.approvalCandidates.length,
      eligible_return_count: plan.returnCandidates.length,
      already_approved_count: plan.alreadyApproved.length,
    };
  }));
  return reviews;
}

export async function getBroadsheetById(broadsheetId: string, teacherId?: string) {
  let query = supabaseAdmin
    .from('broadsheet_submissions')
    .select(`
      *,
      class:classes(*),
      subject:subjects(*),
      session:academic_sessions(*),
      term:terms(*)
    `)
    .eq('id', broadsheetId);

  if (teacherId) {
    query = query.eq('teacher_id', teacherId);
  }

  const { data: broadsheet, error } = await query.single();

  if (error || !broadsheet) {
    throw new NotFoundError('Broadsheet not found');
  }

  return (await attachTeacherProfiles([broadsheet]))[0];
}

export async function getPrintableBroadsheet(broadsheetId: string, teacherId?: string) {
  const broadsheet = await getBroadsheetById(broadsheetId, teacherId);
  return getPrintableBroadsheetData(broadsheet, teacherId);
}

export async function getBroadsheetPreview(input: SubmitBroadsheetInput, teacherId?: string) {
  if (teacherId) await ensureTeacherAssignedToSubject(teacherId, input.subject_id, input.class_id, input.session_id);

  const [{ data: classData }, { data: subject }, { data: session }, { data: term }, { data: classSubject }, { data: submission }] = await Promise.all([
    supabaseAdmin.from('classes').select('id, name').eq('id', input.class_id).single(),
    supabaseAdmin.from('subjects').select('id, name, code').eq('id', input.subject_id).single(),
    supabaseAdmin.from('academic_sessions').select('id, name').eq('id', input.session_id).single(),
    supabaseAdmin.from('terms').select('id, name, session_id, assessment_stage').eq('id', input.term_id).single(),
    supabaseAdmin.from('class_subject_assignments').select('id').eq('class_id', input.class_id).eq('subject_id', input.subject_id).eq('session_id', input.session_id).eq('is_active', true).maybeSingle(),
    supabaseAdmin.from('broadsheet_submissions').select('*').eq('class_id', input.class_id).eq('subject_id', input.subject_id).eq('session_id', input.session_id).eq('term_id', input.term_id).maybeSingle(),
  ]);

  if (!classData || !subject || !session || !term || !classSubject || term.session_id !== input.session_id) {
    throw new NotFoundError('Broadsheet context not found');
  }

  return getPrintableBroadsheetData({
    ...input,
    id: submission?.id || '',
    status: submission?.status || 'draft',
    class: classData,
    subject,
    session,
    term,
  }, teacherId);
}

export async function getFullPrintableBroadsheet(
  input: { class_id: string; session_id: string; term_id: string },
  teacherId?: string
) {
  const [{ data: classData }, { data: session }, { data: term }, { data: classSubjects }, { data: enrollments, error: enrollmentError }, { data: schoolSettings }] = await Promise.all([
    supabaseAdmin.from('classes').select('id, name').eq('id', input.class_id).single(),
    supabaseAdmin.from('academic_sessions').select('id, name').eq('id', input.session_id).single(),
    supabaseAdmin.from('terms').select('id, name, session_id, assessment_stage').eq('id', input.term_id).single(),
    supabaseAdmin.from('class_subject_assignments').select('subject_id, subject:subjects(id, name, code)').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('is_active', true),
    supabaseAdmin.from('enrollments').select('student:students(id, admission_number, first_name, middle_name, last_name)').eq('class_id', input.class_id).eq('session_id', input.session_id).is('unenrolled_at', null),
    supabaseAdmin.from('school_settings').select('setting_key, setting_value'),
  ]);

  if (!classData || !session || !term || term.session_id !== input.session_id) {
    throw new NotFoundError('Broadsheet context not found');
  }

  if (enrollmentError) throw new AppError('Failed to load class roster', 500);

  let subjects = classSubjects || [];

  if (teacherId) {
    const [{ data: direct }, { data: classTeacher }] = await Promise.all([
      supabaseAdmin.from('teacher_subject_assignments').select('subject_id').eq('teacher_id', teacherId).eq('class_id', input.class_id).eq('session_id', input.session_id).is('unassigned_at', null),
      supabaseAdmin.from('teacher_class_assignments').select('id').eq('teacher_id', teacherId).eq('class_id', input.class_id).eq('session_id', input.session_id).is('unassigned_at', null).maybeSingle(),
    ]);

    const allowed = new Set((direct || []).map((item: any) => item.subject_id));

    if (!classTeacher) {
      subjects = subjects.filter((item: any) => allowed.has(item.subject_id));
    }
  }

  if (!subjects.length) {
    throw new ForbiddenError('No authorized subjects were found for this broadsheet');
  }

  const subjectIds = subjects.map((item: any) => item.subject_id);

  const [
    { data: scores, error: scoreError },
    { data: results },
    { data: assessments, error: assessmentError },
  ] = await Promise.all([
    supabaseAdmin
      .from('scores')
      .select('*')
      .eq('class_id', input.class_id)
      .eq('session_id', input.session_id)
      .eq('term_id', input.term_id)
      .in('subject_id', subjectIds),

    supabaseAdmin
      .from('results')
      .select('student_id, term_average, term_position, status')
      .eq('class_id', input.class_id)
      .eq('session_id', input.session_id)
      .eq('term_id', input.term_id),

    supabaseAdmin
      .from('personal_assessments')
      .select('student_id, teacher_comment')
      .eq('term_id', input.term_id),
  ]);

  if (scoreError) {
    throw new AppError('Failed to load broadsheet scores', 500);
  }

  if (assessmentError) {
    throw new AppError('Failed to load broadsheet teacher comments', 500);
  }

  const scoreMap = new Map(
    (scores || []).map((item: any) => [`${item.student_id}:${item.subject_id}`, item])
  );

  const resultMap = new Map(
    (results || []).map((item: any) => [item.student_id, item])
  );

  const assessmentMap = new Map(
    (assessments || []).map((item: any) => [item.student_id, item])
  );

  return {
    class: classData,
    session,
    term,
    school_settings: Object.fromEntries((schoolSettings || []).map((item: any) => [item.setting_key, item.setting_value])),
    subjects: subjects.map((item: any) => item.subject),

    students: (enrollments || [])
      .map((item: any) => ({
        student: item.student,
        scores: Object.fromEntries(
          subjectIds.map((subjectId: string) => [
            subjectId,
            scoreMap.get(`${item.student?.id}:${subjectId}`) || null,
          ])
        ),
        result: resultMap.get(item.student?.id) || null,
        teacher_comment: assessmentMap.get(item.student?.id)?.teacher_comment || '',
      }))
      .sort((left: any, right: any) =>
        `${left.student?.first_name || ''} ${left.student?.middle_name || ''} ${left.student?.last_name || ''}`
          .localeCompare(
            `${right.student?.first_name || ''} ${right.student?.middle_name || ''} ${right.student?.last_name || ''}`
          )
      ),
  };
}

async function getPrintableBroadsheetData(broadsheet: any, _teacherId?: string) {
  const { data: enrollments, error: enrollmentError } = await supabaseAdmin
    .from('enrollments')
    .select('student:students(id, admission_number, first_name, middle_name, last_name)')
    .eq('class_id', broadsheet.class_id)
    .eq('session_id', broadsheet.session_id)
    .is('unenrolled_at', null);

  const [
    { data: scores, error: scoreError },
    { data: schoolSettings },
  ] = await Promise.all([
    supabaseAdmin
      .from('scores')
      .select('*')
      .eq('class_id', broadsheet.class_id)
      .eq('subject_id', broadsheet.subject_id)
      .eq('session_id', broadsheet.session_id)
      .eq('term_id', broadsheet.term_id),
    supabaseAdmin.from('school_settings').select('setting_key, setting_value'),
  ]);

  if (enrollmentError || scoreError) {
    throw new AppError('Failed to prepare broadsheet for printing', 500);
  }

  const scoreMap = new Map((scores || []).map((score: any) => [score.student_id, score]));

  return {
    ...broadsheet,
    school_settings: Object.fromEntries((schoolSettings || []).map((item: any) => [item.setting_key, item.setting_value])),
    students: (enrollments || [])
      .map((item: any) => ({
        student: item.student,
        score: scoreMap.get(item.student?.id) || null,
      }))
      .sort((left: any, right: any) =>
        `${left.student?.first_name || ''} ${left.student?.middle_name || ''} ${left.student?.last_name || ''}`
          .localeCompare(
            `${right.student?.first_name || ''} ${right.student?.middle_name || ''} ${right.student?.last_name || ''}`
          )
      ),
  };
}

export async function checkAllBroadsheetsApproved(
  classId: string,
  sessionId: string,
  termId: string
) {
  const { data: classSubjects, error: subjectError } = await supabaseAdmin
    .from('class_subject_assignments')
    .select('subject_id')
    .eq('class_id', classId)
    .eq('session_id', sessionId)
    .eq('is_active', true);

  if (subjectError) throw new AppError('Failed to verify active class subjects before result generation', 500);

  if (!classSubjects || classSubjects.length === 0) {
    return {
      all_approved: false,
      total_subjects: 0,
      approved_count: 0,
      pending_subjects: [],
    };
  }

  const subjectIds = classSubjects.map((subject) => subject.subject_id);

  const { data: submissions, error: submissionError } = await supabaseAdmin
    .from('broadsheet_submissions')
    .select('subject_id, status')
    .eq('class_id', classId)
    .eq('session_id', sessionId)
    .eq('term_id', termId)
    .eq('status', 'approved');

  if (submissionError) throw new AppError('Failed to verify approved broadsheets before result generation', 500);

  const pendingSubjects = getUnapprovedSubjectIds(subjectIds, submissions || []);
  const approvedSubjectIds = new Set(subjectIds.filter((subjectId) => !pendingSubjects.includes(subjectId)));

  return {
    all_approved: classSubjects.length > 0 && pendingSubjects.length === 0,
    total_subjects: subjectIds.length,
    approved_count: approvedSubjectIds.size,
    pending_subjects: pendingSubjects,
  };
}

export async function checkAllBroadsheetsSubmitted(
  classId: string,
  sessionId: string,
  termId: string
) {
  const { data: classSubjects, error: subjectError } = await supabaseAdmin
    .from('class_subject_assignments')
    .select('subject_id')
    .eq('class_id', classId)
    .eq('session_id', sessionId)
    .eq('is_active', true);

  if (subjectError) throw new AppError('Failed to verify active class subjects before submission review', 500);

  if (!classSubjects || classSubjects.length === 0) {
    return {
      all_submitted: false,
      total_subjects: 0,
      submitted_count: 0,
      pending_subjects: [],
    };
  }

  const subjectIds = classSubjects.map(cs => cs.subject_id);

  const { data: submissions, error: submissionError } = await supabaseAdmin
    .from('broadsheet_submissions')
    .select('subject_id, status')
    .eq('class_id', classId)
    .eq('session_id', sessionId)
    .eq('term_id', termId)
    .in('status', ['submitted', 'approved']);

  if (submissionError) throw new AppError('Failed to verify broadsheet submissions', 500);

  const submittedSubjectIds = new Set(
    (submissions || []).map(s => s.subject_id)
  );

  const pendingSubjects = subjectIds.filter(id => !submittedSubjectIds.has(id));

  return {
    all_submitted: classSubjects.length > 0 && pendingSubjects.length === 0,
    total_subjects: subjectIds.length,
    submitted_count: submittedSubjectIds.size,
    pending_subjects: pendingSubjects,
  };
}
