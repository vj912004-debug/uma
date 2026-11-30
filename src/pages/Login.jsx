import React, { useState } from 'react';
import { useNavigate, Navigate } from 'react-router-dom';
import { LogIn, Eye, EyeOff, ArrowLeftRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePortal } from '../context/PortalContext';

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

    const result = await login(username, password);
    setLoading(false);

    if (result.success) {
      navigate(portal === 'marketing' ? '/marketing' : '/');
    } else {
      setError(result.error);
    }
  };

  return (
    <div className="login-shell">
      <div className="premium-card login-card">
        <div className="login-brand">
          <img src="/logo.png" alt="UMA MICRON — Micronization of API's" className="login-logo" />
          <p className="login-portal">{isMarketing ? 'Marketing Portal' : 'ERP'}</p>
          <p className="login-subtitle">
            {isMarketing ? 'Sign in to the marketing portal' : 'Sign in to the ERP'}
          </p>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="form-group">
            <label htmlFor="login-username">Username</label>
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

          <div className="form-group">
            <label htmlFor="login-password">Password</label>
            <div className="login-password">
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
          <p>
            Admin: <strong>admin</strong> / <strong>admin123</strong>
          </p>
          <p>
            Staff: <strong>staff1</strong> / <strong>staff123</strong>
          </p>
        </div>
      </div>
    </div>
  );
};

export default Login;
