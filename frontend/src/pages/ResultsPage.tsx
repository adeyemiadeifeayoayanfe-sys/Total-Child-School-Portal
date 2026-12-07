import React, { useState, useEffect, useCallback } from 'react';
import { useApi } from '../hooks/useApi';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../context/AuthContext';
import { Result, Class, Student } from '../types';
import Table from '../components/ui/Table';
import Button from '../components/ui/Button';
import Modal from '../components/ui/Modal';
import Card from '../components/ui/Card';
import { StatusBadge } from '../components/ui/Badge';
import { formatStudentName } from '../utils/studentName';
import { openPrintableDocument, reportCardsDocument } from '../utils/printDocuments';
export default function ResultsPage() {
  const { call } = useApi();
  const { showToast } = useToast();
  const { user, activeRole } = useAuth();
  const [results, setResults] = useState<Result[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [loading, setLoading] = useState(false);
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [showBulkGenerateModal, setShowBulkGenerateModal] = useState(false);
  const [showBulkPublishModal, setShowBulkPublishModal] = useState(false);
  const [showClassDownloadModal, setShowClassDownloadModal] = useState(false);
  const [selectedResult, setSelectedResult] = useState<Result | null>(null);
  const [showResultDetail, setShowResultDetail] = useState(false);
  const [reportPreviewHtml, setReportPreviewHtml] = useState('');
  const [classReportPreviewHtml, setClassReportPreviewHtml] = useState('');
  const [showRegenerateModal, setShowRegenerateModal] = useState(false);
  const [regenerateReason, setRegenerateReason] = useState('');
  const [sessions, setSessions] = useState<any[]>([]);
  const [terms, setTerms] = useState<any[]>([]);
  const [formData, setFormData] = useState({
    student_id: '',
    class_id: '',
    session_id: '',
    term_id: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const role = activeRole || user?.role;
  const isAdmin = role === 'admin' || role === 'super_admin';
  const isParent = role === 'parent';
  const isThirdTermResult = (result: Result) =>
    String(result.term?.name || '').trim().toLowerCase().includes('third');
  const fetchClasses = async () => {
    const result = await call('/classes');
    if (result.success && result.data) {
      setClasses(result.data);
    }
  };
  const fetchSessions = async () => {
    const result = await call('/sessions');
    if (result.success && result.data) {
      setSessions(result.data);
    }
  };
  const fetchResults = useCallback(async () => {
    setLoading(true);
    if (isParent) {
      const childrenResult = await call('/parents/my/children');
      if (childrenResult.success && childrenResult.data) {
        const allResults: Result[] = [];
        for (const child of childrenResult.data) {
          const childResults = await call(
            `/parents/my/children/${child.student.id}/results`
          );
          if (childResults.success && childResults.data) {
            allResults.push(...childResults.data);
          }
        }
        setResults(allResults);
      }
    } else {
      const result = await call('/results');
      if (result.success && result.data) {
        setResults(result.data);
      }
    }
    setLoading(false);
  }, [call, isParent]);
  useEffect(() => {
    fetchResults();
    if (isAdmin) {
      fetchClasses();
      fetchSessions();
    }
  }, [fetchResults, isAdmin]);
  const fetchStudentsForClass = async (classId: string) => {
    const sessionResult = await call('/sessions/current');
    if (!sessionResult.success || !sessionResult.data) {
      return;
    }
    const rosterResult = await call(
      `/classes/${classId}/roster?session_id=${sessionResult.data.id}`
    );
    if (rosterResult.success && rosterResult.data) {
      setStudents(
        rosterResult.data.map((enrollment: any) => enrollment.student)
      );
    }
  };
  const handleGenerateIndividual = async () => {
    if (
      !formData.student_id ||
      !formData.class_id ||
      !formData.session_id ||
      !formData.term_id
    ) {
      showToast('error', 'Please select all required fields');
      return;
    }
    setSubmitting(true);
    const result = await call('/results/generate', {
      method: 'POST',
      body: formData,
    });
    if (result.success) {
      showToast('success', 'Result generated successfully');
      setShowGenerateModal(false);
      await fetchResults();
    } else {
      showToast('error', result.error || 'Failed to generate result');
    }
    setSubmitting(false);
  };
  const handleBulkGenerate = async () => {
    if (!formData.class_id || !formData.session_id || !formData.term_id) {
      showToast('error', 'Please select class, session, and term');
      return;
    }
    setSubmitting(true);
    const result = await call('/results/bulk-generate', {
      method: 'POST',
      body: {
        class_id: formData.class_id,
        session_id: formData.session_id,
        term_id: formData.term_id,
      },
    });
    if (result.success) {
      showToast(
        'success',
        `Results generated: ${result.data.successfully_generated} successful, ${result.data.failed} failed`
      );
      setShowBulkGenerateModal(false);
      await fetchResults();
    } else {
      showToast('error', result.error || 'Failed to generate results');
    }
    setSubmitting(false);
  };
  const handleReview = async (result: Result) => {
    const res = await call(`/results/${result.id}/review`, {
      method: 'POST',
    });
    if (res.success) {
      showToast('success', 'Result reviewed successfully');
      await fetchResults();
      setSelectedResult((current) =>
        current?.id === result.id
          ? { ...current, status: 'reviewed' }
          : current
      );
    } else {
      showToast('error', res.error || 'Failed to review result');
    }
  };
  const handlePublish = async (result: Result) => {
    const res = await call(`/results/${result.id}/publish`, {
      method: 'POST',
    });
    if (res.success) {
      showToast('success', 'Result published successfully');
      await fetchResults();
      setSelectedResult((current) =>
        current?.id === result.id
          ? { ...current, status: 'published' }
          : current
      );
    } else {
      showToast('error', res.error || 'Failed to publish result');
    }
  };
  const handleBulkPublish = async () => {
    if (!formData.class_id || !formData.session_id || !formData.term_id) {
      showToast('error', 'Please select class, session, and term');
      return;
    }
    setSubmitting(true);
    const response = await call('/results/bulk-publish', {
      method: 'POST',
      body: { class_id: formData.class_id, session_id: formData.session_id, term_id: formData.term_id },
    });
    if (response.success) {
      const summary = response.data;
      showToast(summary.failed ? 'error' : 'success', `Class results published: ${summary.published} of ${summary.total_students}${summary.failed ? `; ${summary.failed} failed` : ''}`);
      setShowBulkPublishModal(false);
      await fetchResults();
    } else {
      showToast('error', response.error || 'Failed to publish class results');
    }
    setSubmitting(false);
  };
  const openRegenerateModal = (result: Result) => {
    setSelectedResult(result);
    setRegenerateReason('');
    setShowRegenerateModal(true);
  };
  const handleRegenerate = async () => {
    if (!selectedResult) {
      return;
    }
    if (!regenerateReason.trim()) {
      showToast('error', 'Please provide a reason for regeneration');
      return;
    }
    setSubmitting(true);
    const res = await call(`/results/${selectedResult.id}/regenerate`, {
      method: 'POST',
      body: {
        reason: regenerateReason.trim(),
      },
    });
    if (res.success) {
      showToast('success', 'Result regenerated successfully');
      setShowRegenerateModal(false);
      setRegenerateReason('');
      await fetchResults();
      if (res.data) {
        setSelectedResult(res.data);
      }
    } else {
      showToast('error', res.error || 'Failed to regenerate result');
    }
    setSubmitting(false);
  };
  const openResultDetail = async (result: Result) => {
    const detail = await call(`/results/${result.id}`);
    if (detail.success && detail.data) {
      setSelectedResult(detail.data);
    } else {
      setSelectedResult(result);
    }
    setShowResultDetail(true);
  };
  const printReportCard = async (result: Result) => {
    if (result.status !== 'published') {
      showToast('error', 'Only published results can be printed');
      return;
    }

    const detailResult = await call(`/results/${result.id}`);
    if (!detailResult.success || !detailResult.data) {
      showToast('error', 'Could not load the complete report card. Please try again.');
      return;
    }

    const rulesResult = await call('/settings/grading-rules');
    const gradeRules = rulesResult.success && Array.isArray(rulesResult.data) ? rulesResult.data : [];

    if (!openPrintableDocument(reportCardsDocument([detailResult.data], gradeRules), 900, 1200)) {
      showToast('error', 'Please allow pop-ups to print the report card');
    }
  };
  const previewClassReportCards = async () => {
    if (!formData.class_id || !formData.session_id || !formData.term_id) {
      showToast('error', 'Please select class, session, and term');
      return;
    }
    setSubmitting(true);
    const query = new URLSearchParams({ class_id: formData.class_id, session_id: formData.session_id, term_id: formData.term_id });
    const result = await call(`/results/class-report-cards?${query.toString()}`);
    if (result.success && result.data) {
      const cards = result.data.cards || [];
      if (!cards.length) showToast('error', 'No enrolled students were found for this class and session');
      else {
        setClassReportPreviewHtml(reportCardsDocument(cards, result.data.grading_rules || []));
        setShowClassDownloadModal(false);
      }
    } else {
      showToast('error', result.error || 'Failed to prepare complete class results');
    }
    setSubmitting(false);
  };
  const columns = [
    {
      key: 'student',
      header: 'Student',
      render: (result: Result) =>
        formatStudentName(result.student),
    },
    {
      key: 'class',
      header: 'Class',
      render: (result: Result) => result.class?.name || '-',
    },
    {
      key: 'term',
      header: 'Term',
      render: (result: Result) => {
        const termNames: Record<string, string> = {
          first: 'First',
          second: 'Second',
          third: 'Third',
        };
        return (
          termNames[result.term?.name || '-'] ||
          result.term?.name ||
          '-'
        );
      },
    },
    {
      key: 'average',
      header: 'Average',
      render: (result: Result) =>
        result.term_average != null ? `${Number(result.term_average).toFixed(2)}%` : '-',
    },
    ...(results.some(isThirdTermResult)
      ? [{
          key: 'position',
          header: 'Position',
          render: (result: Result) =>
            isThirdTermResult(result) ? result.term_position ?? '-' : '-',
        }]
      : []),
    {
      key: 'status',
      header: 'Status',
      render: (result: Result) => (
        <StatusBadge status={result.status} />
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (result: Result) => (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => openResultDetail(result)}
          >
            View
          </Button>
          {isAdmin && result.status === 'generated' && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleReview(result)}
            >
              Review
            </Button>
          )}
          {isAdmin && result.status === 'reviewed' && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => handlePublish(result)}
            >
              Publish
            </Button>
          )}
          {isAdmin &&
            result.status !== 'published' &&
            result.status !== 'archived' && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => openRegenerateModal(result)}
              >
                Regenerate
              </Button>
            )}
        </div>
      ),
    },
  ];
  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Results</h1>
          <p className="page-description">
            {isParent
              ? "View your children's results"
              : 'Generate, review, and publish results'}
          </p>
        </div>
        {isAdmin && (
          <div className="page-actions">
            <Button
              variant="outline"
              onClick={() => setShowClassDownloadModal(true)}
            >
              Download Class Results
            </Button>
            <Button
              variant="outline"
              onClick={() => setShowBulkGenerateModal(true)}
            >
              Bulk Generate
            </Button>
            <Button variant="outline" onClick={() => setShowBulkPublishModal(true)}>
              Publish Class Results
            </Button>
            <Button
              variant="primary"
              onClick={() => setShowGenerateModal(true)}
            >
              Generate Result
            </Button>
          </div>
        )}
      </div>
      <Card>
        <Table
          columns={columns}
          data={results}
          loading={loading}
          emptyMessage={
            isParent ? 'No published results yet' : 'No results found'
          }
        />
      </Card>
      <Modal
        open={showGenerateModal}
        onClose={() => setShowGenerateModal(false)}
        title="Generate Individual Result"
      >
        <div className="grid gap-4">
          <div className="form-group">
            <label className="form-label">Class</label>
            <select
              className="form-select"
              value={formData.class_id}
              onChange={(e) => {
                setFormData({
                  ...formData,
                  class_id: e.target.value,
                });
                fetchStudentsForClass(e.target.value);
              }}
            >
              <option value="">Select class...</option>
              {classes.map((cls) => (
                <option key={cls.id} value={cls.id}>
                  {cls.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Student</label>
            <select
              className="form-select"
              value={formData.student_id}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  student_id: e.target.value,
                })
              }
            >
              <option value="">Select student...</option>
              {students.map((student) => (
                <option key={student.id} value={student.id}>
                  {formatStudentName(student)} (
                  {student.admission_number})
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Session</label>
            <select
              className="form-select"
              value={formData.session_id}
              onChange={(e) => {
                const sessionId = e.target.value;
                setFormData({
                  ...formData,
                  session_id: sessionId,
                });
                const session = sessions.find(
                  (s) => s.id === sessionId
                );
                setTerms(session?.terms || []);
              }}
            >
              <option value="">Select session...</option>
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Term</label>
            <select
              className="form-select"
              value={formData.term_id}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  term_id: e.target.value,
                })
              }
            >
              <option value="">Select term...</option>
              {terms.map((term) => (
                <option key={term.id} value={term.id}>
                  {term.name.charAt(0).toUpperCase() +
                    term.name.slice(1)}{' '}
                  Term
                </option>
              ))}
            </select>
          </div>
          <Button
            variant="primary"
            onClick={handleGenerateIndividual}
            loading={submitting}
          >
            Generate Result
          </Button>
        </div>
      </Modal>
      <Modal
        open={showBulkGenerateModal}
        onClose={() => setShowBulkGenerateModal(false)}
        title="Bulk Generate Class Results"
      >
        <div className="grid gap-4">
          <div className="form-group">
            <label className="form-label">Class</label>
            <select
              className="form-select"
              value={formData.class_id}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  class_id: e.target.value,
                })
              }
            >
              <option value="">Select class...</option>
              {classes.map((cls) => (
                <option key={cls.id} value={cls.id}>
                  {cls.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Session</label>
            <select
              className="form-select"
              value={formData.session_id}
              onChange={(e) => {
                const sessionId = e.target.value;
                setFormData({
                  ...formData,
                  session_id: sessionId,
                });
                const session = sessions.find(
                  (s) => s.id === sessionId
                );
                setTerms(session?.terms || []);
              }}
            >
              <option value="">Select session...</option>
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Term</label>
            <select
              className="form-select"
              value={formData.term_id}
              onChange={(e) =>
                setFormData({
                  ...formData,
                  term_id: e.target.value,
                })
              }
            >
              <option value="">Select term...</option>
              {terms.map((term) => (
                <option key={term.id} value={term.id}>
                  {term.name.charAt(0).toUpperCase() +
                    term.name.slice(1)}{' '}
                  Term
                </option>
              ))}
            </select>
          </div>
          <Button
            variant="primary"
            onClick={handleBulkGenerate}
            loading={submitting}
          >
            Generate Class Results
          </Button>
        </div>
      </Modal>
      <Modal open={showBulkPublishModal} onClose={() => !submitting && setShowBulkPublishModal(false)} title="Publish Complete Class Results">
        <div className="grid gap-4">
          <p className="text-sm text-gray-600">Publishes reviewed results for every enrolled student in the selected class. All students must have a reviewed result; incomplete or missing results are not published.</p>
          <div className="form-group"><label className="form-label">Class</label><select className="form-select" value={formData.class_id} onChange={(event) => setFormData({ ...formData, class_id: event.target.value })}><option value="">Select class...</option>{classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
          <div className="form-group"><label className="form-label">Session</label><select className="form-select" value={formData.session_id} onChange={(event) => { const sessionId = event.target.value; setFormData({ ...formData, session_id: sessionId, term_id: '' }); setTerms(sessions.find((item) => item.id === sessionId)?.terms || []); }}><option value="">Select session...</option>{sessions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
          <div className="form-group"><label className="form-label">Term</label><select className="form-select" value={formData.term_id} onChange={(event) => setFormData({ ...formData, term_id: event.target.value })}><option value="">Select term...</option>{terms.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
          <Button onClick={handleBulkPublish} loading={submitting}>Publish Class Results</Button>
        </div>
      </Modal>
      <Modal
        open={showClassDownloadModal}
        onClose={() => setShowClassDownloadModal(false)}
        title="Complete Class Results"
      >
        <div className="grid gap-4">
          <p className="text-sm text-gray-600">Creates a read-only, combined report-card document from saved data for every enrolled student. Incomplete saved scores remain blank and are marked in progress.</p>
          <div className="form-group"><label className="form-label">Class</label><select className="form-select" value={formData.class_id} onChange={(e) => setFormData({ ...formData, class_id: e.target.value })}><option value="">Select class...</option>{classes.map((cls) => <option key={cls.id} value={cls.id}>{cls.name}</option>)}</select></div>
          <div className="form-group"><label className="form-label">Session</label><select className="form-select" value={formData.session_id} onChange={(e) => { const sessionId = e.target.value; setFormData({ ...formData, session_id: sessionId, term_id: '' }); setTerms(sessions.find((session) => session.id === sessionId)?.terms || []); }}><option value="">Select session...</option>{sessions.map((session) => <option key={session.id} value={session.id}>{session.name}</option>)}</select></div>
          <div className="form-group"><label className="form-label">Term</label><select className="form-select" value={formData.term_id} onChange={(e) => setFormData({ ...formData, term_id: e.target.value })}><option value="">Select term...</option>{terms.map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}</select></div>
          <Button onClick={previewClassReportCards} loading={submitting}>Open Complete Class Preview</Button>
        </div>
      </Modal>
      <Modal
        open={showRegenerateModal}
        onClose={() => {
          if (!submitting) {
            setShowRegenerateModal(false);
            setRegenerateReason('');
          }
        }}
        title="Regenerate Result"
      >
        <div className="grid gap-4">
          <p className="text-sm text-gray-600">
            Regenerating this result recalculates it from the current
            scores, attendance, grading rules, and academic data.
          </p>
          <div className="form-group">
            <label className="form-label">Reason</label>
            <textarea
              className="form-input min-h-[120px]"
              value={regenerateReason}
              onChange={(e) => setRegenerateReason(e.target.value)}
              placeholder="Enter the reason for regenerating this result..."
            />
          </div>
          <Button
            variant="primary"
            onClick={handleRegenerate}
            loading={submitting}
          >
            Regenerate Result
          </Button>
        </div>
      </Modal>
      <Modal
        open={showResultDetail}
        onClose={() => setShowResultDetail(false)}
        title="Result Details"
        size="lg"
      >
        {selectedResult && (
          <>
            <div className="flex justify-end gap-2 mb-4">
              {selectedResult.status === 'published' && <Button variant="secondary" onClick={async () => { const rules = await call('/settings/grading-rules'); setReportPreviewHtml(reportCardsDocument([selectedResult], rules.success && Array.isArray(rules.data) ? rules.data : [])); }}>Preview Report Card</Button>}
              {selectedResult.status === 'published' && <Button variant="outline" onClick={() => printReportCard(selectedResult)}>Print Report Card</Button>}
            </div>
            <div className="grid gap-4">
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                <div>
                  <p className="text-sm text-gray-500">Student</p>
                  <p className="font-semibold">
                    {formatStudentName(selectedResult.student)}
                  </p>
                </div>
                <div>
                  <p className="text-sm text-gray-500">Class</p>
                  <p className="font-semibold">
                    {selectedResult.class?.name}
                  </p>
                </div>
                <div>
                  <p className="text-sm text-gray-500">Term</p>
                  <p className="font-semibold">
                    {selectedResult.term?.name
                      ? `${selectedResult.term.name.charAt(0).toUpperCase()}${selectedResult.term.name.slice(1)} Term`
                      : '-'}
                  </p>
                </div>
                <div>
                  <p className="text-sm text-gray-500">Term Average</p>
                  <p className="font-semibold text-2xl text-primary-600">
                    {selectedResult.term_average != null ? `${Number(selectedResult.term_average).toFixed(2)}%` : '—'}
                  </p>
                </div>
                {isThirdTermResult(selectedResult) && (
                  <div>
                    <p className="text-sm text-gray-500">Position</p>
                    <p className="font-semibold text-2xl text-primary-600">
                      {selectedResult.term_position ?? '-'}
                    </p>
                  </div>
                )}
                <div>
                  <p className="text-sm text-gray-500">Status</p>
                  <StatusBadge status={selectedResult.status} />
                </div>
                {isAdmin && selectedResult.status === 'generated' && (
                  <div className="flex items-end">
                    <Button
                      variant="outline"
                      onClick={() => handleReview(selectedResult)}
                    >
                      Review Result
                    </Button>
                  </div>
                )}
                {isAdmin && selectedResult.status === 'reviewed' && (
                  <div className="flex items-end">
                    <Button
                      variant="primary"
                      onClick={() => handlePublish(selectedResult)}
                    >
                      Publish Result
                    </Button>
                  </div>
                )}
                {selectedResult.cumulative_average !== null &&
                  selectedResult.cumulative_average !== undefined && (
                    <div>
                      <p className="text-sm text-gray-500">
                        Cumulative Average
                      </p>
                      <p className="font-semibold">
                        {Number(selectedResult.cumulative_average).toFixed(2)}%
                      </p>
                    </div>
                  )}
                <div>
                  <p className="text-sm text-gray-500">Attendance</p>
                  <p className="font-semibold">
                    {selectedResult.attendance_present}/
                    {selectedResult.attendance_days} days
                  </p>
                </div>
              </div>
              {selectedResult.scores &&
                selectedResult.scores.length > 0 && (
                  <div className="mt-4">
                    <h4 className="font-semibold mb-2">
                      Subject Scores
                    </h4>
                    <div className="table-container">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Subject</th>
                            <th>Test 1</th>
                            <th>Test 2</th>
                            <th>Test 3</th>
                            <th>Exam</th>
                            <th>Total</th>
                            <th>Grade</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedResult.scores.map(
                            (score: any, i: number) => (
                              <tr key={i}>
                                <td className="font-medium">
                                  {score.subject?.name}
                                </td>
                                <td>{score.test1 ?? '-'}</td>
                                <td>{score.test2 ?? '-'}</td>
                                <td>{score.test3 ?? '-'}</td>
                                <td>{score.examination ?? '-'}</td>
                                <td className="font-semibold">
                                  {score.total}
                                </td>
                                <td>
                                  <span className="badge badge-info">
                                    {score.grade}
                                  </span>
                                </td>
                              </tr>
                            )
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
            </div>
          </>
        )}
      </Modal>
      <Modal open={!!reportPreviewHtml} onClose={() => setReportPreviewHtml('')} title="Report Card Preview" size="lg" footer={<Button onClick={() => { if (!openPrintableDocument(reportPreviewHtml, 900, 1200)) showToast('error', 'Please allow pop-ups to print the report card'); }}>Print / Save as PDF</Button>}>
        <iframe title="Report card document preview" className="h-[620px] w-full border-0" srcDoc={reportPreviewHtml} />
      </Modal>
      <Modal open={!!classReportPreviewHtml} onClose={() => setClassReportPreviewHtml('')} title="Complete Class Results Preview" size="lg" footer={<Button onClick={() => { if (!openPrintableDocument(classReportPreviewHtml, 900, 1200)) showToast('error', 'Please allow pop-ups to print the report cards'); }}>Print / Save as PDF</Button>}>
        <iframe title="Complete class report cards" className="h-[720px] w-full border-0" srcDoc={classReportPreviewHtml} />
      </Modal>
    </div>
  );
}
