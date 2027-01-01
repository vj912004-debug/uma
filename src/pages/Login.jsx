import React, { useState } from 'react';
import { useNavigate, Navigate } from 'react-router-dom';
import { LogIn, Eye, EyeOff, ArrowLeftRight, User, Lock, FlaskConical, Package, FileText, PhoneCall } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePortal } from '../context/PortalContext';

const ERP_POINTS = [
  { icon: FlaskConical, label: 'Receipt, process, and packing' },
  { icon: Package, label: 'Challan, e-way, and stock' },
  { icon: FileText, label: 'Proforma and tax billing' }
];

const MARKETING_POINTS = [
  { icon: User, label: 'Lead entry' },
  { icon: PhoneCall, label: 'Follow-up list' },
  { icon: FileText, label: 'Enquiry through to order' }
];

const Login = () => {
  const { login, isAuthenticated } = useAuth();
  const { portal, setPortal, isMarketing } = usePortal();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (isAuthenticated) {
    return <Navigate to={isMarketing ? '/marketing' : '/'} replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const result = await login(username, password);
      if (result.success) {
        navigate(portal === 'marketing' ? '/marketing' : '/');
      } else {
        setError(result.error);
      }
    } catch (err) {
      setError(err?.message || 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  const points = isMarketing ? MARKETING_POINTS : ERP_POINTS;

  return (
    <div className="login-shell">
      <div className="login-stage">
        <aside className="login-aside">
          <div className="login-aside-art" aria-hidden="true">
            <span className="login-ring" />
            <span className="login-ring login-ring-inner" />
            <span className="login-dot login-dot-a" />
            <span className="login-dot login-dot-b" />
            <span className="login-dot login-dot-c" />
            <span className="login-dot login-dot-d" />
          </div>

          <div className="login-logo-plate">
            <img src="/logo.png" alt="UMA MICRON — Micronization of API's" className="login-logo" />
          </div>

          <div className="login-aside-copy">
            <p className="login-kicker">{isMarketing ? 'Marketing portal' : 'Plant ERP'}</p>
            <h1>
              {isMarketing
                ? 'Follow every lead through to an order.'
                : 'From the gate to the invoice.'}
            </h1>
            <p className="login-aside-lead">
              {isMarketing
                ? 'Enquiries, calls, and orders stay in the same plant system.'
                : 'One record for every batch that moves through Uma Micron.'}
            </p>
            <ul className="login-points">
              {points.map(({ icon: Icon, label }) => (
                <li key={label}>
                  <span className="login-point-icon"><Icon size={15} /></span>
                  {label}
                </li>
              ))}
            </ul>
          </div>
        </aside>

        <section className="login-panel">
          <div className="login-panel-head">
            <p className="login-portal">{isMarketing ? 'Marketing' : 'ERP'}</p>
            <h2>Sign in</h2>
            <p className="login-subtitle">
              {isMarketing ? 'Sign in to the marketing portal' : 'Sign in to the ERP'}
            </p>
          </div>

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label htmlFor="login-username">Username</label>
              <div className="login-field">
                <User size={16} className="login-field-icon" aria-hidden="true" />
                <input
                  id="login-username"
                  type="text"
                  className="input-field"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter your username"
                  autoComplete="username"
                  required
                  autoFocus
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="login-password">Password</label>
              <div className="login-field login-password">
                <Lock size={16} className="login-field-icon" aria-hidden="true" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  className="input-field"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  className="login-password-toggle"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            {error && (
              <div className="login-error" role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary login-submit"
              disabled={loading}
            >
              <LogIn size={18} />
              {loading ? 'Signing in...' : 'Sign In'}
            </button>
            <button
              type="button"
              className="btn login-switch"
              onClick={() => {
                setError('');
                setPortal(isMarketing ? 'erp' : 'marketing');
              }}
            >
              <ArrowLeftRight size={16} />
              {isMarketing ? 'Switch to ERP' : 'Switch to Marketing Portal'}
            </button>
          </form>

          <div className="login-hints">
            <p>Admin <strong>admin</strong> / <strong>admin123</strong></p>
            <p>Staff <strong>staff1</strong> / <strong>staff123</strong></p>
          </div>
        </section>
      </div>
    </div>
  );
};

export default Login;
