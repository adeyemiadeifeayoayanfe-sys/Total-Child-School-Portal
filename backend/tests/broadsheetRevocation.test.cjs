const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');
const { getUnapprovedSubjectIds } = require('../dist/utils/classBroadsheetState.js');

const sourcePath = path.resolve(__dirname, '../src/utils/broadsheetRevocation.ts');
const output = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = new Module(sourcePath, module);
loaded.filename = sourcePath;
loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
loaded._compile(output, sourcePath);
const { canRevokeBroadsheetApproval, canEditRevokedBroadsheet, buildApprovalRevocationUpdate } = loaded.exports;

test('only Super Admin may revoke an approved broadsheet and approved records require an explicit action', () => {
  assert.equal(canRevokeBroadsheetApproval('super_admin', 'approved'), true);
  assert.equal(canRevokeBroadsheetApproval('admin', 'approved'), false);
  assert.equal(canRevokeBroadsheetApproval('teacher', 'approved'), false);
  assert.equal(canRevokeBroadsheetApproval('super_admin', 'submitted'), false);
});

test('only Admin roles may edit a submitted record explicitly marked as revoked', () => {
  assert.equal(canEditRevokedBroadsheet('admin', 'submitted', '2026-12-09T08:00:00Z'), true);
  assert.equal(canEditRevokedBroadsheet('super_admin', 'submitted', '2026-12-09T08:00:00Z'), true);
  assert.equal(canEditRevokedBroadsheet('teacher', 'submitted', '2026-12-09T08:00:00Z'), false);
  assert.equal(canEditRevokedBroadsheet('admin', 'submitted', null), false);
  assert.equal(canEditRevokedBroadsheet('admin', 'approved', '2026-12-09T08:00:00Z'), false);
});

test('revocation changes workflow metadata only and preserves all score and completion fields', () => {
  const existingData = { test1: 0, test2: 15, test3: 18, examination: 33, teacher_comment: 'Good', attendance: 91, behavioural_assessments: { neatness: 'A' } };
  const update = buildApprovalRevocationUpdate('actor-id', 'Correction required', '2026-12-09T08:00:00Z');
  assert.deepEqual(Object.keys(update).sort(), ['approval_revocation_reason', 'approval_revoked_at', 'approval_revoked_by', 'approved_at', 'approved_by', 'status'].sort());
  assert.deepEqual(existingData, { test1: 0, test2: 15, test3: 18, examination: 33, teacher_comment: 'Good', attendance: 91, behavioural_assessments: { neatness: 'A' } });
  assert.equal(update.status, 'submitted');
  assert.equal(update.approved_at, null);
});

test('a revoked submission no longer satisfies the result-generation approval gate', () => {
  assert.deepEqual(getUnapprovedSubjectIds(['math', 'english'], [
    { subject_id: 'math', status: 'submitted' },
    { subject_id: 'english', status: 'approved' },
  ]), ['math']);
  assert.deepEqual(getUnapprovedSubjectIds(['math', 'english'], [
    { subject_id: 'math', status: 'approved' },
    { subject_id: 'english', status: 'approved' },
  ]), []);
});
