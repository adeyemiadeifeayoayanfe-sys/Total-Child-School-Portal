import { Router, Request, Response, NextFunction } from 'express';
import { supabaseAdmin } from '../config/supabase';
import { authenticate, authorizeAdmin, authorizeSuperAdmin, authorizeTeacher } from '../middleware/auth';
import { validate } from '../middleware/validation';
import { AppError, NotFoundError, ForbiddenError } from '../middleware/errorHandler';
import { submitBroadsheetSchema, submitClassBroadsheetSchema, classBroadsheetActionSchema, revokeClassBroadsheetSchema, returnBroadsheetSchema, approveBroadsheetSchema } from '../validators/broadsheet';
import { submitBroadsheet, submitClassBroadsheet, returnClassBroadsheet, approveClassBroadsheet, revokeClassBroadsheetApproval, resubmitRevokedClassBroadsheet, getBroadsheets, getClassBroadsheetReviews, getBroadsheetById, getPrintableBroadsheet, getBroadsheetPreview, getFullPrintableBroadsheet, checkAllBroadsheetsSubmitted } from '../services/broadsheetService';
import { getTeacherRecordForUser } from '../services/accessService';
import { getTeacherAssignments } from '../services/teacherService';

const router = Router();

/**
 * GET /api/broadsheets
 * List all broadsheets with filters
 */
router.get('/', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.user?.role !== 'admin' && req.user?.role !== 'super_admin' && req.user?.role !== 'teacher') {
      throw new ForbiddenError('You do not have permission to view broadsheets');
    }

    let teacherId: string | undefined;
    if (req.user?.role === 'teacher') {
      const teacher = await getTeacherRecordForUser(req.authUserId!);
      teacherId = teacher.id;
    }

    const filters = {
      class_id: req.query.class_id as string,
      subject_id: req.query.subject_id as string,
      session_id: req.query.session_id as string,
      term_id: req.query.term_id as string,
      teacher_id: teacherId || (req.query.teacher_id as string),
      status: req.query.status as string,
    };

    const broadsheets = await getBroadsheets(filters);
    if (teacherId) {
      const { data: currentTerm } = await supabaseAdmin
        .from('terms')
        .select('id, session_id, academic_sessions!inner(is_current)')
        .eq('is_current', true)
        .eq('academic_sessions.is_current', true)
        .maybeSingle();
      if (!currentTerm) {
        res.json({ success: true, data: broadsheets });
        return;
      }
      const assignments = await getTeacherAssignments(teacherId);
      const currentAssignments = (assignments.subjectAssignments || []).filter((assignment: any) =>
        assignment.session_id === currentTerm.session_id &&
        (!filters.class_id || assignment.class_id === filters.class_id) &&
        (!filters.subject_id || assignment.subject_id === filters.subject_id),
      );
      const classIds = [...new Set(currentAssignments.map((assignment: any) => assignment.class_id))];
      const subjectIds = [...new Set(currentAssignments.map((assignment: any) => assignment.subject_id))];
      const { data: activeClassSubjects } = classIds.length && subjectIds.length
        ? await supabaseAdmin.from('class_subject_assignments').select('class_id, subject_id').eq('session_id', currentTerm.session_id).eq('is_active', true).in('class_id', classIds).in('subject_id', subjectIds)
        : { data: [] };
      const activeKeys = new Set((activeClassSubjects || []).map((item: any) => `${item.class_id}:${item.subject_id}`));
      const virtualDrafts = currentAssignments
        .filter((assignment: any) => activeKeys.has(`${assignment.class_id}:${assignment.subject_id}`))
        .filter((assignment: any) => !broadsheets.some((sheet: any) => sheet.class_id === assignment.class_id && sheet.subject_id === assignment.subject_id && sheet.session_id === currentTerm.session_id && sheet.term_id === currentTerm.id))
        .map((assignment: any) => ({
          id: `preview:${assignment.class_id}:${assignment.subject_id}:${currentTerm.id}`,
          class_id: assignment.class_id,
          subject_id: assignment.subject_id,
          session_id: currentTerm.session_id,
          term_id: currentTerm.id,
          teacher_id: teacherId,
          status: 'draft',
          submitted_at: null,
          approved_at: null,
          returned_at: null,
          return_reason: null,
          class: assignment.class,
          subject: assignment.subject,
        }));
      broadsheets.unshift(...virtualDrafts);
    }
    res.json({
      success: true,
      data: broadsheets,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/preview', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const teacher = req.user?.role === 'teacher' ? await getTeacherRecordForUser(req.authUserId!) : undefined;
    if (!teacher && req.user?.role !== 'admin' && req.user?.role !== 'super_admin') throw new ForbiddenError('You do not have permission to preview this broadsheet');
    const data = await getBroadsheetPreview(req.query as any, teacher?.id);
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

router.get('/full-preview', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const teacher = req.user?.role === 'teacher' ? await getTeacherRecordForUser(req.authUserId!) : undefined;
    if (!teacher && req.user?.role !== 'admin' && req.user?.role !== 'super_admin') throw new ForbiddenError('You do not have permission to preview this broadsheet');
    const data = await getFullPrintableBroadsheet(req.query as any, teacher?.id);
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

router.get('/class-review', authenticate, authorizeAdmin, async (_req: Request, res: Response, next: NextFunction) => {
  try { res.json({ success: true, data: await getClassBroadsheetReviews() }); }
  catch (error) { next(error); }
});

/**
 * GET /api/broadsheets/:id
 * Get broadsheet details
 */
router.get('/:id', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (req.user?.role === 'teacher') {
      const teacher = await getTeacherRecordForUser(req.authUserId!);
      const broadsheet = await getBroadsheetById(req.params.id, teacher.id);
      res.json({ success: true, data: broadsheet });
      return;
    }
    if (req.user?.role !== 'admin' && req.user?.role !== 'super_admin') throw new ForbiddenError('You do not have permission to view this broadsheet');
    const broadsheet = await getBroadsheetById(req.params.id);
    res.json({ success: true, data: broadsheet });
  } catch (error) { next(error); }
});

router.get('/:id/print', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const teacher = req.user?.role === 'teacher' ? await getTeacherRecordForUser(req.authUserId!) : undefined;
    if (!teacher && req.user?.role !== 'admin' && req.user?.role !== 'super_admin') throw new ForbiddenError('You do not have permission to print this broadsheet');
    const data = await getPrintableBroadsheet(req.params.id, teacher?.id);
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

/**
 * POST /api/broadsheets/submit
 * Submit broadsheet (Teacher)
 */
router.post('/submit', authenticate, authorizeTeacher, validate(submitBroadsheetSchema), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const teacher = await getTeacherRecordForUser(req.authUserId!);

    const broadsheet = await submitBroadsheet(
      req.body,
      teacher.id,
      req.authUserId!
    );
    res.json({
      success: true,
      data: broadsheet,
    });
  } catch (error) {
    next(error);
  }
});

router.post('/submit-class', authenticate, authorizeTeacher, validate(submitClassBroadsheetSchema), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const teacher = await getTeacherRecordForUser(req.authUserId!);
    const data = await submitClassBroadsheet(req.body, teacher.id, req.authUserId!);
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

router.post('/approve-class', authenticate, authorizeAdmin, validate(classBroadsheetActionSchema), async (req: Request, res: Response, next: NextFunction) => {
  try { res.json({ success: true, data: await approveClassBroadsheet(req.body, req.authUserId!) }); }
  catch (error) { next(error); }
});

router.post('/resubmit-revoked-class', authenticate, authorizeAdmin, validate(classBroadsheetActionSchema), async (req: Request, res: Response, next: NextFunction) => {
  try { res.json({ success: true, data: await resubmitRevokedClassBroadsheet(req.body, req.authUserId!) }); }
  catch (error) { next(error); }
});

router.post('/revoke-class-approval', authenticate, authorizeSuperAdmin, validate(revokeClassBroadsheetSchema), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { class_id, session_id, term_id, reason } = req.body;
    const actorRole = req.user?.roles?.includes('super_admin') ? 'super_admin' : req.user!.role;
    const data = await revokeClassBroadsheetApproval({ class_id, session_id, term_id }, reason, req.authUserId!, actorRole);
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

router.post('/return-class', authenticate, authorizeAdmin, validate(classBroadsheetActionSchema.extend({ return_reason: returnBroadsheetSchema.shape.return_reason })), async (req: Request, res: Response, next: NextFunction) => {
  try { const { class_id, session_id, term_id, return_reason } = req.body; res.json({ success: true, data: await returnClassBroadsheet({ class_id, session_id, term_id }, return_reason, req.authUserId!) }); }
  catch (error) { next(error); }
});

/**
 * POST /api/broadsheets/:id/return
 * Return broadsheet to teacher (Admin)
 */
router.post('/:id/return', authenticate, authorizeAdmin, validate(returnBroadsheetSchema), async (req: Request, res: Response, next: NextFunction) => {
  next(new AppError('Individual subject broadsheets cannot be returned separately. Use the complete class broadsheet action.', 409));
});

/**
 * POST /api/broadsheets/:id/approve
 * Approve broadsheet (Admin)
 */
router.post('/:id/approve', authenticate, authorizeAdmin, async (req: Request, res: Response, next: NextFunction) => {
  next(new AppError('Individual subject broadsheets cannot be approved separately. Approve the complete class broadsheet.', 409));
});

/**
 * GET /api/broadsheets/check/:classId/:sessionId/:termId
 * Check if all broadsheets are submitted
 */
router.get('/check/:classId/:sessionId/:termId', authenticate, authorizeAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const check = await checkAllBroadsheetsSubmitted(
      req.params.classId,
      req.params.sessionId,
      req.params.termId
    );
    res.json({
      success: true,
      data: check,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
