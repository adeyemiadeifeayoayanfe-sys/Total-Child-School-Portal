import { Router, Request, Response, NextFunction } from 'express';
import { supabaseAdmin } from '../config/supabase';
import { authenticate, authorizeAdmin, authorizeSuperAdmin } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { isValidSchoolDate } from '../utils/reportCardSettings';
import { getSchoolSettings, updateSchoolSettings, setCurrentSession, setCurrentTerm, setAssessmentStage, getGradingRules, createGradingRule, updateGradingRule, deleteGradingRule } from '../services/settingsService';

const router = Router();

/**
 * GET /api/settings
 * Get school settings
 */
router.get('/', authenticate, authorizeAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const settings = await getSchoolSettings();
    res.json({
      success: true,
      data: settings,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /api/settings
 * Update school settings (Super Admin)
 */
router.put('/', authenticate, authorizeSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    for (const key of ['this_term_ends_on', 'next_term_starts_on']) {
      if (!(key in req.body) || req.body[key] === null || req.body[key] === '') continue;
      const value = req.body[key];
      if (!isValidSchoolDate(value)) {
        throw new AppError(`${key} must be a valid date in YYYY-MM-DD format`, 400);
      }
    }
    const settings = await updateSchoolSettings(req.body, req.authUserId!);
    res.json({
      success: true,
      data: settings,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/term-report-settings', authenticate, authorizeAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { session_id, term_id } = req.query;
    const { data, error } = await supabaseAdmin.from('term_report_settings').select('*').eq('session_id', session_id as string).eq('term_id', term_id as string).maybeSingle();
    if (error) throw new AppError('Failed to load term report settings', 500);
    res.json({ success: true, data: data || { session_id, term_id, school_open_days: null, allow_teacher_attendance_editing: false } });
  } catch (error) { next(error); }
});

router.put('/term-report-settings', authenticate, authorizeSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { session_id, term_id, school_open_days, allow_teacher_attendance_editing } = req.body;
    if (!session_id || !term_id || (school_open_days !== null && school_open_days !== undefined && (!Number.isInteger(school_open_days) || school_open_days < 0)) || typeof allow_teacher_attendance_editing !== 'boolean') throw new AppError('Session, term, valid optional opening days, and attendance setting are required', 400);
    const { data, error } = await supabaseAdmin.from('term_report_settings').upsert({ session_id, term_id, school_open_days, allow_teacher_attendance_editing, updated_by: req.authUserId! }, { onConflict: 'session_id,term_id' }).select().single();
    if (error) throw new AppError(error.message, 500);
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

router.get('/class-fee-schedules', authenticate, authorizeAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { class_id, session_id, term_id } = req.query;
    const { data, error } = await supabaseAdmin.from('class_fee_schedules').select('*').eq('class_id', class_id as string).eq('session_id', session_id as string).eq('term_id', term_id as string).maybeSingle();
    if (error) throw new AppError('Failed to load class fee schedule', 500);
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

router.put('/class-fee-schedules', authenticate, authorizeSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { class_id, session_id, term_id, amount, payment_deadline } = req.body;
    if (!class_id || !session_id || !term_id || !Number.isFinite(amount) || amount < 0) throw new AppError('Class, session, term, and a non-negative fee amount are required', 400);
    const { data, error } = await supabaseAdmin.from('class_fee_schedules').upsert({ class_id, session_id, term_id, amount, payment_deadline: payment_deadline || null, updated_by: req.authUserId! }, { onConflict: 'class_id,session_id,term_id' }).select().single();
    if (error) throw new AppError(error.message, 500);
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

/**
 * POST /api/settings/set-current-session
 * Set current session (Super Admin)
 */
router.post('/set-current-session', authenticate, authorizeSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { session_id } = req.body;
    const session = await setCurrentSession(session_id, req.authUserId!);
    res.json({
      success: true,
      data: session,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/settings/set-current-term
 * Set current term (Super Admin)
 */
router.post('/set-current-term', authenticate, authorizeSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { term_id } = req.body;
    const term = await setCurrentTerm(term_id, req.authUserId!);
    res.json({
      success: true,
      data: term,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/settings/set-assessment-stage
 * Set assessment stage (Super Admin)
 */
router.post('/set-assessment-stage', authenticate, authorizeSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { term_id, stage } = req.body;
    const term = await setAssessmentStage(term_id, stage, req.authUserId!);
    res.json({
      success: true,
      data: term,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/settings/grading-rules
 * Get grading rules
 */
router.get('/grading-rules', authenticate, authorizeAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rules = await getGradingRules();
    res.json({
      success: true,
      data: rules,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/settings/grading-rules
 * Create grading rule (Super Admin)
 */
router.post('/grading-rules', authenticate, authorizeSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rule = await createGradingRule(req.body, req.authUserId!);
    res.status(201).json({
      success: true,
      data: rule,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /api/settings/grading-rules/:id
 * Update grading rule (Super Admin)
 */
router.put('/grading-rules/:id', authenticate, authorizeSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rule = await updateGradingRule(req.params.id, req.body, req.authUserId!);
    res.json({
      success: true,
      data: rule,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /api/settings/grading-rules/:id
 * Delete grading rule (Super Admin)
 */
router.delete('/grading-rules/:id', authenticate, authorizeSuperAdmin, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await deleteGradingRule(req.params.id, req.authUserId!);
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
