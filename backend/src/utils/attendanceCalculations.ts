export function calculateAttendancePercentage(attended: number | null | undefined, openingDays: number | null | undefined): number | null {
  if (typeof attended !== 'number' || !Number.isInteger(attended) || attended < 0) return null;
  if (typeof openingDays !== 'number' || !Number.isInteger(openingDays) || openingDays <= 0 || attended > openingDays) return null;
  return Number(((attended / openingDays) * 100).toFixed(2));
}

export function isAttendanceWithinOpeningDays(attended: number, openingDays: number | null): boolean {
  return Number.isInteger(attended) && attended >= 0 && openingDays !== null && attended <= openingDays;
}
