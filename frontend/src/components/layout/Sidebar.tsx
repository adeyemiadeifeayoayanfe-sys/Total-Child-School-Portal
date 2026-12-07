import React, { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { Bell, BookOpen, CalendarCheck, CalendarDays, ChevronDown, ClipboardCheck, ClipboardList, CreditCard, FileBarChart, FileText, GraduationCap, History, LayoutDashboard, Megaphone, Receipt, School, Settings, Table, UserCog, UserRound, Users, UsersRound, Wallet, CircleUserRound } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useApi } from '../../hooks/useApi';

interface NavItem {
  to: string;
  icon: LucideIcon;
  label: string;
}

interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

export default function Sidebar({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { user, activeRole } = useAuth();
  const { call } = useApi();
  const { pathname } = useLocation();
  const [assessmentStage, setAssessmentStage] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const role = activeRole || user?.role;

  useEffect(() => {
    let active = true;
    const loadStage = async () => {
      if (role !== 'teacher' && role !== 'admin' && role !== 'super_admin') return;
      const result = await call('/sessions/current-term');
      if (active && result.success) setAssessmentStage((result.data as any)?.assessment_stage || '');
    };
    loadStage();
    const timer = window.setInterval(loadStage, 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, [call, role]);

  const navGroups: NavGroup[] = [];

  if (role === 'super_admin' || role === 'admin') {
    navGroups.push({
      id: 'overview', label: 'Overview',
      items: [{ to: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' }],
    });

    navGroups.push({
      id: 'management', label: 'Management',
      items: [
        { to: '/students', icon: GraduationCap, label: 'Students' }, { to: '/teachers', icon: Users, label: 'Teachers' }, { to: '/parents', icon: UserRound, label: 'Parents' }, { to: '/classes', icon: School, label: 'Classes' }, { to: '/subjects', icon: BookOpen, label: 'Subjects' },
      ],
    });

    navGroups.push({
      id: 'academics', label: 'Academics',
      items: [
        { to: '/sessions', icon: CalendarDays, label: 'Sessions' }, { to: '/attendance', icon: CalendarCheck, label: 'Attendance' }, { to: '/broadsheets', icon: Table, label: 'Broadsheets' },
        ...(assessmentStage === 'examination' ? [{ to: '/result-completion', icon: ClipboardCheck, label: 'Result Completion' }] : []),
        { to: '/score-review', icon: ClipboardList, label: 'General Review' }, { to: '/printable-prototypes', icon: FileText, label: 'Printable Prototypes' }, { to: '/results', icon: FileBarChart, label: 'Results' },

      ],
    });

    navGroups.push({
      id: 'finance', label: 'Finance',
      items: [
        { to: '/payments', icon: CreditCard, label: 'Payments' }, { to: '/cashbook', icon: Wallet, label: 'Cashbook' }, { to: '/receipts', icon: Receipt, label: 'Receipts' },
      ],
    });
  }

  if (role === 'teacher') {
    navGroups.push({
      id: 'overview', label: 'Overview', items: [{ to: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' }],
    });

    navGroups.push({
      id: 'teaching', label: 'Teaching',
      items: [
        { to: '/attendance', icon: CalendarCheck, label: 'Attendance' }, { to: '/scores', icon: ClipboardList, label: 'Score Entry' }, { to: '/broadsheets', icon: Table, label: 'Broadsheets' },
        ...(assessmentStage === 'examination' ? [{ to: '/result-completion', icon: ClipboardCheck, label: 'Result Completion' }] : []),
      ],
    });

    navGroups.push({
      id: 'other-assignments', label: 'Other Assignments', items: [{ to: '/scores', icon: BookOpen, label: 'Assigned Subjects' }],
    });
  }

  if (role === 'parent') {
    navGroups.push({
      id: 'overview', label: 'Overview', items: [{ to: '/dashboard', icon: LayoutDashboard, label: 'Dashboard' }],
    });

    navGroups.push({
      id: 'my-children', label: 'My Children',
      items: [
        { to: '/children', icon: UsersRound, label: 'Children' }, { to: '/results', icon: FileBarChart, label: 'Results' }, { to: '/payments', icon: CreditCard, label: 'Payments' },
      ],
    });
  }

  if (
    role === 'super_admin' ||
    role === 'admin' ||
    role === 'teacher' ||
    role === 'parent'
  ) {
    navGroups.push({
      id: 'communication', label: 'Communication', items: [{ to: '/notifications', icon: Bell, label: 'Notifications' }, { to: '/announcements', icon: Megaphone, label: 'Announcements' }],
    });
  }  if (role === 'super_admin') {
    navGroups.push({
      id: 'system', label: 'System', items: [{ to: '/audit-logs', icon: History, label: 'Audit Logs' }, { to: '/users', icon: UserCog, label: 'Users' }],
    });
    navGroups.push({ id: 'settings', label: 'Settings', items: [{ to: '/settings', icon: Settings, label: 'General Settings' }, { to: '/settings/report', icon: ClipboardList, label: 'Result Settings' }] });
  }

  const activeGroup = navGroups.find((group) => group.items.some((item) => pathname === item.to || pathname.startsWith(`${item.to}/`)));
  useEffect(() => { if (activeGroup) setExpandedGroups((state) => ({ ...state, [activeGroup.id]: true })); }, [activeGroup?.id, pathname]);

  return (
    <>
      {open && (
        <div
          className="sidebar-overlay"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        className={`sidebar ${open ? 'open' : ''}`}
        role="navigation"
        aria-label="Main navigation"
      >
        <div className="sidebar-header">
          <div className="sidebar-brand-icon sidebar-brand-logo">
            <img
              src="/logo.jfif"
              alt="CEM Total Child School logo"
            />
          </div>

          <div className="sidebar-brand">
            <span className="sidebar-brand-name">
              CEM Total Child
            </span>

            <span className="sidebar-brand-sub">
              School Management
            </span>
          </div>
        </div>

        <nav className="sidebar-nav">
          {navGroups.map((group) => {
            const expanded = expandedGroups[group.id] || activeGroup?.id === group.id;
            const groupItemsId = `sidebar-group-${group.id}`;
            return (
            <div
              key={group.id}
              className="sidebar-nav-group"
            >
              <button type="button" className="sidebar-nav-label" aria-expanded={Boolean(expanded)} aria-controls={groupItemsId} aria-label={`${group.label} navigation section`} onClick={() => { if (activeGroup?.id !== group.id) setExpandedGroups((state) => ({ ...state, [group.id]: !state[group.id] })); }}>
                {group.label}
                <ChevronDown size={16} aria-hidden="true" className={`sidebar-chevron ${expanded ? 'expanded' : ''}`} />
              </button>
              <div id={groupItemsId} className={`sidebar-nav-items ${expanded ? 'expanded' : ''}`} aria-hidden={!expanded}>
                <div className="sidebar-nav-items-inner">
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    `sidebar-link ${isActive ? 'active' : ''}`
                  }
                  onClick={onClose}
                >
                  <span
                    className="sidebar-link-icon"
                    aria-hidden="true"
                  >
                    <item.icon size={20} strokeWidth={1.8} aria-hidden="true" />
                  </span>

                  {item.label}
                </NavLink>
              ))}
                </div>
              </div>
            </div>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <NavLink
            to="/profile"
            className="sidebar-link"
            onClick={onClose}
          >
            <span
              className="sidebar-link-icon"
              aria-hidden="true"
            >
              <CircleUserRound size={20} strokeWidth={1.8} aria-hidden="true" />
            </span>

            My Profile
          </NavLink>
        </div>
      </aside>
    </>
  );
}

