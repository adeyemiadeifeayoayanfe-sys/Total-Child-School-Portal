import { calculateSubjectTotal, ScoreComponents } from './resultCalculations';

export type ClassBroadsheetStatus = 'draft' | 'partial' | 'pending' | 'approved' | 'returned';

export interface ClassSubjectSubmission {
  id: string;
  subject_id: string;
  status: string;
  teacher_id?: string;
  approval_revoked_at?: string | null;
}

export interface ActiveClassSubject {
  subject_id: string;
  subject_name: string;
}

export interface ClassSubjectScore extends ScoreComponents {
  student_id: string;
  subject_id: string;
}

export function getClassBroadsheetStatus(
  subjectIds: string[],
  submissions: Array<{ subject_id: string; status: string }>,
): ClassBroadsheetStatus {
  if (subjectIds.length === 0) return 'draft';
  const bySubject = new Map(submissions.map((submission) => [submission.subject_id, submission.status]));
  const statuses = subjectIds.map((subjectId) => bySubject.get(subjectId) || 'missing');
  if (statuses.every((status) => status === 'approved')) return 'approved';
  if (statuses.every((status) => status === 'submitted')) return 'pending';
  if (statuses.every((status) => status === 'returned')) return 'returned';
  if (statuses.every((status) => status === 'draft' || status === 'missing')) return 'draft';
  return 'partial';
}

export function planClassSubmissionRetry(
  subjectIds: string[],
  submissions: ClassSubjectSubmission[],
) {
  const bySubject = new Map(submissions.map((submission) => [submission.subject_id, submission]));
  const newlySubmittable: string[] = [];
  const alreadySubmitted: string[] = [];
  const alreadyApproved: string[] = [];
  const requiringCorrection: Array<{ subject_id: string; reason: string }> = [];

  for (const subjectId of subjectIds) {
    const submission = bySubject.get(subjectId);
    if (!submission || submission.status === 'draft' || submission.status === 'returned') {
      newlySubmittable.push(subjectId);
    } else if (submission.status === 'submitted') {
      alreadySubmitted.push(subjectId);
    } else if (submission.status === 'approved') {
      alreadyApproved.push(subjectId);
    } else {
      requiringCorrection.push({ subject_id: subjectId, reason: `Unsupported broadsheet status: ${submission.status}` });
    }
  }

  return { newlySubmittable, alreadySubmitted, alreadyApproved, requiringCorrection };
}

export function planClassBroadsheetActions(
  subjects: ActiveClassSubject[],
  submissions: ClassSubjectSubmission[],
  enrolledStudentIds: string[],
  scores: ClassSubjectScore[],
) {
  const submissionsBySubject = new Map(submissions.map((submission) => [submission.subject_id, submission]));
  const scoresBySubject = new Map<string, Map<string, ClassSubjectScore>>();
  for (const score of scores) {
    const subjectScores = scoresBySubject.get(score.subject_id) || new Map<string, ClassSubjectScore>();
    subjectScores.set(score.student_id, score);
    scoresBySubject.set(score.subject_id, subjectScores);
  }

  const alreadyApproved: Array<ActiveClassSubject & { submission_id: string }> = [];
  const approvalCandidates: Array<ActiveClassSubject & { submission_id: string }> = [];
  const returnCandidates: Array<ActiveClassSubject & { submission_id: string }> = [];
  const approvalExcluded: Array<ActiveClassSubject & { status: string; reason: string }> = [];
  const returnExcluded: Array<ActiveClassSubject & { status: string; reason: string }> = [];

  for (const subject of subjects) {
    const submission = submissionsBySubject.get(subject.subject_id);
    const status = submission?.status || 'missing';
    if (status === 'approved' && submission) {
      alreadyApproved.push({ ...subject, submission_id: submission.id });
      continue;
    }
    if (status !== 'submitted' || !submission) {
      const reason = status === 'missing' ? 'No submission record exists'
        : status === 'draft' ? 'The subject has not been submitted'
          : status === 'returned' ? 'The subject was already returned for correction'
            : `The subject status is ${status}`;
      approvalExcluded.push({ ...subject, status, reason });
      returnExcluded.push({ ...subject, status, reason });
      continue;
    }

    returnCandidates.push({ ...subject, submission_id: submission.id });
    if (enrolledStudentIds.length === 0) {
      approvalExcluded.push({ ...subject, status, reason: 'No enrolled students are available to validate' });
      continue;
    }
    const subjectScores = scoresBySubject.get(subject.subject_id);
    const incompleteCount = enrolledStudentIds.filter((studentId) => calculateSubjectTotal(subjectScores?.get(studentId)) === null).length;
    if (incompleteCount > 0) {
      approvalExcluded.push({ ...subject, status, reason: `${incompleteCount} enrolled student(s) have missing or invalid assessment components` });
      continue;
    }
    approvalCandidates.push({ ...subject, submission_id: submission.id });
  }

  return { alreadyApproved, approvalCandidates, returnCandidates, approvalExcluded, returnExcluded };
}

export function planRevokedClassResubmission(
  subjects: ActiveClassSubject[],
  submissions: ClassSubjectSubmission[],
  enrolledStudentIds: string[],
  scores: ClassSubjectScore[],
) {
  const submissionsBySubject = new Map(submissions.map((submission) => [submission.subject_id, submission]));
  const scoresBySubject = new Map<string, Map<string, ClassSubjectScore>>();
  for (const score of scores) {
    const subjectScores = scoresBySubject.get(score.subject_id) || new Map<string, ClassSubjectScore>();
    subjectScores.set(score.student_id, score);
    scoresBySubject.set(score.subject_id, subjectScores);
  }

  const candidates: Array<ActiveClassSubject & { submission_id: string }> = [];
  const alreadySubmitted: Array<ActiveClassSubject & { submission_id: string }> = [];
  const alreadyApproved: Array<ActiveClassSubject & { submission_id: string }> = [];
  const excluded: Array<ActiveClassSubject & { status: string; reason: string }> = [];

  for (const subject of subjects) {
    const submission = submissionsBySubject.get(subject.subject_id);
    const status = submission?.status || 'missing';
    if (status === 'approved' && submission) {
      alreadyApproved.push({ ...subject, submission_id: submission.id });
      continue;
    }
    if (!submission?.approval_revoked_at) {
      excluded.push({ ...subject, status, reason: 'This subject was not part of the revoked approval' });
      continue;
    }
    if (status === 'submitted') {
      alreadySubmitted.push({ ...subject, submission_id: submission.id });
      continue;
    }
    if (status !== 'returned') {
      excluded.push({ ...subject, status, reason: `A revoked subject in ${status} status cannot be resubmitted` });
      continue;
    }
    if (!enrolledStudentIds.length) {
      excluded.push({ ...subject, status, reason: 'No enrolled students are available to validate' });
      continue;
    }

    const subjectScores = scoresBySubject.get(subject.subject_id);
    const incompleteCount = enrolledStudentIds.filter((studentId) => calculateSubjectTotal(subjectScores?.get(studentId)) === null).length;
    if (incompleteCount) {
      excluded.push({ ...subject, status, reason: `${incompleteCount} enrolled student(s) have missing or invalid assessment components` });
      continue;
    }
    candidates.push({ ...subject, submission_id: submission.id });
  }

  return { candidates, alreadySubmitted, alreadyApproved, excluded };
}

export function getUnapprovedSubjectIds(subjectIds: string[], submissions: Array<{ subject_id: string; status: string }>) {
  const approvedIds = new Set(submissions.filter((submission) => submission.status === 'approved').map((submission) => submission.subject_id));
  return subjectIds.filter((subjectId) => !approvedIds.has(subjectId));
}
