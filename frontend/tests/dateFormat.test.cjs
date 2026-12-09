const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

const sourcePath = path.resolve(__dirname, '../src/utils/dateFormat.ts');
const output = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = new Module(sourcePath, module);
loaded.filename = sourcePath;
loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
loaded._compile(output, sourcePath);
const { formatDate, formatDateTime } = loaded.exports;

test('formats date-only values and date-times as DD/MM/YYYY', () => {
  assert.equal(formatDate('2026-12-09'), '09/12/2026');
  assert.equal(formatDateTime('2026-12-09T08:05:00'), '09/12/2026 08:05');
});

test('returns a safe fallback for null, invalid, and impossible dates', () => {
  assert.equal(formatDate(null), '—');
  assert.equal(formatDate('2026-02-30'), '—');
  assert.equal(formatDateTime('not-a-date'), '—');
});
