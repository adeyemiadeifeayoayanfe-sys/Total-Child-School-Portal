import { supabaseAdmin } from '../config/supabase';
import { AppError, NotFoundError, ForbiddenError, ConflictError, ValidationError } from '../middleware/errorHandler';
import { logAudit } from '../utils/auditLogger';
import { createNotification, notifyAdmins } from '../utils/notifications';
import { checkAllBroadsheetsApproved } from './broadsheetService';
import { getSchoolSettings, getGradingRules } from './settingsService';
import { calculateCumulativeAverage as meanCumulativeAverage, calculateSubjectTotal, calculateTermAverage, calculateCompetitionPositions } from '../utils/resultCalculations';
import { getClassTeacherResolution } from './classTeacherService';
import config from '../config/env';

interface GenerateResultInput {
  student_id: string;
  class_id: string;
  session_id: string;
  term_id: string;
}

interface GenerateBulkResultInput {
  class_id: string;
  session_id: string;
  term_id: string;
}

async function calculateGrade(percentage: number): Promise<string> {
  const { data: gradingRules } = await supabaseAdmin
    .from('grading_rules')
    .select('*')
    .eq('is_active', true)
    .order('sort_order', { ascending: true });

  if (!gradingRules || gradingRules.length === 0) {
    // Default grading
    if (percentage >= 70) return 'A';
    if (percentage >= 60) return 'B';
    if (percentage >= 50) return 'C';
    if (percentage >= 45) return 'D';
    if (percentage >= 40) return 'E';
    return 'F';
  }

  for (const rule of gradingRules) {
    if (percentage >= rule.min_score && percentage <= rule.max_score) {
      return rule.grade;
    }
  }

  return 'F';
}

async function calculateCumulativeAverage(
  studentId: string,
  sessionId: string,
  termName: string,
  currentTermAverage: number | null
): Promise<number | null> {
  if (termName.toLowerCase() !== 'third') {
    return null;
  }

  // Get all terms in this session
  const { data: terms } = await supabaseAdmin
    .from('terms')
    .select('id, name')
    .eq('session_id', sessionId)
    .order('start_date', { ascending: true });

  if (!terms || terms.length < 3) {
    return null;
  }

  const firstTerm = terms[0];
  const secondTerm = terms[1];
  const { data: results } = await supabaseAdmin
    .from('results')
    .select('term_average, term_id')
    .eq('student_id', studentId)
    .eq('session_id', sessionId)
    .in('term_id', [firstTerm.id, secondTerm.id])
    .in('status', ['generated', 'reviewed', 'published']);
  const firstAvg = results?.find(r => r.term_id === firstTerm.id)?.term_average;
  const secondAvg = results?.find(r => r.term_id === secondTerm.id)?.term_average;
  return meanCumulativeAverage(firstAvg, secondAvg, currentTermAverage);
}

async function calculatePosition(
  classId: string,
  termId: string,
  studentAverage: number,
  studentId: string
): Promise<number | null> {
  const { data: allResults } = await supabaseAdmin
    .from('results')
    .select('student_id, term_average')
    .eq('class_id', classId)
    .eq('term_id', termId)
    .in('status', ['generated', 'reviewed', 'published'])
    .not('term_average', 'is', null);
  if (!allResults) return null;
  const higherScores = allResults.filter((result: any) => result.student_id !== studentId && Number(result.term_average) > studentAverage).length;
  return higherScores + 1;
}

async function recalculateClassPositions(classId: string, sessionId: string, termId: string) {
  const [{ data: enrollments, error: enrollmentError }, { data: results, error: resultError }] = await Promise.all([
    supabaseAdmin.from('enrollments').select('student_id').eq('class_id', classId).eq('session_id', sessionId).is('unenrolled_at', null),
    supabaseAdmin.from('results').select('id, student_id, term_average').eq('class_id', classId).eq('term_id', termId).in('status', ['generated', 'reviewed', 'published']),
  ]);
  if (enrollmentError || resultError) throw new AppError('Failed to recalculate class positions', 500);
  const enrolledIds = new Set((enrollments || []).map((row: any) => row.student_id));
  const positions = calculateCompetitionPositions((results || []).map((row: any) => ({ student_id: row.student_id, average: row.term_average === null ? null : Number(row.term_average) })), [...enrolledIds]);
  for (const result of results || []) {
    const position = positions.get(result.student_id) ?? null;
    const { error } = await supabaseAdmin.from('results').update({ term_position: position }).eq('id', result.id);
    if (error) throw new AppError('Failed to save recalculated class positions', 500);
  }
}

export async function generateIndividualResult(
  input: GenerateResultInput,
  generatedBy: string,
  regenerationReason?: string
) {
  // Verify all broadsheets submitted
  const broadsheetCheck = await checkAllBroadsheetsApproved(
    input.class_id,
    input.session_id,
    input.term_id
  );

  if (!broadsheetCheck.all_approved) {
    throw new ValidationError(
      `Cannot generate result. Missing approved broadsheets for: ${broadsheetCheck.pending_subjects.length} subject(s)`
    );
  }

  // Get student info
  const { data: student } = await supabaseAdmin
    .from('students')
    .select('*')
    .eq('id', input.student_id)
    .single();

  if (!student) {
    throw new NotFoundError('Student not found');
  }

  // Get term info
  const { data: term } = await supabaseAdmin
    .from('terms')
    .select('*')
    .eq('id', input.term_id)
    .single();

  if (!term) {
    throw new NotFoundError('Term not found');
  }
  if (term.session_id !== input.session_id) throw new ValidationError('Selected term does not belong to the selected academic session');

  // Get session info
  const { data: session } = await supabaseAdmin
    .from('academic_sessions')
    .select('*')
    .eq('id', input.session_id)
    .single();

  if (!session) {
    throw new NotFoundError('Session not found');
  }

  const { data: enrollment } = await supabaseAdmin
    .from('enrollments')
    .select('id')
    .eq('student_id', input.student_id)
    .eq('class_id', input.class_id)
    .eq('session_id', input.session_id)
    .is('unenrolled_at', null)
    .single();

  if (!enrollment) {
    throw new ForbiddenError('Student is not enrolled in the selected class for this session');
  }

  // Check if result already exists
  const { data: existingResult } = await supabaseAdmin
    .from('results')
    .select('*')
    .eq('student_id', input.student_id)
    .eq('term_id', input.term_id)
    .single();

  // Get all scores for this student in this term
  const { data: scores } = await supabaseAdmin
    .from('scores')
    .select(`
      *,
      subject:subjects(id, name, code)
    `)
    .eq('student_id', input.student_id)
    .eq('class_id', input.class_id)
    .eq('session_id', input.session_id)
    .eq('term_id', input.term_id);

  const { data: requiredSubjects } = await supabaseAdmin
    .from('class_subject_assignments')
    .select('subject_id')
    .eq('class_id', input.class_id)
    .eq('session_id', input.session_id)
    .eq('is_active', true);

  const requiredSubjectIds = (requiredSubjects || []).map((subject) => subject.subject_id);
  if (!requiredSubjectIds.length) throw new ValidationError('No active subjects are configured for this class and session');
  const scoreBySubject = new Map((scores || []).map((score: any) => [score.subject_id, score]));
  const missingSubjects = requiredSubjectIds.filter((subjectId) => {
    const score = scoreBySubject.get(subjectId);
    return !score || calculateSubjectTotal(score) === null;
  });
  if (missingSubjects.length) {
    throw new ValidationError(`Cannot generate result: ${missingSubjects.length} subject(s) have missing assessment components`);
  }

  // Calculate subject results
  const subjectResults = [];
  const completeScores = requiredSubjectIds.map((subjectId) => scoreBySubject.get(subjectId));
  for (const score of completeScores) {
    const percentage = calculateSubjectTotal(score)!;
    const grade = await calculateGrade(percentage);
    
    subjectResults.push({
      subject_id: score.subject_id,
      test1: score.test1,
      test2: score.test2,
      test3: score.test3,
      examination: score.examination,
      total: percentage,
      percentage: percentage,
      grade: grade,
    });
  }
  const termAverage = calculateTermAverage(completeScores);
  if (termAverage === null) throw new ValidationError('Cannot calculate an average from incomplete subject scores');

  const position = term.name.toLowerCase() === 'third'
    ? await calculatePosition(input.class_id, input.term_id, termAverage, input.student_id)
    : null;

  // Calculate cumulative average for third term
  const cumulativeAverage = await calculateCumulativeAverage(
    input.student_id,
    input.session_id,
    term.name,
    termAverage
  );

  // Get attendance stats
  const { data: attendanceRecords } = await supabaseAdmin
    .from('attendance')
    .select('status')
    .eq('student_id', input.student_id)
    .eq('term_id', input.term_id);

  const attendanceDays = attendanceRecords?.length || 0;
  const attendancePresent = attendanceRecords?.filter(a => a.status === 'present' || a.status === 'late').length || 0;

  // Get personal assessment
  const { data: assessment } = await supabaseAdmin
    .from('personal_assessments')
    .select('*')
    .eq('student_id', input.student_id)
    .eq('term_id', input.term_id)
    .single();

  if (existingResult) {
    const { data: priorSubjects, error: priorSubjectsError } = await supabaseAdmin
      .from('result_subjects')
      .select('*')
      .eq('result_id', existingResult.id);
    if (priorSubjectsError) throw new AppError('Failed to preserve previous result version', 500);

    // Update existing result
    const { data: updated, error } = await supabaseAdmin
      .from('results')
      .update({
        term_average: termAverage,
        term_position: position,
        cumulative_average: cumulativeAverage,
        status: 'generated',
        attendance_days: attendanceDays,
        attendance_present: attendancePresent,
        generated_by: generatedBy,
        generated_at: new Date().toISOString(),
      })
      .eq('id', existingResult.id)
      .select()
      .single();

    if (error || !updated) {
      throw new AppError('Failed to update result', 500);
    }

    // Delete old result subjects
    await supabaseAdmin
      .from('result_subjects')
      .delete()
      .eq('result_id', updated.id);

    // Insert new result subjects
    const resultSubjectInserts = subjectResults.map(sr => ({
      result_id: updated.id,
      ...sr,
    }));

    const { error: subjectInsertError } = await supabaseAdmin.from('result_subjects').insert(resultSubjectInserts);
    if (subjectInsertError) throw new AppError('Failed to save regenerated subject results', 500);

    // Create version record
    const { data: versions, error: versionsError } = await supabaseAdmin
      .from('result_versions')
      .select('version_number')
      .eq('result_id', updated.id)
      .order('version_number', { ascending: false })
      .limit(1);
    if (versionsError) throw new AppError('Failed to read result version history', 500);

    const newVersionNumber = (versions?.[0]?.version_number || 0) + 1;

    const { error: versionError } = await supabaseAdmin.from('result_versions').insert({
      result_id: updated.id,
      version_number: newVersionNumber,
      generated_by: generatedBy,
      generated_at: new Date().toISOString(),
      reason: regenerationReason || null,
      data_snapshot: {
        previous_result: existingResult,
        previous_subjects: priorSubjects || [],
        result: updated,
        subjects: subjectResults,
      },
    });
    if (versionError) throw new AppError('Result was recalculated but its version history could not be saved', 500);

    await logAudit(generatedBy, {
      action: 'result_regenerated',
      entity_type: 'result',
      entity_id: updated.id,
      old_value: existingResult,
      new_value: updated,
      metadata: { student_id: input.student_id, term_id: input.term_id, reason: regenerationReason || null },
    });

    if (term.name.toLowerCase() === 'third') await recalculateClassPositions(input.class_id, input.session_id, input.term_id);

    return updated;
  } else {
    // Create new result
    const { data: created, error } = await supabaseAdmin
      .from('results')
      .insert({
        student_id: input.student_id,
        class_id: input.class_id,
        session_id: input.session_id,
        term_id: input.term_id,
        term_average: termAverage,
        term_position: position,
        cumulative_average: cumulativeAverage,
        status: 'generated',
        attendance_days: attendanceDays,
        attendance_present: attendancePresent,
        generated_by: generatedBy,
        generated_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (error || !created) {
      console.error('Result creation error:', error);
      throw new AppError('Failed to generate result', 500);
    }

    // Insert result subjects
    const resultSubjectInserts = subjectResults.map(sr => ({
      result_id: created.id,
      ...sr,
    }));

    const { error: subjectInsertError } = await supabaseAdmin.from('result_subjects').insert(resultSubjectInserts);
    if (subjectInsertError) throw new AppError('Result was created but its subject breakdown could not be saved', 500);

    // Create version 1
    const { error: initialVersionError } = await supabaseAdmin.from('result_versions').insert({
      result_id: created.id,
      version_number: 1,
      generated_by: generatedBy,
      generated_at: new Date().toISOString(),
      reason: null,
      data_snapshot: {
        result: created,
        subjects: subjectResults,
      },
    });
    if (initialVersionError) throw new AppError('Result was generated but its version history could not be saved', 500);

    await logAudit(generatedBy, {
      action: 'result_generated',
      entity_type: 'result',
      entity_id: created.id,
      metadata: { student_id: input.student_id, term_id: input.term_id },
    });

    if (term.name.toLowerCase() === 'third') await recalculateClassPositions(input.class_id, input.session_id, input.term_id);
    return created;
  }
}

export async function generateBulkClassResults(
  input: GenerateBulkResultInput,
  generatedBy: string
) {
  // Verify all broadsheets submitted
  const broadsheetCheck = await checkAllBroadsheetsApproved(
    input.class_id,
    input.session_id,
    input.term_id
  );

  if (!broadsheetCheck.all_approved) {
    throw new ValidationError(
      `Cannot generate results. Missing approved broadsheets for: ${broadsheetCheck.pending_subjects.length} subject(s)`
    );
  }

  // Get all students in this class
  const { data: enrollments } = await supabaseAdmin
    .from('enrollments')
    .select(`
      student:students(*)
    `)
    .eq('class_id', input.class_id)
    .eq('session_id', input.session_id)
    .is('unenrolled_at', null);

  if (!enrollments || enrollments.length === 0) {
    throw new NotFoundError('No students found in this class');
  }

  const summary = {
    total_students: enrollments.length,
    successfully_generated: 0,
    skipped: 0,
    failed: 0,
    details: [] as Array<{
      student_id: string;
      student_name: string;
      status: 'success' | 'skipped' | 'failed';
      reason?: string;
    }>,
  };

  const orderedEnrollments = (enrollments as unknown as Array<{ student: { id: string; first_name: string; last_name: string } }>)
    .sort((left, right) => String(left.student?.first_name || '').localeCompare(String(right.student?.first_name || ''), undefined, { sensitivity: 'base' }));
  for (const enrollment of orderedEnrollments as Array<{
    student: {
      id: string;
      first_name: string;
      last_name: string;
    };
  }>) {
    const student = enrollment.student;
    try {
      await generateIndividualResult(
        {
          student_id: student.id,
          class_id: input.class_id,
          session_id: input.session_id,
          term_id: input.term_id,
        },
        generatedBy
      );
      summary.successfully_generated++;
      summary.details.push({
        student_id: student.id,
        student_name: `${student.first_name} ${student.last_name}`,
        status: 'success',
      });
    } catch (error: any) {
      if (error instanceof ValidationError) {
        summary.skipped++;
        summary.details.push({
          student_id: student.id,
          student_name: `${student.first_name} ${student.last_name}`,
          status: 'skipped',
          reason: error.message,
        });
      } else {
        summary.failed++;
        summary.details.push({
          student_id: student.id,
          student_name: `${student.first_name} ${student.last_name}`,
          status: 'failed',
          reason: error.message,
        });
      }
    }
  }

  await logAudit(generatedBy, {
    action: 'bulk_results_generated',
    entity_type: 'result',
    metadata: {
      class_id: input.class_id,
      session_id: input.session_id,
      term_id: input.term_id,
      summary,
    },
  });

  return summary;
}

export async function reviewResult(resultId: string, reviewedBy: string) {
  const { data: result } = await supabaseAdmin
    .from('results')
    .select('*')
    .eq('id', resultId)
    .single();

  if (!result) {
    throw new NotFoundError('Result not found');
  }

  if (result.status !== 'generated') {
    throw new ConflictError('Only generated results can be reviewed');
  }
  await assertGeneratedResultComplete(result);

  const { data: updated, error } = await supabaseAdmin
    .from('results')
    .update({
      status: 'reviewed',
      reviewed_by: reviewedBy,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', resultId)
    .eq('status', 'generated')
    .select()
    .maybeSingle();

  if (error) {
    throw new AppError('Failed to review result', 500);
  }
  if (!updated) throw new ConflictError('Result status changed before review could be completed');

  await logAudit(reviewedBy, {
    action: 'result_reviewed',
    entity_type: 'result',
    entity_id: resultId,
  });

  return updated;
}

export async function reviewBulkClassResults(input: GenerateBulkResultInput, reviewedBy: string) {
  if (!config.auditLoggingEnabled) throw new AppError('Bulk approval is unavailable while audit logging is disabled', 503);
  const [{ data: enrollments, error: enrollmentError }, { data: results, error: resultsError }] = await Promise.all([
    supabaseAdmin.from('enrollments').select('student_id, student:students(first_name, middle_name, last_name)').eq('class_id', input.class_id).eq('session_id', input.session_id).is('unenrolled_at', null),
    supabaseAdmin.from('results').select('id, student_id, class_id, session_id, status, term_average').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id).neq('status', 'archived'),
  ]);
  if (enrollmentError || resultsError) throw new AppError('Unable to load class results for bulk review', 500);
  if (!enrollments?.length) throw new NotFoundError('No enrolled students were found for this class and session');
  const resultsByStudent = new Map((results || []).map((item: any) => [item.student_id, item]));
  const namesByStudent = new Map((enrollments as any[]).map((item) => [item.student_id, item.student]));
  const summary = { total_students: enrollments.length, reviewed: 0, excluded: 0, failed: 0, audit_logged: false, details: [] as Array<{ student_id: string; student_name: string; status: 'reviewed' | 'excluded' | 'failed'; reason?: string }> };

  for (const enrollment of enrollments as any[]) {
    const studentId = enrollment.student_id;
    const student = namesByStudent.get(studentId) as any;
    const studentName = `${student?.first_name || ''} ${student?.middle_name || ''} ${student?.last_name || ''}`.trim();
    const result = resultsByStudent.get(studentId) as any;
    if (!result) {
      summary.excluded++;
      summary.details.push({ student_id: studentId, student_name: studentName, status: 'excluded', reason: 'No generated result exists' });
      continue;
    }
    if (result.status !== 'generated') {
      summary.excluded++;
      summary.details.push({ student_id: studentId, student_name: studentName, status: 'excluded', reason: `Result is ${result.status}, not awaiting review` });
      continue;
    }
    try {
      await assertGeneratedResultComplete(result);
      await reviewResult(result.id, reviewedBy);
      summary.reviewed++;
      summary.details.push({ student_id: studentId, student_name: studentName, status: 'reviewed' });
    } catch (error: any) {
      const status = error instanceof ValidationError ? 'excluded' : 'failed';
      if (status === 'excluded') summary.excluded++;
      else summary.failed++;
      summary.details.push({ student_id: studentId, student_name: studentName, status, reason: error.message || 'Review failed' });
    }
  }

  summary.audit_logged = await logAudit(reviewedBy, {
    action: 'bulk_results_reviewed',
    entity_type: 'result',
    metadata: {
      ...input,
      affected_result_ids: (results || []).filter((item: any) => summary.details.some((entry) => entry.student_id === item.student_id && entry.status === 'reviewed')).map((item: any) => item.id),
      outcome: { total_students: summary.total_students, reviewed: summary.reviewed, excluded: summary.excluded, failed: summary.failed },
    },
  });
  return summary;
}

export async function publishResult(resultId: string, publishedBy: string) {
  const { data: result } = await supabaseAdmin
    .from('results')
    .select('*')
    .eq('id', resultId)
    .single();

  if (!result) {
    throw new NotFoundError('Result not found');
  }

  if (result.status !== 'reviewed') {
    throw new ConflictError('Result must be reviewed before publishing');
  }
  await assertGeneratedResultComplete(result);

  const { data: updated, error } = await supabaseAdmin
    .from('results')
    .update({
      status: 'published',
      published_by: publishedBy,
      published_at: new Date().toISOString(),
    })
    .eq('id', resultId)
    .eq('status', 'reviewed')
    .select()
    .maybeSingle();

  if (error) {
    throw new AppError('Failed to publish result', 500);
  }
  if (!updated) throw new ConflictError('Result status changed before publication could be completed');

  await logAudit(publishedBy, {
    action: 'result_published',
    entity_type: 'result',
    entity_id: resultId,
  });

  // Notify parent
  const { data: parentAssignment } = await supabaseAdmin
    .from('parent_child_assignments')
    .select('parent_id')
    .eq('student_id', result.student_id)
    .is('unassigned_at', null)
    .single();

  if (parentAssignment) {
    const { data: parent } = await supabaseAdmin
      .from('parents')
      .select('user_id')
      .eq('id', parentAssignment.parent_id)
      .single();

    if (parent) {
      await createNotification({
        user_id: parent.user_id,
        title: 'New Result Published',
        message: `A new result has been published for your child.`,
        notification_type: 'success',
        link: '/results',
      });
    }
  }

  return updated;
}

export async function publishBulkClassResults(input: GenerateBulkResultInput, publishedBy: string) {
  if (!config.auditLoggingEnabled) throw new AppError('Bulk publication is unavailable while audit logging is disabled', 503);
  const [{ data: enrollments, error: enrollmentError }, { data: results, error: resultsError }] = await Promise.all([
    supabaseAdmin.from('enrollments').select('student_id').eq('class_id', input.class_id).eq('session_id', input.session_id).is('unenrolled_at', null),
    supabaseAdmin.from('results').select('id, student_id, class_id, session_id, status, term_average').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id).neq('status', 'archived'),
  ]);
  if (enrollmentError || resultsError) throw new AppError('Unable to load the complete class results for publishing', 500);
  const enrolledStudentIds = (enrollments || []).map((row: any) => row.student_id);
  if (!enrolledStudentIds.length) throw new NotFoundError('No enrolled students were found for this class and session');
  const resultsByStudent = new Map((results || []).map((result: any) => [result.student_id, result]));
  const summary = { total_students: enrolledStudentIds.length, published: 0, excluded: 0, failed: 0, audit_logged: false, details: [] as Array<{ result_id?: string; student_id: string; status: 'published' | 'excluded' | 'failed'; reason?: string }> };
  for (const studentId of enrolledStudentIds) {
    const result = resultsByStudent.get(studentId) as any;
    if (!result) {
      summary.excluded++;
      summary.details.push({ student_id: studentId, status: 'excluded', reason: 'No reviewed result exists' });
      continue;
    }
    if (result.status !== 'reviewed') {
      summary.excluded++;
      summary.details.push({ result_id: result.id, student_id: studentId, status: 'excluded', reason: `Result is ${result.status}, not approved for publication` });
      continue;
    }
    try {
      await assertGeneratedResultComplete(result);
      await publishResult(result.id, publishedBy);
      summary.published++;
      summary.details.push({ result_id: result.id, student_id: studentId, status: 'published' });
    } catch (error: any) {
      const status = error instanceof ValidationError ? 'excluded' : 'failed';
      if (status === 'excluded') summary.excluded++;
      else summary.failed++;
      summary.details.push({ result_id: result.id, student_id: studentId, status, reason: error.message || 'Publishing failed' });
    }
  }
  summary.audit_logged = await logAudit(publishedBy, {
    action: 'bulk_results_published',
    entity_type: 'result',
    metadata: {
      ...input,
      affected_result_ids: summary.details.filter((item) => item.status === 'published').map((item) => item.result_id),
      outcome: { total_students: summary.total_students, published: summary.published, excluded: summary.excluded, failed: summary.failed },
    },
  });
  return summary;
}

async function assertGeneratedResultComplete(result: any) {
  if (typeof result.term_average !== 'number' || !Number.isFinite(result.term_average)) {
    throw new ValidationError('Result cannot be reviewed or published without a valid term average');
  }
  const [{ data: assignments, error: assignmentError }, { data: rows, error: rowsError }] = await Promise.all([
    supabaseAdmin.from('class_subject_assignments').select('subject_id').eq('class_id', result.class_id).eq('session_id', result.session_id).eq('is_active', true),
    supabaseAdmin.from('result_subjects').select('subject_id, test1, test2, test3, examination').eq('result_id', result.id),
  ]);
  if (assignmentError || rowsError) throw new AppError('Unable to validate result completeness', 500);
  const rowsBySubject = new Map((rows || []).map((row: any) => [row.subject_id, row]));
  const valid = (assignments || []).length > 0 && (assignments || []).every((assignment: any) => {
    const row: any = rowsBySubject.get(assignment.subject_id);
    return Boolean(row && calculateSubjectTotal(row) !== null);
  });
  if (!valid) throw new ValidationError('Result cannot be reviewed or published while required subject assessment components are missing');
}

export async function getResultById(resultId: string) {
  const { data: result, error } = await supabaseAdmin
    .from('results')
    .select('*')
    .eq('id', resultId)
    .maybeSingle();

  if (error) {
    console.error('[results] Detail lookup failed', { resultId, code: error.code, message: error.message });
    throw new AppError('Failed to retrieve result details', 500);
  }
  if (!result) {
    throw new NotFoundError('Result not found');
  }

  const [studentResponse, classResponse, sessionResponse, termResponse, resultSubjectsResponse, assessmentResponse] = await Promise.all([
    supabaseAdmin.from('students').select('*').eq('id', result.student_id).maybeSingle(),
    supabaseAdmin.from('classes').select('*').eq('id', result.class_id).maybeSingle(),
    supabaseAdmin.from('academic_sessions').select('*').eq('id', result.session_id).maybeSingle(),
    supabaseAdmin.from('terms').select('*').eq('id', result.term_id).maybeSingle(),
    supabaseAdmin.from('result_subjects').select('*, subject:subjects(*)').eq('result_id', result.id),
    supabaseAdmin.from('personal_assessments').select('*').eq('student_id', result.student_id).eq('session_id', result.session_id).eq('term_id', result.term_id).maybeSingle(),
  ]);
  const relatedError = studentResponse.error || classResponse.error || sessionResponse.error || termResponse.error || resultSubjectsResponse.error || assessmentResponse.error;
  if (relatedError) {
    console.error('[results] Related report-card data lookup failed', { resultId, code: relatedError.code, message: relatedError.message });
    throw new AppError('Failed to load report-card details', 500);
  }
  if (!studentResponse.data || !classResponse.data || !sessionResponse.data || !termResponse.data) {
    console.error('[results] Result is missing a required related record', {
      resultId,
      studentFound: Boolean(studentResponse.data),
      classFound: Boolean(classResponse.data),
      sessionFound: Boolean(sessionResponse.data),
      termFound: Boolean(termResponse.data),
    });
    throw new AppError('Result is missing required student or academic information', 500);
  }

  let reportScores = (resultSubjectsResponse.data || []).map((score: any) => ({ ...score, subject: score.subject || null }));
  if (reportScores.length === 0) {
    const { data: broadsheetScores, error: broadsheetError } = await supabaseAdmin
      .from('scores')
      .select('*, subject:subjects(*)')
      .eq('student_id', result.student_id)
      .eq('class_id', result.class_id)
      .eq('session_id', result.session_id)
      .eq('term_id', result.term_id);

    if (broadsheetError) throw new AppError('Failed to load original broadsheet scores for the report card', 500);
    reportScores = broadsheetScores || [];
  }

  return enrichResultForReportCard({
    ...result,
    student: studentResponse.data,
    class: classResponse.data,
    session: sessionResponse.data,
    term: termResponse.data,
    scores: reportScores,
    personal_assessment: assessmentResponse.data || null,
  });
}

async function getReportCardContext(classId: string, sessionId: string, termId: string) {
  const [settings, termsResponse, classTeacher, termSettingsResponse] = await Promise.all([
    getSchoolSettings(),
    supabaseAdmin.from('terms').select('id, name, start_date, end_date').eq('session_id', sessionId).order('start_date', { ascending: true }),
    getClassTeacherResolution(classId, sessionId),
    supabaseAdmin.from('term_report_settings').select('school_open_days').eq('session_id', sessionId).eq('term_id', termId).maybeSingle(),
  ]);
  if (termsResponse.error || termSettingsResponse.error) throw new AppError('Failed to load report-card term settings', 500);
  const terms = termsResponse.data || [];
  const termIndex = terms.findIndex((item: any) => item.id === termId);
  const nextTerm = termIndex >= 0 ? terms[termIndex + 1] : null;
  return {
    settings,
    next_term_start_date: nextTerm?.start_date || null,
    this_term_ends_on: settings.this_term_ends_on || null,
    next_term_starts_on: settings.next_term_starts_on || null,
    class_teacher_name: classTeacher.display_name || '',
    class_teacher_status: classTeacher.status,
    school_open_days: termSettingsResponse.data?.school_open_days ?? null,
  };
}

async function enrichResultForReportCard(result: any) {
  const [reportCard, overrideResponse, feeResponse] = await Promise.all([
    getReportCardContext(result.class_id, result.session_id, result.term_id),
    supabaseAdmin.from('student_fee_overrides').select('amount, payment_deadline').eq('student_id', result.student_id).eq('class_id', result.class_id).eq('session_id', result.session_id).eq('term_id', result.term_id).maybeSingle(),
    supabaseAdmin.from('class_fee_schedules').select('amount, payment_deadline').eq('class_id', result.class_id).eq('session_id', result.session_id).eq('term_id', result.term_id).maybeSingle(),
  ]);
  if (overrideResponse.error || feeResponse.error) throw new AppError('Failed to load report-card fee information', 500);
  return { ...result, report_card: { ...reportCard, fee: overrideResponse.data || feeResponse.data || null } };
}

export async function getClassReportCards(input: GenerateBulkResultInput) {
  const [classResponse, sessionResponse, termResponse, enrollmentResponse, subjectResponse, scoresResponse, resultsResponse, assessmentsResponse, attendanceResponse, overridesResponse, feeResponse, reportCard, gradingRules] = await Promise.all([
    supabaseAdmin.from('classes').select('*').eq('id', input.class_id).single(),
    supabaseAdmin.from('academic_sessions').select('*').eq('id', input.session_id).single(),
    supabaseAdmin.from('terms').select('*').eq('id', input.term_id).eq('session_id', input.session_id).single(),
    supabaseAdmin.from('enrollments').select('student:students(*)').eq('class_id', input.class_id).eq('session_id', input.session_id).is('unenrolled_at', null),
    supabaseAdmin.from('class_subject_assignments').select('subject:subjects(*)').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('is_active', true),
    supabaseAdmin.from('scores').select('*, subject:subjects(*)').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id),
    supabaseAdmin.from('results').select('*, student:students(*), class:classes(*), session:academic_sessions(*), term:terms(*), scores:result_subjects(*, subject:subjects(*))').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id).neq('status', 'archived'),
    supabaseAdmin.from('personal_assessments').select('*').eq('session_id', input.session_id).eq('term_id', input.term_id),
    supabaseAdmin.from('attendance').select('student_id, status').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id),
    supabaseAdmin.from('student_fee_overrides').select('student_id, amount, payment_deadline').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id),
    supabaseAdmin.from('class_fee_schedules').select('amount, payment_deadline').eq('class_id', input.class_id).eq('session_id', input.session_id).eq('term_id', input.term_id).maybeSingle(),
    getReportCardContext(input.class_id, input.session_id, input.term_id),
    getGradingRules(),
  ]);
  const resultIds = (resultsResponse.data || []).map((result: any) => result.id);
  const resultSubjectsResponse = resultIds.length
    ? await supabaseAdmin.from('result_subjects').select('*, subject:subjects(*)').in('result_id', resultIds)
    : { data: [], error: null };
  if (!classResponse.data || !sessionResponse.data || !termResponse.data) throw new NotFoundError('Class, session, or term not found');
  const failedQueries: Array<{ query: string; error: { code?: string; message?: string } }> = [];

  if (enrollmentResponse.error) failedQueries.push({ query: 'enrollments', error: enrollmentResponse.error });
  if (subjectResponse.error) failedQueries.push({ query: 'class_subject_assignments', error: subjectResponse.error });
  if (scoresResponse.error) failedQueries.push({ query: 'scores', error: scoresResponse.error });
  if (resultsResponse.error) failedQueries.push({ query: 'results', error: resultsResponse.error });
  if (resultSubjectsResponse.error) failedQueries.push({ query: 'result_subjects', error: resultSubjectsResponse.error });
  if (assessmentsResponse.error) failedQueries.push({ query: 'personal_assessments', error: assessmentsResponse.error });
  if (attendanceResponse.error) failedQueries.push({ query: 'attendance', error: attendanceResponse.error });
  if (overridesResponse.error) failedQueries.push({ query: 'student_fee_overrides', error: overridesResponse.error });
  if (feeResponse.error) failedQueries.push({ query: 'class_fee_schedules', error: feeResponse.error });

  if (failedQueries.length > 0) {
    console.error('[results] Class report-card preparation failed:', failedQueries.map(({ query, error }) => ({
      query,
      code: error.code,
      message: error.message,
    })));

    throw new AppError('Failed to prepare class report cards', 500);
  }
  const resultsByStudent = new Map((resultsResponse.data || []).map((item: any) => [item.student_id, item]));
  const resultSubjectsByResult = new Map<string, any[]>();
  for (const item of resultSubjectsResponse.data || []) resultSubjectsByResult.set(item.result_id, [...(resultSubjectsByResult.get(item.result_id) || []), item]);
  const scoresByStudent = new Map<string, any[]>();
  for (const savedScore of scoresResponse.data || []) scoresByStudent.set(savedScore.student_id, [...(scoresByStudent.get(savedScore.student_id) || []), savedScore]);
  const assessmentsByStudent = new Map((assessmentsResponse.data || []).map((item: any) => [item.student_id, item]));
  const overrides = new Map((overridesResponse.data || []).map((item: any) => [item.student_id, item]));
  const attendanceByStudent = new Map<string, { days: number; present: number }>();
  for (const record of attendanceResponse.data || []) {
    const attendance = attendanceByStudent.get(record.student_id) || { days: 0, present: 0 };
    attendance.days += 1;
    if (record.status === 'present' || record.status === 'late') attendance.present += 1;
    attendanceByStudent.set(record.student_id, attendance);
  }
  const subjects = (subjectResponse.data || []).map((item: any) => item.subject).filter(Boolean);
  const cards = (enrollmentResponse.data || []).map((enrollment: any) => {
    const student = enrollment.student;
    const persisted = resultsByStudent.get(student.id);
    if (persisted) {
      const persistedSubjects = resultSubjectsByResult.get(persisted.id) || [];
      const fallbackScoreBySubject = new Map(
        (scoresByStudent.get(student.id) || []).map((item: any) => [item.subject_id, item])
      );
      const fallbackScores = subjects.map((subject: any) => {
        const saved: any = fallbackScoreBySubject.get(subject.id);
        return saved
          ? { ...saved, subject: saved.subject || subject }
          : {
              subject_id: subject.id,
              subject,
              test1: null,
              test2: null,
              test3: null,
              examination: null,
              total: null,
              percentage: null,
              grade: null,
            };
      });
      const attendance = attendanceByStudent.get(student.id);

      return {
        ...persisted,
        student: persisted.student || student,
        scores: persistedSubjects.length > 0 ? persistedSubjects : fallbackScores,
        personal_assessment: assessmentsByStudent.get(student.id) || persisted.personal_assessment || null,
        attendance_days: attendance ? attendance.days : persisted.attendance_days,
        attendance_present: attendance ? attendance.present : persisted.attendance_present,
        report_card: {
          ...reportCard,
          fee: overrides.get(student.id) || feeResponse.data || null,
        },
      };
    }

    const scoreBySubject = new Map((scoresByStudent.get(student.id) || []).map((item: any) => [item.subject_id, item]));
    const previewScores = subjects.map((subject: any) => {
      const saved = scoreBySubject.get(subject.id);
      return saved ? { ...saved, subject } : { subject_id: subject.id, subject, test1: null, test2: null, test3: null, examination: null, total: null, percentage: null, grade: null };
    });
    const attendance = attendanceByStudent.get(student.id) || { days: 0, present: 0 };
    return {
      id: `preview:${student.id}:${input.term_id}`,
      student_id: student.id,
      class_id: input.class_id,
      session_id: input.session_id,
      term_id: input.term_id,
      student,
      class: classResponse.data,
      session: sessionResponse.data,
      term: termResponse.data,
      scores: previewScores,
      personal_assessment: assessmentsByStudent.get(student.id) || null,
      attendance_days: attendance.days,
      attendance_present: attendance.present,
      term_average: null,
      term_position: null,
      status: 'in_progress',
      report_card: { ...reportCard, fee: overrides.get(student.id) || feeResponse.data || null },
    };
  }).sort((left: any, right: any) => `${left.student?.first_name || ''} ${left.student?.middle_name || ''} ${left.student?.last_name || ''}`.localeCompare(`${right.student?.first_name || ''} ${right.student?.middle_name || ''} ${right.student?.last_name || ''}`));
  return { cards, grading_rules: gradingRules };
}

export async function getResults(filters?: {
  student_id?: string;
  class_id?: string;
  session_id?: string;
  term_id?: string;
  status?: string;
}) {
  let query = supabaseAdmin
    .from('results')
    .select(`
      *,
      student:students(id, admission_number, first_name, middle_name, last_name),
      class:classes(name),
      session:academic_sessions(name),
      term:terms(name)
    `);

  if (filters?.student_id) query = query.eq('student_id', filters.student_id);
  if (filters?.class_id) query = query.eq('class_id', filters.class_id);
  if (filters?.session_id) query = query.eq('session_id', filters.session_id);
  if (filters?.term_id) query = query.eq('term_id', filters.term_id);
  if (filters?.status) query = query.eq('status', filters.status);

  const { data, error } = await query.order('created_at', { ascending: false });

  if (error) {
    throw new AppError('Failed to fetch results', 500);
  }

  return (data || []).sort((left: any, right: any) =>
    String(left.student?.first_name || '').localeCompare(String(right.student?.first_name || ''), undefined, { sensitivity: 'base' })
  );
}

export async function getResultHistory(resultId: string) {
  const { data: versions, error } = await supabaseAdmin
    .from('result_versions')
    .select(`
      *,
      generated_by_user:users(*)
    `)
    .eq('result_id', resultId)
    .order('version_number', { ascending: false });

  if (error) {
    throw new AppError('Failed to fetch result history', 500);
  }

  return versions || [];
}

export async function regenerateResult(
  resultId: string,
  reason: string,
  regeneratedBy: string
) {
  const { data: result } = await supabaseAdmin
    .from('results')
    .select('*')
    .eq('id', resultId)
    .single();

  if (!result) {
    throw new NotFoundError('Result not found');
  }

  // Re-generate using stored data
  return generateIndividualResult(
    {
      student_id: result.student_id,
      class_id: result.class_id,
      session_id: result.session_id,
      term_id: result.term_id,
    },
    regeneratedBy,
    reason.trim()
  );
}

