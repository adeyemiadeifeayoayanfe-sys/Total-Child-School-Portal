import { formatStudentName } from './studentName';
import { resolveReportCardGrade } from './reportCardGrading';
import { formatDate as formatDisplayDate } from './dateFormat';

export interface GradeRule {
  grade: string;
  min_score: number;
  max_score: number;
  remarks?: string | null;
  description?: string | null;
}

const escapeHtml = (value: unknown) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

const score = (value: unknown) =>
  value === null || value === undefined || value === ''
    ? ''
    : escapeHtml(value);

const logo = (value?: string) =>
  value || `${window.location.origin}/logo.jfif`;

const age = (date?: string | null) => {
  if (!date) return '';

  const birth = new Date(date);
  const now = new Date();

  return String(
    now.getFullYear() -
      birth.getFullYear() -
      (now < new Date(now.getFullYear(), birth.getMonth(), birth.getDate()) ? 1 : 0)
  );
};

const behaviourMark = (value: unknown, grade: string) => {
  const normalized = String(value ?? '').trim().toUpperCase();

  const mapped =
    normalized === '5' ? 'A' :
    normalized === '4' ? 'B' :
    normalized === '3' ? 'C' :
    normalized === '2' ? 'D' :
    normalized === '1' ? 'E' :
    normalized;

  return mapped === grade ? '&#10003;' : '';
};

const hasValue = (value: unknown) =>
  value !== null && value !== undefined && value !== '';

const displayAcademicTerm = (value: unknown) => {
  const name = String(value || '').trim().replace(/\s+term$/i, '');
  return name ? `${name.charAt(0).toUpperCase()}${name.slice(1)} Term` : '';
};

const formatReportDate = (value: unknown) => {
  return formatDisplayDate(value, '');
};

const getGradeRule = (value: unknown, rules: GradeRule[]) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return rules.find((rule) => value >= Number(rule.min_score) && value <= Number(rule.max_score));
};

const isCompleteSubject = (item: any) =>
  requiredPrintComponents.every(({ key, maximum }) =>
    typeof item?.[key] === 'number' && Number.isFinite(item[key]) && item[key] >= 0 && item[key] <= maximum
  );

const requiredPrintComponents = [
  { key: 'test1', maximum: 20 },
  { key: 'test2', maximum: 20 },
  { key: 'test3', maximum: 20 },
  { key: 'examination', maximum: 40 },
] as const;

export function reportCardDocument(
  result: any,
  gradeRules: GradeRule[] = [],
  prototype = false
): string {
  const report = result.report_card || {};
  const settings = report.settings || {};
  const assessment = Array.isArray(result.personal_assessment)
    ? result.personal_assessment[0]
    : result.personal_assessment;

  const student = result.student || {};

  const totalAttendance =
    assessment?.additional_assessments?.total_attendance ??
    (Number(result.attendance_days) > 0 ? result.attendance_present : null);

  const openingDays = Number(report.school_open_days);

  const attendance =
    openingDays > 0 && hasValue(totalAttendance)
      ? `${Math.round((Number(totalAttendance) / openingDays) * 100)}%`
      : '';

  const behaviour = [
    ['Neatness', assessment?.neatness],
    ['Punctuality', assessment?.punctuality],
    ['Honesty', assessment?.additional_assessments?.honesty],
    ['Self control', assessment?.additional_assessments?.self_control ?? assessment?.discipline],
    ['Obedience', assessment?.additional_assessments?.obedience],
    ['Politeness', assessment?.additional_assessments?.politeness],
    ['Relationship with others', assessment?.additional_assessments?.relationship_with_others ?? assessment?.cooperation],
  ]
    .map(
      ([name, value]) =>
        `<tr><td class="left">${escapeHtml(name)}</td>${['A', 'B', 'C', 'D', 'E']
          .map((grade) => `<td>${behaviourMark(value, grade)}</td>`)
          .join('')}</tr>`
    )
    .join('');

  const subjectRows = (result.scores || [])
    .map(
      (item: any) => {
        const subjectComplete = isCompleteSubject(item);
        const subjectRule = getGradeRule(Number(item.percentage ?? item.total), gradeRules);
        const grade = subjectComplete ? item.grade || subjectRule?.grade : '';
        const remark = subjectComplete ? item.remark || item.remarks || subjectRule?.remarks || subjectRule?.description || '' : '';
        return `<tr class="subject-row"><td class="left subject-name">${escapeHtml(item.subject?.name || '')}</td><td>${score(item.test1)}</td><td>${score(item.test2)}</td><td>${score(item.test3)}</td><td>${score(item.examination)}</td><td>${subjectComplete ? score(item.total) : ''}</td><td>${subjectComplete ? score(item.percentage) : ''}</td><td>${escapeHtml(grade)}</td><td class="remark">${escapeHtml(remark)}</td></tr>`;
      }
    )
    .join('');

  const allScores = result.scores || [];

  const complete =
    allScores.length > 0 &&
    allScores.every((item: any) => isCompleteSubject(item));

  const overallTotal = complete
    ? allScores.reduce(
        (sum: number, item: any) => sum + Number(item.total),
        0
      )
    : '';

  const overallAverage = complete
    ? Number(result.term_average ?? overallTotal / allScores.length)
    : '';
  const overallGrade = resolveReportCardGrade(overallAverage, complete, gradeRules);

  const isThirdTerm = String(result.term?.name || '')
    .trim()
    .toLowerCase()
    .includes('third');

  const gradeKey = gradeRules.length
    ? gradeRules
        .map(
          (rule: any) =>
            `<tr><td>${escapeHtml(rule.min_score)} - ${escapeHtml(rule.max_score)}</td><td>${escapeHtml(rule.grade)}</td><td>${escapeHtml(rule.remarks || rule.description || '')}</td></tr>`
        )
        .join('')
    : '<tr><td colspan="3">No grading rules configured</td></tr>';

  const sample = prototype
    ? '<div class="sample">SAMPLE / PROTOTYPE - NOT A SCHOOL RECORD</div>'
    : '';

  const photo = student.photo_url
    ? `<img src="${escapeHtml(student.photo_url)}" alt="Student photograph">`
    : '';

  const position = isThirdTerm ? score(result.term_position) : '';
  const termEndDate = formatReportDate(settings.this_term_ends_on || report.this_term_ends_on);
  const nextTermStartDate = formatReportDate(settings.next_term_starts_on || report.next_term_starts_on);

  return `<section class="report-card">
    ${sample}
    <div class="head">
      <div class="logo-box"><img src="${escapeHtml(logo(settings.school_logo))}" alt="School logo"></div>
      <div>
        <h1>${escapeHtml(settings.organization_name || '')}</h1>
        <h1>${escapeHtml(settings.school_name || '')}</h1>
        <p>${escapeHtml(settings.school_address || '')}</p>
        <h2>${escapeHtml(settings.school_section || '')}</h2>
        <h2>PROGRESS REPORT SHEET</h2>
      </div>
      <div class="photo">${photo}</div>
    </div>

    <table class="info">
      <tr>
        <td class="label">Term</td>
        <td>${escapeHtml(displayAcademicTerm(result.term?.name))}</td>
        <td class="label">Academic Session</td>
        <td>${escapeHtml(result.session?.name || '')}</td>
        <td class="label">Position</td>
        <td>${position}</td>
      </tr>
      <tr>
        <td class="label">This term ends on</td>
        <td>${escapeHtml(termEndDate)}</td>
        <td class="label">Next term begins on</td>
        <td colspan="3">${escapeHtml(nextTermStartDate)}</td>
      </tr>
      <tr>
        <td class="label">Name of Child</td>
        <td colspan="5">${escapeHtml(formatStudentName(student))}</td>
      </tr>
      <tr>
        <td class="label">Class</td>
        <td>${escapeHtml(result.class?.name || '')}</td>
        <td class="label">Admission Number</td>
        <td colspan="3">${escapeHtml(student.admission_number || '')}</td>
      </tr>
      <tr>
        <td class="label">Age</td>
        <td>${age(student.date_of_birth)}</td>
        <td colspan="4"></td>
      </tr>
      <tr>
        <td class="label">No. of times school opened</td>
        <td>${score(report.school_open_days)}</td>
        <td class="label">Total Attendance</td>
        <td>${score(totalAttendance)}</td>
        <td class="label">% Attendance</td>
        <td>${attendance}</td>
      </tr>
    </table>

    <div class="section">COGNITIVE (PERFORMANCE IN SUBJECT)</div>

    <table class="cognitive">
      <colgroup><col style="width:25%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:9%"><col style="width:18%"></colgroup>
      <thead>
        <tr>
          <th>SUBJECTS</th>
          <th>1st Test</th>
          <th>2nd Test</th>
          <th>3rd Test</th>
          <th>Exam</th>
          <th>Total</th>
          <th>%</th>
          <th>GRADE</th>
          <th>REMARKS</th>
        </tr>
      </thead>
      <tbody>
        ${subjectRows}
        <tr class="overall">
          <td class="left">OVERALL PERFORMANCE</td>
          <td colspan="4"></td>
          <td>${score(overallTotal)}</td>
          <td>${overallAverage === '' ? '' : overallAverage.toFixed(2)}</td>
          <td>${escapeHtml(overallGrade.grade)}</td>
          <td class="remark">${complete ? escapeHtml(overallGrade.remark) : 'IN PROGRESS'}</td>
        </tr>
      </tbody>
    </table>

    <div class="section overall-heading">OVERALL PERFORMANCE AND ASSESSMENT</div>
    <div class="bottom">
      <div>
        <table class="performance-summary">
          <tbody>
            <tr><td class="label">Overall Average</td><td>${overallAverage === '' ? '' : `${overallAverage.toFixed(2)}%`}</td><td class="label">Grade</td><td>${escapeHtml(overallGrade.grade)}</td></tr>
            <tr><td class="label">Overall Remark</td><td colspan="3">${complete ? escapeHtml(overallGrade.remark) : 'IN PROGRESS'}</td></tr>
            ${isThirdTerm ? `<tr><td class="label">Class Position</td><td>${score(result.term_position)}</td><td class="label">Attendance</td><td>${score(totalAttendance)} / ${score(report.school_open_days)}</td></tr>` : `<tr><td class="label">Attendance</td><td>${score(totalAttendance)} / ${score(report.school_open_days)}</td><td class="label">Attendance %</td><td>${attendance}</td></tr>`}
          </tbody>
        </table>
        <div class="section">BEHAVIOURAL ASSESSMENT</div>
        <table class="behaviour">
          <thead>
            <tr><th></th><th>A</th><th>B</th><th>C</th><th>D</th><th>E</th></tr>
          </thead>
          <tbody>${behaviour}</tbody>
        </table>
      </div>

      <div>
        <div class="section">KEY TO GRADES</div>
        <table>
          <thead><tr><th>Range</th><th>Grade</th><th>Remark</th></tr></thead>
          <tbody>${gradeKey}</tbody>
        </table>
      </div>
    </div>

    <table class="comments">
      <tr>
        <td class="label">Class Teacher's Comment</td>
        <td colspan="5">${escapeHtml(assessment?.teacher_comment || '')}</td>
      </tr>
      <tr>
        <td class="label">Class Teacher's Name</td>
        <td colspan="2">${escapeHtml(report.class_teacher_name || '')}</td>
        <td class="label">Signature</td>
        <td colspan="2"></td>
      </tr>
      <tr>
        <td class="label">Head Teacher's Comment</td>
        <td colspan="5">${escapeHtml(assessment?.head_teacher_comment || '')}</td>
      </tr>
      <tr>
        <td class="label">Head Teacher's Signature</td><td colspan="5"></td>
      </tr>
      <tr>
        <td class="label">Next Term's Fees</td>
        <td colspan="2">${escapeHtml(report.fee?.amount ?? settings.next_term_fees ?? '')}</td>
        <td class="label">Payable on or before</td>
        <td colspan="2">${escapeHtml(report.fee?.payment_deadline ?? settings.payment_deadline ?? '')}</td>
      </tr>
    </table>
  </section>`;
}

export function reportCardsDocument(
  results: any[],
  gradeRules: GradeRule[] = [],
  prototype = false
): string {
  const title =
    results.length === 1
      ? `${formatStudentName(results[0]?.student) || 'Student'} - Progress Report`
      : 'Complete Class Results';

  return `<!doctype html>
<html>
<head>
  <title>${escapeHtml(title)}</title>
  <style>
    @page{size:A4 portrait;margin:20mm 8mm 8mm}
    *{box-sizing:border-box}
    body{font-family:Arial,sans-serif;font-size:10.5px;line-height:1.25;color:#000;margin:0}
    .report-card{break-after:page;page-break-after:always}
    .report-card:last-child{break-after:auto;page-break-after:auto}
    .sample{text-align:center;font-weight:bold;margin-bottom:4px}
    .head{display:grid;grid-template-columns:104px minmax(0,1fr) 82px;align-items:center;text-align:center;margin:4px 0 9px;gap:8px}
    .logo-box{width:104px;height:92px;display:flex;align-items:center;justify-content:center}
    .logo-box img{max-width:96px;max-height:88px;width:auto;height:auto;object-fit:contain}
    .head>div:nth-child(2){min-width:0}
    .photo{width:82px;height:88px;border:1px solid #000;display:flex;align-items:center;justify-content:center}
    .photo img{max-height:86px;max-width:80px;object-fit:contain}
    .head h1,.head h2,.head p{margin:2px 0}
    .head h1{font-size:18px;line-height:1.15;overflow-wrap:anywhere}
    .head h1+h1{font-size:16px}
    .head h2{font-size:13px}
    table{width:100%;border-collapse:collapse}
    td,th{border:1px solid #000;padding:3px;text-align:center;vertical-align:middle;background:#fff;color:#000}
    th{font-weight:bold}
    .left{text-align:left;font-weight:bold}
    .section{text-align:center;font-size:11px;font-weight:bold;margin:8px 0 4px;padding:4px;background:#eee;border:1px solid #000}
    .info td{min-height:17px}
    .info .label{font-weight:bold;text-align:left}
    .info tr:nth-child(3) td:not(.label){font-size:15px;line-height:1.2;font-weight:bold;overflow-wrap:anywhere}
    .cognitive{table-layout:fixed}
    .cognitive th{height:32px;padding:5px 3px}
    .cognitive td{min-height:25px;padding:5px 4px;overflow-wrap:anywhere}
    .cognitive .subject-name{width:25%;overflow-wrap:break-word}
    .cognitive .remark{text-align:left;white-space:normal;overflow-wrap:anywhere}
    .overall td{font-weight:bold}
    .overall-heading{margin-top:9px}
    .bottom{display:grid;grid-template-columns:1.55fr 1fr;gap:12px;margin-top:6px;align-items:start}
    .performance-summary{margin-bottom:6px}
    .performance-summary .label{font-weight:bold;text-align:left;width:24%}
    .performance-summary td{text-align:left;min-height:20px}
    .behaviour td{height:19px}
    .comments{margin-top:11px;table-layout:fixed}
    .comments td{min-height:23px;text-align:left;white-space:normal;overflow-wrap:anywhere}
    .comments .label{width:21%;font-weight:bold}
    .comments tr:first-child td:nth-child(2),.comments tr:nth-child(3) td:nth-child(2){min-height:35px}
    .comments tr:nth-child(2) td,.comments tr:nth-child(4) td{height:28px}
    @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}.report-card{break-inside:avoid}}
  </style>
</head>
<body>
  ${results.map((result) => reportCardDocument(result, gradeRules, prototype)).join('')}
</body>
</html>`;
}

export function paginateBroadsheetStudents<T>(students: T[], rowsPerPage: number): T[][] {
  const maxPageSize = Math.max(1, Math.floor(rowsPerPage));
  if (!students.length) return [[]];
  const pageCount = Math.ceil(students.length / maxPageSize);
  const basePageSize = Math.floor(students.length / pageCount);
  const extraRows = students.length % pageCount;
  const pages: T[][] = [];
  let offset = 0;
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const pageSize = basePageSize + (pageIndex < extraRows ? 1 : 0);
    pages.push(students.slice(offset, offset + pageSize));
    offset += pageSize;
  }
  return pages;
}

export function broadsheetDocument(data: any, prototype = false): string {
  const sample = prototype
    ? '<div class="sample">SAMPLE / PROTOTYPE - NOT A SCHOOL RECORD</div>'
    : '';

  if (Array.isArray(data.subjects) && data.subjects.length) {
    const subjects = data.subjects;
    const subjectPages: any[][] = [];
    for (let index = 0; index < subjects.length; index += 3) {
      subjectPages.push(subjects.slice(index, index + 3));
    }
    const isThirdTerm = String(data.term?.name || '')
      .trim()
      .toLowerCase()
      .includes('third');
    const students = [...(data.students || [])].sort((left: any, right: any) =>
      String(left.student?.first_name || '').localeCompare(String(right.student?.first_name || ''), undefined, { sensitivity: 'base' })
    );
    const schoolSettings = data.school_settings || {};
    const pageHeader = (title: string) => `${sample}<div class="head">${schoolSettings.school_logo ? `<img class="school-logo" src="${escapeHtml(schoolSettings.school_logo)}" alt="School logo">` : ''}<div><h1>${escapeHtml(schoolSettings.organization_name || '')}</h1><h2>${escapeHtml(schoolSettings.school_name || '')}</h2><p>${escapeHtml(schoolSettings.school_address || '')}</p><p>${escapeHtml(schoolSettings.school_section || '')}</p><strong>${title}</strong></div></div><div class="context"><span>Class: <strong>${escapeHtml(data.class?.name || '')}</strong></span><span>Session: <strong>${escapeHtml(data.session?.name || '')}</strong></span><span>Term: <strong>${escapeHtml(displayAcademicTerm(data.term?.name))}</strong></span></div>`;
    const identityHeaders = '<th rowspan="2">S/N</th><th rowspan="2">NAME OF PUPILS</th><th rowspan="2">ADMISSION NO.</th>';
    const identityCells = (item: any, index: number) => `<td>${index + 1}</td><td class="name">${escapeHtml(formatStudentName(item.student))}</td><td>${escapeHtml(item.student?.admission_number || '')}</td>`;
    const studentPages = paginateBroadsheetStudents(students, 15);
    const studentPageOffsets: number[] = [];
    let studentOffset = 0;
    studentPages.forEach((pageStudents) => {
      studentPageOffsets.push(studentOffset);
      studentOffset += pageStudents.length;
    });
    const pages = subjectPages.flatMap((pageSubjects, pageIndex) => studentPages.map((pageStudents, studentPageIndex) => {
      const subjectHeaders = pageSubjects.map((subject: any) => `<th class="group" colspan="6">${escapeHtml(subject.name || 'SUBJECT')}</th>`).join('');
      const assessmentHeaders = pageSubjects.map(() => '<th>1st Test</th><th>2nd Test</th><th>3rd Test</th><th>Exam</th><th>Total</th><th>%</th>').join('');
      const firstStudentIndex = studentPageOffsets[studentPageIndex];
      const rows = pageStudents.map((item: any, pageRowIndex: number) => {
        const index = firstStudentIndex + pageRowIndex;
        const subjectCells = pageSubjects.map((subject: any) => {
          const saved = item.scores?.[subject.id];
          return `<td>${score(saved?.test1)}</td><td>${score(saved?.test2)}</td><td>${score(saved?.test3)}</td><td>${score(saved?.examination)}</td><td>${score(saved?.total)}</td><td>${score(saved?.percentage)}</td>`;
        }).join('');
        return `<tr>${identityCells(item, index)}${subjectCells}</tr>`;
      }).join('');
      const firstNumber = firstStudentIndex + 1;
      const lastNumber = firstStudentIndex + pageStudents.length;
      return `<section class="horizontal-page">${pageHeader(`FULL CLASS BROADSHEET — SUBJECTS ${pageIndex * 3 + 1}-${pageIndex * 3 + pageSubjects.length} · STUDENTS ${firstNumber}-${lastNumber}`)}<table class="matrix"><colgroup><col class="serial"><col class="student"><col class="admission">${pageSubjects.map(() => '<col class="score-column">'.repeat(6)).join('')}</colgroup><thead><tr>${identityHeaders}${subjectHeaders}</tr><tr>${assessmentHeaders}</tr></thead><tbody>${rows}</tbody></table></section>`;
    })).join('');
    const summaryPages = studentPages.map((pageStudents, pageIndex) => {
      const firstStudentIndex = studentPageOffsets[pageIndex];
      const summaryRows = pageStudents.map((item: any, pageRowIndex: number) => {
        const index = firstStudentIndex + pageRowIndex;
        const savedScores = subjects.map(
          (subject: any) => item.scores?.[subject.id]
        );

        const complete =
          savedScores.length > 0 &&
          savedScores.every(
            (saved: any) => saved && hasValue(saved.total)
          );

        const grandTotal = complete
          ? savedScores.reduce(
              (total: number, saved: any) => total + Number(saved.total),
              0
            )
          : null;

        const average =
          item.result?.term_average ??
          (complete ? grandTotal / subjects.length : null);

        const allTestComponentsPresent =
          savedScores.length > 0 &&
          savedScores.every(
            (saved: any) =>
              saved &&
              hasValue(saved.test1) &&
              hasValue(saved.test2) &&
              hasValue(saved.test3)
          );

        const allExamComponentsPresent =
          savedScores.length > 0 &&
          savedScores.every(
            (saved: any) => saved && hasValue(saved.examination)
          );

        const allThirdTestComponentsPresent =
          savedScores.length > 0 &&
          savedScores.every(
            (saved: any) => saved && hasValue(saved.test3)
          );

        const totalTest = allTestComponentsPresent
          ? savedScores.reduce(
              (total: number, saved: any) =>
                total +
                Number(saved.test1) +
                Number(saved.test2) +
                Number(saved.test3),
              0
            )
          : null;

        const examTotal = allExamComponentsPresent
          ? savedScores.reduce(
              (total: number, saved: any) =>
                total + Number(saved.examination),
              0
            )
          : null;

        const thirdTestTotal = allThirdTestComponentsPresent
          ? savedScores.reduce(
              (total: number, saved: any) => total + Number(saved.test3),
              0
            )
          : null;

        return `<tr>${identityCells(item, index)}<td>${score(thirdTestTotal)}</td><td>${score(totalTest)}</td><td>${score(examTotal)}</td><td>${score(grandTotal)}</td><td>${average == null ? '' : Number(average).toFixed(2)}</td>${isThirdTerm ? `<td>${score(item.result?.term_position)}</td>` : ''}<td class="comment">${escapeHtml(item.teacher_comment || '')}</td></tr>`;
      }).join('');
      const summaryColumnCount = isThirdTerm ? 7 : 6;
      const summaryColumns = `<col style="width:15mm"><col style="width:18mm"><col style="width:15mm"><col style="width:18mm"><col style="width:18mm">${isThirdTerm ? '<col style="width:17mm">' : ''}<col class="comment-column">`;
      const firstNumber = firstStudentIndex + 1;
      const lastNumber = firstStudentIndex + pageStudents.length;
      return `<section class="horizontal-page">${pageHeader(`FULL CLASS BROADSHEET — FINAL SUMMARY · STUDENTS ${firstNumber}-${lastNumber}`)}<table class="matrix summary-matrix"><colgroup><col class="serial"><col class="student"><col class="admission">${summaryColumns}</colgroup><thead><tr>${identityHeaders}<th colspan="${summaryColumnCount}">FINAL RESULT</th></tr><tr><th>3rd Test</th><th>Total Test</th><th>Exam</th><th>Total</th><th>Overall %</th>${isThirdTerm ? '<th>Position</th>' : ''}<th>Teacher's Comment</th></tr></thead><tbody>${summaryRows}</tbody></table></section>`;
    }).join('');

    return `<!doctype html>
<html>
<head>
  <title>Full Class Broadsheet</title>
  <style>
    @page{size:A4 landscape;margin:8mm}
    *{box-sizing:border-box}
    html,body{width:100%;height:100%;margin:0}
    body{font-family:Arial,sans-serif;font-size:11px;color:#000}
    .sample{text-align:center;font-weight:bold;font-size:10px;margin:0 0 2mm}
    .horizontal-page{break-after:page;page-break-after:always;width:100%;height:194mm;min-height:194mm;display:flex;flex-direction:column;overflow:hidden}
    .horizontal-page:last-child{break-after:auto;page-break-after:auto}
    .head{display:flex;align-items:center;justify-content:center;gap:5mm;text-align:center;margin-bottom:2mm;flex:0 0 auto;min-height:22mm}.school-logo{width:21mm;height:21mm;object-fit:contain}
    .head h1,.head h2,.head p{margin:1px}
    .head h1{font-size:19px;font-weight:800}.head h2{font-size:16px;margin:1px;font-weight:700}.head p{font-size:10px;line-height:1.2}
    .head strong{display:block;font-size:14px;margin-top:1mm}
    .context{display:flex;justify-content:space-between;gap:4mm;border:1.4px solid #000;padding:2mm 3mm;margin-bottom:2mm;font-size:10px;flex:0 0 auto}
    .matrix{width:100%;height:100%;flex:1 1 auto;border-collapse:collapse;table-layout:fixed;break-inside:auto;page-break-inside:auto}
    th,td{border:1.2px solid #000;padding:1.2mm;text-align:center;white-space:nowrap;background:#fff;font-size:11px;line-height:1.2}
    th{font-weight:700;font-size:11px}
    .matrix thead{display:table-header-group}
    .matrix tbody{display:table-row-group}
    .matrix tbody tr{height:10mm;break-inside:avoid;page-break-inside:avoid}
    .name{text-align:left;font-weight:700;white-space:normal;font-size:12px}
    .serial{width:8mm}.student{width:47mm}.admission{width:24mm}.score-column{width:11mm}
    .comment{text-align:left;white-space:normal;overflow-wrap:anywhere;line-height:1.15}
    .comment-column{width:auto}
    .matrix thead{display:table-header-group}
    tr{break-inside:avoid;page-break-inside:avoid}
    .group{font-size:12px;font-weight:700;white-space:normal}
    .summary-matrix td:last-child{white-space:normal;overflow-wrap:anywhere}
    @media print{html,body{height:auto}.horizontal-page{break-inside:avoid-page;page-break-inside:avoid}.matrix{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style>
</head>
<body>
  ${pages}
  ${summaryPages}
</body>
</html>`;
  }

  const rows = (data.students || [])
    .map((item: any, index: number) => {
      const saved = item.score;

      return `<tr>
        <td>${index + 1}</td>
        <td class="name">${escapeHtml(formatStudentName(item.student))}</td>
        <td>${score(saved?.test1)}</td>
        <td>${score(saved?.test2)}</td>
        <td>${score(saved?.test3)}</td>
        <td>${score(saved?.examination)}</td>
        <td>${saved ? score(saved.total) : ''}</td>
        <td>${saved?.percentage === null || saved?.percentage === undefined ? '' : score(saved.percentage)}</td>
      </tr>`;
    })
    .join('');
  const schoolSettings = data.school_settings || {};
  const schoolLogo = schoolSettings.school_logo
    ? `<img src="${escapeHtml(schoolSettings.school_logo)}" alt="School logo" style="max-width:18mm;max-height:18mm;object-fit:contain">`
    : '';

  return `<!doctype html>
<html>
<head>
  <title>Class Broadsheet</title>
  <style>
    @page{size:A3 landscape;margin:8mm}
    *{box-sizing:border-box}
    body{font-family:Arial,sans-serif;font-size:11px;color:#000;margin:0}
    .sample{text-align:center;font-weight:bold;margin-bottom:4px}
    .head{text-align:center;margin-bottom:5px}
    .head h1,.head p{margin:1px}
    .head h1{font-size:17px;font-weight:bold}
    .context{display:flex;justify-content:space-between;border:1px solid #000;padding:5px;margin-bottom:6px;font-size:11px}
    .wrap{overflow:visible}
    table{width:100%;border-collapse:collapse;table-layout:auto}
    th,td{border:1px solid #000;padding:4px;text-align:center;white-space:nowrap;font-size:11px}
    th{font-weight:bold;background:#fff}
    .name{text-align:left;min-width:145px;font-weight:bold;font-size:12px}
    thead{display:table-header-group}
    tr{break-inside:avoid}
    .group{font-size:12px;font-weight:bold}
    @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style>
</head>
<body>
  ${sample}
  <div class="head">
    ${schoolLogo}
    <h1>${escapeHtml(schoolSettings.organization_name || '')} ${escapeHtml(schoolSettings.school_name || '')}</h1>
    <p>${escapeHtml(schoolSettings.school_address || '')}</p>
    <p>${escapeHtml(schoolSettings.school_section || '')}</p>
    <p>CLASS BROADSHEET</p>
  </div>
  <div class="context">
    <span>Class: <strong>${escapeHtml(data.class?.name || '')}</strong></span>
    <span>Session: <strong>${escapeHtml(data.session?.name || '')}</strong></span>
    <span>Term: <strong>${escapeHtml(displayAcademicTerm(data.term?.name))}</strong></span>
    <span>Subject: <strong>${escapeHtml(data.subject?.name || '')}</strong></span>
  </div>
  <div class="wrap">
    <table>
      <thead>
        <tr>
          <th rowspan="2">S/N</th>
          <th rowspan="2">NAME OF PUPILS</th>
          <th class="group" colspan="6">${escapeHtml(data.subject?.name || 'SUBJECT')}</th>
        </tr>
        <tr>
          <th>1st Test</th>
          <th>2nd Test</th>
          <th>3rd Test</th>
          <th>Exam</th>
          <th>Total</th>
          <th>%</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  </div>
</body>
</html>`;
}

export function openPrintableDocument(
  html: string,
  width = 1100,
  height = 900
) {
  const popup = window.open(
    '',
    '_blank',
    `width=${width},height=${height}`
  );

  if (!popup) return false;

  popup.document.write(html);
  popup.document.close();
  popup.focus();

  window.setTimeout(() => popup.print(), 300);

  return true;
}
