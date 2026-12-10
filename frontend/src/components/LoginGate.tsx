import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  KeyRound,
  MailCheck,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { api, setStoredToken } from '../api/client';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { useDialogAccessibility } from '../utils/dialogAccessibility';

function evaluatePasswordStrength(pw: string): {
  label: 'Weak' | 'Fair' | 'Good' | 'Strong';
  score: number;
  colorClass: string;
} {
  if (!pw) return { label: 'Weak', score: 0, colorClass: 'bg-rose-600' };
  let score = 0;
  if (pw.length >= 10) score += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw) && pw.length >= 12) score += 1;
  if (score <= 1) return { label: 'Weak', score, colorClass: 'bg-rose-600' };
  if (score === 2) return { label: 'Fair', score, colorClass: 'bg-amber-500' };
  if (score === 3) return { label: 'Good', score, colorClass: 'bg-emerald-600' };
  return { label: 'Strong', score, colorClass: 'bg-emerald-700' };
}

export function LoginGate() {
  const setUser = useWorkstationStore((s) => s.setUser);
  const initialToken =
    typeof window !== 'undefined'
      ? (new URLSearchParams(window.location.search).get('reset_token') ?? '')
      : '';
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>(
    initialToken ? 'reset' : 'login'
  );
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetToken, setResetToken] = useState(initialToken);
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>(
    initialToken ? 'confirm' : 'request'
  );
  const [devResetHint, setDevResetHint] = useState<string | null>(null);
  const [role, setRole] = useState<'engineer' | 'viewer'>('engineer');
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [serverWaking, setServerWaking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const privacyDialogRef = useRef<HTMLDivElement>(null);
  useDialogAccessibility(privacyOpen, () => setPrivacyOpen(false), privacyDialogRef);

  const strength = evaluatePasswordStrength(password);

  useEffect(() => {
    let active = true;
    const wakeTimer = window.setTimeout(() => {
      if (active) setServerWaking(true);
    }, 1500);
    api
      .probeHealth(6000)
      .then((ok) => {
        window.clearTimeout(wakeTimer);
        if (active && ok) setServerWaking(false);
      })
      .catch(() => {
        window.clearTimeout(wakeTimer);
      });
    return () => {
      active = false;
      window.clearTimeout(wakeTimer);
    };
  }, []);

  async function handleRequestReset() {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setError('Enter a valid email address first.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.requestPasswordReset(cleanEmail);
      setStatusNote(res.message);
      setDevResetHint(res.dev_reset_token ?? null);
      if (res.dev_reset_token) setResetToken(res.dev_reset_token);
      setResetStep('confirm');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send password reset instructions.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmReset(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    if (!resetToken.trim()) {
      setError('Enter the reset token from your email.');
      return;
    }
    if (password.length < 10) {
      setError('New password must be at least 10 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.confirmPasswordReset(resetToken.trim(), password);
      setStatusNote(res.status);
      setPassword('');
      setConfirmPassword('');
      setResetToken('');
      setDevResetHint(null);
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStartConstruction() {
    if (submitting) return;
    setError(null);
    setStatusNote(null);
    setSubmitting(true);
    const wakeTimer = window.setTimeout(() => {
      setStatusNote('Starting BuildGuard workstation… cold startup may take a few seconds.');
    }, 1500);
    try {
      let res;
      try {
        res = await api.startConstructionSession();
      } catch (firstErr) {
        const msg = firstErr instanceof Error ? firstErr.message : '';
        if (!/502|503|504|Failed to fetch|NetworkError/i.test(msg)) throw firstErr;
        setStatusNote('Waking backend service… retrying automatically.');
        await api.probeHealth(20000);
        res = await api.startConstructionSession();
      }
      setStoredToken(res.access_token, res.refresh_token);
      setUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start construction workspace.');
    } finally {
      window.clearTimeout(wakeTimer);
      setStatusNote(null);
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (mode === 'reset') {
      if (resetStep === 'request') {
        await handleRequestReset();
      } else {
        await handleConfirmReset(e);
      }
      return;
    }
    if (submitting) return;
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    if (!password) {
      setError('Enter your email and password.');
      return;
    }
    if (mode === 'register') {
      if (fullName.trim().length < 2) {
        setError('Enter your full name (at least 2 characters).');
        return;
      }
      if (password.length < 10) {
        setError('Use at least 10 characters for account security.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setError(null);
    setStatusNote(null);
    setSubmitting(true);
    const wakeTimer = window.setTimeout(() => {
      setStatusNote('Waking up workstation backend… cold startup may take 15–30s on free hosting.');
    }, 1500);

    try {
      const attemptAuth = async () => {
        if (mode === 'login') return api.login(cleanEmail, password);
        return api.register({
          email: cleanEmail,
          full_name: fullName.trim(),
          password,
          role,
        });
      };

      let res;
      try {
        res = await attemptAuth();
      } catch (firstErr) {
        const msg = firstErr instanceof Error ? firstErr.message : '';
        const transient = /502|503|504|Failed to fetch|NetworkError/i.test(msg);
        if (!transient) throw firstErr;
        setStatusNote('Waking backend service… retrying automatically.');
        await api.probeHealth(20000);
        res = await attemptAuth();
      }

      setStoredToken(res.access_token, res.refresh_token);
      setUser(res.user);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to authenticate with BuildGuard AI right now.'
      );
    } finally {
      window.clearTimeout(wakeTimer);
      setStatusNote(null);
      setSubmitting(false);
    }
  }

  return (
    <main
      id="main-content"
      className="relative h-full w-full flex flex-col items-center justify-center bg-[var(--bg-app)] text-[var(--text-main)] p-6 overflow-y-auto cad-panel-enter"
    >
      <div className="w-[min(94vw,920px)] grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
        <div className="md:col-span-6 flex flex-col gap-4">
          <div className="flex items-center gap-3 text-[var(--text-main)]">
            <span className="h-10 w-10 rounded-[8px] bg-[#141513] border border-[#262723] flex items-center justify-center text-[#F7CE1E]">
              <ShieldCheck className="w-5 h-5" />
            </span>
            <div>
              <h1 className="type-page-title text-[var(--text-main)]">BuildGuard AI</h1>
              <p className="type-secondary text-[var(--text-muted)]">BIM × LiDAR Workstation</p>
            </div>
          </div>

          <img
            src="/splash-completed.png"
            alt="3D architectural structural BIM twin preview"
            className="w-full h-auto block rounded-[12px] border border-[var(--border-thin)]"
          />

          <p className="type-secondary text-[var(--text-muted)]">
            Upload .IFC BIM models, align LiDAR scans (.PLY/.PCD/.LAS/.LAZ/.XYZ), reconstruct 3D BIM
            + conceptual +/-30% BOQ estimates from site photos, and export PDF, PPTX, and IFC
            audits.
          </p>
        </div>

        <div className="md:col-span-6 stitch-card p-6 space-y-4">
          <div className="p-3 rounded-[10px] bg-[var(--bg-app)] border border-[var(--accent-border)] space-y-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleStartConstruction()}
              className="w-full min-h-[46px] px-5 py-2.5 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] flex items-center justify-center gap-2 cad-transition cursor-pointer disabled:opacity-60"
            >
              <span>{submitting ? 'Opening Workspace...' : 'Start Construction'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <p className="type-secondary text-center text-[var(--text-muted)]">
              One-click entry to 3D BIM, Photo-to-3D &amp; Defect Inspection (no OTP required)
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 gap-1 p-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => {
                setError(null);
                setMode('login');
              }}
              className={`min-h-[40px] rounded-[6px] type-secondary font-bold cad-transition cursor-pointer ${
                mode === 'login'
                  ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => {
                setError(null);
                setMode('register');
              }}
              className={`min-h-[40px] rounded-[6px] type-secondary font-bold cad-transition cursor-pointer ${
                mode === 'register'
                  ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}
            >
              Create Account
            </button>
          </div>

          {serverWaking && !error && !statusNote && (
            <div
              role="status"
              aria-live="polite"
              className="px-3 py-2 border border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--amber-accent)] rounded-[8px] type-secondary"
            >
              Waking up Render backend server… ready automatically in a few seconds.
            </div>
          )}

          {statusNote && !error && (
            <div
              role="status"
              aria-live="polite"
              className="px-3 py-2 border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-main)] rounded-[8px] type-secondary"
            >
              {statusNote}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-center gap-2 px-3 py-2.5 border border-rose-700/40 bg-rose-50 text-rose-900 dark:bg-rose-950/75 dark:text-rose-200 rounded-[8px] type-secondary"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form
            onSubmit={(e) => void handleSubmit(e)}
            aria-label={
              mode === 'login'
                ? 'Sign In Form'
                : mode === 'reset'
                  ? 'Password Reset Form'
                  : 'Create Account Form'
            }
            className="space-y-3"
          >
            {mode === 'register' && (
              <>
                <div>
                  <label
                    htmlFor="auth-fullname"
                    className="block type-secondary font-bold text-[var(--text-muted)] mb-1"
                  >
                    Full Name
                  </label>
                  <input
                    id="auth-fullname"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Priya Nair"
                    className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-body text-[var(--text-main)]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="auth-role"
                    className="block type-secondary font-bold text-[var(--text-muted)] mb-1"
                  >
                    Workspace Role
                  </label>
                  <select
                    id="auth-role"
                    value={role}
                    onChange={(e) => setRole(e.target.value as 'engineer' | 'viewer')}
                    className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-body text-[var(--text-main)]"
                  >
                    <option value="engineer">
                      Structural Engineer (Full Editing &amp; Upload)
                    </option>
                    <option value="viewer">Site Viewer (Read-Only Inspection)</option>
                  </select>
                </div>
              </>
            )}

            {(mode !== 'reset' || resetStep === 'request') && (
              <div>
                <label
                  htmlFor="auth-email"
                  className="block type-secondary font-bold text-[var(--text-muted)] mb-1"
                >
                  Email Address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="engineer@company.com"
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-body text-[var(--text-main)]"
                />
              </div>
            )}

            {mode === 'reset' ? (
              resetStep === 'confirm' ? (
                <>
                  <div>
                    <label
                      htmlFor="auth-reset-token"
                      className="block type-secondary font-bold text-[var(--text-muted)] mb-1"
                    >
                      Reset Token
                    </label>
                    <input
                      id="auth-reset-token"
                      type="text"
                      required
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      placeholder="Paste token from email"
                      className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-secondary text-[var(--text-main)]"
                    />
                    {devResetHint && (
                      <p className="type-secondary text-[var(--accent)] mt-1">
                        Dev reset token pre-filled (SMTP disabled locally).
                      </p>
                    )}
                  </div>
                  <div>
                    <label
                      htmlFor="auth-new-pw"
                      className="block type-secondary font-bold text-[var(--text-muted)] mb-1"
                    >
                      New Password
                    </label>
                    <input
                      id="auth-new-pw"
                      type="password"
                      required
                      minLength={10}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 10 characters"
                      className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-body text-[var(--text-main)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="auth-confirm-new-pw"
                      className="block type-secondary font-bold text-[var(--text-muted)] mb-1"
                    >
                      Confirm New Password
                    </label>
                    <input
                      id="auth-confirm-new-pw"
                      type="password"
                      required
                      minLength={10}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-body text-[var(--text-main)]"
                    />
                  </div>
                </>
              ) : null
            ) : (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="auth-password"
                    className="block type-secondary font-bold text-[var(--text-muted)]"
                  >
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setStatusNote(null);
                        setResetStep('request');
                        setMode('reset');
                      }}
                      className="type-secondary font-bold underline text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'register' ? 10 : 4}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'Minimum 10 characters' : 'Enter password'}
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-body text-[var(--text-main)]"
                />
                {mode === 'register' && password.length > 0 && (
                  <div className="mt-2 space-y-1">
                    <div className="flex items-center justify-between type-secondary">
                      <span className="text-[var(--text-muted)]">Password strength</span>
                      <span className="font-bold text-[var(--text-main)]">{strength.label}</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1 h-1.5">
                      {[1, 2, 3, 4].map((step) => (
                        <div
                          key={step}
                          className={`rounded-full ${
                            strength.score >= step ? strength.colorClass : 'bg-[var(--border-thin)]'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {mode === 'register' && (
              <div>
                <label
                  htmlFor="auth-confirm-password"
                  className="block type-secondary font-bold text-[var(--text-muted)] mb-1"
                >
                  Confirm Password
                </label>
                <input
                  id="auth-confirm-password"
                  type="password"
                  required
                  minLength={10}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm your password"
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-body text-[var(--text-main)]"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] px-6 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] flex items-center justify-center gap-2 cad-transition cursor-pointer disabled:opacity-60"
            >
              {mode === 'login' ? (
                <>
                  <span>{submitting ? 'Signing in...' : 'Sign in to Workstation'}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              ) : mode === 'reset' ? (
                <>
                  <KeyRound className="w-4 h-4" />
                  <span>
                    {submitting
                      ? 'Submitting...'
                      : resetStep === 'request'
                        ? 'Send Reset Instructions'
                        : 'Reset Password'}
                  </span>
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" />
                  <span>{submitting ? 'Creating account...' : 'Create account & Enter'}</span>
                </>
              )}
            </button>

            {mode === 'reset' && (
              <div className="flex items-center justify-between type-secondary">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStatusNote(null);
                    setMode('login');
                  }}
                  className="underline text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer font-bold"
                >
                  Back to Sign In
                </button>
                {resetStep === 'request' && (
                  <button
                    type="button"
                    onClick={() => setResetStep('confirm')}
                    className="underline text-[var(--text-muted)] hover:text-[var(--text-main)] cursor-pointer"
                  >
                    Already have a reset token?
                  </button>
                )}
              </div>
            )}

            <div className="pt-2 border-t border-[var(--border-thin)] flex flex-wrap items-center justify-between gap-2 type-secondary text-[var(--text-muted)]">
              <span className="flex items-center gap-1">
                <MailCheck className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>EXIF/GPS stripped · Opt-in AI</span>
              </span>
              <button
                type="button"
                onClick={() => setPrivacyOpen(true)}
                className="underline hover:text-[var(--text-main)] cursor-pointer font-bold"
              >
                Privacy &amp; Terms
              </button>
            </div>
          </form>
        </div>
      </div>

      {privacyOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPrivacyOpen(false);
          }}
        >
          <div
            ref={privacyDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Privacy Policy and Engineering Terms"
            className="w-full max-w-lg stitch-card p-6 space-y-3 bg-[var(--bg-panel)]"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
              <h2 id="privacy-terms-title" className="type-section-heading text-[var(--text-main)]">
                Privacy &amp; Engineering Disclaimer
              </h2>
              <button
                type="button"
                aria-label="Close Privacy Notice"
                onClick={() => setPrivacyOpen(false)}
                className="min-h-[36px] min-w-[36px] rounded-[8px] hover:bg-[var(--bg-hover)] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ul className="space-y-2 type-secondary text-[var(--text-main)] list-disc pl-5">
              <li>
                EXIF, GPS, and device tags are stripped from all uploaded construction photos.
              </li>
              <li>
                Sending photos to Google Gemini requires explicit opt-in consent; otherwise OpenCV
                and deterministic rules run locally on the server.
              </li>
              <li>
                Cost outputs are Conceptual estimates (screening only), approx +/-30%. Not a
                substitute for a licensed structural/civil engineer&apos;s survey.
              </li>
              <li>
                Defect boxes highlight candidate areas for human review and require licensed
                confirmation.
              </li>
            </ul>
          </div>
        </div>
      )}
    </main>
  );
}
