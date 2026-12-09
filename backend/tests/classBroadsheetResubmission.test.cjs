const test = require('node:test');
const assert = require('node:assert/strict');
const { planRevokedClassResubmission } = require('../dist/utils/classBroadsheetState.js');

const subjects = [
  { subject_id: 'math', subject_name: 'Mathematics' },
  { subject_id: 'english', subject_name: 'English' },
  { subject_id: 'science', subject_name: 'Science' },
];
const completeScores = subjects.flatMap((subject) => [
  { subject_id: subject.subject_id, student_id: 'student-1', test1: 10, test2: 10, test3: 10, examination: 20 },
  { subject_id: subject.subject_id, student_id: 'student-2', test1: 10, test2: 10, test3: 10, examination: 20 },
]);

test('resubmits only corrected returned subjects in a revoked class', () => {
  const plan = planRevokedClassResubmission(subjects, [
    { id: 'returned-id', subject_id: 'math', status: 'returned', approval_revoked_at: '2026-12-09T08:00:00Z' },
    { id: 'submitted-id', subject_id: 'english', status: 'submitted', approval_revoked_at: '2026-12-09T08:00:00Z' },
    { id: 'approved-id', subject_id: 'science', status: 'approved', approval_revoked_at: null },
  ], ['student-1', 'student-2'], completeScores);

  assert.deepEqual(plan.candidates.map((item) => item.subject_id), ['math']);
  assert.deepEqual(plan.alreadySubmitted.map((item) => item.subject_id), ['english']);
  assert.deepEqual(plan.alreadyApproved.map((item) => item.subject_id), ['science']);
  assert.deepEqual(plan.excluded, []);
});

test('does not resubmit a corrected subject with incomplete scores', () => {
  const scores = completeScores.filter((score) => !(score.subject_id === 'math' && score.student_id === 'student-2'));
  const plan = planRevokedClassResubmission(subjects.slice(0, 1), [
    { id: 'returned-id', subject_id: 'math', status: 'returned', approval_revoked_at: '2026-12-09T08:00:00Z' },
  ], ['student-1', 'student-2'], scores);

  assert.deepEqual(plan.candidates, []);
  assert.match(plan.excluded[0].reason, /missing or invalid assessment components/);
});

test('does not alter subjects outside the revoked class workflow', () => {
  const plan = planRevokedClassResubmission(subjects.slice(0, 1), [
    { id: 'draft-id', subject_id: 'math', status: 'returned', approval_revoked_at: null },
  ], ['student-1'], completeScores);

  assert.deepEqual(plan.candidates, []);
  assert.match(plan.excluded[0].reason, /not part of the revoked approval/);
});
