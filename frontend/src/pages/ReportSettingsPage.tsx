import React, { useCallback, useEffect, useState } from 'react';
import { useApi } from '../hooks/useApi';
import { useToast } from '../components/ui/Toast';
import Button from '../components/ui/Button';
import Card from '../components/ui/Card';

type SchoolIdentity = { organization_name: string; school_name: string; school_section: string; school_address: string; school_logo: string };

export default function ReportSettingsPage() {
  const { call } = useApi();
  const { showToast } = useToast();
  const [sessions, setSessions] = useState<any[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [selection, setSelection] = useState({ session_id: '', term_id: '', class_id: '' });
  const [termSettings, setTermSettings] = useState({ school_open_days: '', allow_teacher_attendance_editing: false });
  const [schoolDates, setSchoolDates] = useState({ this_term_ends_on: '', next_term_starts_on: '' });
  const [fee, setFee] = useState({ amount: '', payment_deadline: '' });
  const [identity, setIdentity] = useState<SchoolIdentity>({ organization_name: '', school_name: '', school_section: '', school_address: '', school_logo: '' });
  const [saving, setSaving] = useState(false);
  const terms = sessions.find((item) => item.id === selection.session_id)?.terms || [];

  const load = useCallback(async () => {
    const [sessionResult, classResult, settingsResult] = await Promise.all([call('/sessions'), call('/classes'), call('/settings')]);
    const sessionList = sessionResult.success && Array.isArray(sessionResult.data) ? sessionResult.data as any[] : [];
    setSessions(sessionList);
    setClasses(classResult.success && Array.isArray(classResult.data) ? [...classResult.data].sort((left: any, right: any) => left.name.localeCompare(right.name)) : []);
    if (settingsResult.success && settingsResult.data) {
      const settings = settingsResult.data as Record<string, any>;
      setIdentity({ organization_name: settings.organization_name || '', school_name: settings.school_name || '', school_section: settings.school_section || '', school_address: settings.school_address || '', school_logo: settings.school_logo || '' });
      setSchoolDates({ this_term_ends_on: settings.this_term_ends_on || '', next_term_starts_on: settings.next_term_starts_on || '' });
    }
    const current = sessionList.find((item) => item.is_current) || sessionList[0];
    const term = current?.terms?.find((item: any) => item.is_current) || current?.terms?.[0];
    if (current && term) setSelection((value) => ({ ...value, session_id: current.id, term_id: term.id }));
  }, [call]);

  useEffect(() => { void load(); }, [load]);

  const loadValues = useCallback(async () => {
    if (!selection.session_id || !selection.term_id) return;
    const reportQuery = new URLSearchParams({ session_id: selection.session_id, term_id: selection.term_id });
    const report = await call(`/settings/term-report-settings?${reportQuery}`);
    if (report.success && report.data) setTermSettings({ school_open_days: report.data.school_open_days ?? '', allow_teacher_attendance_editing: Boolean(report.data.allow_teacher_attendance_editing) });
    if (selection.class_id) {
      const feeQuery = new URLSearchParams({ ...Object.fromEntries(reportQuery), class_id: selection.class_id });
      const feeResult = await call(`/settings/class-fee-schedules?${feeQuery}`);
      setFee({ amount: feeResult.data?.amount ?? '', payment_deadline: feeResult.data?.payment_deadline ?? '' });
    } else setFee({ amount: '', payment_deadline: '' });
  }, [call, selection]);

  useEffect(() => { void loadValues(); }, [loadValues]);

  const save = async (url: string, body: Record<string, unknown>, successMessage: string) => {
    setSaving(true);
    try {
      const result = await call(url, { method: 'PUT', body });
      showToast(result.success ? 'success' : 'error', result.success ? successMessage : result.error || 'Unable to save settings');
    } finally { setSaving(false); }
  };

  const saveTerm = () => save('/settings/term-report-settings', { ...selection, school_open_days: termSettings.school_open_days === '' ? null : Number(termSettings.school_open_days), allow_teacher_attendance_editing: termSettings.allow_teacher_attendance_editing }, 'Term report settings saved');
  const saveFee = () => {
    if (!selection.class_id) { showToast('error', 'Select a class first'); return; }
    return save('/settings/class-fee-schedules', { ...selection, amount: Number(fee.amount), payment_deadline: fee.payment_deadline || null }, 'Class fee schedule saved');
  };
  const saveIdentity = () => save('/settings', identity, 'School identity saved');
  const saveSchoolDates = () => save('/settings', {
    this_term_ends_on: schoolDates.this_term_ends_on || null,
    next_term_starts_on: schoolDates.next_term_starts_on || null,
  }, 'School-wide term dates saved');

  return <div>
    <div className="page-header"><div><h1 className="page-title">Report Settings</h1><p className="page-description">Manage school identity, attendance controls and historical class fee schedules.</p></div></div>
    <Card title="School Identity"><div className="grid gap-4 md:grid-cols-2">
      <label><span className="form-label">Organisation Name</span><input className="form-input" value={identity.organization_name} onChange={(event) => setIdentity({ ...identity, organization_name: event.target.value })} /></label>
      <label><span className="form-label">School Name</span><input className="form-input" value={identity.school_name} onChange={(event) => setIdentity({ ...identity, school_name: event.target.value })} /></label>
      <label><span className="form-label">School Section</span><input className="form-input" value={identity.school_section} onChange={(event) => setIdentity({ ...identity, school_section: event.target.value })} /></label>
      <label><span className="form-label">School Address</span><input className="form-input" value={identity.school_address} onChange={(event) => setIdentity({ ...identity, school_address: event.target.value })} /></label>
      <label className="md:col-span-2"><span className="form-label">School Logo URL</span><input className="form-input" value={identity.school_logo} onChange={(event) => setIdentity({ ...identity, school_logo: event.target.value })} /><span className="text-xs text-gray-500">Use an existing hosted image URL; leave blank if no logo is configured.</span></label>
      <div><Button onClick={saveIdentity} loading={saving}>Save School Identity</Button></div>
    </div></Card>
    <Card className="mt-6"><div className="grid gap-4 md:grid-cols-3">
      <label><span className="form-label">Academic Session</span><select className="form-select" value={selection.session_id} onChange={(event) => { const session_id = event.target.value; const nextTerms = sessions.find((item) => item.id === session_id)?.terms || []; setSelection({ ...selection, session_id, term_id: nextTerms.find((item: any) => item.is_current)?.id || nextTerms[0]?.id || '' }); }}><option value="">Select...</option>{sessions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label><span className="form-label">Term</span><select className="form-select" value={selection.term_id} onChange={(event) => setSelection({ ...selection, term_id: event.target.value })}>{terms.map((item: any) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label><span className="form-label">Class Fee Schedule</span><select className="form-select" value={selection.class_id} onChange={(event) => setSelection({ ...selection, class_id: event.target.value })}><option value="">Select class...</option>{classes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    </div></Card>
    <div className="mt-6 grid gap-6 lg:grid-cols-2"><Card title="Attendance Controls"><div className="grid gap-4">
      <label><span className="form-label">School Opening Days</span><input className="form-input" type="number" min="0" value={termSettings.school_open_days} onChange={(event) => setTermSettings({ ...termSettings, school_open_days: event.target.value })} /></label>
      <label><span className="form-label">This term ends on</span><input className="form-input" type="date" value={schoolDates.this_term_ends_on} onChange={(event) => setSchoolDates({ ...schoolDates, this_term_ends_on: event.target.value })} /></label>
      <label><span className="form-label">Next term starts on</span><input className="form-input" type="date" value={schoolDates.next_term_starts_on} onChange={(event) => setSchoolDates({ ...schoolDates, next_term_starts_on: event.target.value })} /></label>
      <Button onClick={saveSchoolDates} loading={saving}>Save School-wide Term Dates</Button>
      <label className="flex items-center gap-3"><input type="checkbox" checked={termSettings.allow_teacher_attendance_editing} onChange={(event) => setTermSettings({ ...termSettings, allow_teacher_attendance_editing: event.target.checked })} /><span>Allow Teachers to Edit Attendance</span></label>
      <Button onClick={saveTerm} loading={saving}>Save Attendance Settings</Button>
    </div></Card><Card title="Class Fee Schedule"><div className="grid gap-4">
      <label><span className="form-label">Default Next-Term Fee</span><input className="form-input" type="number" min="0" value={fee.amount} onChange={(event) => setFee({ ...fee, amount: event.target.value })} /></label>
      <label><span className="form-label">Payment Deadline</span><input className="form-input" type="date" value={fee.payment_deadline} onChange={(event) => setFee({ ...fee, payment_deadline: event.target.value })} /></label>
      <Button onClick={saveFee} loading={saving}>Save Class Fee</Button>
    </div></Card></div>
  </div>;
}
