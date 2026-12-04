import { supabaseAdmin } from '../config/supabase';
import { AppError } from '../middleware/errorHandler';
import { ClassTeacherIdentity, ClassTeacherResolution, resolveClassTeacherAssignment } from '../utils/classTeacherResolution';

export async function getTeacherIdentities(teacherIds: string[]): Promise<Map<string, ClassTeacherIdentity>> {
  const uniqueIds = [...new Set(teacherIds.filter(Boolean))];
  if (!uniqueIds.length) return new Map();
  const { data: teachers, error: teacherError } = await supabaseAdmin
    .from('teachers')
    .select('id, user_id, is_active')
    .in('id', uniqueIds);
  if (teacherError) throw new AppError('Failed to resolve teacher records', 500);
  const userIds = (teachers || []).map((teacher: any) => teacher.user_id);
  const { data: profiles, error: profileError } = userIds.length
    ? await supabaseAdmin.from('profiles').select('user_id, first_name, middle_name, last_name').in('user_id', userIds)
    : { data: [], error: null };
  if (profileError) throw new AppError('Failed to resolve teacher profiles', 500);
  const profileByUserId = new Map((profiles || []).map((profile: any) => [profile.user_id, profile]));
  return new Map((teachers || []).map((teacher: any) => [teacher.id, {
    id: teacher.id,
    is_active: Boolean(teacher.is_active),
    profile: profileByUserId.get(teacher.user_id) || null,
  }]));
}

export async function getClassTeacherResolutions(classIds: string[], sessionId: string): Promise<Map<string, ClassTeacherResolution>> {
  const uniqueClassIds = [...new Set(classIds.filter(Boolean))];
  if (!uniqueClassIds.length) return new Map();
  const { data: assignments, error } = await supabaseAdmin
    .from('teacher_class_assignments')
    .select('class_id, session_id, teacher_id, is_class_teacher, unassigned_at')
    .in('class_id', uniqueClassIds)
    .eq('session_id', sessionId)
    .eq('is_class_teacher', true);
  if (error) throw new AppError('Failed to load session class-teacher assignments', 500);
  const teachers = await getTeacherIdentities((assignments || []).map((item: any) => item.teacher_id));
  return new Map(uniqueClassIds.map((classId) => [classId, resolveClassTeacherAssignment(assignments || [], teachers, classId, sessionId)]));
}

export async function getClassTeacherResolution(classId: string, sessionId: string): Promise<ClassTeacherResolution> {
  const resolutions = await getClassTeacherResolutions([classId], sessionId);
  return resolutions.get(classId)!;
}
