const test = require('node:test');
const assert = require('node:assert/strict');
const calculations = require('../dist/utils/resultCalculations.js');
const attendance = require('../dist/utils/attendanceCalculations.js');
const classTeacher = require('../dist/utils/classTeacherResolution.js');
const classBroadsheetState = require('../dist/utils/classBroadsheetState.js');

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
