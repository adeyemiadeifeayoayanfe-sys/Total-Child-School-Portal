import { supabaseAdmin } from '../config/supabase';
import { AppError, ForbiddenError, NotFoundError, ValidationError } from '../middleware/errorHandler';
import { getTeacherRecordForUser, ensureTeacherAssignedToClass } from './accessService';
import { logAudit } from '../utils/auditLogger';
import { calculateAttendancePercentage, isAttendanceWithinOpeningDays } from '../utils/attendanceCalculations';

const BEHAVIOUR_FIELDS = ['neatness', 'punctuality', 'honesty', 'self_control', 'obedience', 'politeness', 'relationship_with_others'] as const;
type BehaviourField = typeof BEHAVIOUR_FIELDS[number];
type ActorRole = 'teacher' | 'admin' | 'super_admin';

function normaliseBehaviour(value: unknown) {
  if (value === null || value === undefined || value === '') return null;
  const grade = String(value).trim().toUpperCase();
  if (!['A', 'B', 'C', 'D', 'E'].includes(grade)) throw new ValidationError('Behavioural assessments must use A, B, C, D, or E');
  return grade;
}

function behaviourStorageValue(grade: string | null) {
  if (grade === null) return null;
  return ({ A: 5, B: 4, C: 3, D: 2, E: 1 } as Record<string, number>)[grade];
}

async function ensureAccess(actorId: string, role: ActorRole, classId: string, sessionId: string) {
  if (role !== 'teacher') return;
  const teacher = await getTeacherRecordForUser(actorId);
  await ensureTeacherAssignedToClass(teacher.id, classId, sessionId);
}

async function getContext(classId: string, sessionId: string, termId: string) {
  const [classResponse, termResponse, settingsResponse, rosterResponse] = await Promise.all([
    supabaseAdmin.from('classes').select('id, name').eq('id', classId).single(),
    supabaseAdmin.from('terms').select('id, session_id, name, assessment_stage').eq('id', termId).eq('session_id', sessionId).single(),
    supabaseAdmin.from('term_report_settings').select('*').eq('session_id', sessionId).eq('term_id', termId).maybeSingle(),
    supabaseAdmin.from('enrollments').select('student:students(*)').eq('class_id', classId).eq('session_id', sessionId).is('unenrolled_at', null),
  ]);
  if (!classResponse.data || !termResponse.data) throw new NotFoundError('Class, session, or term not found');
  if (rosterResponse.error) throw new AppError('Failed to load the class roster', 500);
  return { classData: classResponse.data, term: termResponse.data, settings: settingsResponse.data, roster: rosterResponse.data || [] };
}

export async function getResultCompletion(input: { class_id: string; session_id: string; term_id: string }, actorId: string, role: ActorRole) {
  const context = await getContext(input.class_id, input.session_id, input.term_id);
  if (role === 'teacher' && context.term.assessment_stage !== 'examination') throw new ForbiddenError('Result Completion is available to teachers only during the Exams stage');
  await ensureAccess(actorId, role, input.class_id, input.session_id);
  const studentIds = context.roster.map((item: any) => item.student.id);
  const [assessmentsResponse, overridesResponse, feeResponse] = await Promise.all([
    studentIds.length ? supabaseAdmin.from('personal_assessments').select('*').eq('session_id', input.session_id).eq('term_id', input.term_id).in('student_id', studentIds) : Promise.resolve({ data: [] as any[], error: null }),
    studentIds.length ? supabaseAdmin.from('student_fee_overrides').select('*').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id).in('student_id', studentIds) : Promise.resolve({ data: [] as any[], error: null }),
    supabaseAdmin.from('class_fee_schedules').select('*').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id).maybeSingle(),
  ]);
  if (assessmentsResponse.error || overridesResponse.error || feeResponse.error) {
    throw new AppError('Failed to load saved Result Completion information', 500);
  }
  const assessments = new Map((assessmentsResponse.data || []).map((item: any) => [item.student_id, item]));
  const overrides = new Map((overridesResponse.data || []).map((item: any) => [item.student_id, item]));
  const configuredOpeningDays = context.settings?.school_open_days;
  const openingDays = configuredOpeningDays !== null && configuredOpeningDays !== undefined && configuredOpeningDays > 0
    ? configuredOpeningDays
    : null;
  const students = context.roster.map((item: any) => {
    const student = item.student;
    const assessment = assessments.get(student.id);
    const behaviour = assessment?.additional_assessments || {};
    const totalAttendance = assessment?.additional_assessments?.total_attendance ?? null;
    const feeOverride = overrides.get(student.id);
    const behaviourComplete = BEHAVIOUR_FIELDS.every((field) => Boolean(field === 'neatness' ? assessment?.neatness : field === 'punctuality' ? assessment?.punctuality : behaviour[field]));
    const missing: string[] = [];
    if (openingDays === null) missing.push('School opening days');
    if (totalAttendance === null || totalAttendance === undefined) missing.push('Attendance');
    if (!behaviourComplete) missing.push('Behavioural assessment');
    if (!assessment?.teacher_comment) missing.push('Teacher comment');
    if (role !== 'teacher' && !assessment?.head_teacher_comment) missing.push('Head Teacher comment');
    if (role !== 'teacher' && !feeOverride && !feeResponse.data) missing.push('Fee information');
    return { student, assessment: assessment || null, total_attendance: totalAttendance, attendance_percentage: calculateAttendancePercentage(totalAttendance, openingDays), fee: feeOverride || feeResponse.data || null, missing, status: missing.length ? 'in_progress' : 'complete' };
  }).sort((left: any, right: any) => String(left.student.first_name || '').trim().localeCompare(String(right.student.first_name || '').trim(), undefined, { sensitivity: 'base' }));
  return { class: context.classData, term: context.term, settings: { school_open_days: openingDays, allow_teacher_attendance_editing: Boolean(context.settings?.allow_teacher_attendance_editing) }, students };
}

export async function saveResultCompletion(input: { class_id: string; session_id: string; term_id: string; entries: any[] }, actorId: string, role: ActorRole) {
  if (!Array.isArray(input.entries) || input.entries.length === 0) {
    throw new ValidationError('At least one student entry is required');
  }

  const context = await getContext(input.class_id, input.session_id, input.term_id);
  if (role === 'teacher' && context.term.assessment_stage !== 'examination') {
    throw new ForbiddenError('Result Completion is available to teachers only during the Exams stage');
  }

  await ensureAccess(actorId, role, input.class_id, input.session_id);

  const rosterIds = new Set(context.roster.map((item: any) => item.student.id));
  const configuredOpeningDays = context.settings?.school_open_days;
  const openingDays = configuredOpeningDays !== null && configuredOpeningDays !== undefined && configuredOpeningDays > 0
    ? configuredOpeningDays
    : null;
  const canTeacherEditAttendance = Boolean(context.settings?.allow_teacher_attendance_editing);

  const results: Array<{ student_id: string; success: boolean; assessment_saved?: boolean; fee_saved?: boolean; audit_saved?: boolean; error?: string }> = [];

  for (const entry of input.entries) {
    try {
      if (!rosterIds.has(entry.student_id)) {
        throw new ForbiddenError('Student is not enrolled in the selected class');
      }

      const totalAttendance = entry.total_attendance;

      if (totalAttendance !== undefined && totalAttendance !== null) {
        if (role === 'teacher' && !canTeacherEditAttendance) {
          throw new ForbiddenError('Teachers are not allowed to edit attendance for this term');
        }
        if (openingDays === null) {
          throw new ValidationError('School opening days must be configured before attendance can be saved');
        }
        if (!isAttendanceWithinOpeningDays(totalAttendance, openingDays)) {
          throw new ValidationError('Total attendance must be a whole number between zero and the configured opening days');
        }
      }

      const behaviour: Record<string, string | null> = {};
      for (const field of BEHAVIOUR_FIELDS) {
        if (entry.behaviour?.[field] !== undefined) {
          behaviour[field] = normaliseBehaviour(entry.behaviour[field]);
        }
      }

      const { data: existing, error: existingError } = await supabaseAdmin
        .from('personal_assessments')
        .select('*')
        .eq('student_id', entry.student_id)
        .eq('term_id', input.term_id)
        .maybeSingle();

      if (existingError) throw new AppError(existingError.message, 500);

      let existingFee: any = null;
      let feeUpdate: Record<string, unknown> | null = null;

      if (role !== 'teacher' && entry.fee_override !== undefined) {
        const { data: feeRecord, error: feeReadError } = await supabaseAdmin
          .from('student_fee_overrides')
          .select('*')
          .eq('student_id', entry.student_id)
          .eq('class_id', input.class_id)
          .eq('session_id', input.session_id)
          .eq('term_id', input.term_id)
          .maybeSingle();

        if (feeReadError) throw new AppError(feeReadError.message, 500);
        existingFee = feeRecord;

        const amount = Number(entry.fee_override.amount);
        const reason = String(entry.fee_override.reason || '').trim();

        if (!Number.isFinite(amount) || amount < 0 || !reason) {
          throw new ValidationError('A valid fee amount and override reason are required');
        }

        feeUpdate = {
          student_id: entry.student_id,
          class_id: input.class_id,
          session_id: input.session_id,
          term_id: input.term_id,
          amount,
          payment_deadline: entry.fee_override.payment_deadline || null,
          reason,
          updated_by: actorId
        };
      }

      const additional = { ...(existing?.additional_assessments || {}) } as Record<string, unknown>;

      for (const field of ['honesty', 'self_control', 'obedience', 'politeness', 'relationship_with_others'] as BehaviourField[]) {
        if (behaviour[field] !== undefined) additional[field] = behaviour[field];
      }

      if (totalAttendance !== undefined) additional.total_attendance = totalAttendance;

      const update: Record<string, unknown> = {
        student_id: entry.student_id,
        session_id: input.session_id,
        term_id: input.term_id,
        assessed_by: actorId,
        additional_assessments: additional
      };

      if (behaviour.neatness !== undefined) update.neatness = behaviourStorageValue(behaviour.neatness);
      if (behaviour.punctuality !== undefined) update.punctuality = behaviourStorageValue(behaviour.punctuality);
      if (entry.teacher_comment !== undefined) {
        update.teacher_comment = String(entry.teacher_comment || '').trim() || null;
      }
      if (role !== 'teacher' && entry.head_teacher_comment !== undefined) {
        update.head_teacher_comment = String(entry.head_teacher_comment || '').trim() || null;
      }

      const { data: savedAssessment, error: assessmentError } = await supabaseAdmin
        .from('personal_assessments')
        .upsert(update, { onConflict: 'student_id,term_id' })
        .select()
        .single();

      if (assessmentError) throw new AppError(assessmentError.message, 500);

      let feeAuditSaved = true;
      if (feeUpdate) {
        const { data: savedFee, error: feeError } = await supabaseAdmin
          .from('student_fee_overrides')
          .upsert(feeUpdate, { onConflict: 'student_id,class_id,session_id,term_id' })
          .select()
          .single();

        if (feeError) throw new AppError(feeError.message, 500);

        feeAuditSaved = await logAudit(actorId, {
          action: 'student_fee_override_updated',
          entity_type: 'student_fee_override',
          entity_id: savedFee?.id,
          old_value: existingFee || null,
          new_value: savedFee || feeUpdate,
          metadata: {
            student_id: entry.student_id,
            class_id: input.class_id,
            session_id: input.session_id,
            term_id: input.term_id,
            role
          }
        });
      }

      const assessmentAuditSaved = await logAudit(actorId, {
        action: 'result_completion_saved',
        entity_type: 'personal_assessment',
        entity_id: savedAssessment?.id || existing?.id,
        old_value: existing || null,
        new_value: savedAssessment || update,
        metadata: {
          student_id: entry.student_id,
          class_id: input.class_id,
          session_id: input.session_id,
          term_id: input.term_id,
          role
        }
      });

      if (!assessmentAuditSaved || !feeAuditSaved) {
        results.push({ student_id: entry.student_id, success: false, assessment_saved: true, fee_saved: Boolean(feeUpdate), audit_saved: false, error: 'Data was saved, but one or more audit records could not be confirmed. Refresh the class data and contact an administrator before retrying.' });
      } else {
        results.push({ student_id: entry.student_id, success: true, assessment_saved: true, fee_saved: Boolean(feeUpdate), audit_saved: true });
      }
    } catch (error: any) {
      results.push({
        student_id: entry.student_id,
        success: false,
        error: error.message || 'Failed to save student result completion'
      });
    }
  }

  return {
    results,
    saved: results.filter((item) => item.success).length,
    failed: results.filter((item) => !item.success).length
  };
}
