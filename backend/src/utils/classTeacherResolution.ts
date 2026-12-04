export interface ClassTeacherIdentity {
  id: string;
  is_active: boolean;
  profile: { first_name?: string | null; middle_name?: string | null; last_name?: string | null } | null;
}

export interface ClassTeacherResolution {
  class_id: string;
  session_id: string;
  status: 'assigned' | 'unassigned' | 'inactive' | 'ambiguous';
  teacher_id: string | null;
  display_name: string | null;
  teacher: ClassTeacherIdentity | null;
}

export function resolveClassTeacherAssignment(
  assignments: Array<{ class_id: string; session_id: string; teacher_id: string; is_class_teacher: boolean; unassigned_at?: string | null }>,
  teachers: Map<string, ClassTeacherIdentity>,
  classId: string,
  sessionId: string
): ClassTeacherResolution {
  const matches = assignments.filter((item) =>
    item.class_id === classId && item.session_id === sessionId && item.is_class_teacher && !item.unassigned_at
  );
  if (!matches.length) return { class_id: classId, session_id: sessionId, status: 'unassigned', teacher_id: null, display_name: null, teacher: null };
  if (matches.length > 1) return { class_id: classId, session_id: sessionId, status: 'ambiguous', teacher_id: null, display_name: null, teacher: null };
  const assignment = matches[0];
  const teacher = teachers.get(assignment.teacher_id);
  if (!teacher?.is_active) return { class_id: classId, session_id: sessionId, status: 'inactive', teacher_id: assignment.teacher_id, display_name: null, teacher: teacher || null };
  const displayName = [teacher.profile?.first_name, teacher.profile?.middle_name, teacher.profile?.last_name]
    .filter((part) => typeof part === 'string' && part.trim())
    .join(' ');
  return { class_id: classId, session_id: sessionId, status: 'assigned', teacher_id: teacher.id, display_name: displayName || null, teacher };
}
