import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useApi } from '../hooks/useApi';
import {
  AdminDashboardData,
  TeacherDashboardData,
  ParentDashboardData,
} from '../types';
import { LoadingContainer } from '../components/ui/Spinner';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Modal from '../components/ui/Modal';
import { formatStudentName } from '../utils/studentName';
import { broadsheetDocument, openPrintableDocument } from '../utils/printDocuments';

export default function DashboardPage() {
  const { user, activeRole } = useAuth();
  const { call } = useApi();
  const navigate = useNavigate();

  const currentRole = activeRole || user?.role || null;

  const [dashboardData, setDashboardData] = useState<any>(null);
  const [dashboardDataRole, setDashboardDataRole] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [broadsheetPreviewHtml, setBroadsheetPreviewHtml] = useState('');

  useEffect(() => {
    let cancelled = false;

    async function fetchDashboard() {
      if (!currentRole) {
        setDashboardData(null);
        setDashboardError('No active role is available.');
        setLoading(false);
        return;
      }

      setLoading(true);
      setDashboardError(null);

      const endpoint =
        currentRole === 'teacher'
          ? '/dashboard/teacher'
          : currentRole === 'parent'
            ? '/dashboard/parent'
            : '/dashboard/admin';

      try {
        const result = await call(endpoint);

        if (cancelled) return;

        if (result.success && result.data) {
          setDashboardData(result.data);
          setDashboardDataRole(currentRole);
        } else {
          setDashboardData(null);
          setDashboardDataRole(null);
          setDashboardError(
            result.error || 'Unable to load dashboard data.'
          );
        }
      } catch (error: any) {
        if (cancelled) return;

        setDashboardData(null);
        setDashboardDataRole(null);
        setDashboardError(
          error?.message || 'Unable to load dashboard data.'
        );
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    fetchDashboard();

    return () => {
      cancelled = true;
    };
  }, [currentRole, call]);

  if (loading) {
    return <LoadingContainer text="Loading dashboard..." />;
  }

  if (dashboardError) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon">ER</div>
        <div className="empty-state-title">
          Unable to load dashboard
        </div>
        <p>{dashboardError}</p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => window.location.reload()}
          style={{ marginTop: '1rem' }}
        >
          Reload Dashboard
        </button>
      </div>
    );
  }

  // Do not render one role's payload through another role's dashboard while
  // the newly selected role's request is still in flight.
  if (dashboardData && dashboardDataRole !== currentRole) {
    return <LoadingContainer text="Loading dashboard..." />;
  }

  if (!dashboardData) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon">DB</div>
        <div className="empty-state-title">
          No dashboard data available
        </div>
      </div>
    );
  }

  if (
    currentRole === 'admin' ||
    currentRole === 'super_admin'
  ) {
    const data = dashboardData as Partial<AdminDashboardData> & {
      today_attendance?: {
        present?: number;
        total?: number;
      };
      today_payments?: {
        total?: number;
        count?: number;
      };
    };

    const todayAttendance = data.today_attendance || { present: 0, total: 0 };
    const todayPayments = data.today_payments || { total: 0, count: 0 };

    return (
      <div>
        <div className="page-header">
          <div>
            <h1 className="page-title">Dashboard</h1>
            <p className="page-description">
              Welcome back, {user?.profile?.first_name || 'User'}! Here&apos;s what&apos;s
              happening today.
            </p>
          </div>
          <div className="page-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => navigate('/attendance')}
            >
              Take Attendance
            </button>
          </div>
        </div>

        <div className="dashboard-grid">
          <div className="stat-card">
            <div className="stat-icon stat-icon-blue">ST</div>
            <div className="stat-content">
              <h3>{data.students ?? 0}</h3>
              <p>Students</p>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon stat-icon-green">TE</div>
            <div className="stat-content">
              <h3>{data.teachers ?? 0}</h3>
              <p>Teachers</p>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon stat-icon-yellow">PR</div>
            <div className="stat-content">
              <h3>{data.parents ?? 0}</h3>
              <p>Parents</p>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon stat-icon-red">CL</div>
            <div className="stat-content">
              <h3>{typeof data.classes === 'number' ? data.classes : 0}</h3>
              <p>Classes</p>
            </div>
          </div>
        </div>

        <div className="dashboard-grid">
          <button
            type="button"
            className="stat-card"
            onClick={() => navigate('/attendance')}
            style={{ border: 'none', textAlign: 'left', cursor: 'pointer', font: 'inherit' }}
          >
            <div className="stat-icon stat-icon-green">AT</div>
            <div className="stat-content">
              <h3>
                {todayAttendance.present ?? 0}/
                {todayAttendance.total ?? 0}
              </h3>
              <p>Attendance Overview</p>
            </div>
          </button>

          <div className="stat-card">
            <div className="stat-icon stat-icon-yellow">BR</div>
            <div className="stat-content">
              <h3>{data.pending_broadsheets ?? 0}</h3>
              <p>Pending Broadsheets</p>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon stat-icon-blue">RS</div>
            <div className="stat-content">
              <h3>{data.generated_results ?? 0}</h3>
              <p>Generated Results</p>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon stat-icon-red">PY</div>
            <div className="stat-content">
              <h3>
                ₦{Number(todayPayments.total ?? 0).toLocaleString()}
              </h3>
              <p>
                Today&apos;s Payments ({todayPayments.count ?? 0})
              </p>
            </div>
          </div>
        </div>

        <div className="dashboard-grid">
          <div className="stat-card">
            <div className="stat-icon stat-icon-blue">CS</div>
            <div className="stat-content">
              <h3>
                ₦{Number(data.cashbook_balance ?? 0).toLocaleString()}
              </h3>
              <p>Cashbook Balance</p>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon stat-icon-yellow">RC</div>
            <div className="stat-content">
              <h3>{data.receipt_queue ?? 0}</h3>
              <p>Receipt Queue</p>
            </div>
          </div>
        </div>

        <div className="dashboard-grid">
          <button
            type="button"
            className="stat-card"
            onClick={() => navigate('/notifications')}
            style={{
              border: 'none',
              textAlign: 'left',
              cursor: 'pointer',
              font: 'inherit',
            }}
          >
            <div className="stat-icon stat-icon-red">NT</div>
            <div className="stat-content">
              <h3>{data.unread_notifications ?? 0}</h3>
              <p>Unread Notifications</p>
            </div>
          </button>

          <button
            type="button"
            className="stat-card"
            onClick={() => navigate('/announcements')}
            style={{
              border: 'none',
              textAlign: 'left',
              cursor: 'pointer',
              font: 'inherit',
            }}
          >
            <div className="stat-icon stat-icon-blue">AN</div>
            <div className="stat-content">
              <h3>{data.published_announcements ?? 0}</h3>
              <p>Published Announcements</p>
            </div>
          </button>
        </div>
      </div>
    );
  }

  if (currentRole === 'teacher') {
    const data = dashboardData as TeacherDashboardData;
    const classMap = new Map<string, { class_id: string; session_id: string; name?: string }>();
    [...(data.classes || []), ...(data.subjects || [])].forEach((assignment: any) => {
      if (assignment.class_id && assignment.session_id) classMap.set(assignment.class_id, { class_id: assignment.class_id, session_id: assignment.session_id, name: assignment.class?.name });
    });
    const broadsheetClasses = Array.from(classMap.values()).filter((item) => !data.current_term || item.session_id === data.current_term.session_id);

    const openFullClassBroadsheet = async (item: any) => {
      if (!data.current_term) return;
      const params = new URLSearchParams({ class_id: item.class_id, session_id: item.session_id, term_id: data.current_term.id });
      const result = await call(`/broadsheets/full-preview?${params.toString()}`);
      if (result.success && result.data) setBroadsheetPreviewHtml(broadsheetDocument(result.data));
    };

    return (
      <div>
        <div className="page-header">
          <div>
            <h1 className="page-title">
              Good morning, {[user?.profile?.first_name, user?.profile?.last_name].filter(Boolean).join(' ') || 'Teacher'}!
            </h1>
            <p className="page-description">
              Here&apos;s your teaching overview for today.
            </p>
          </div>
        </div>

        <div className="dashboard-grid">
          <div className="stat-card">
            <div className="stat-icon stat-icon-blue">ST</div>
            <div className="stat-content">
              <h3>
                {data.assessment_stage
                  ? data.assessment_stage === 'first_test'
                    ? '1st Test'
                    : data.assessment_stage === 'second_test'
                      ? '2nd Test'
                      : data.assessment_stage === 'third_test'
                        ? '3rd Test'
                        : data.assessment_stage === 'examination'
                          ? 'Examination'
                          : 'Classes'
                  : 'Not Set'}
              </h3>
              <p>Active Assessment Stage</p>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon stat-icon-green">TM</div>
            <div className="stat-content">
              <h3>{data.current_term?.name || 'Not Set'}</h3>
              <p>Current Term</p>
            </div>
          </div>
        </div>
        <div className="dashboard-grid">
          <div className="stat-card">
            <div className="stat-icon stat-icon-blue">CL</div>
            <div className="stat-content">
              <h3>{data.total_classes ?? 0}</h3>
              <p>My Classes</p>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon stat-icon-green">SB</div>
            <div className="stat-content">
              <h3>{data.total_subjects ?? 0}</h3>
              <p>My Subjects</p>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon stat-icon-yellow">BR</div>
            <div className="stat-content">
              <h3>{data.pending_broadsheet_count ?? 0}</h3>
              <p>Pending Broadsheets</p>
            </div>
          </div>

          <button
            type="button"
            className="stat-card"
            onClick={() => navigate('/attendance')}
            style={{ border: 'none', textAlign: 'left', cursor: 'pointer', font: 'inherit' }}
          >
            <div className="stat-icon stat-icon-red">AT</div>
            <div className="stat-content">
              <h3>
                {data.today_attendance_taken ? 'Done' : 'Pending'}
              </h3>
              <p>Today&apos;s Attendance</p>
            </div>
          </button>
        </div>

        <div className="dashboard-grid">
          <button
            type="button"
            className="stat-card"
            onClick={() => navigate('/notifications')}
            style={{
              border: 'none',
              textAlign: 'left',
              cursor: 'pointer',
              font: 'inherit',
            }}
          >
            <div className="stat-icon stat-icon-blue">NT</div>
            <div className="stat-content">
              <h3>{data.unread_notifications ?? 0}</h3>
              <p>Unread Notifications</p>
            </div>
          </button>

          <button
            type="button"
            className="stat-card"
            onClick={() => navigate('/announcements')}
            style={{
              border: 'none',
              textAlign: 'left',
              cursor: 'pointer',
              font: 'inherit',
            }}
          >
            <div className="stat-icon stat-icon-red">AN</div>
            <div className="stat-content">
              <h3>View</h3>
              <p>Announcements</p>
            </div>
          </button>
        </div>

        {Array.isArray(data.other_assignments) && data.other_assignments.length > 0 && (
          <Card title="Other Assignments" className="no-print">
            <div className="table-container">
              <table className="table">
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Class</th>
                  </tr>
                </thead>
                <tbody>
                  {data.other_assignments.map((assignment: any, index: number) => (
                    <tr key={assignment?.id || index}>
                      <td>{assignment?.subject?.name || 'Unnamed subject'}</td>
                      <td>{assignment?.class?.name || 'Unnamed class'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
        {Array.isArray(data.pending_broadsheets) && data.pending_broadsheets.length > 0 && (
          <Card title="Assigned Broadsheets" subtitle="Your current class and subject broadsheets. Draft rows appear before any score has been entered." className="no-print">
            <div className="table-container"><table className="table"><thead><tr><th>Class</th><th>Subject</th><th>Status</th><th></th></tr></thead><tbody>{data.pending_broadsheets.map((sheet: any, index: number) => <tr key={sheet.id || index}><td>{sheet.class?.name || 'Assigned class'}</td><td>{sheet.subject?.name || 'Assigned subject'}</td><td className="capitalize">{sheet.status || 'draft'}</td><td><Button size="sm" variant="outline" onClick={() => navigate('/broadsheets')}>Open</Button></td></tr>)}</tbody></table></div>
          </Card>
        )}
        {Array.isArray(data.classes) && data.classes.length > 0 && (
          <Card title="My Classes" className="no-print">
            <div className="table-container">
              <table className="table">
                <thead>
                  <tr>
                    <th>Class</th>
                    <th>Session</th>
                  </tr>
                </thead>
                <tbody>
                  {data.classes.map((cls: any, index: number) => (
                    <tr key={index}>
                      <td>{cls?.class?.name || 'Unnamed class'}</td>
                      <td>{cls?.session?.name || 'Current session'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
        {broadsheetClasses.length > 0 && (
          <Card title="Full Class Broadsheets" subtitle="Complete roster-first broadsheets for your authorized classes, including unentered scores." className="no-print">
            <div className="grid gap-3">
              {broadsheetClasses.map((item: any) => <div key={`${item.class_id}-${item.session_id}`} className="flex flex-wrap items-center justify-between gap-3 rounded border p-3"><div><div className="font-semibold">{item.name || 'Assigned class'}</div><div className="text-sm text-gray-500">{data.current_term?.name || 'Current term'}</div></div><Button size="sm" onClick={() => openFullClassBroadsheet(item)}>Open Full Broadsheet</Button></div>)}
            </div>
          </Card>
        )}
        <Modal open={!!broadsheetPreviewHtml} onClose={() => setBroadsheetPreviewHtml('')} title="Full Class Broadsheet" size="lg" footer={<Button onClick={() => openPrintableDocument(broadsheetPreviewHtml)}>Print / Save as PDF</Button>}>
          <iframe title="Full class broadsheet preview" className="h-[620px] w-full border-0" srcDoc={broadsheetPreviewHtml} />
        </Modal>
      </div>
    );
  }

  if (currentRole === 'parent') {
    const data = dashboardData as ParentDashboardData;

    return (
      <div>
        <div className="page-header">
          <div>
            <h1 className="page-title">
              Welcome, {user?.profile?.first_name || 'Parent'}!
            </h1>
            <p className="page-description">
              Here&apos;s an overview of your children.
            </p>
          </div>
        </div>

        <div
          className="dashboard-grid"
          style={{ marginBottom: '1rem' }}
        >
          <button
            type="button"
            className="stat-card"
            onClick={() => navigate('/notifications')}
            style={{
              border: 'none',
              textAlign: 'left',
              cursor: 'pointer',
              font: 'inherit',
            }}
          >
            <div className="stat-icon stat-icon-blue">NT</div>
            <div className="stat-content">
              <h3>{data.unread_notifications ?? 0}</h3>
              <p>Unread Notifications</p>
            </div>
          </button>

          <button
            type="button"
            className="stat-card"
            onClick={() => navigate('/announcements')}
            style={{
              border: 'none',
              textAlign: 'left',
              cursor: 'pointer',
              font: 'inherit',
            }}
          >
            <div className="stat-icon stat-icon-red">AN</div>
            <div className="stat-content">
              <h3>View</h3>
              <p>Announcements</p>
            </div>
          </button>
        </div>

        {!Array.isArray(data.children) ||
        data.children.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">CH</div>
            <div className="empty-state-title">
              No children assigned
            </div>
            <p>
              Please contact the school administration to link your
              children.
            </p>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: '1rem' }}>
            {data.children.map((child: any, index: number) => (
              <Card
                key={index}
                title={formatStudentName(child?.student) || 'Student'}
              >
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns:
                      'repeat(auto-fit, minmax(200px, 1fr))',
                    gap: '1rem',
                  }}
                >
                  <div>
                    <p
                      style={{
                        color: 'var(--color-gray-500)',
                        fontSize: '0.875rem',
                      }}
                    >
                      Class
                    </p>
                    <p style={{ fontWeight: 600 }}>
                      {child?.student?.current_class?.name ||
                        'Not assigned'}
                    </p>
                  </div>

                  <div>
                    <p
                      style={{
                        color: 'var(--color-gray-500)',
                        fontSize: '0.875rem',
                      }}
                    >
                      Latest Result
                    </p>
                    <p style={{ fontWeight: 600 }}>
                      {child?.latest_result
                        ? `${Number(child.latest_result.term_average).toFixed(2)}%`
                        : 'No results yet'}
                    </p>
                  </div>

                  <div>
                    <p
                      style={{
                        color: 'var(--color-gray-500)',
                        fontSize: '0.875rem',
                      }}
                    >
                      Recent Payment
                    </p>
                    <p style={{ fontWeight: 600 }}>
                      {child?.recent_payments?.[0]
                        ? `₦${Number(
                            child.recent_payments[0].amount || 0
                          ).toLocaleString()}`
                        : 'No payments'}
                    </p>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="empty-state">
      <div className="empty-state-icon">RL</div>
      <div className="empty-state-title">Role not supported</div>
      <p>Please sign in again.</p>
    </div>
  );
}



