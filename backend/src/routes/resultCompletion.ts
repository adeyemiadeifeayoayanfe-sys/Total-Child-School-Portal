import { Router, Request, Response, NextFunction } from 'express';
import { authenticate, authorize } from '../middleware/auth';
import { validate, validateQuery } from '../middleware/validation';
import { z } from 'zod';
import { getResultCompletion, saveResultCompletion } from '../services/resultCompletionService';

const contextSchema = z.object({ class_id: z.string().uuid(), session_id: z.string().uuid(), term_id: z.string().uuid() });
const saveSchema = contextSchema.extend({ entries: z.array(z.object({ student_id: z.string().uuid(), total_attendance: z.number().int().nonnegative().optional().nullable(), behaviour: z.record(z.string(), z.string().nullable()).optional(), teacher_comment: z.string().optional().nullable(), head_teacher_comment: z.string().optional().nullable(), fee_override: z.object({ amount: z.number().nonnegative(), payment_deadline: z.string().optional().nullable(), reason: z.string().min(1) }).optional() })).min(1) });

const router = Router();
router.get('/', authenticate, authorize('teacher', 'admin', 'super_admin'), validateQuery(contextSchema), async (req: Request, res: Response, next: NextFunction) => {
  try { res.json({ success: true, data: await getResultCompletion(req.query as any, req.authUserId!, req.user!.role as any) }); } catch (error) { next(error); }
});
router.post('/save', authenticate, authorize('teacher', 'admin', 'super_admin'), validate(saveSchema), async (req: Request, res: Response, next: NextFunction) => {
  try { res.json({ success: true, data: await saveResultCompletion(req.body, req.authUserId!, req.user!.role as any) }); } catch (error) { next(error); }
});
export default router;
