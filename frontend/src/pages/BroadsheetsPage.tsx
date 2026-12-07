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

  const classReviewRows = Array.from(broadsheets.reduce((groups, sheet) => {
    const key = `${sheet.class_id}:${sheet.session_id}:${sheet.term_id}`;
    const group = groups.get(key) || { id: key, class_id: sheet.class_id, session_id: sheet.session_id, term_id: sheet.term_id, class_name: sheet.class?.name || '—', session_name: (sheet as any).session?.name || '—', term_name: (sheet as any).term?.name || '—', sheets: [] as BroadsheetSubmission[] };
    group.sheets.push(sheet);
    groups.set(key, group);
    return groups;
  }, new Map<string, { id: string; class_id: string; session_id: string; term_id: string; class_name: string; session_name: string; term_name: string; sheets: BroadsheetSubmission[] }>()).values()).map((group) => ({
    ...group,
    representative: group.sheets[0],
    status: group.sheets.every((sheet) => sheet.status === 'approved') ? 'approved' : group.sheets.some((sheet) => sheet.status === 'returned') ? 'returned' : group.sheets.every((sheet) => sheet.status === 'submitted') ? 'submitted' : 'draft',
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
      showToast('success', 'Complete class broadsheet submitted to Admin');
      await Promise.all([fetchBroadsheets(), loadTeacherBroadsheet()]);
    } else showToast('error', result.error || 'Failed to submit the complete class broadsheet');
    setSubmitting(false);
  };

  const handleApproveBroadsheet = async (broadsheet: BroadsheetSubmission) => {
    const result = await call(`/broadsheets/${broadsheet.id}/approve`, {
      method: 'POST',
    });

    if (result.success) {
      showToast('success', 'Broadsheet approved successfully');
      fetchBroadsheets();
    } else {
      showToast('error', result.error || 'Failed to approve broadsheet');
    }
  };

  const handleApproveClass = async (row: typeof classReviewRows[number]) => {
    setSubmitting(true);
    const result = await call('/broadsheets/approve-class', { method: 'POST', body: { class_id: row.class_id, session_id: row.session_id, term_id: row.term_id } });
    if (result.success) {
      showToast('success', 'Complete class broadsheet approved');
      await fetchBroadsheets();
    } else showToast('error', result.error || 'Failed to approve the complete class broadsheet');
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
      showToast('success', 'Broadsheet returned to teacher');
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
          {isAdmin && broadsheet.status === 'submitted' && (
            <>
              <Button
                variant="success"
                size="sm"
                onClick={() => handleApproveBroadsheet(broadsheet)}
              >
                Approve
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSelectedBroadsheet(broadsheet);
                  setShowReturnModal(true);
                }}
              >
                Return
              </Button>
            </>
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
    { key: 'actions', header: 'Actions', render: (row: typeof classReviewRows[number]) => <div className="flex flex-wrap gap-2"><Button variant="secondary" size="sm" onClick={() => previewFullClassBroadsheet(row.representative)}>Full Class Preview</Button><Button variant="outline" size="sm" onClick={() => printBroadsheet(row.representative)}>Print</Button>{row.status === 'submitted' && <><Button variant="success" size="sm" loading={submitting} onClick={() => handleApproveClass(row)}>Approve Complete Broadsheet</Button><Button variant="secondary" size="sm" onClick={() => { setSelectedBroadsheet(row.representative); setReturnWholeClass(true); setShowReturnModal(true); }}>Return to Class Teacher</Button></>}{row.status === 'approved' && <span className="text-xs text-gray-500">All subjects approved</span>}</div> },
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
      <Modal open={!!previewHtml} onClose={() => setPreviewHtml('')} title="Broadsheet Preview" size="lg" footer={<Button onClick={() => { if (!openPrintableDocument(previewHtml)) showToast('error', 'Please allow pop-ups to print the broadsheet'); }}>Print / Save as PDF</Button>}>
        <iframe title="Broadsheet document preview" className="h-[620px] w-full border-0" srcDoc={previewHtml} />
      </Modal>
    </div>
  );
}

