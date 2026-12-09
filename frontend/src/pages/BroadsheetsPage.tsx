import React, { useState, useEffect, useCallback } from 'react';
import { useApi } from '../hooks/useApi';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { BroadsheetSubmission } from '../types';
import Table from '../components/ui/Table';
import Button from '../components/ui/Button';
import Modal from '../components/ui/Modal';
import Card from '../components/ui/Card';
import { StatusBadge } from '../components/ui/Badge';
import { broadsheetDocument, openPrintableDocument } from '../utils/printDocuments';
import { formatDateTime } from '../utils/dateFormat';

export default function BroadsheetsPage() {
  const { call } = useApi();
  const { showToast } = useToast();
  const { user, activeRole } = useAuth();

  const [broadsheets, setBroadsheets] = useState<BroadsheetSubmission[]>([]);
  const [classReviewRows, setClassReviewRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [broadsheetLoadError, setBroadsheetLoadError] = useState('');
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [returnWholeClass, setReturnWholeClass] = useState(false);
  const [selectedBroadsheet, setSelectedBroadsheet] = useState<BroadsheetSubmission | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [previewHtml, setPreviewHtml] = useState('');
  const [teacherBroadsheetHtml, setTeacherBroadsheetHtml] = useState('');
  const [teacherBroadsheetLoading, setTeacherBroadsheetLoading] = useState(false);
  const [teacherClasses, setTeacherClasses] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedTeacherClassId, setSelectedTeacherClassId] = useState('');
  const [teacherAcademicContext, setTeacherAcademicContext] = useState<{ sessionId: string; termId: string } | null>(null);
  const [classApprovalRow, setClassApprovalRow] = useState<any>(null);
  const [classApprovalReport, setClassApprovalReport] = useState<any>(null);
  const [classResubmissionRow, setClassResubmissionRow] = useState<any>(null);
  const [classResubmissionReport, setClassResubmissionReport] = useState<any>(null);
  const [showSubjectsModal, setShowSubjectsModal] = useState(false);
  const [selectedClassReviewRow, setSelectedClassReviewRow] = useState<any>(null);
  const [classSubmissionReport, setClassSubmissionReport] = useState<any>(null);
  const [revokeApprovalRow, setRevokeApprovalRow] = useState<any>(null);
  const [revokeReason, setRevokeReason] = useState('');

  const role = activeRole || user?.role;
  const isTeacher = role === 'teacher';
  const isAdmin = role === 'admin' || role === 'super_admin';
  const isSuperAdmin = role === 'super_admin';

  const fetchBroadsheets = useCallback(async () => {
    setLoading(true);
    setBroadsheetLoadError('');
    const result = await call(isAdmin ? '/broadsheets/class-review' : '/broadsheets');
    if (result.success && result.data) {
      if (isAdmin) setClassReviewRows(result.data as any[]);
      else setBroadsheets(result.data as BroadsheetSubmission[]);
    } else {
      setBroadsheetLoadError(result.error || 'Unable to load submitted broadsheets');
      showToast('error', result.error || 'Unable to load submitted broadsheets');
    }
    setLoading(false);
  }, [call, isAdmin, showToast]);

  const loadTeacherBroadsheet = useCallback(async (classId = selectedTeacherClassId, context = teacherAcademicContext) => {
    if (!isTeacher || !classId || !context) return;
    setTeacherBroadsheetLoading(true);
    const params = new URLSearchParams({ class_id: classId, session_id: context.sessionId, term_id: context.termId });
    const result = await call(`/broadsheets/full-preview?${params.toString()}`);
    if (result.success && result.data) setTeacherBroadsheetHtml(broadsheetDocument(result.data));
    else setTeacherBroadsheetHtml('');
    setTeacherBroadsheetLoading(false);
  }, [call, isTeacher, selectedTeacherClassId, teacherAcademicContext]);

  const initializeTeacherBroadsheet = useCallback(async () => {
    if (!isTeacher) return;
    setTeacherBroadsheetLoading(true);
    const [assignmentResult, termResult] = await Promise.all([call('/teachers/my/assignments'), call('/sessions/current-term')]);
    const term: any = termResult.success ? termResult.data : null;
    const assignments = assignmentResult.success ? assignmentResult.data as any : null;
    const allAssignments = [...(assignments?.classAssignments || []), ...(assignments?.subjectAssignments || [])]
      .filter((item: any) => item.session_id === term?.session_id && item.class_id);
    const classes = Array.from(new Map(allAssignments.map((item: any) => [item.class_id, { id: item.class_id, name: item.class?.name || 'Assigned class' }])).values()) as Array<{ id: string; name: string }>;
    const context = term ? { sessionId: term.session_id, termId: term.id } : null;
    setTeacherClasses(classes);
    setTeacherAcademicContext(context);
    const classId = classes[0]?.id || '';
    setSelectedTeacherClassId(classId);
    if (!classId || !context) {
      setTeacherBroadsheetHtml('');
      setTeacherBroadsheetLoading(false);
      return;
    }
    const params = new URLSearchParams({ class_id: classId, session_id: context.sessionId, term_id: context.termId });
    const result = await call(`/broadsheets/full-preview?${params.toString()}`);
    setTeacherBroadsheetHtml(result.success && result.data ? broadsheetDocument(result.data) : '');
    setTeacherBroadsheetLoading(false);
  }, [call, isTeacher]);

  const selectTeacherClass = (classId: string) => {
    setSelectedTeacherClassId(classId);
    loadTeacherBroadsheet(classId);
  };

  useEffect(() => {
    fetchBroadsheets();
  }, [fetchBroadsheets]);

  useEffect(() => {
    initializeTeacherBroadsheet();
  }, [initializeTeacherBroadsheet]);

  const handleSubmitBroadsheet = async (broadsheet: BroadsheetSubmission) => {
    const result = await call('/broadsheets/submit', {
      method: 'POST',
      body: {
        class_id: broadsheet.class_id,
        subject_id: broadsheet.subject_id,
        session_id: broadsheet.session_id,
        term_id: broadsheet.term_id,
      },
    });

    if (result.success) {
      showToast('success', 'Broadsheet submitted successfully');
      fetchBroadsheets();
    } else {
      showToast('error', result.error || 'Failed to submit broadsheet');
    }
  };

  const submitWholeClassBroadsheet = async () => {
    if (!selectedTeacherClassId || !teacherAcademicContext) return;
    setSubmitting(true);
    const result = await call('/broadsheets/submit-class', {
      method: 'POST',
      body: {
        class_id: selectedTeacherClassId,
        session_id: teacherAcademicContext.sessionId,
        term_id: teacherAcademicContext.termId,
      },
    });
    if (result.success) {
      const complete = result.data?.fully_submitted === true;
      const auditRecorded = result.data?.audit_logged !== false;
      setClassSubmissionReport(result.data);
      showToast(complete && auditRecorded ? 'success' : 'error', complete
        ? auditRecorded ? 'Complete class broadsheet is ready for Admin review' : 'Submission saved, but its audit record could not be saved'
        : 'Some subjects still need submission or correction. Review the submission report and retry.');
      if (result.data?.notification_error) showToast('error', 'Submission status was saved, but Admin notification could not be delivered');
      await Promise.all([fetchBroadsheets(), loadTeacherBroadsheet()]);
    } else showToast('error', result.error || 'Failed to submit the complete class broadsheet');
    setSubmitting(false);
  };

  const handleApproveClass = async () => {
    if (!classApprovalRow) return;
    setSubmitting(true);
    const result = await call('/broadsheets/approve-class', { method: 'POST', body: { class_id: classApprovalRow.class_id, session_id: classApprovalRow.session_id, term_id: classApprovalRow.term_id } });
    if (result.success && result.data) {
      setClassApprovalReport({ ...result.data, action: 'approved' });
      const auditOk = result.data.audit_logged !== false && !(result.data.audit_failed_subject_ids || []).length;
      showToast(auditOk ? 'success' : 'error', `${result.data.approved_subjects?.length || 0} submitted subject(s) approved; ${result.data.excluded?.length || 0} excluded; ${result.data.failed?.length || 0} failed.${auditOk ? '' : ' One or more audit entries failed.'}`);
      await fetchBroadsheets();
    } else showToast('error', result.error || 'Failed to approve class broadsheets');
    setSubmitting(false);
  };

  const handleResubmitRevokedClass = async () => {
    if (!classResubmissionRow) return;
    setSubmitting(true);
    const result = await call('/broadsheets/resubmit-revoked-class', {
      method: 'POST',
      body: { class_id: classResubmissionRow.class_id, session_id: classResubmissionRow.session_id, term_id: classResubmissionRow.term_id },
    });
    if (result.success && result.data) {
      setClassResubmissionReport(result.data);
      const auditOk = result.data.audit_logged !== false;
      showToast(auditOk && !result.data.failed?.length ? 'success' : 'error', `${result.data.newly_submitted?.length || 0} corrected subject(s) resubmitted; ${result.data.excluded?.length || 0} excluded; ${result.data.failed?.length || 0} failed.${auditOk ? '' : ' Audit logging failed.'}`);
      await fetchBroadsheets();
    } else showToast('error', result.error || 'Unable to resubmit the corrected class broadsheet');
    setSubmitting(false);
  };

  const handleRevokeClassApproval = async () => {
    if (!revokeApprovalRow || revokeReason.trim().length < 5) {
      showToast('error', 'Enter a reason of at least five characters');
      return;
    }
    setSubmitting(true);
    const result = await call('/broadsheets/revoke-class-approval', {
      method: 'POST',
      body: { class_id: revokeApprovalRow.class_id, session_id: revokeApprovalRow.session_id, term_id: revokeApprovalRow.term_id, reason: revokeReason.trim() },
    });
    if (result.success && result.data) {
      const { revoked = [], failed = [], audit_logged: auditLogged, notification_errors: notificationErrors = [] } = result.data;
      showToast(failed.length || !auditLogged ? 'error' : 'success', `${revoked.length} approved subject(s) moved back to Admin review; ${failed.length} failed.${auditLogged ? '' : ' Audit logging failed.'}`);
      if (notificationErrors.length) showToast('warning', 'Approval was revoked, but one or more notifications failed.');
      setRevokeApprovalRow(null);
      setRevokeReason('');
      await fetchBroadsheets();
    } else showToast('error', result.error || 'Unable to revoke broadsheet approval');
    setSubmitting(false);
  };

  const handleReturnBroadsheet = async () => {
    if (!selectedBroadsheet || !returnReason.trim()) {
      showToast('error', 'Please provide a reason for returning');
      return;
    }

    if (!returnWholeClass) {
      showToast('error', 'Only complete class broadsheets can be returned');
      return;
    }
    setSubmitting(true);
    const result = await call('/broadsheets/return-class', { method: 'POST', body: { class_id: selectedBroadsheet.class_id, session_id: selectedBroadsheet.session_id, term_id: selectedBroadsheet.term_id, return_reason: returnReason } });

    if (result.success) {
      const auditRecorded = result.data?.audit_logged !== false;
      const report = { ...result.data, action: 'returned' };
      setClassApprovalRow(selectedClassReviewRow);
      setClassApprovalReport(report);
      const auditOk = auditRecorded && !(result.data?.audit_failed_subject_ids || []).length;
      showToast(auditOk ? 'success' : 'error', `${result.data?.returned_subjects?.length || 0} submitted subject(s) returned; ${result.data?.excluded?.length || 0} excluded; ${result.data?.failed?.length || 0} failed.${auditOk ? '' : ' One or more audit entries failed.'}`);
      setShowReturnModal(false);
      setReturnWholeClass(false);
      setReturnReason('');
      await fetchBroadsheets();
    } else {
      showToast('error', result.error || 'Failed to return broadsheet');
    }
    setSubmitting(false);
  };

  const prepareBroadsheet = async (broadsheet: BroadsheetSubmission) => {
    const isPreview = broadsheet.id.startsWith('preview:');
    const query = new URLSearchParams({ class_id: broadsheet.class_id, subject_id: broadsheet.subject_id, session_id: broadsheet.session_id, term_id: broadsheet.term_id });
    const result = await call(isPreview ? `/broadsheets/preview?${query.toString()}` : `/broadsheets/${broadsheet.id}/print`);
    if (!result.success || !result.data) { showToast('error', result.error || 'Failed to prepare broadsheet'); return null; }
    const data: any = result.data;
    return broadsheetDocument(data);
  };

  const printBroadsheet = async (broadsheet: BroadsheetSubmission) => {
    const html = await prepareBroadsheet(broadsheet);
    if (html && !openPrintableDocument(html)) showToast('error', 'Please allow pop-ups to print the broadsheet');
  };

  const previewFullClassBroadsheet = async (broadsheet: BroadsheetSubmission) => {
    const query = new URLSearchParams({ class_id: broadsheet.class_id, session_id: broadsheet.session_id, term_id: broadsheet.term_id });
    const result = await call(`/broadsheets/full-preview?${query.toString()}`);
    if (!result.success || !result.data) { showToast('error', result.error || 'Failed to prepare the full class broadsheet'); return; }
    setPreviewHtml(broadsheetDocument(result.data));
  };

  const printFullClassBroadsheet = async (broadsheet: BroadsheetSubmission) => {
    const query = new URLSearchParams({ class_id: broadsheet.class_id, session_id: broadsheet.session_id, term_id: broadsheet.term_id });
    const result = await call(`/broadsheets/full-preview?${query.toString()}`);
    if (!result.success || !result.data) { showToast('error', result.error || 'Failed to prepare the full class broadsheet'); return; }
    if (!openPrintableDocument(broadsheetDocument(result.data))) showToast('error', 'Please allow pop-ups to print the full class broadsheet');
  };

  const columns = [
    {
      key: 'class',
      header: 'Class',
      render: (broadsheet: BroadsheetSubmission) => (
        <span className="font-medium">{broadsheet.class?.name || '—'}</span>
      ),
    },
    {
      key: 'subject',
      header: 'Subject',
      render: (broadsheet: BroadsheetSubmission) => broadsheet.subject?.name || '—',
    },
    {
      key: 'status',
      header: 'Status',
      render: (broadsheet: BroadsheetSubmission) => <StatusBadge status={broadsheet.status} />,
    },
    {
      key: 'submitted_at',
      header: 'Submitted At',
      render: (broadsheet: BroadsheetSubmission) =>
        formatDateTime(broadsheet.submitted_at),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (broadsheet: BroadsheetSubmission) => (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => previewFullClassBroadsheet(broadsheet)}>Full Class</Button>
          <Button variant="secondary" size="sm" onClick={async () => { const html = await prepareBroadsheet(broadsheet); if (html) setPreviewHtml(html); }}>Preview</Button>
          <Button variant="outline" size="sm" onClick={() => printBroadsheet(broadsheet)}>Print</Button>
          {isTeacher && (broadsheet.status === 'draft' || broadsheet.status === 'returned') && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => handleSubmitBroadsheet(broadsheet)}
            >
              {broadsheet.status === 'returned' ? 'Resubmit' : 'Submit'}
            </Button>
          )}
          {isAdmin && broadsheet.status === 'approved' && (
            <span className="text-xs text-gray-500">Approved</span>
          )}
        </div>
      ),
    },
  ];

  const classReviewColumns = [
    { key: 'class_name', header: 'Class', render: (row: typeof classReviewRows[number]) => row.class_name },
    { key: 'session_name', header: 'Academic Session', render: (row: typeof classReviewRows[number]) => row.session_name },
    { key: 'term_name', header: 'Term', render: (row: typeof classReviewRows[number]) => row.term_name },
    { key: 'status', header: 'Complete Broadsheet Status', render: (row: typeof classReviewRows[number]) => <StatusBadge status={row.status} /> },
    { key: 'subjects', header: 'Subject Progress', render: (row: any) => `${row.subjects?.filter((item: any) => item.status === 'approved').length || 0} approved · ${row.subjects?.filter((item: any) => item.status === 'submitted').length || 0} submitted · ${row.subjects?.filter((item: any) => item.status === 'missing' || item.status === 'draft' || item.status === 'returned').length || 0} outstanding` },
    { key: 'actions', header: 'Actions', render: (row: any) => <div className="flex flex-wrap gap-2">
      <Button variant="secondary" size="sm" onClick={() => previewFullClassBroadsheet(row.representative)}>Full Class Preview</Button>
      <Button variant="outline" size="sm" onClick={() => printFullClassBroadsheet(row.representative)}>Print Full Class</Button>
      <Button variant="secondary" size="sm" onClick={() => { setSelectedClassReviewRow(row); setShowSubjectsModal(true); }}>Review Subjects</Button>
      {row.can_resubmit_revoked && <Button variant="primary" size="sm" loading={submitting} onClick={() => { setClassResubmissionRow(row); setClassResubmissionReport(null); }}>Resubmit Corrected Class ({row.resubmittable_count})</Button>}
      {(row.can_approve || row.can_reapprove_revoked) && <Button variant="success" size="sm" loading={submitting} onClick={() => { setClassApprovalRow(row); setClassApprovalReport(null); }}>{row.can_reapprove_revoked ? `Approve Revoked Broadsheet${row.eligible_approval_count ? ` (${row.eligible_approval_count} eligible)` : ''}` : `Approve Submitted Subjects (${row.eligible_approval_count})`}</Button>}
      {row.can_return && <Button variant="secondary" size="sm" onClick={() => { setSelectedClassReviewRow(row); setSelectedBroadsheet(row.representative); setReturnWholeClass(true); setShowReturnModal(true); }}>Return Submitted Subjects ({row.eligible_return_count})</Button>}
      {isSuperAdmin && row.can_revoke_approval && <Button variant="danger" size="sm" onClick={() => { setRevokeApprovalRow(row); setRevokeReason(''); }}>Revoke Approval</Button>}
    </div> },
  ];


  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Broadsheets</h1>
          <p className="page-description">Broadsheet submission and approval workflow</p>
        </div>
      </div>

      {isTeacher && (
        <Card title="Complete Class Broadsheet" subtitle="Your authorized class roster and all applicable subject columns. Empty score cells mean no score has been saved yet." action={<div className="flex flex-wrap items-center gap-2">{teacherClasses.length > 1 && <select aria-label="Select class broadsheet" className="form-input h-9 min-w-40 py-1 text-sm" value={selectedTeacherClassId} onChange={(event) => selectTeacherClass(event.target.value)}>{teacherClasses.map((classItem) => <option key={classItem.id} value={classItem.id}>{classItem.name}</option>)}</select>}<Button size="sm" variant="secondary" onClick={() => loadTeacherBroadsheet()} loading={teacherBroadsheetLoading}>Refresh</Button><Button size="sm" variant="secondary" onClick={() => openPrintableDocument(teacherBroadsheetHtml)} disabled={!teacherBroadsheetHtml}>Print / Save as PDF</Button><Button size="sm" onClick={submitWholeClassBroadsheet} loading={submitting} disabled={!teacherBroadsheetHtml || !teacherAcademicContext}>Submit Complete Broadsheet</Button></div>} padding="none" hover={false}>
          {teacherBroadsheetLoading ? <div className="p-8 text-center text-gray-500">Loading your complete class broadsheet...</div> : teacherBroadsheetHtml ? <iframe title="Complete class broadsheet" className="h-[820px] w-full border-0 bg-white" srcDoc={teacherBroadsheetHtml} /> : <div className="p-8 text-center text-gray-500">No current class assignment or current term is available for a broadsheet.</div>}
        </Card>
      )}
      {isTeacher && teacherBroadsheetHtml && <Card title="Broadsheet Submitted for Review" className="mt-6" padding="none" hover={false}><iframe title="Submitted complete class broadsheet" className="h-[820px] w-full border-0 bg-white" srcDoc={teacherBroadsheetHtml} /></Card>}
      {!isTeacher && <Card className="mt-6">
        {broadsheetLoadError && <div className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">{broadsheetLoadError}</div>}
        {isAdmin
          ? <Table columns={classReviewColumns} data={classReviewRows} loading={loading} emptyMessage="No submitted class broadsheets found" />
          : <Table columns={columns} data={broadsheets} loading={loading} emptyMessage="No broadsheets found" />}
      </Card>}

      <Modal
        open={showReturnModal}
        onClose={() => setShowReturnModal(false)}
        title="Return Complete Class Broadsheet"
        size="sm"
      >
        <div className="grid gap-4">
          <p className="rounded border bg-gray-50 p-3 text-sm">Only submitted, unapproved subjects will be returned. Approved, draft, missing, and already-returned subjects will remain unchanged.</p>
          <div className="form-group">
            <label className="form-label">Reason for Return</label>
            <textarea
              className="form-textarea"
              rows={4}
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              placeholder="Explain why this broadsheet is being returned..."
            />
            <p className="form-hint">This reason will be visible to the teacher.</p>
          </div>
          <Button variant="danger" onClick={handleReturnBroadsheet} loading={submitting}>
            Return Submitted Subjects
          </Button>
        </div>
      </Modal>
      <Modal
        open={!!classApprovalRow}
        onClose={() => { setClassApprovalRow(null); setClassApprovalReport(null); }}
        title={classApprovalReport ? `Class Broadsheet ${classApprovalReport.action === 'returned' ? 'Return' : 'Approval'} Results` : 'Process Submitted Class Subjects'}
        size="md"
        footer={!classApprovalReport ? <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setClassApprovalRow(null)}>Cancel</Button><Button variant="success" onClick={handleApproveClass} loading={submitting}>Approve Eligible Submitted Subjects</Button></div> : <Button onClick={() => { setClassApprovalRow(null); setClassApprovalReport(null); }}>Close</Button>}
      >
        {classApprovalReport ? <div className="space-y-3 text-sm">
          {classApprovalReport.action === 'returned' && <p><strong>{classApprovalReport.returned_subjects?.length || 0}</strong> returned; <strong>{classApprovalReport.already_approved?.length || 0}</strong> already approved; <strong>{classApprovalReport.excluded?.length || 0}</strong> excluded; <strong>{classApprovalReport.failed?.length || 0}</strong> failed.</p>}
          {classApprovalReport.action !== 'returned' && <p><strong>{classApprovalReport.approved_subjects?.length || 0}</strong> approved; <strong>{classApprovalReport.already_approved?.length || 0}</strong> already approved; <strong>{classApprovalReport.excluded?.length || 0}</strong> excluded; <strong>{classApprovalReport.failed?.length || 0}</strong> failed.</p>}
          <p>Current class status: <StatusBadge status={classApprovalReport.class_status || 'partial'} /></p>
          {classApprovalReport.audit_logged === false && <p className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">The class action completed, but its summary audit entry could not be saved.</p>}
          {!!classApprovalReport.audit_failed_subject_ids?.length && <p className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">Per-subject audit failed for: {classApprovalReport.audit_failed_subject_ids.join(', ')}.</p>}
          {!!classApprovalReport.notification_errors?.length && <p className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">The class action completed, but one or more teacher notifications could not be delivered.</p>}
          {[
            ['Approved', classApprovalReport.approved_subjects],
            ['Returned', classApprovalReport.returned_subjects],
            ['Already approved', classApprovalReport.already_approved],
            ['Excluded', classApprovalReport.excluded],
            ['Failed', classApprovalReport.failed],
          ].map(([heading, entries]: any) => entries?.length ? <section key={heading}><h4 className="font-semibold">{heading}</h4><ul className="list-disc pl-5">{entries.map((entry: any) => <li key={`${entry.subject_id}-${entry.reason || entry.submission_id}`}>{entry.subject_name || entry.subject_id}{entry.reason ? `: ${entry.reason}` : ''}</li>)}</ul></section> : null)}
        </div> : <div className="space-y-3 text-sm"><p>Approve eligible submitted subjects in {classApprovalRow?.class_name}. This also resumes approval after a Super Admin revokes it. Already-approved subjects remain untouched; missing, draft, returned, and incomplete subjects are excluded with reasons.</p><p>Eligible submitted subjects: <strong>{classApprovalRow?.eligible_approval_count || 0}</strong>. Already approved: <strong>{classApprovalRow?.already_approved_count || 0}</strong>.</p></div>}
      </Modal>
      <Modal
        open={!!classResubmissionRow}
        onClose={() => { if (!submitting) { setClassResubmissionRow(null); setClassResubmissionReport(null); } }}
        title={classResubmissionReport ? 'Corrected Class Resubmission Results' : 'Resubmit Corrected Class Broadsheet'}
        size="md"
        footer={!classResubmissionReport ? <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setClassResubmissionRow(null)} disabled={submitting}>Cancel</Button><Button onClick={handleResubmitRevokedClass} loading={submitting}>Resubmit Corrected Class</Button></div> : <Button onClick={() => { setClassResubmissionRow(null); setClassResubmissionReport(null); }}>Close</Button>}
      >
        {classResubmissionReport ? <div className="space-y-3 text-sm">
          <p><strong>{classResubmissionReport.newly_submitted?.length || 0}</strong> resubmitted; <strong>{classResubmissionReport.already_submitted?.length || 0}</strong> already submitted; <strong>{classResubmissionReport.already_approved?.length || 0}</strong> already approved; <strong>{classResubmissionReport.excluded?.length || 0}</strong> excluded; <strong>{classResubmissionReport.failed?.length || 0}</strong> failed.</p>
          <p>Current class status: <StatusBadge status={classResubmissionReport.class_status || 'partial'} /></p>
          {classResubmissionReport.audit_logged === false && <p className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">Resubmission completed, but the audit entry could not be saved.</p>}
          {[
            ['Excluded', classResubmissionReport.excluded],
            ['Failed', classResubmissionReport.failed],
          ].map(([heading, entries]: any) => entries?.length ? <section key={heading}><h4 className="font-semibold">{heading}</h4><ul className="list-disc pl-5">{entries.map((entry: any) => <li key={`${entry.subject_id}-${entry.reason}`}>{entry.subject_name || entry.subject_id}: {entry.reason}</li>)}</ul></section> : null)}
        </div> : <div className="space-y-3 text-sm"><p>Resubmit eligible corrected subjects in {classResubmissionRow?.class_name} to class-wide review. Only previously revoked subjects in Returned status with complete, valid scores will be submitted. Already submitted and approved subjects will remain untouched.</p><p>Eligible corrected subjects: <strong>{classResubmissionRow?.resubmittable_count || 0}</strong>. Incomplete or otherwise ineligible subjects will be listed and left unchanged.</p></div>}
      </Modal>
      <Modal open={showSubjectsModal} onClose={() => setShowSubjectsModal(false)} title={`Subject Submissions — ${selectedClassReviewRow?.class_name || ''}`} size="lg">
        <div className="space-y-3">
          {(selectedClassReviewRow?.subjects || []).map((subject: any) => <div key={subject.subject_id} className="flex flex-wrap items-center justify-between gap-3 border-b py-3 text-sm">
            <div className="min-w-48"><div className="font-medium">{subject.subject_name}</div><div className="mt-1 flex items-center gap-2"><StatusBadge status={subject.status} />{subject.approval_exclusion_reason && <span className="text-amber-800">{subject.approval_exclusion_reason}</span>}</div></div>
            <div className="flex flex-wrap gap-2">
              {subject.submission && <><Button size="sm" variant="secondary" onClick={async () => { const html = await prepareBroadsheet(subject.submission); if (html) setPreviewHtml(html); }}>Preview</Button><Button size="sm" variant="outline" onClick={() => printBroadsheet(subject.submission)}>Print</Button></>}
            </div>
          </div>)}
          {!selectedClassReviewRow?.subjects?.length && <p className="text-sm text-gray-600">No active subject assignments were found for this class and session.</p>}
        </div>
      </Modal>
      <Modal open={!!revokeApprovalRow} onClose={() => !submitting && setRevokeApprovalRow(null)} title="Revoke Class Broadsheet Approval" size="sm" footer={<><Button variant="secondary" onClick={() => setRevokeApprovalRow(null)} disabled={submitting}>Cancel</Button><Button variant="danger" onClick={handleRevokeClassApproval} loading={submitting}>Revoke Approval</Button></>}>
        <div className="grid gap-4 text-sm"><p>This moves currently approved subject sheets back to Admin review. Scores and report-card completion data are preserved. Result generation will be blocked until the class broadsheet is approved again.</p><label><span className="form-label">Reason for revocation</span><textarea className="form-textarea" rows={4} value={revokeReason} onChange={(event) => setRevokeReason(event.target.value)} placeholder="Explain why approval is being revoked." /></label></div>
      </Modal>
      <Modal open={!!classSubmissionReport} onClose={() => setClassSubmissionReport(null)} title="Class Submission Report" size="md">
        {classSubmissionReport && <div className="space-y-3 text-sm">
          <p>Class state: <StatusBadge status={classSubmissionReport.class_status} />{classSubmissionReport.fully_submitted ? ' All active subjects are submitted or already approved.' : ' Some subjects still need attention.'}</p>
          {!classSubmissionReport.audit_logged && <p className="rounded border border-amber-300 bg-amber-50 p-2">The submission was processed, but the class audit entry could not be saved.</p>}
          {[
            ['Newly submitted', classSubmissionReport.newly_submitted],
            ['Already submitted (unchanged)', classSubmissionReport.already_submitted],
            ['Already approved (unchanged)', classSubmissionReport.already_approved],
            ['Needs correction or submission', classSubmissionReport.requiring_correction],
            ['Failed', classSubmissionReport.failed],
          ].map(([heading, entries]: any) => entries?.length ? <section key={heading}><h4 className="font-semibold">{heading}</h4><ul className="list-disc pl-5">{entries.map((entry: any) => <li key={`${entry.subject_id}-${entry.reason || entry.subject_name}`}>{entry.subject_name || entry.subject_id}{entry.reason ? `: ${entry.reason}` : ''}</li>)}</ul></section> : null)}
        </div>}
      </Modal>
      <Modal open={!!previewHtml} onClose={() => setPreviewHtml('')} title="Broadsheet Preview" size="lg" footer={<Button onClick={() => { if (!openPrintableDocument(previewHtml)) showToast('error', 'Please allow pop-ups to print the broadsheet'); }}>Print / Save as PDF</Button>}>
        <iframe title="Broadsheet document preview" className="h-[620px] w-full border-0" srcDoc={previewHtml} />
      </Modal>
    </div>
  );
}

