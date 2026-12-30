import React, { useState, useEffect } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  X,
  LayoutDashboard,
  Users,
  ClipboardList,
  Calendar,
  Layers,
  FileText,
  Activity,
  UploadCloud,
  Package,
  Truck,
  FileSpreadsheet,
  FileCheck,
  Grid,
  DollarSign,
  Calculator,
  CreditCard,
  Bell,
  Archive,
  DatabaseBackup,
  PlusSquare,
  FileMinus,
  FilePlus,
  ShoppingCart,
  UserCheck,
  LogOut,
  Shield,
  Building2,
  ChevronDown,
  ChevronRight,
  Phone,
  CalendarDays,
  TrendingUp,
  Wrench,
  Gauge,
  Thermometer,
  Fan,
  FlaskConical,
  Megaphone,
  ArrowLeftRight,
  UserPlus,
  PhoneCall,
  RefreshCw,
  CheckCircle2,
  BarChart3
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePortal } from '../context/PortalContext';
import { canAccessModule } from '../utils/moduleAccess';

const MARKETING_PORTAL_GROUPS = new Set(['marketing', 'procurement']);
const MARKETING_PORTAL_HIDDEN = new Set([
  '/utility-record',
  '/utility-temp-record',
  '/pm-air-compressor'
]);
const ERP_PORTAL_HIDDEN = new Set(['/purchase-management']);

const Sidebar = ({ open = false, onClose }) => {
  const { currentUser, logout } = useAuth();
  const { isMarketing, setPortal } = usePortal();
  const navigate = useNavigate();
  const userRole = currentUser?.role || 'Staff';
  const location = useLocation();

  const canSee = (path) => {
    if (!currentUser) return false;
    return canAccessModule(currentUser, path);
  };

  const groups = [
    {
      key: 'master',
      title: 'Master Data',
      icon: Users,
      items: [
        { name: 'Parties', icon: Users, path: '/parties', roles: ['Admin', 'Staff'] },
        { name: 'Quotation', icon: PlusSquare, path: '/quotations', roles: ['Admin', 'Staff'] }
      ]
    },
    {
      key: 'material',
      title: 'Material Received',
      icon: Package,
      items: [
        { name: 'Material Receipt', icon: ClipboardList, path: '/material-receipt', roles: ['Admin', 'Staff'] },
        { name: 'Under Process', icon: Layers, path: '/under-process', roles: ['Admin', 'Staff'] }
      ]
    },
    {
      key: 'dispatch',
      title: 'Dispatch & Delivery',
      icon: Truck,
      items: [
        { name: 'BPR Record', icon: Activity, path: '/bpr', roles: ['Admin', 'Staff'] },
        { name: 'PSD Method Master', icon: FlaskConical, path: '/psd-method-master', roles: ['Admin', 'Staff'] },
        { name: 'PSD & TD Reports', icon: UploadCloud, path: '/psd', roles: ['Admin', 'Staff'] },
        { name: 'Stock Register', icon: Archive, path: '/stock-register', roles: ['Admin', 'Staff'] },
        { name: 'Packing List', icon: Package, path: '/packing-list', roles: ['Admin', 'Staff'] },
        { name: 'Delivery Challan', icon: Truck, path: '/dc', roles: ['Admin', 'Staff'] },
        { name: 'E-Way Bill', icon: FileSpreadsheet, path: '/eway', roles: ['Admin', 'Staff'], permissionIds: ['/eway', '/eway-dc', '/eway-ti'] }
      ]
    },
    {
      key: 'invoices',
      title: 'Invoices & Billing',
      icon: FileText,
      items: [
        { name: 'Proforma Invoice', icon: FileText, path: '/invoices-pi', roles: ['Admin', 'Staff'] },
        { name: 'Tax Invoice', icon: FileCheck, path: '/tax-invoice', roles: ['Admin', 'Staff'] },
        { name: 'Monthly Summary', icon: BarChart3, path: '/monthly-summary', roles: ['Admin', 'Staff'] },
        { name: 'Monthly Billing', icon: CalendarDays, path: '/monthly-billing', roles: ['Admin', 'Staff'] },
        { name: 'Purchase Orders', icon: ShoppingCart, path: '/purchase-orders', roles: ['Admin', 'Staff'] },
        { name: 'Debit Note', icon: FileMinus, path: '/debit-notes', roles: ['Admin', 'Staff'] },
        { name: 'Credit Note', icon: FilePlus, path: '/credit-notes', roles: ['Admin', 'Staff'] }
      ]
    },
    {
      key: 'payments',
      title: 'Payments',
      icon: CreditCard,
      items: [
        { name: 'Payment Follow-Up', icon: Phone, path: '/payment-follow-up', roles: ['Admin', 'Staff'] },
        { name: 'Party Wise Due', icon: DollarSign, path: '/party-due', roles: ['Admin', 'Staff'] }
      ]
    },
    {
      key: 'marketing',
      title: 'Marketing',
      icon: Megaphone,
      items: [
        { name: 'Lead Entry', icon: UserPlus, path: '/marketing', roles: ['Admin', 'Staff'] },
        { name: 'Follow Up List', icon: PhoneCall, path: '/marketing-follow-up', roles: ['Admin', 'Staff'] }
      ]
    },
    {
      key: 'procurement',
      title: 'Procurement & Maintenance',
      icon: Wrench,
      items: [
        { name: 'Purchase Dashboard', icon: ShoppingCart, path: '/purchase-management', roles: ['Admin', 'Staff'] },
        { name: 'Utility Record', icon: Gauge, path: '/utility-record', roles: ['Admin', 'Staff'] },
        { name: 'Utility Temp. Record', icon: Thermometer, path: '/utility-temp-record', roles: ['Admin', 'Staff'] },
        { name: 'PM Air Compressor', icon: Fan, path: '/pm-air-compressor', roles: ['Admin', 'Staff'] }
      ]
    },
    {
      key: 'employee',
      title: 'Employee',
      icon: Users,
      items: [
        { name: 'Employee Master', icon: Users, path: '/employee-master', roles: ['Admin', 'Staff'] },
        { name: 'Performance View', icon: TrendingUp, path: '/employee-performance', roles: ['Admin', 'Staff'] }
      ]
    },
    {
      key: 'attendance',
      title: 'Attendance',
      icon: Calendar,
      items: [
        { name: 'Biometric Sync', icon: RefreshCw, path: '/device-management', roles: ['Admin', 'Staff'] },
        { name: 'Daily Attendance', icon: UserCheck, path: '/attendance', roles: ['Admin', 'Staff'] },
        { name: 'Daily Approval', icon: CheckCircle2, path: '/attendance#approval', roles: ['Admin', 'Staff'] },
        { name: 'Attendance Reports', icon: FileText, path: '/attendance-report', roles: ['Admin', 'Staff'] }
      ]
    },
    {
      key: 'salary',
      title: 'Salary',
      icon: DollarSign,
      items: [
        { name: 'Bonus Management', icon: DollarSign, path: '/bonus-management', roles: ['Admin', 'Staff'] },
        { name: 'Salary Calculation', icon: Calculator, path: '/salary-calculation', roles: ['Admin', 'Staff'] },
        { name: 'Salary Register', icon: CreditCard, path: '/employee-salary', roles: ['Admin', 'Staff'] },
        { name: 'Payslip', icon: FileText, path: '/payslip', roles: ['Admin', 'Staff'] }
      ]
    },
    {
      key: 'reports',
      title: 'Reports & Logs',
      icon: Grid,
      items: [
        { name: 'Processing Sheet', icon: Grid, path: '/processing-sheet', roles: ['Admin', 'Staff'] },
        { name: 'Customer Ledger', icon: FileSpreadsheet, path: '/customer-ledger', roles: ['Admin', 'Staff'] },
        { name: 'Tasks & Alerts', icon: Bell, path: '/tasks', roles: ['Admin', 'Staff'] }
      ]
    },
    {
      key: 'system',
      title: 'Settings & System',
      icon: Building2,
      items: [
        { name: 'Company Profile', icon: Building2, path: '/settings/company-profile', roles: ['Admin'] },
        { name: 'User Management', icon: Shield, path: '/employees', roles: ['Admin'] },
        { name: 'Financial Year End', icon: Calendar, path: '/settings/financial-year', roles: ['Admin'] },
        { name: 'Recycle Bin', icon: Archive, path: '/recycle-bin', roles: ['Admin'] },
        { name: 'Backups & Logs', icon: DatabaseBackup, path: '/system-logs', roles: ['Admin'] }
      ]
    }
  ];

  const [expandedGroups, setExpandedGroups] = useState({
    master: false,
    material: true,
    dispatch: false,
    invoices: false,
    payments: false,
    procurement: false,
    marketing: false,
    employee: false,
    attendance: false,
    salary: false,
    reports: false,
    system: false
  });

  useEffect(() => {
    const currentPath = location.pathname;
    const currentHash = location.hash || '';

    groups.forEach((group) => {
      const isCurrentGroupActive = group.items.some((item) => {
        if (item.hash) {
          return currentPath === '/purchase-management' && currentHash === item.hash;
        }
        return currentPath === item.path || (item.path !== '/' && currentPath.startsWith(item.path));
      });

      if (isCurrentGroupActive) {
        setExpandedGroups((prev) => ({ ...prev, [group.key]: true }));
      }
    });
  }, [location.pathname, location.hash]);

  const toggleGroup = (groupKey) => {
    setExpandedGroups((prev) => ({
      ...prev,
      [groupKey]: !prev[groupKey]
    }));
  };

  const loginId = String(currentUser?.username || '').trim();
  const storedName = String(currentUser?.name || '').trim();
  const displayName = storedName || loginId || 'Admin';
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 1)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || 'A';

  return (
    <>
      <button
        type="button"
        className={`sidebar-backdrop${open ? ' is-open' : ''}`}
        aria-label="Close menu"
        onClick={onClose}
      />
    <aside className={`sidebar${open ? ' is-open' : ''}`}>
      <div className="sidebar-brand">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
          <div className="sidebar-brand-logo">M</div>
          <div>
            <h1>UMA MICRON</h1>
            <p className="sidebar-brand-tagline">Micronization of API&apos;s</p>
            <p className="sidebar-brand-portal">{isMarketing ? 'Marketing Portal' : 'ERP'}</p>
          </div>
        </div>
        <button type="button" className="sidebar-close" aria-label="Close menu" onClick={onClose}>
          <X size={18} />
        </button>
      </div>

      <nav className="sidebar-nav" onClick={(event) => {
        if (event.target.closest('a')) onClose?.();
      }}>
        {!isMarketing && userRole && canSee('/') && (
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              ['nav-link', isActive ? 'active' : ''].filter(Boolean).join(' ')
            }
          >
            <LayoutDashboard size={15} />
            <span>Dashboard</span>
          </NavLink>
        )}

        {(() => {
          const showGroup = (group) => (
            isMarketing ? MARKETING_PORTAL_GROUPS.has(group.key) : group.key !== 'marketing'
          );
          const renderGroup = (group) => {
            const visibleItems = group.items.filter((item) => {
              if (isMarketing && MARKETING_PORTAL_HIDDEN.has(item.path)) return false;
              if (!isMarketing && ERP_PORTAL_HIDDEN.has(item.path)) return false;
              if (!item.roles?.includes(userRole)) return false;
              if (item.permissionIds?.length) {
                return item.permissionIds.some((id) => canSee(id));
              }
              return canSee(item.path);
            });
            if (visibleItems.length === 0) return null;

            const isExpanded = expandedGroups[group.key];

            return (
              <div key={group.key} className="sidebar-group">
                <button
                  className="sidebar-group-header"
                  onClick={() => toggleGroup(group.key)}
                  aria-expanded={isExpanded}
                >
                  <span className="sidebar-group-header-content">
                    <group.icon size={15} />
                    <span>{group.title}</span>
                  </span>
                  {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>

                {isExpanded && (
                  <div className="sidebar-group-items">
                    {visibleItems.map((item) => (
                      <NavLink
                        key={item.name + item.path}
                        to={item.path}
                        className={({ isActive }) => {
                          const pathOnly = item.path.split('#')[0];
                          const hashOnly = item.path.includes('#') ? `#${item.path.split('#')[1]}` : '';
                          const onHash = hashOnly
                            ? location.pathname === pathOnly && (location.hash || '') === hashOnly
                            : isActive;
                          const onAttendanceApproval = pathOnly === '/attendance' && !hashOnly && location.hash === '#approval';
                          const on = hashOnly ? onHash : (isActive && !onAttendanceApproval);
                          return ['nav-link', on ? 'active' : ''].filter(Boolean).join(' ');
                        }}
                      >
                        <item.icon size={14} />
                        <span>{item.name}</span>
                      </NavLink>
                    ))}
                  </div>
                )}
              </div>
            );
          };

          const visibleGroups = groups.filter(showGroup);
          const materialIndex = visibleGroups.findIndex((group) => group.key === 'material');
          const leadGroups = materialIndex >= 0 ? visibleGroups.slice(0, materialIndex + 1) : visibleGroups;
          const tailGroups = materialIndex >= 0 ? visibleGroups.slice(materialIndex + 1) : [];

          return (
            <>
              {leadGroups.map(renderGroup)}
              {!isMarketing && userRole && canSee('/production-planning') && (
                <NavLink
                  to="/production-planning"
                  className={({ isActive }) =>
                    ['nav-link', isActive ? 'active' : ''].filter(Boolean).join(' ')
                  }
                >
                  <Calendar size={15} />
                  <span>Production Planning</span>
                </NavLink>
              )}
              {tailGroups.map(renderGroup)}
            </>
          );
        })()}
      </nav>

      {/* Footer Section */}
      <div className="sidebar-footer">
        <div className="sidebar-user">
          <div className="sidebar-avatar">{initials}</div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <p className="sidebar-user-name">{displayName}</p>
            <p className="sidebar-user-meta">{userRole}</p>
          </div>
        </div>
        <button
          type="button"
          className="sidebar-switch"
          onClick={() => {
            onClose?.();
            if (isMarketing) {
              setPortal('erp');
              navigate('/');
            } else {
              setPortal('marketing');
              navigate('/marketing');
            }
          }}
        >
          <ArrowLeftRight size={14} />
          {isMarketing ? 'Switch to ERP' : 'Switch to Marketing Portal'}
        </button>
        <button type="button" onClick={() => { onClose?.(); logout(); }} className="sidebar-logout">
          <LogOut size={13} /> Logout
        </button>
      </div>
    </aside>
    </>
  );
};

export default Sidebar;
