import { supabaseAdmin } from '../config/supabase';
import { AppError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../middleware/errorHandler';
import { calculateSubjectTotal } from '../utils/resultCalculations';
import { canEditRevokedBroadsheet } from '../utils/broadsheetRevocation';
import { logAudit } from '../utils/auditLogger';
import { getClassTeacherResolutions } from './classTeacherService';

export interface ScoreReviewFilters {
  session_id?: string;
  term_id?: string;
  assessment_stage?: string;
  class_id?: string;
  subject_id?: string;
  teacher_id?: string;
  status?: string;
}

function scoreCompleteness(score: any, stage: string): 'saved' | 'incomplete' {
  const fields = stage === 'classes' ? [] : stage === 'examination'
    ? ['test1', 'test2', 'test3', 'examination']
    : stage === 'third_test'
      ? ['test1', 'test2', 'test3']
      : stage === 'second_test'
        ? ['test1', 'test2']
        : ['test1'];
  const maximums: Record<string, number> = { test1: 20, test2: 20, test3: 20, examination: 40 };
  return fields.some((field) => {
    const value = score?.[field];
    return value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > maximums[field];
  })
    ? 'incomplete'
    : 'saved';
}

async function getTermContext(sessionId?: string, termId?: string) {
  if (!termId) return null;
  const { data: term, error } = await supabaseAdmin
    .from('terms')
    .select('id, session_id, assessment_stage, name')
    .eq('id', termId)
    .single();
  if (error || !term) throw new NotFoundError('Term not found');
  if (sessionId && term.session_id !== sessionId) {
    throw new ValidationError('The selected term does not belong to the selected session');
  }
  return term;
}

export async function getScoreReviewOverview(filters: ScoreReviewFilters) {
  const term = await getTermContext(filters.session_id, filters.term_id);
  if (filters.assessment_stage && term && filters.assessment_stage !== term.assessment_stage) {
    throw new ValidationError('The selected assessment stage is not active for this term');
  }
  const sessionId = filters.session_id || term?.session_id;
  if (!sessionId || !filters.term_id) {
    throw new ValidationError('Academic session and term are required');
  }

  let assignmentsQuery = supabaseAdmin
    .from('class_subject_assignments')
    .select('class_id, subject_id, session_id, class:classes(id, name), subject:subjects(id, name, code)')
    .eq('session_id', sessionId)
    .eq('is_active', true);
  if (filters.class_id) assignmentsQuery = assignmentsQuery.eq('class_id', filters.class_id);
  if (filters.subject_id) assignmentsQuery = assignmentsQuery.eq('subject_id', filters.subject_id);
  const { data: assignments, error: assignmentError } = await assignmentsQuery;
  if (assignmentError) throw new AppError('Failed to load class subjects', 500);

  const assignmentList = assignments || [];
  const classIds = [...new Set(assignmentList.map((item: any) => item.class_id))];
  const subjectIds = [...new Set(assignmentList.map((item: any) => item.subject_id))];
  const [enrollmentResult, scoreResult, submissionResult] = await Promise.all([
    classIds.length ? supabaseAdmin.from('enrollments').select('class_id, student_id').eq('session_id', sessionId).is('unenrolled_at', null).in('class_id', classIds) : Promise.resolve({ data: [], error: null }),
    subjectIds.length ? supabaseAdmin.from('scores').select('class_id, subject_id, student_id, test1, test2, test3, examination').eq('session_id', sessionId).eq('term_id', filters.term_id).in('class_id', classIds).in('subject_id', subjectIds) : Promise.resolve({ data: [], error: null }),
    supabaseAdmin.from('broadsheet_submissions').select('id, class_id, subject_id, teacher_id, status, submitted_at, approval_revoked_at').eq('session_id', sessionId).eq('term_id', filters.term_id),
  ]);

  if (enrollmentResult.error || scoreResult.error || submissionResult.error) {
    throw new AppError('Failed to load General Review progress data', 500);
  }
  const enrollments = enrollmentResult.data;
  const scores = scoreResult.data;
  const submissions = submissionResult.data;
  const classTeachers = await getClassTeacherResolutions(classIds, sessionId);

  const enrollmentCounts = new Map<string, number>();
  (enrollments || []).forEach((item: any) => enrollmentCounts.set(item.class_id, (enrollmentCounts.get(item.class_id) || 0) + 1));
  const scoreCounts = new Map<string, number>();
  const incompleteCounts = new Map<string, number>();
  (scores || []).forEach((item: any) => {
    const key = `${item.class_id}:${item.subject_id}`;
    if (scoreCompleteness(item, term!.assessment_stage) === 'saved') scoreCounts.set(key, (scoreCounts.get(key) || 0) + 1);
    else incompleteCounts.set(key, (incompleteCounts.get(key) || 0) + 1);
  });
  const submissionMap = new Map((submissions || []).map((item: any) => [`${item.class_id}:${item.subject_id}`, item]));
  const rows = assignmentList.map((assignment: any) => {
    const key = `${assignment.class_id}:${assignment.subject_id}`;
    const submission = submissionMap.get(key);
    const classTeacher = classTeachers.get(assignment.class_id);
    const enrolled = enrollmentCounts.get(assignment.class_id) || 0;
    const saved = scoreCounts.get(key) || 0;
    return {
      id: key,
      class_id: assignment.class_id,
      subject_id: assignment.subject_id,
      class: assignment.class,
      subject: assignment.subject,
      teacher_id: classTeacher?.teacher_id || null,
      class_teacher: classTeacher || null,
      enrolled_students: enrolled,
      saved_scores: saved,
      incomplete_scores: incompleteCounts.get(key) || 0,
      missing_scores: Math.max(enrolled - saved, 0),
      entry_status: saved === 0 && (incompleteCounts.get(key) || 0) === 0 ? 'not_started' : saved < enrolled ? 'incomplete' : 'complete',
      broadsheet: submission || null,
      broadsheet_status: submission?.status || 'unsubmitted',
    };
  }).filter((row: any) => !filters.teacher_id || row.teacher_id === filters.teacher_id)
    .filter((row: any) => !filters.status || row.broadsheet_status === filters.status);

  return {
    term,
    rows,
    summary: {
      class_subjects: rows.length,
      with_saved_scores: rows.filter((row: any) => row.saved_scores > 0).length,
      incomplete_entries: rows.filter((row: any) => row.entry_status === 'incomplete' || row.entry_status === 'not_started').length,
      missing_scores: rows.reduce((total: number, row: any) => total + row.missing_scores, 0),
      submitted: rows.filter((row: any) => ['submitted', 'approved'].includes(row.broadsheet_status)).length,
      unsubmitted: rows.filter((row: any) => row.broadsheet_status === 'unsubmitted').length,
    },
  };
}

export async function getScoreReviewBroadsheet(input: { class_id: string; subject_id: string; session_id: string; term_id: string }) {
  const term = await getTermContext(input.session_id, input.term_id);
  const [{ data: classData }, { data: subject }, { data: enrolled, error: enrollmentError }, { data: scores, error: scoreError }, { data: submission }] = await Promise.all([
    supabaseAdmin.from('classes').select('id, name').eq('id', input.class_id).single(),
    supabaseAdmin.from('subjects').select('id, name, code').eq('id', input.subject_id).single(),
    supabaseAdmin.from('enrollments').select('student:students(id, admission_number, first_name, middle_name, last_name)').eq('class_id', input.class_id).eq('session_id', input.session_id).is('unenrolled_at', null),
    supabaseAdmin.from('scores').select('*').eq('class_id', input.class_id).eq('subject_id', input.subject_id).eq('session_id', input.session_id).eq('term_id', input.term_id),
    supabaseAdmin.from('broadsheet_submissions').select('*').eq('class_id', input.class_id).eq('subject_id', input.subject_id).eq('session_id', input.session_id).eq('term_id', input.term_id).maybeSingle(),
  ]);
  if (!classData || !subject) throw new NotFoundError('Class or subject not found');
  if (enrollmentError || scoreError) throw new AppError('Failed to load saved scores', 500);
  const classTeachers = await getClassTeacherResolutions([input.class_id], input.session_id);
  const scoreMap = new Map((scores || []).map((score: any) => [score.student_id, score]));
  const students = (enrolled || []).map((item: any) => {
    const student = item.student;
    const score = scoreMap.get(student.id) || null;
    return { student, score, score_status: score ? scoreCompleteness(score, term!.assessment_stage) : 'missing' };
  }).sort((left: any, right: any) => `${left.student.first_name} ${left.student.middle_name || ''} ${left.student.last_name}`.localeCompare(`${right.student.first_name} ${right.student.middle_name || ''} ${right.student.last_name}`));
  return { class: classData, subject, term, class_teacher: classTeachers.get(input.class_id) || null, broadsheet: submission || null, students };
}

export async function getScoreReviewStudent(studentId: string, input: { class_id: string; subject_id: string; session_id: string; term_id: string }) {
  const broadsheet = await getScoreReviewBroadsheet(input);
  const record = broadsheet.students.find((item: any) => item.student.id === studentId);
  if (!record) throw new NotFoundError('Student is not enrolled in this class for the selected session');
  return { ...record, context: { class: broadsheet.class, subject: broadsheet.subject, term: broadsheet.term, broadsheet_status: broadsheet.broadsheet?.status || 'unsubmitted' } };
}

export async function getLiveStudentResultReview(studentId: string, input: { class_id: string; session_id: string; term_id: string }) {
  const term = await getTermContext(input.session_id, input.term_id);
  if (!term) throw new NotFoundError('Term not found');
  const [{ data: enrollment, error: enrollmentError }, { data: assignments, error: assignmentError }, { data: scores, error: scoreError }] = await Promise.all([
    supabaseAdmin.from('enrollments').select('student:students(id, admission_number, first_name, middle_name, last_name)').eq('student_id', studentId).eq('class_id', input.class_id).eq('session_id', input.session_id).is('unenrolled_at', null).maybeSingle(),
    supabaseAdmin.from('class_subject_assignments').select('subject_id, subject:subjects(id, name, code)').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('is_active', true),
    supabaseAdmin.from('scores').select('*').eq('student_id', studentId).eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id),
  ]);
  if (enrollmentError || assignmentError || scoreError) throw new AppError('Failed to load live student result preview', 500);
  if (!enrollment?.student) throw new NotFoundError('Student is not enrolled in this class for the selected session');
  const fields = ['test1', 'test2', 'test3', 'examination'];
  const scoreBySubject = new Map((scores || []).map((score: any) => [score.subject_id, score]));
  const subjects = (assignments || []).map((assignment: any) => {
    const score = scoreBySubject.get(assignment.subject_id) || null;
    const recorded = fields.filter((field) => score?.[field] !== null && score?.[field] !== undefined);
    const pending = fields.filter((field) => !recorded.includes(field));
    const subtotal = recorded.reduce((sum, field) => sum + Number(score[field]), 0);
    return {
      subject: assignment.subject,
      score,
      recorded_fields: recorded,
      pending_fields: pending,
      provisional_total: subtotal,
      status: fields.length === 0 ? 'not_started' : pending.length ? (recorded.length ? 'in_progress' : 'not_started') : 'complete',
      final_total: pending.length ? null : calculateSubjectTotal(score),
    };
  });
  return { student: enrollment.student, term, class_id: input.class_id, subjects, status: subjects.length && subjects.every((item: any) => item.status === 'complete') ? 'complete' : 'in_progress' };
}

export async function correctScoreAsSuperAdmin(scoreId: string, input: { field: string; value: number; reason: string; expected_updated_at: string }, actorId: string) {
  const { data, error } = await supabaseAdmin.rpc('correct_score_as_super_admin', {
    p_score_id: scoreId,
    p_field: input.field,
    p_new_value: input.value,
    p_reason: input.reason,
    p_actor: actorId,
    p_expected_updated_at: input.expected_updated_at,
  });
  if (error) {
    const message = error.message || 'Failed to correct score';
    if (message.includes('changed by another user')) throw new ValidationError(message);
    throw new AppError(message, 400);
  }
  return data;
}

export async function correctScoreOnRevokedBroadsheetAsAdmin(
  scoreId: string,
  input: { field: string; value: number; reason: string; expected_updated_at: string },
  actorId: string,
  actorRole: string,
) {
  const maxima: Record<string, number> = { test1: 20, test2: 20, test3: 20, examination: 40 };
  const maximum = maxima[input.field];
  if (maximum === undefined || !Number.isFinite(input.value) || input.value < 0 || input.value > maximum) {
    throw new ValidationError('The score is outside the allowed range');
  }
  if (input.reason.trim().length < 5) throw new ValidationError('A meaningful correction reason is required');

  const { data: score, error: scoreError } = await supabaseAdmin.from('scores').select('*').eq('id', scoreId).maybeSingle();
  if (scoreError) throw new AppError('Unable to load the score for correction', 500);
  if (!score) throw new NotFoundError('Score not found');
  const { data: submission, error: submissionError } = await supabaseAdmin.from('broadsheet_submissions')
    .select('id, status, approval_revoked_at').eq('class_id', score.class_id).eq('subject_id', score.subject_id)
    .eq('session_id', score.session_id).eq('term_id', score.term_id).maybeSingle();
  if (submissionError) throw new AppError('Unable to verify the revoked broadsheet state', 500);
  if (!canEditRevokedBroadsheet(actorRole, submission?.status, submission?.approval_revoked_at)) {
    throw new ForbiddenError('Administrators may edit scores only after Super Admin approval revocation');
  }
  if (score.updated_at !== input.expected_updated_at) throw new ConflictError('The score changed since it was loaded. Refresh and retry.');

  const { data: updated, error: updateError } = await supabaseAdmin.from('scores').update({
    [input.field]: input.value,
    updated_by: actorId,
  }).eq('id', scoreId).eq('updated_at', input.expected_updated_at).select().maybeSingle();
  if (updateError) throw new AppError('Failed to save the score correction', 500);
  if (!updated) throw new ConflictError('The score changed concurrently. Refresh and retry.');

  const auditLogged = await logAudit(actorId, {
    action: 'admin_revoked_broadsheet_score_corrected',
    entity_type: 'score',
    entity_id: scoreId,
    old_value: { field: input.field, value: score[input.field] },
    new_value: { field: input.field, value: input.value },
    metadata: { reason: input.reason.trim(), class_id: score.class_id, subject_id: score.subject_id, session_id: score.session_id, term_id: score.term_id, submission_id: submission?.id },
  });
  return { ...updated, audit_logged: auditLogged };
}
