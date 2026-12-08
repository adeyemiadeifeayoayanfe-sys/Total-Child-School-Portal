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

export default function BroadsheetsPage() {
  const { call } = useApi();
  const { showToast } = useToast();
  const { user, activeRole } = useAuth();

  const [broadsheets, setBroadsheets] = useState<BroadsheetSubmission[]>([]);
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

  const classReviewRows = Array.from(broadsheets.reduce((groups, sheet) => {
    const key = `${sheet.class_id}:${sheet.session_id}:${sheet.term_id}`;
    const group = groups.get(key) || { id: key, class_id: sheet.class_id, session_id: sheet.session_id, term_id: sheet.term_id, class_name: sheet.class?.name || '—', session_name: (sheet as any).session?.name || '—', term_name: (sheet as any).term?.name || '—', sheets: [] as BroadsheetSubmission[] };
    group.sheets.push(sheet);
    groups.set(key, group);
    return groups;
  }, new Map<string, { id: string; class_id: string; session_id: string; term_id: string; class_name: string; session_name: string; term_name: string; sheets: BroadsheetSubmission[] }>()).values()).map((group) => ({
    ...group,
    representative: group.sheets[0],
    status: group.sheets.every((sheet) => sheet.status === 'approved') ? 'approved' : group.sheets.every((sheet) => sheet.status === 'submitted') ? 'pending' : group.sheets.every((sheet) => sheet.status === 'returned') ? 'returned' : group.sheets.every((sheet) => sheet.status === 'draft') ? 'draft' : 'partial',
  }));

  const role = activeRole || user?.role;
  const isTeacher = role === 'teacher';
  const isAdmin = role === 'admin' || role === 'super_admin';

  const fetchBroadsheets = useCallback(async () => {
    setLoading(true);
    setBroadsheetLoadError('');
    const result = await call('/broadsheets');
    if (result.success && result.data) {
      setBroadsheets(result.data as BroadsheetSubmission[]);
    } else {
      setBroadsheetLoadError(result.error || 'Unable to load submitted broadsheets');
      showToast('error', result.error || 'Unable to load submitted broadsheets');
    }
    setLoading(false);
  }, [call, showToast]);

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
      const complete = result.data?.complete !== false;
      const auditRecorded = result.data?.audit_logged !== false;
      const failures = result.data?.failed_subjects || [];
      showToast(complete && auditRecorded ? 'success' : 'error', complete
        ? auditRecorded ? 'Complete class broadsheet submitted to Admin' : 'Broadsheet submitted, but its audit record could not be saved'
        : `Only ${result.data?.subjects_submitted || 0} subject sheets submitted. ${failures.length} failed; retry the class submission before Admin review.`);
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
      setClassApprovalReport(result.data);
      const approvedCount = result.data.approved_subjects || 0;
      showToast(result.data.audit_logged === false ? 'error' : 'success', `Complete class broadsheet approved (${approvedCount} subject records).${result.data.audit_logged === false ? ' The audit entry could not be saved.' : ''}`);
      await fetchBroadsheets();
    } else showToast('error', result.error || 'Failed to approve class broadsheets');
    setSubmitting(false);
  };

  const handleReturnBroadsheet = async () => {
    if (!selectedBroadsheet || !returnReason.trim()) {
      showToast('error', 'Please provide a reason for returning');
      return;
    }

    setSubmitting(true);
    const result = returnWholeClass
      ? await call('/broadsheets/return-class', { method: 'POST', body: { class_id: selectedBroadsheet.class_id, session_id: selectedBroadsheet.session_id, term_id: selectedBroadsheet.term_id, return_reason: returnReason } })
      : await call(`/broadsheets/${selectedBroadsheet.id}/return`, { method: 'POST', body: { return_reason: returnReason } });

    if (result.success) {
      const auditRecorded = result.data?.audit_logged !== false;
      showToast(auditRecorded ? 'success' : 'error', returnWholeClass
        ? auditRecorded ? 'Complete class broadsheet returned to the Class Teacher' : 'Broadsheet returned, but its audit record could not be saved'
        : 'Broadsheet returned to teacher');
      setShowReturnModal(false);
      setReturnWholeClass(false);
      setReturnReason('');
      fetchBroadsheets();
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
        broadsheet.submitted_at ? new Date(broadsheet.submitted_at).toLocaleString() : '—',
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
    { key: 'actions', header: 'Actions', render: (row: typeof classReviewRows[number]) => <div className="flex flex-wrap gap-2"><Button variant="secondary" size="sm" onClick={() => previewFullClassBroadsheet(row.representative)}>Full Class Preview</Button><Button variant="outline" size="sm" onClick={() => printBroadsheet(row.representative)}>Print</Button>{row.status === 'pending' && <><Button variant="success" size="sm" loading={submitting} onClick={() => { setClassApprovalRow(row); setClassApprovalReport(null); }}>Approve Complete Broadsheet</Button><Button variant="secondary" size="sm" onClick={() => { setSelectedBroadsheet(row.representative); setReturnWholeClass(true); setShowReturnModal(true); }}>Return Complete Broadsheet</Button></>}{row.status === 'approved' && <span className="text-xs text-gray-500">Complete broadsheet approved</span>}{row.status === 'returned' && <span className="text-xs text-amber-700">Returned for Class Teacher correction</span>}{row.status === 'partial' && <span className="text-xs text-amber-700">Submission incomplete; awaiting full class submission</span>}</div> },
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
        title={returnWholeClass ? 'Return Complete Class Broadsheet' : 'Return Broadsheet'}
        size="sm"
      >
        <div className="grid gap-4">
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
            {returnWholeClass ? 'Return Complete Broadsheet' : 'Return Broadsheet'}
          </Button>
        </div>
      </Modal>
      <Modal
        open={!!classApprovalRow}
        onClose={() => { setClassApprovalRow(null); setClassApprovalReport(null); }}
        title={classApprovalReport ? 'Class Broadsheet Approval Results' : 'Approve Complete Class Broadsheet'}
        size="md"
        footer={!classApprovalReport ? <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setClassApprovalRow(null)}>Cancel</Button><Button variant="success" onClick={handleApproveClass} loading={submitting}>Approve Complete Broadsheet</Button></div> : <Button onClick={() => { setClassApprovalRow(null); setClassApprovalReport(null); }}>Close</Button>}
      >
        {classApprovalReport ? <div className="space-y-3 text-sm">
        <p>Complete class broadsheet status: <strong>{classApprovalReport.status === 'approved' ? 'Approved' : 'Processed'}</strong> ({classApprovalReport.approved_subjects || 0} subject records updated).</p>
          {!classApprovalReport.audit_logged && <p className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">Approval actions completed, but the class summary audit entry could not be recorded. Check the audit log.</p>}
          {classApprovalReport.notification_errors?.length > 0 && <p className="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">The class status was saved, but a teacher notification could not be delivered.</p>}
          {[['Excluded', classApprovalReport.excluded], ['Failed', classApprovalReport.failed]].map(([heading, entries]: any) => entries?.length ? <section key={heading}><h4 className="font-semibold">{heading}</h4><ul className="list-disc pl-5">{entries.map((entry: any) => <li key={`${entry.subject_id}-${entry.reason}`}>{entry.subject_name}: {entry.reason}</li>)}</ul></section> : null)}
        </div> : <p>Approve the complete submitted class broadsheet for {classApprovalRow?.class_name}. This applies the approval to the full class submission at once, including its configured subject sheets.</p>}
      </Modal>
      <Modal open={!!previewHtml} onClose={() => setPreviewHtml('')} title="Broadsheet Preview" size="lg" footer={<Button onClick={() => { if (!openPrintableDocument(previewHtml)) showToast('error', 'Please allow pop-ups to print the broadsheet'); }}>Print / Save as PDF</Button>}>
        <iframe title="Broadsheet document preview" className="h-[620px] w-full border-0" srcDoc={previewHtml} />
      </Modal>
    </div>
  );
}

