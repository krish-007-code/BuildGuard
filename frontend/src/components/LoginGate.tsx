import { useEffect, useState, type FormEvent } from 'react';
import { ShieldCheck, Lock, UserCheck, AlertCircle } from 'lucide-react';
import { api, setStoredToken } from '../api/client';
import { useWorkstationStore } from '../stores/useWorkstationStore';

const DEMO_ACCOUNTS = [
  { label: 'Admin', email: 'admin@buildguard.local', pw: 'AdminPass123!' },
  { label: 'Engineer', email: 'engineer@buildguard.local', pw: 'EngineerPass123!' },
  { label: 'Viewer', email: 'viewer@buildguard.local', pw: 'ViewerPass123!' },
];

export function LoginGate({ autoEnterEnabled = true }: { autoEnterEnabled?: boolean }) {
  const setUser = useWorkstationStore((s) => s.setUser);
  const [email, setEmail] = useState('engineer@buildguard.local');
  const [password, setPassword] = useState('EngineerPass123!');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function doLogin() {
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.login(email, password);
      setStoredToken(res.access_token);
      setUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void doLogin();
  }

  useEffect(() => {
    if (!autoEnterEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter') return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (tag === 'BUTTON' && (el as HTMLButtonElement).type === 'submit') return;
      e.preventDefault();
      void doLogin();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div className="h-full w-full flex items-center justify-center bg-[var(--bg-app)] text-[var(--text-main)] p-4">
      <div className="w-full max-w-md bg-[var(--bg-panel)] border border-[var(--border-strong)] rounded-[6px] shadow-xl overflow-hidden cad-panel-enter">
        <div className="px-4 py-3 bg-[var(--bg-chrome)] border-b border-[var(--border-thin)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-7 w-7 rounded-[4px] bg-[var(--bg-surface)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center font-mono font-semibold">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="font-semibold text-[13px] tracking-tight">BuildGuard AI Workstation</div>
              <div className="text-[11px] font-mono text-[var(--text-muted)]">BIM · LiDAR Inspection Suite</div>
            </div>
          </div>
          <span className="px-2 py-0.5 text-[10px] font-mono font-medium border border-[var(--border-thin)] bg-[var(--bg-app)] rounded-[3px] text-[var(--text-muted)]">
            v0.1 · CAD
          </span>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3">
          {error && (
            <div className="flex items-center gap-2 px-2.5 py-2 border border-rose-500/45 bg-rose-950/30 text-rose-300 rounded-[4px] text-xs">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-1">
            <label className="block cad-label" htmlFor="login-email">
              Workstation Email
            </label>
            <input
              id="login-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] text-xs focus:outline-none focus:border-[var(--accent-border)] cad-transition"
            />
          </div>

          <div className="space-y-1">
            <label className="block cad-label" htmlFor="login-password">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded-[4px] text-xs focus:outline-none focus:border-[var(--accent-border)] cad-transition"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] flex items-center justify-center gap-1.5 cad-transition cursor-pointer disabled:opacity-60"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>{submitting ? 'Authenticating...' : 'Enter & Sign In to Workstation'}</span>
          </button>
          <p className="text-[10px] font-mono text-center text-[var(--text-muted)]">
            Press Enter or click above to open the workstation.
          </p>

          <div className="pt-2.5 border-t border-[var(--border-thin)] space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span className="flex items-center gap-1">
                <UserCheck className="w-3 h-3" /> Seeded Role Accounts
              </span>
              <span className="px-1.5 py-0.5 text-[9px] font-mono tracking-[0.06em] bg-[var(--amber-soft)] text-[var(--amber-accent)] border border-[var(--amber-accent)]/35 rounded-[3px]">
                DEMO DATA
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.label}
                  type="button"
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword(acc.pw);
                  }}
                  className="px-2 py-1.5 bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-thin)] hover:border-[var(--border-strong)] rounded-[4px] text-[11px] font-medium cad-transition cursor-pointer"
                >
                  {acc.label}
                </button>
              ))}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
