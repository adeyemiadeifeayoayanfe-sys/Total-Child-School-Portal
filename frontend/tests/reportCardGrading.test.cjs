const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

require.extensions['.ts'] = (loadedModule, filename) => {
  const input = fs.readFileSync(filename, 'utf8');
  const output = ts.transpileModule(input, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  loadedModule._compile(output, filename);
};
global.window = { location: { origin: 'https://school.invalid' } };
const { reportCardDocument, reportCardsDocument } = require('../src/utils/printDocuments.ts');

const sourcePath = path.resolve(__dirname, '../src/utils/reportCardGrading.ts');
const source = fs.readFileSync(sourcePath, 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = new Module(sourcePath, module);
loaded.filename = sourcePath;
loaded.paths = Module._nodeModulePaths(path.dirname(sourcePath));
loaded._compile(compiled, sourcePath);
const { resolveReportCardGrade } = loaded.exports;

const rules = [
  { grade: 'A', min_score: 80, max_score: 100, remarks: 'Excellent' },
  { grade: 'B', min_score: 70, max_score: 79.99, remarks: 'Very Good' },
];

test('resolves configured overall grade and remark without stored grade fields', () => {
  assert.deepEqual(resolveReportCardGrade(86.25, true, rules), { grade: 'A', remark: 'Excellent' });
});

test('resolves exact configured band boundaries inclusively', () => {
  assert.deepEqual(resolveReportCardGrade(80, true, rules), { grade: 'A', remark: 'Excellent' });
  assert.deepEqual(resolveReportCardGrade(79.99, true, rules), { grade: 'B', remark: 'Very Good' });
});

test('keeps grade and remark blank when average is unavailable or result incomplete', () => {
  assert.deepEqual(resolveReportCardGrade(null, true, rules), { grade: '', remark: '' });
  assert.deepEqual(resolveReportCardGrade(86, false, rules), { grade: '', remark: '' });
});

test('does not invent a grade when configured rules do not cover the average', () => {
  assert.deepEqual(resolveReportCardGrade(65, true, rules), { grade: '', remark: '' });
});

const report = {
  student: { first_name: 'Alexandria', middle_name: 'Very Long', last_name: 'Studentname', admission_number: 'A-01', photo_url: 'photo.jpg' },
  class: { name: 'Primary One' },
  session: { name: '2026/2027' },
  term: { name: 'third', end_date: '2027-08-10' },
  term_average: 86.25,
  term_position: 2,
  scores: [{ subject: { name: 'English' }, test1: 18, test2: 17, test3: 18, examination: 35, total: 88, percentage: 88 }],
  personal_assessment: { teacher_comment: 'Good progress', head_teacher_comment: 'Keep it up' },
  report_card: {
    school_open_days: 100,
    this_term_ends_on: '2027-08-12',
    next_term_starts_on: '2027-09-01',
    settings: { organization_name: 'CEM', school_name: 'Total Child School', school_logo: 'logo.png' },
  },
};

test('report card HTML uses configured average grade, dates, photo, and third-term position', () => {
  const html = reportCardsDocument([report], [{ ...rules[0], min_score: 80, max_score: 100 }]);
  assert.match(html, /86\.25%/);
  assert.match(html, />A</);
  assert.match(html, /Excellent/);
  assert.match(html, /12\/08\/2027/);
  assert.match(html, /01\/09\/2027/);
  assert.match(html, /Position/);
  assert.match(html, />2</);
  assert.match(html, /photo\.jpg/);
  assert.match(html, /object-fit:contain/);
  assert.match(html, /Alexandria/);
  assert.match(html, /body\{font-family:Arial,sans-serif;font-size:10\.5px/);
  assert.match(html, /\.head h1\{font-size:18px/);
  assert.match(html, /\.info tr:nth-child\(3\) td:not\(\.label\)\{font-size:15px/);
});

test('first- and second-term report cards keep the position value blank', () => {
  for (const termName of ['first', 'second']) {
    const html = reportCardDocument({ ...report, term: { name: termName }, term_position: 1 }, rules);
    assert.match(html, /<td class="label">Position<\/td>\s*<td><\/td>/);
  }
});

test('unset school-wide dates remain blank instead of using academic-term dates', () => {
  const html = reportCardDocument({
    ...report,
    term: { name: 'first', end_date: '2026-08-14' },
    report_card: { ...report.report_card, this_term_ends_on: null, next_term_starts_on: null },
  }, rules);
  assert.match(html, /This term ends on<\/td>\s*<td><\/td>/);
  assert.match(html, /Next term begins on<\/td>\s*<td colspan="3"><\/td>/);
});

test('individual and class exports share the same report-card page renderer', () => {
  const single = reportCardsDocument([report], rules);
  const group = reportCardsDocument([report, { ...report, student: { ...report.student, first_name: 'Beatrice' } }], rules);
  assert.match(single, /@page\{size:A4 portrait;margin:20mm 8mm 8mm\}/);
  assert.equal((group.match(/class="report-card"/g) || []).length, 2);
  assert.equal((group.match(/PROGRESS REPORT SHEET/g) || []).length, 2);
});

test('bottom signature rows omit date fields and provide more class-teacher name space', () => {
  const html = reportCardDocument(report, rules);
  const bottom = html.slice(html.indexOf('<table class="comments">'), html.indexOf('</table>', html.indexOf('<table class="comments">')) + 8);
  assert.doesNotMatch(bottom, /<td class="label">Date<\/td>/);
  assert.match(bottom, /Class Teacher's Name<\/td>\s*<td colspan="2">/);
});
