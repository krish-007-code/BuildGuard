import { useRef, useState, type FormEvent } from 'react';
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

export function LoginGate() {
  const setUser = useWorkstationStore((s) => s.setUser);
  const [mode, setMode] = useState<'login' | 'otp' | 'register'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [role, setRole] = useState<'engineer' | 'viewer'>('engineer');
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const privacyDialogRef = useRef<HTMLDivElement>(null);
  useDialogAccessibility(privacyOpen, () => setPrivacyOpen(false), privacyDialogRef);

  async function handleRequestOtp() {
    if (!email.trim()) {
      setError('Enter your email address first.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      const res = await api.requestEmailOtp(cleanEmail, 'login');
      setOtpSent(true);
      setDevOtpHint(res.dev_otp ?? null);
      setStatusNote(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to dispatch OTP code.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Enter your email address.');
      return;
    }
    if (mode === 'otp') {
      if (!otpCode.trim()) {
        setError('Enter the 6-digit verification code sent to your email.');
        return;
      }
    } else if (!password) {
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
    }

    setError(null);
    setStatusNote(null);
    setSubmitting(true);
    const wakeTimer = window.setTimeout(() => {
      setStatusNote('Connecting to workstation API… server startup may take 15-25s on cold start.');
    }, 1500);

    try {
      const attemptAuth = async () => {
        if (mode === 'otp') return api.loginWithOtp(cleanEmail, otpCode.trim());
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
      <div className="w-[min(94vw,900px)] grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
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
            + conceptual +/-30% BOQ estimates from site photos, and track candidate review regions.
          </p>
        </div>

        <div className="md:col-span-6 stitch-card p-6 space-y-4">
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-3 gap-1 p-1 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px]"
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
              aria-selected={mode === 'otp'}
              onClick={() => {
                setError(null);
                setMode('otp');
              }}
              className={`min-h-[40px] rounded-[6px] type-secondary font-bold cad-transition cursor-pointer ${
                mode === 'otp'
                  ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}
            >
              Email + OTP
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
                : mode === 'otp'
                  ? 'Email OTP Form'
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

            {mode === 'otp' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="auth-otp"
                    className="block type-secondary font-bold text-[var(--text-muted)]"
                  >
                    6-Digit One-Time Code
                  </label>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleRequestOtp()}
                    className="min-h-[32px] px-2.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] type-secondary font-bold text-[var(--text-main)] cursor-pointer"
                  >
                    {otpSent ? 'Resend OTP' : 'Send OTP'}
                  </button>
                </div>
                <input
                  id="auth-otp"
                  type="text"
                  inputMode="numeric"
                  minLength={6}
                  maxLength={12}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="Enter 6-digit OTP"
                  className="w-full min-h-[40px] px-3 py-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[8px] type-body text-[var(--text-main)] cad-tabular"
                />
                {devOtpHint && (
                  <p className="type-secondary text-[var(--accent)]">
                    Dev console OTP preview: <strong>{devOtpHint}</strong>
                  </p>
                )}
              </div>
            ) : (
              <div>
                <label
                  htmlFor="auth-password"
                  className="block type-secondary font-bold text-[var(--text-muted)] mb-1"
                >
                  Password
                </label>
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
              ) : mode === 'otp' ? (
                <>
                  <KeyRound className="w-4 h-4" />
                  <span>{submitting ? 'Verifying OTP...' : 'Sign in with OTP'}</span>
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" />
                  <span>{submitting ? 'Creating account...' : 'Create account & Enter'}</span>
                </>
              )}
            </button>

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
