import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApi } from '../hooks/useApi';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/ui/Toast';
import Button from '../components/ui/Button';
import Card from '../components/ui/Card';
import { formatStudentName } from '../utils/studentName';

const behaviourFields = ['neatness', 'punctuality', 'honesty', 'self_control', 'obedience', 'politeness', 'relationship_with_others'] as const;
const labels: Record<(typeof behaviourFields)[number], string> = { neatness: 'Neatness', punctuality: 'Punctuality', honesty: 'Honesty', self_control: 'Self control', obedience: 'Obedience', politeness: 'Politeness', relationship_with_others: 'Relationship with others' };
const legacyBehaviourGrade = (value: unknown) => {
  const grades: Record<number, string> = { 5: 'A', 4: 'B', 3: 'C', 2: 'D', 1: 'E' };
  const numeric = Number(value);
  return value !== null && value !== undefined && value !== '' && Number.isInteger(numeric)
    ? grades[numeric] || ''
    : value ?? '';
};

export default function ResultCompletionPage() {
  const { call } = useApi();
  const { user, activeRole } = useAuth();
  const { showToast } = useToast();
  const role = activeRole || user?.role;
  const isTeacher = role === 'teacher';
  const [context, setContext] = useState<any>(null);
  const [classes, setClasses] = useState<any[]>([]);
  const [selection, setSelection] = useState({ class_id: '', session_id: '', term_id: '' });
  const [data, setData] = useState<any>(null);
  const [drafts, setDrafts] = useState<Record<string, any>>({});
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [classLoadError, setClassLoadError] = useState('');

  const loadContext = useCallback(async () => {
    setClassLoadError('');
    const termResult = await call('/sessions/current-term');
    if (!termResult.success || !termResult.data) {
      setClassLoadError(termResult.error || 'Unable to load the current academic term.');
      return;
    }
    const term = termResult.data as any;
    setContext(term);
    let availableClasses: any[] = [];
    if (isTeacher) {
      const assignmentsResult = await call('/teachers/my/assignments');
      if (!assignmentsResult.success) {
        setClassLoadError(assignmentsResult.error || 'Unable to load your class assignments.');
        setSelection({ class_id: '', session_id: term.session_id, term_id: term.id });
        setData(null);
        return;
      }
      const classAssignments = assignmentsResult.data?.classAssignments || [];
      const classesById = new Map<string, any>();
      classAssignments
        .filter((item: any) => item.session_id === term.session_id && !item.unassigned_at && item.class?.id)
        .forEach((item: any) => classesById.set(item.class.id, item.class));
      availableClasses = [...classesById.values()];
    } else {
      const classesResult = await call('/classes');
      if (!classesResult.success) {
        setClassLoadError(classesResult.error || 'Unable to load classes.');
        return;
      }
      availableClasses = Array.isArray(classesResult.data) ? classesResult.data as any[] : [];
    }
    setClasses(availableClasses.sort((left, right) => left.name.localeCompare(right.name)));
    setData(null);
    setDrafts({});
    setSelection({ class_id: availableClasses[0]?.id || '', session_id: term.session_id, term_id: term.id });
    if (!availableClasses.length && isTeacher) setClassLoadError('No class has been assigned to you for the current academic session.');
  }, [call, isTeacher]);

  useEffect(() => { loadContext(); }, [loadContext]);
  const loadCompletion = useCallback(async () => {
    if (!selection.class_id || !selection.session_id || !selection.term_id) return;
    setLoading(true);
    setData(null);
    try {
      const query = new URLSearchParams(selection);
      const result = await call(`/result-completion?${query.toString()}`);
      if (result.success && result.data) {
        setData(result.data);
        setSelectedStudentId(result.data.students?.[0]?.student?.id || '');
        setDrafts({});
      } else {
        setSelectedStudentId('');
        showToast('error', result.error || 'Failed to load Result Completion');
      }
    } finally {
      setLoading(false);
    }
  }, [call, selection, showToast]);
  useEffect(() => { loadCompletion(); }, [loadCompletion]);
  useEffect(() => {
    const warning = (event: BeforeUnloadEvent) => { if (Object.keys(drafts).length) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', warning); return () => window.removeEventListener('beforeunload', warning);
  }, [drafts]);

  const selected = useMemo(() => data?.students?.find((item: any) => item.student.id === selectedStudentId), [data, selectedStudentId]);
  const draft = selected ? drafts[selected.student.id] || {} : {};
  const value = (field: string) => {
    if (draft[field] !== undefined) return draft[field];
    if (field === 'total_attendance') return selected?.total_attendance ?? '';
    if (field === 'teacher_comment') return selected?.assessment?.teacher_comment || '';
    if (field === 'head_teacher_comment') return selected?.assessment?.head_teacher_comment || '';
    const stored = field === 'neatness'
      ? selected?.assessment?.neatness
      : field === 'punctuality'
        ? selected?.assessment?.punctuality
        : selected?.assessment?.additional_assessments?.[field];
    return legacyBehaviourGrade(stored);
  };
  const setValue = (field: string, next: any) => { if (!selected) return; setDrafts((current) => ({ ...current, [selected.student.id]: { ...(current[selected.student.id] || {}), [field]: next } })); };
  const save = async () => {
    if (!Object.keys(drafts).length || saving) return;

    setSaving(true);
    const draftSnapshot = { ...drafts };
    const selectedBeforeSave = selectedStudentId;

    try {
      const entries = Object.entries(draftSnapshot).map(([student_id, entry]) => {
        const student = data?.students?.find((item: any) => item.student.id === student_id);
        const feeChanged =
          entry.fee_amount !== undefined ||
          entry.fee_deadline !== undefined ||
          entry.fee_reason !== undefined;

        let fee_override: any = undefined;

        if (!isTeacher && feeChanged) {
          const amountValue = entry.fee_amount ?? student?.fee?.amount ?? '';
          const reasonValue = entry.fee_reason ?? student?.fee?.reason ?? '';
          const deadlineValue = entry.fee_deadline ?? student?.fee?.payment_deadline ?? null;

          if (amountValue === '' || amountValue === null || !Number.isFinite(Number(amountValue)) || Number(amountValue) < 0) {
            throw new Error(`Enter a valid fee amount for ${formatStudentName(student.student)}.`);
          }

          if (!String(reasonValue).trim()) {
            throw new Error(`Enter an override reason for ${formatStudentName(student.student)}.`);
          }

          fee_override = {
            amount: Number(amountValue),
            payment_deadline: deadlineValue || null,
            reason: String(reasonValue).trim()
          };
        }

        return {
          student_id,
          total_attendance: entry.total_attendance === '' || entry.total_attendance === undefined
            ? undefined
            : Number(entry.total_attendance),
          behaviour: Object.fromEntries(
            behaviourFields
              .filter((field) => entry[field] !== undefined)
              .map((field) => [field, entry[field]])
          ),
          teacher_comment: entry.teacher_comment,
          ...(isTeacher ? {} : {
            head_teacher_comment: entry.head_teacher_comment,
            fee_override
          })
        };
      });

      const result = await call('/result-completion/save', {
        method: 'POST',
        body: { ...selection, entries }
      });

      if (!result.success) {
        showToast('error', result.error || 'Failed to save Result Completion');
        return;
      }

      const studentResults = result.data?.results;
      if (!Array.isArray(studentResults)) {
        showToast('error', 'The server response was incomplete. Your drafts have been preserved.');
        return;
      }

      const failedIds = new Set(
        studentResults.filter((item: any) => !item.success).map((item: any) => item.student_id)
      );

      const failedDrafts = Object.fromEntries(
        Object.entries(draftSnapshot).filter(([studentId]) => failedIds.has(studentId))
      );

      const failureDetails = studentResults
        .filter((item: any) => !item.success && item.error)
        .map((item: any) => item.error)
        .filter((message: string, index: number, messages: string[]) => messages.indexOf(message) === index)
        .slice(0, 2)
        .join(' ');
      showToast(
        failedIds.size ? 'error' : 'success',
        `${result.data.saved} fully saved${result.data.failed ? `, ${result.data.failed} incomplete. Drafts were retained where needed. ${failureDetails}` : ''}`
      );

      await loadCompletion();
      setDrafts(failedDrafts);
      setSelectedStudentId(selectedBeforeSave);
    } catch (error: any) {
      showToast('error', error?.message || 'Failed to save Result Completion');
    } finally {
      setSaving(false);
    }
  };
  if (isTeacher && context && context.assessment_stage !== 'examination') return <Card title="Result Completion"><p>Result Completion becomes available when the Super Admin activates the Exams stage.</p></Card>;
  return <div><div className="page-header"><div><h1 className="page-title">{isTeacher ? 'Result Completion' : 'Result Compilation'}</h1><p className="page-description">Complete saved report-card information without submitting or publishing results.</p></div></div><Card><div className="grid gap-4 md:grid-cols-3"><label><span className="form-label">Class</span><select className="form-select" disabled={saving || !classes.length} value={selection.class_id} onChange={(event) => setSelection({ ...selection, class_id: event.target.value })}>{classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><div><span className="form-label">Session</span><p className="form-input bg-gray-50">{context?.academic_sessions?.name || context?.session_id || 'Loading...'}</p></div><div><span className="form-label">Term</span><p className="form-input bg-gray-50">{context?.name || 'Loading...'}</p></div></div></Card>{classLoadError && <Card className="mt-4"><p role="status" className="text-amber-800">{classLoadError}</p></Card>}{loading ? <Card className="mt-6"><p>Loading enrolled students...</p></Card> : data && (data.students.length ? <div className="mt-6 grid gap-6 lg:grid-cols-[280px_1fr]"><Card title={`${data.students.length} Students`} subtitle={`${data.students.filter((item: any) => item.status === 'complete').length} complete`}><div className="grid gap-2">{data.students.map((item: any) => <button type="button" key={item.student.id} className={`rounded border p-3 text-left ${item.student.id === selectedStudentId ? 'border-primary-500 bg-primary-50' : ''}`} disabled={saving} onClick={() => setSelectedStudentId(item.student.id)}><div className="font-medium">{formatStudentName(item.student)}</div><div className="text-xs text-gray-500">{item.missing.length ? item.missing.join(', ') : 'Complete'}</div></button>)}</div></Card>{selected && <Card title={formatStudentName(selected.student)} subtitle={selected.missing.length ? `Missing: ${selected.missing.join(', ')}` : 'Complete'} action={<Button onClick={save} loading={saving} disabled={!Object.keys(drafts).length}>Save Class Results</Button>}><div className="grid gap-5"><div className="grid gap-3 md:grid-cols-3"><div><span className="form-label">School Opening Days</span><p className="form-input bg-gray-50">{data.settings.school_open_days ?? 'Not configured'}</p></div><label><span className="form-label">Total Attendance</span><input className="form-input" type="number" min="0" max={data.settings.school_open_days ?? undefined} disabled={saving || (isTeacher && !data.settings.allow_teacher_attendance_editing)} value={value('total_attendance')} onChange={(event) => setValue('total_attendance', event.target.value)} /></label><div><span className="form-label">Attendance Percentage</span><p className="form-input bg-gray-50">{data.settings.school_open_days ? `${(((Number(value('total_attendance')) || 0) / data.settings.school_open_days) * 100).toFixed(2)}%` : 'Incomplete'}</p></div></div><div><h3 className="mb-3 font-semibold">Behavioural Assessment</h3><div className="grid gap-3 md:grid-cols-2">{behaviourFields.map((field) => <label key={field}><span className="form-label">{labels[field]}</span><select className="form-select" disabled={saving} value={value(field)} onChange={(event) => setValue(field, event.target.value)}><option value="">Select...</option>{['A', 'B', 'C', 'D', 'E'].map((grade) => <option key={grade} value={grade}>{grade}</option>)}</select></label>)}</div></div><label><span className="form-label">Class Teacher's Comment</span><textarea className="form-textarea" rows={3} disabled={saving} value={value('teacher_comment')} onChange={(event) => setValue('teacher_comment', event.target.value)} /></label>{!isTeacher && <><label><span className="form-label">Head Teacher's Comment</span><textarea className="form-textarea" rows={3} disabled={saving} value={value('head_teacher_comment')} onChange={(event) => setValue('head_teacher_comment', event.target.value)} /></label><div className="grid gap-3 md:grid-cols-3"><label><span className="form-label">Individual Fee Override</span><input className="form-input" type="number" min="0" disabled={saving} value={draft.fee_amount ?? selected.fee?.amount ?? ''} onChange={(event) => setValue('fee_amount', event.target.value)} /></label><label><span className="form-label">Payment Deadline</span><input className="form-input" type="date" disabled={saving} value={draft.fee_deadline ?? selected.fee?.payment_deadline ?? ''} onChange={(event) => setValue('fee_deadline', event.target.value)} /></label><label><span className="form-label">Override Reason</span><input className="form-input" disabled={saving} value={draft.fee_reason ?? selected.fee?.reason ?? ''} onChange={(event) => setValue('fee_reason', event.target.value)} /></label></div></>}</div></Card>}</div> : <Card className="mt-6"><p>No students are currently enrolled in this class for the selected session.</p></Card>)}</div>;
}





