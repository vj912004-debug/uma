import React, { useEffect, useState } from 'react';
import {
  createBrowserRouter,
  RouterProvider,
  Navigate,
  Outlet,
  useLocation
} from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import { AuthProvider } from './context/AuthContext';
import { EditApprovalProvider } from './context/EditApprovalContext';
import { PortalProvider, usePortal, isMarketingPath } from './context/PortalContext';
import ProtectedRoute from './components/ProtectedRoute';
import Sidebar from './components/Sidebar';
import TopHeader from './components/TopHeader';
import EsslAutoSync from './components/EsslAutoSync';
import Login from './pages/Login';
import Dashboard from './modules/Dashboard';
import Parties from './modules/Parties';
import MaterialReceipt from './modules/MaterialReceipt';
import ProductionPlanning from './modules/ProductionPlanning';
import UnderProcess from './modules/UnderProcess';
import InvoicesPI from './modules/InvoicesPI';
import BPR from './modules/BPR';
import PsdMethodMaster from './modules/PsdMethodMaster';
import PSD from './modules/PSD';
import PackingList from './modules/PackingList';
import StockRegister from './modules/StockRegister';
import DeliveryChallan from './modules/DeliveryChallan';
import EWay from './modules/EWay';
import TaxInvoice from './modules/TaxInvoice';
import ProcessingSheet from './modules/ProcessingSheet';
import SupplierLedger from './modules/SupplierLedger';
import PartyDue from './modules/PartyDue';
import Payments from './modules/Payments';
import PaymentFollowUp from './modules/PaymentFollowUp';
import TaskManager from './modules/TaskManager';
import MasterSetup from './modules/MasterSetup';
import Reports from './modules/Reports';
import Quotations from './modules/Quotations';
import PurchaseOrders from './modules/PurchaseOrders';
import DebitNotes from './modules/DebitNotes';
import CreditNotes from './modules/CreditNotes';
import MonthlyBilling from './modules/MonthlyBilling';
import MonthlySummary from './modules/MonthlySummary';
import PurchaseManagement from './modules/PurchaseManagement';
import UtilityRecord from './modules/UtilityRecord';
import UtilityTempRecord from './modules/UtilityTempRecord';
import PmAirCompressor from './modules/PmAirCompressor';
import MarketingManagement from './modules/MarketingManagement';
import MarketingFollowUp from './modules/MarketingFollowUp';
import RecycleBin from './modules/RecycleBin';
import SystemLogs from './modules/SystemLogs';
import SalaryCalculation from './modules/SalaryCalculation';
import BonusManagement from './modules/BonusManagement';
import SalaryRegister from './modules/SalaryRegister';
import PayslipView from './modules/PayslipView';
import EmployeeMaster from './modules/EmployeeMaster';
import EmployeePerformance from './modules/EmployeePerformance';
import DeviceManagement from './modules/DeviceManagement';
import Attendance from './modules/Attendance';
import AttendanceReport from './modules/AttendanceReport';
import CompanyProfileSettings from './modules/CompanyProfileSettings';
import EmployeeManagement from './modules/EmployeeManagement';
import FinancialYearEnd from './modules/FinancialYearEnd';

const AppLayout = () => {
  const location = useLocation();
  const { isMarketing } = usePortal();
  const onMarketingPath = isMarketingPath(location.pathname);
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    setNavOpen(false);
  }, [location.pathname, location.hash]);

  useEffect(() => {
    if (!navOpen) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setNavOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [navOpen]);

  useEffect(() => {
    const main = document.querySelector('.app-main');
    if (!main) return undefined;
    // Only jump to top when a form overlay opens — not on every checkbox/field re-render inside it.
    let hadOverlay = Boolean(main.querySelector('.page-form-overlay'));
    if (hadOverlay) main.scrollTop = 0;

    const observer = new MutationObserver(() => {
      const hasOverlay = Boolean(main.querySelector('.page-form-overlay'));
      if (hasOverlay && !hadOverlay) main.scrollTop = 0;
      hadOverlay = hasOverlay;
    });
    observer.observe(main, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  if (isMarketing && !onMarketingPath) {
    return <Navigate to="/marketing" replace />;
  }
  if (!isMarketing && onMarketingPath) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className={`app-layout${navOpen ? ' nav-open' : ''}`}>
      <EsslAutoSync />
      <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
      <main className="app-main">
        <TopHeader navOpen={navOpen} onMenuClick={() => setNavOpen((open) => !open)} />
        <Outlet />
      </main>
    </div>
  );
};

const RootProviders = () => (
  <EditApprovalProvider>
    <PortalProvider>
      <Outlet />
    </PortalProvider>
  </EditApprovalProvider>
);

const AuthenticatedShell = () => (
  <ProtectedRoute>
    <AppLayout />
  </ProtectedRoute>
);

const router = createBrowserRouter([
  {
    element: <RootProviders />,
    children: [
      { path: '/login', element: <Login /> },
      {
        element: <AuthenticatedShell />,
        children: [
          { path: '/', element: <Dashboard /> },
          { path: '/master', element: <MasterSetup /> },
          { path: '/parties', element: <Parties /> },
          { path: '/material-receipt', element: <MaterialReceipt /> },
          { path: '/production-planning', element: <ProductionPlanning /> },
          { path: '/under-process', element: <UnderProcess /> },
          { path: '/invoices-pi', element: <InvoicesPI /> },
          { path: '/bpr', element: <BPR /> },
          { path: '/psd-method-master', element: <PsdMethodMaster /> },
          { path: '/psd', element: <PSD /> },
          { path: '/packing-list', element: <PackingList /> },
          { path: '/stock-register', element: <StockRegister /> },
          { path: '/dc', element: <DeliveryChallan /> },
          { path: '/eway', element: <EWay /> },
          { path: '/eway-dc', element: <Navigate to="/eway" replace /> },
          { path: '/tax-invoice', element: <TaxInvoice /> },
          { path: '/eway-ti', element: <Navigate to="/eway" replace /> },
          { path: '/processing-sheet', element: <ProcessingSheet /> },
          { path: '/customer-ledger', element: <SupplierLedger /> },
        { path: '/supplier-ledger', element: <SupplierLedger /> },
          { path: '/party-due', element: <ProtectedRoute><PartyDue /></ProtectedRoute> },
          { path: '/payments', element: <ProtectedRoute><Payments /></ProtectedRoute> },
          { path: '/payment-follow-up', element: <ProtectedRoute><PaymentFollowUp /></ProtectedRoute> },
          { path: '/reports', element: <Reports /> },
          { path: '/tasks', element: <TaskManager /> },
          { path: '/quotations', element: <Quotations /> },
          { path: '/purchase-orders', element: <PurchaseOrders /> },
          { path: '/debit-notes', element: <DebitNotes /> },
          { path: '/credit-notes', element: <CreditNotes /> },
          { path: '/monthly-billing', element: <MonthlyBilling /> },
          { path: '/monthly-summary', element: <MonthlySummary /> },
          { path: '/purchase-management', element: <PurchaseManagement /> },
          { path: '/utility-record', element: <UtilityRecord /> },
          { path: '/utility-record-list', element: <Navigate to="/utility-record" replace /> },
          { path: '/utility-temp-record', element: <UtilityTempRecord /> },
          { path: '/utility-temp-record-list', element: <Navigate to="/utility-temp-record" replace /> },
          { path: '/pm-air-compressor', element: <PmAirCompressor /> },
          { path: '/marketing', element: <MarketingManagement /> },
          { path: '/marketing-follow-up', element: <MarketingFollowUp /> },
          { path: '/attendance', element: <Attendance /> },
          { path: '/attendance-report', element: <AttendanceReport /> },
          { path: '/bonus-management', element: <BonusManagement /> },
          { path: '/salary-calculation', element: <SalaryCalculation /> },
          { path: '/employee-master', element: <EmployeeMaster /> },
          { path: '/employee-performance', element: <EmployeePerformance /> },
          { path: '/device-management', element: <DeviceManagement /> },
          { path: '/employee-salary', element: <SalaryRegister /> },
          { path: '/payslip', element: <PayslipView /> },
          { path: '/settings/company-profile', element: <ProtectedRoute adminOnly><CompanyProfileSettings /></ProtectedRoute> },
          { path: '/employees', element: <ProtectedRoute adminOnly><EmployeeManagement /></ProtectedRoute> },
          { path: '/settings/financial-year', element: <ProtectedRoute adminOnly><FinancialYearEnd /></ProtectedRoute> },
          { path: '/recycle-bin', element: <ProtectedRoute adminOnly><RecycleBin /></ProtectedRoute> },
          { path: '/system-logs', element: <ProtectedRoute adminOnly><SystemLogs /></ProtectedRoute> },
          { path: '*', element: <Navigate to="/" replace /> }
        ]
      }
    ]
  }
]);

function App() {
  return (
    <AppProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </AppProvider>
  );
}

export default App;
