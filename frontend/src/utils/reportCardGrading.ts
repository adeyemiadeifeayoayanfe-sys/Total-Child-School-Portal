export interface ReportCardGradeRule {
  grade: string;
  min_score: number | string;
  max_score: number | string;
  remarks?: string | null;
  description?: string | null;
}

export function resolveReportCardGrade(
  average: unknown,
  complete: boolean,
  rules: ReportCardGradeRule[]
): { grade: string; remark: string } {
  if (!complete || average === null || average === undefined || average === '') {
    return { grade: '', remark: '' };
  }

  const numericAverage = typeof average === 'number' ? average : Number(average);
  if (!Number.isFinite(numericAverage)) return { grade: '', remark: '' };

  const matchingRule = rules.find((rule) => {
    const minimum = Number(rule.min_score);
    const maximum = Number(rule.max_score);
    return Number.isFinite(minimum) && Number.isFinite(maximum) &&
      numericAverage >= minimum && numericAverage <= maximum;
  });

  return {
    grade: matchingRule?.grade || '',
    remark: matchingRule?.remarks || matchingRule?.description || '',
  };
}
