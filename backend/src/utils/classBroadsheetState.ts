export type ClassBroadsheetStatus = 'draft' | 'partial' | 'pending' | 'approved' | 'returned';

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
