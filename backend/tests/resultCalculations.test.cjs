const test = require('node:test');
const assert = require('node:assert/strict');
const calculations = require('../dist/utils/resultCalculations.js');
const attendance = require('../dist/utils/attendanceCalculations.js');
const classTeacher = require('../dist/utils/classTeacherResolution.js');
const classBroadsheetState = require('../dist/utils/classBroadsheetState.js');
const reportCardSettings = require('../dist/utils/reportCardSettings.js');

test('score total distinguishes valid zeroes from missing scores', () => {
  assert.equal(calculations.calculateSubjectTotal({ test1: 0, test2: 0, test3: 0, examination: 0 }), 0);
  assert.equal(calculations.calculateSubjectTotal({ test1: 20, test2: 20, test3: 20 }), null);
  assert.deepEqual(calculations.getMissingScoreComponents({ test1: 0, test2: 20, test3: 20 }), ['examination']);
  assert.equal(calculations.calculateSubjectTotal({ test1: 10, test2: 20, test3: 20, examination: 40 }), 90);
});

test('term average requires all components for all subjects', () => {
  assert.equal(calculations.calculateTermAverage([
    { test1: 10, test2: 10, test3: 10, examination: 20 },
    { test1: 20, test2: 20, test3: 20, examination: 40 },
  ]), 75);
  assert.equal(calculations.calculateTermAverage([{ test1: 20, test2: 20, test3: 20, examination: null }]), null);
  assert.equal(calculations.calculateTermAverage([]), null);
});

test('cumulative average is the equal-weight mean and requires all terms', () => {
  assert.equal(calculations.calculateCumulativeAverage(60, 70, 80), 70);
  assert.equal(calculations.calculateCumulativeAverage(null, 70, 80), null);
  assert.equal(calculations.calculateCumulativeAverage(60, null, 80), null);
  assert.equal(calculations.calculateCumulativeAverage(60, 70, null), null);
});

test('student ordering uses first name', () => {
  const students = [{ first_name: 'Zara' }, { first_name: 'Adam', last_name: 'Zulu' }, { first_name: 'Adam', last_name: 'Brown' }];
  assert.deepEqual(students.sort(calculations.compareStudentsByFirstName).map((student) => student.last_name || ''), ['Brown', 'Zulu', '']);
});

test('class positions tie equally and remain unavailable until every enrollee has a result', () => {
  const rows = [
    { student_id: 'a', average: 90 },
    { student_id: 'b', average: 90 },
    { student_id: 'c', average: 70 },
  ];
  assert.deepEqual([...calculations.calculateCompetitionPositions(rows, ['a', 'b', 'c'])], [['a', 1], ['b', 1], ['c', 3]]);
  assert.deepEqual([...calculations.calculateCompetitionPositions(rows.slice(0, 2), ['a', 'b', 'c'])], [['a', null], ['b', null], ['c', null]]);
});

test('attendance percentage uses configured opening days only', () => {
  assert.equal(attendance.calculateAttendancePercentage(18, 20), 90);
  assert.equal(attendance.calculateAttendancePercentage(18, null), null);
  assert.equal(attendance.calculateAttendancePercentage(null, 20), null);
  assert.equal(attendance.calculateAttendancePercentage(21, 20), null);
  assert.equal(attendance.isAttendanceWithinOpeningDays(0, 20), true);
  assert.equal(attendance.isAttendanceWithinOpeningDays(21, 20), false);
});

test('school-wide report-card dates accept valid ISO dates and reject invalid dates', () => {
  assert.equal(reportCardSettings.isValidSchoolDate('2026-08-14'), true);
  assert.equal(reportCardSettings.isValidSchoolDate('2024-02-29'), true);
  assert.equal(reportCardSettings.isValidSchoolDate('2026-02-29'), false);
  assert.equal(reportCardSettings.isValidSchoolDate('14/08/2026'), false);
  assert.equal(reportCardSettings.isValidSchoolDate(null), false);
});

test('class-teacher resolution scopes assignments to class and session', () => {
  const assignments = [
    { class_id: 'class-a', session_id: 'session-old', teacher_id: 'teacher-old', is_class_teacher: true },
    { class_id: 'class-a', session_id: 'session-new', teacher_id: 'teacher-new', is_class_teacher: true },
  ];
  const teachers = new Map([
    ['teacher-old', { id: 'teacher-old', is_active: true, profile: { first_name: 'Old', last_name: 'Teacher' } }],
    ['teacher-new', { id: 'teacher-new', is_active: true, profile: { first_name: 'New', middle_name: 'M', last_name: 'Teacher' } }],
  ]);
  assert.equal(classTeacher.resolveClassTeacherAssignment(assignments, teachers, 'class-a', 'session-old').display_name, 'Old Teacher');
  assert.equal(classTeacher.resolveClassTeacherAssignment(assignments, teachers, 'class-a', 'session-new').display_name, 'New M Teacher');
});

test('class-teacher resolution reports missing, inactive and ambiguous assignments explicitly', () => {
  const teacher = { id: 'teacher-a', is_active: true, profile: { first_name: 'A' } };
  const inactive = { id: 'teacher-b', is_active: false, profile: { first_name: 'B' } };
  const teachers = new Map([['teacher-a', teacher], ['teacher-b', inactive]]);
  const base = { class_id: 'class-a', session_id: 'session-a', is_class_teacher: true };
  assert.equal(classTeacher.resolveClassTeacherAssignment([], teachers, 'class-a', 'session-a').status, 'unassigned');
  assert.equal(classTeacher.resolveClassTeacherAssignment([{ ...base, teacher_id: 'teacher-b' }], teachers, 'class-a', 'session-a').status, 'inactive');
  assert.equal(classTeacher.resolveClassTeacherAssignment([{ ...base, teacher_id: 'teacher-a' }, { ...base, teacher_id: 'teacher-b' }], teachers, 'class-a', 'session-a').status, 'ambiguous');
});

test('class broadsheet lifecycle has one pending, approved or returned state', () => {
  const subjects = ['math', 'english'];
  assert.equal(classBroadsheetState.getClassBroadsheetStatus(subjects, subjects.map((subject_id) => ({ subject_id, status: 'submitted' }))), 'pending');
  assert.equal(classBroadsheetState.getClassBroadsheetStatus(subjects, subjects.map((subject_id) => ({ subject_id, status: 'approved' }))), 'approved');
  assert.equal(classBroadsheetState.getClassBroadsheetStatus(subjects, subjects.map((subject_id) => ({ subject_id, status: 'returned' }))), 'returned');
  assert.equal(classBroadsheetState.getClassBroadsheetStatus(subjects, [{ subject_id: 'math', status: 'submitted' }, { subject_id: 'english', status: 'draft' }]), 'partial');
  assert.equal(classBroadsheetState.getClassBroadsheetStatus(subjects, []), 'draft');
});
test('a class with approved and remaining draft or missing subjects stays visible as partial', () => {
  const subjects = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const submissions = ['a', 'b', 'c', 'd'].map((subject_id) => ({ subject_id, status: 'approved' }));
  assert.equal(classBroadsheetState.getClassBroadsheetStatus(subjects, submissions), 'partial');
  assert.deepEqual(classBroadsheetState.getUnapprovedSubjectIds(subjects, submissions), ['e', 'f', 'g']);
});

test('class submission retries skip approved and submitted records without mutating their metadata', () => {
  const approved = { id: 'a-row', subject_id: 'a', status: 'approved', teacher_id: 'old-owner', approved_at: 'approval-time' };
  const submitted = { id: 'b-row', subject_id: 'b', status: 'submitted', teacher_id: 'existing-owner', submitted_at: 'original-time' };
  const snapshots = structuredClone([approved, submitted]);
  const plan = classBroadsheetState.planClassSubmissionRetry(
    ['a', 'b', 'c', 'd'],
    [approved, submitted, { id: 'c-row', subject_id: 'c', status: 'draft' }, { id: 'd-row', subject_id: 'd', status: 'returned' }],
  );
  assert.deepEqual(plan.alreadyApproved, ['a']);
  assert.deepEqual(plan.alreadySubmitted, ['b']);
  assert.deepEqual(plan.newlySubmittable, ['c', 'd']);
  assert.deepEqual(plan.requiringCorrection, []);
  assert.deepEqual([approved, submitted], snapshots);
});

test('missing submissions can be created on retry and unsupported states require correction', () => {
  const plan = classBroadsheetState.planClassSubmissionRetry(
    ['missing', 'invalid'],
    [{ id: 'invalid-row', subject_id: 'invalid', status: 'archived' }],
  );
  assert.deepEqual(plan.newlySubmittable, ['missing']);
  assert.deepEqual(plan.requiringCorrection, [{ subject_id: 'invalid', reason: 'Unsupported broadsheet status: archived' }]);
});

test('partial class approval accepts complete submitted subjects and preserves approved subjects', () => {
  const subjects = ['approved', 'ready', 'incomplete', 'draft', 'returned', 'missing'].map((subject_id) => ({ subject_id, subject_name: subject_id }));
  const submissions = [
    { id: 'approved-id', subject_id: 'approved', status: 'approved' },
    { id: 'ready-id', subject_id: 'ready', status: 'submitted' },
    { id: 'incomplete-id', subject_id: 'incomplete', status: 'submitted' },
    { id: 'draft-id', subject_id: 'draft', status: 'draft' },
    { id: 'returned-id', subject_id: 'returned', status: 'returned' },
  ];
  const scores = [
    { student_id: 'student-1', subject_id: 'ready', test1: 0, test2: 20, test3: 20, examination: 40 },
    { student_id: 'student-1', subject_id: 'incomplete', test1: 20, test2: 20, test3: 20, examination: null },
  ];
  const plan = classBroadsheetState.planClassBroadsheetActions(subjects, submissions, ['student-1'], scores);
  assert.deepEqual(plan.alreadyApproved.map((item) => item.subject_id), ['approved']);
  assert.deepEqual(plan.approvalCandidates.map((item) => item.subject_id), ['ready']);
  assert.match(plan.approvalExcluded.find((item) => item.subject_id === 'incomplete').reason, /missing or invalid/);
  assert.deepEqual(plan.approvalExcluded.map((item) => item.subject_id).sort(), ['draft', 'incomplete', 'missing', 'returned']);
});

test('class return targets submitted subjects only and never includes already-approved records', () => {
  const subjects = ['approved', 'submitted', 'draft', 'returned', 'missing'].map((subject_id) => ({ subject_id, subject_name: subject_id }));
  const submissions = [
    { id: 'approved-row', subject_id: 'approved', status: 'approved' },
    { id: 'submitted-row', subject_id: 'submitted', status: 'submitted' },
    { id: 'draft-row', subject_id: 'draft', status: 'draft' },
    { id: 'returned-row', subject_id: 'returned', status: 'returned' },
  ];
  const plan = classBroadsheetState.planClassBroadsheetActions(subjects, submissions, ['student-1'], []);
  assert.deepEqual(plan.returnCandidates.map((item) => item.subject_id), ['submitted']);
  assert.deepEqual(plan.alreadyApproved.map((item) => item.subject_id), ['approved']);
  assert.deepEqual(plan.returnExcluded.map((item) => item.subject_id).sort(), ['draft', 'missing', 'returned']);
});

test('returned subjects are eligible for teacher retry and repeated class approval is a no-op plan', () => {
  const retry = classBroadsheetState.planClassSubmissionRetry(['subject'], [{ id: 'row', subject_id: 'subject', status: 'returned' }]);
  assert.deepEqual(retry.newlySubmittable, ['subject']);
  const repeatApproval = classBroadsheetState.planClassBroadsheetActions(
    [{ subject_id: 'subject', subject_name: 'Subject' }],
    [{ id: 'row', subject_id: 'subject', status: 'approved' }],
    ['student-1'],
    [],
  );
  assert.deepEqual(repeatApproval.approvalCandidates, []);
  assert.equal(repeatApproval.alreadyApproved.length, 1);
});

test('report generation remains blocked for every missing approval and opens when all are approved', () => {
  const subjects = ['one', 'two', 'three'];
  assert.deepEqual(classBroadsheetState.getUnapprovedSubjectIds(subjects, [
    { subject_id: 'one', status: 'approved' }, { subject_id: 'two', status: 'submitted' },
  ]), ['two', 'three']);
  assert.deepEqual(classBroadsheetState.getUnapprovedSubjectIds(subjects, subjects.map((subject_id) => ({ subject_id, status: 'approved' }))), []);
});
