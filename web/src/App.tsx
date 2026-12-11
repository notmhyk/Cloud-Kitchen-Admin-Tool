import React, { useEffect, useState } from 'react';
import { Lock, Menu } from 'lucide-react';
import { AlertBox } from './components/UiPrimitives';
import { BranchMappings, fetchBranchMappings } from './lib/mapping';
import { DashboardPage } from './pages/DashboardPage';
import { CreateReportPage } from './pages/CreateReportPage';
import { AddNewMenuPage } from './pages/AddNewMenuPage';
import { ImageDownloaderPage } from './pages/ImageDownloaderPage';
import { ViewCsvDataPage } from './pages/ViewCsvDataPage';
import { ImageConverterPage } from './pages/ImageConverterPage';
import { ImagePixelConverterPage } from './pages/ImagePixelConverterPage';
import { ImageRenamerPage } from './pages/ImageRenamerPage';

type PageKey =
  | 'Dashboard'
  | 'Create Report'
  | 'Add New Menu'
  | 'Image Downloader'
  | 'View CSV Data'
  | 'Image Converter'
  | 'Image Converter (540x540)'
  | 'Image Extractor / Renamer';

const NAV_ITEMS: PageKey[] = [
  'Dashboard',
  'Create Report',
  'Add New Menu',
  'Image Downloader',
  'View CSV Data',
  'Image Converter',
  'Image Converter (540x540)',
  'Image Extractor / Renamer',
];

function LoginScreen({
  configured,
  onAuthenticated,
}: {
  configured: boolean;
  onAuthenticated: () => void;
}) {
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.authenticated) {
        setPassword('');
        onAuthenticated();
      } else {
        setError(data.error || 'Incorrect password. Please try again.');
      }
    } catch {
      setError('Unable to reach authentication service.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <img src="/images/CloudKitchen.jpg" alt="CloudKitchen Admin Tool" className="login-logo" />
        <h1 className="login-title">CloudKitchen Admin Tool</h1>
        <p className="login-subtitle">Restricted Access — Enter password to continue</p>

        {!configured ? (
          <AlertBox variant="error">
            Access is locked because <code>APP_PASSWORD</code> is not configured on the server.
          </AlertBox>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="field">
              <label htmlFor="admin-password">Password</label>
              <input
                id="admin-password"
                type="password"
                className="input"
                placeholder="Enter admin password"
                autoComplete="current-password"
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            {error && <AlertBox variant="error">{error}</AlertBox>}

            <button
              type="submit"
              className="btn btn-primary btn-full"
              disabled={submitting}
              style={{ marginTop: 8 }}
            >
              {submitting ? 'Unlocking...' : 'Unlock'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function App() {
  const [authState, setAuthState] = useState<'loading' | 'locked' | 'authenticated'>('loading');
  const [passwordConfigured, setPasswordConfigured] = useState(true);
  const [currentPage, setCurrentPage] = useState<PageKey>('Dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mappings, setMappings] = useState<BranchMappings>({
    grabMap: {},
    pandaMap: {},
    source: 'sample',
  });

  const checkAuth = async () => {
    try {
      const res = await fetch('/api/auth/status', { credentials: 'include' });
      const data = await res.json();
      setPasswordConfigured(Boolean(data.configured));
      setAuthState(data.authenticated ? 'authenticated' : 'locked');
    } catch {
      setPasswordConfigured(false);
      setAuthState('locked');
    }
  };

  useEffect(() => {
    checkAuth();
  }, []);

  useEffect(() => {
    if (authState === 'authenticated') {
      fetchBranchMappings().then(setMappings);
    }
  }, [authState]);

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
    setAuthState('locked');
    setMobileMenuOpen(false);
  };

  if (authState === 'loading') {
    return (
      <div className="login-page">
        <div style={{ color: '#9ca3af', fontSize: 14 }}>Loading CloudKitchen Admin Tool...</div>
      </div>
    );
  }

  if (authState !== 'authenticated') {
    return (
      <LoginScreen
        configured={passwordConfigured}
        onAuthenticated={() => setAuthState('authenticated')}
      />
    );
  }

  return (
    <div className="app-shell">
      <div className="mobile-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <img src="/images/CloudKitchen.jpg" alt="Logo" width={28} height={28} style={{ borderRadius: 6 }} />
          <strong>CloudKitchen Admin Tool</strong>
        </div>
        <button type="button" className="btn" onClick={() => setMobileMenuOpen((v) => !v)}>
          <Menu size={18} />
        </button>
      </div>

      {mobileMenuOpen && (
        <div className="sidebar-backdrop" onClick={() => setMobileMenuOpen(false)} />
      )}

      <aside className={`sidebar ${mobileMenuOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <img src="/images/CloudKitchen.jpg" alt="CloudKitchen Admin Tool" />
          <h1>CloudKitchen Admin Tool</h1>
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => (
            <button
              key={item}
              type="button"
              className={`nav-btn ${currentPage === item ? 'active' : ''}`}
              onClick={() => {
                setCurrentPage(item);
                setMobileMenuOpen(false);
              }}
            >
              {item}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button type="button" className="nav-btn" onClick={handleLogout}>
            <Lock size={15} /> Lock / Log Out
          </button>
        </div>
      </aside>

      <main className="main-content">
        {currentPage === 'Dashboard' && <DashboardPage />}
        {currentPage === 'Create Report' && <CreateReportPage mappings={mappings} />}
        {currentPage === 'Add New Menu' && <AddNewMenuPage />}
        {currentPage === 'Image Downloader' && <ImageDownloaderPage />}
        {currentPage === 'View CSV Data' && <ViewCsvDataPage mappings={mappings} />}
        {currentPage === 'Image Converter' && <ImageConverterPage />}
        {currentPage === 'Image Converter (540x540)' && <ImagePixelConverterPage />}
        {currentPage === 'Image Extractor / Renamer' && <ImageRenamerPage />}
      </main>
    </div>
  );
}
