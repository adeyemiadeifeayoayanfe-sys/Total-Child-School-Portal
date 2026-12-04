export const ASSESSMENT_COMPONENTS = [
  { key: 'test1', label: 'First Test', maximum: 20 },
  { key: 'test2', label: 'Second Test', maximum: 20 },
  { key: 'test3', label: 'Third Test', maximum: 20 },
  { key: 'examination', label: 'Examination', maximum: 40 },
] as const;

export type AssessmentComponent = typeof ASSESSMENT_COMPONENTS[number]['key'];
export type ScoreComponents = Partial<Record<AssessmentComponent, number | null>>;

export function getMissingScoreComponents(score?: ScoreComponents | null): AssessmentComponent[] {
  return ASSESSMENT_COMPONENTS
    .filter(({ key, maximum }) => {
      const value = score?.[key];
      return typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > maximum;
    })
    .map(({ key }) => key);
}

export function calculateSubjectTotal(score?: ScoreComponents | null): number | null {
  if (getMissingScoreComponents(score).length > 0) return null;
  return ASSESSMENT_COMPONENTS.reduce((total, { key }) => total + (score?.[key] as number), 0);
}

export function calculateTermAverage(subjectScores: ScoreComponents[]): number | null {
  if (subjectScores.length === 0) return null;
  const totals = subjectScores.map(calculateSubjectTotal);
  if (totals.some((total) => total === null)) return null;
  return (totals as number[]).reduce((sum, total) => sum + total, 0) / totals.length;
}

export function calculateCumulativeAverage(first: number | null | undefined, second: number | null | undefined, third: number | null | undefined): number | null {
  if (![first, second, third].every((value) => typeof value === 'number' && Number.isFinite(value))) return null;
  return ((first as number) + (second as number) + (third as number)) / 3;
}

export function compareStudentsByFirstName(left: Record<string, unknown>, right: Record<string, unknown>): number {
  const firstNameOrder = String(left.first_name || '').trim().localeCompare(String(right.first_name || '').trim(), undefined, { sensitivity: 'base' });
  if (firstNameOrder !== 0) return firstNameOrder;
  return String(left.last_name || '').trim().localeCompare(String(right.last_name || '').trim(), undefined, { sensitivity: 'base' });
}

export function calculateCompetitionPositions(rows: Array<{ student_id: string; average: number | null }>, enrolledStudentIds: string[]): Map<string, number | null> {
  const averages = new Map(rows.filter((row) => typeof row.average === 'number' && Number.isFinite(row.average)).map((row) => [row.student_id, row.average as number]));
  const complete = enrolledStudentIds.length > 0 && enrolledStudentIds.every((studentId) => averages.has(studentId));
  return new Map(enrolledStudentIds.map((studentId) => {
    const average = averages.get(studentId);
    if (!complete || average === undefined) return [studentId, null];
    return [studentId, 1 + [...averages.values()].filter((other) => other > average).length];
  }));
}
