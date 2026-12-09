const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (loadedModule, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  loadedModule._compile(output, filename);
};
global.window = { location: { origin: 'https://school.invalid' } };

const { broadsheetDocument, paginateBroadsheetStudents } = require('../src/utils/printDocuments.ts');

test('paginates student rows without dropping or duplicating roster entries', () => {
  const students = Array.from({ length: 31 }, (_, index) => ({ id: index + 1 }));
  const pages = paginateBroadsheetStudents(students, 15);

  assert.deepEqual(pages.map((page) => page.length), [11, 10, 10]);
  assert.deepEqual(pages.flat(), students);
});

test('full class broadsheet uses readable A4 landscape pages with repeated headers and all subjects', () => {
  const subjects = Array.from({ length: 7 }, (_, index) => ({ id: `subject-${index}`, name: `Subject ${index + 1}` }));
  const students = Array.from({ length: 20 }, (_, index) => {
    const scores = Object.fromEntries(subjects.map((subject) => [subject.id, {
      test1: 18, test2: 17, test3: 16, examination: 35, total: 86, percentage: 86,
    }]));
    return {
      student: { first_name: `Student${String(index + 1).padStart(2, '0')}`, last_name: 'Fixture', admission_number: `A${index + 1}` },
      scores,
      result: { term_average: 86, term_position: index + 1 },
      teacher_comment: `Fixture comment for student ${index + 1}`,
    };
  });
  const html = broadsheetDocument({
    class: { name: 'Primary Four' },
    session: { name: '2026/2027' },
    term: { name: 'Third Term' },
    subjects,
    students,
    school_settings: { organization_name: 'CEM', school_name: 'Total Child School', school_address: 'Fixture address', school_section: 'Primary Section' },
  });

  assert.match(html, /@page\{size:A4 landscape/);
  assert.match(html, /font-size:19px;font-weight:800/);
  assert.match(html, /\.matrix thead\{display:table-header-group\}/);
  assert.match(html, /break-inside:avoid/);
  assert.equal((html.match(/class="horizontal-page"/g) || []).length, 8);
  for (const subject of subjects) assert.ok(html.includes(subject.name));
  for (const student of students) assert.ok(html.includes(student.student.first_name));
  assert.match(html, /Teacher's Comment/);
  assert.match(html, /Position/);
});
