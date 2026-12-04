import { useEffect, useState } from 'react';
import { AlertCircle, ArrowRight, Calculator, Hammer, ScanLine, ShieldCheck } from 'lucide-react';
import { api, setStoredToken } from '../api/client';
import { useWorkstationStore } from '../stores/useWorkstationStore';

const WORKSPACE_ENTRY_EMAIL = 'engineer@buildguard.local';
const WORKSPACE_ENTRY_SECRET = 'EngineerPass123!';

export function LoginGate({ autoEnterEnabled = true }: { autoEnterEnabled?: boolean }) {
  const setUser = useWorkstationStore((s) => s.setUser);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  async function handleStartConstruction() {
    if (starting) return;
    setError(null);
    setStarting(true);
    try {
      const res = await api.login(WORKSPACE_ENTRY_EMAIL, WORKSPACE_ENTRY_SECRET);
      setStoredToken(res.access_token);
      setUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to launch workstation right now');
    } finally {
      setStarting(false);
    }
  }

  useEffect(() => {
    if (!autoEnterEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter') return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
      e.preventDefault();
      void handleStartConstruction();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div
      className="relative h-full w-full flex items-center justify-center bg-[#0D1014] text-[var(--text-main)] p-5 overflow-hidden"
      style={{
        backgroundImage:
          'radial-gradient(circle at 50% 38%, rgba(224, 159, 62, 0.16) 0%, rgba(18, 21, 27, 0.92) 52%, #0D1014 100%)',
      }}
    >
      {/* Subtle CAD drafting grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.14]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(224,159,62,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(224,159,62,0.18) 1px, transparent 1px)',
          backgroundSize: '36px 36px',
        }}
      />

      <div className="relative z-10 w-full max-w-lg bg-[var(--bg-panel)]/95 border border-[var(--border-strong)] rounded-[8px] shadow-[0_24px_70px_rgba(0,0,0,0.65)] overflow-hidden cad-panel-enter">
        {/* Top Engineering Chrome Bar */}
        <div className="px-5 py-3.5 bg-[var(--bg-chrome)] border-b border-[var(--border-thin)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-[5px] bg-[var(--bg-surface)] border border-[var(--amber-border)] text-[var(--amber-accent)] flex items-center justify-center">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="font-semibold text-[14px] tracking-tight">BuildGuard AI</div>
              <div className="text-[11px] font-mono text-[var(--text-muted)]">
                3D BIM · Cost BOQ · LiDAR Suite
              </div>
            </div>
          </div>
          <span className="px-2 py-0.5 text-[10px] font-mono font-medium border border-[var(--amber-border)] bg-[var(--amber-soft)] rounded-[3px] text-[var(--amber-accent)]">
            READY
          </span>
        </div>

        {/* Hero Launch Body */}
        <div className="p-6 space-y-5 text-center">
          <div className="space-y-2">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--text-main)]">
              &ldquo;Built once in a lifetime.&rdquo;
            </h1>
            <p className="text-xs sm:text-[13px] leading-relaxed text-[var(--text-muted)] max-w-md mx-auto">
              Design multi-floor 3D buildings, calculate cement &amp; steel construction costs, and inspect real-site LiDAR scans against your plan.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2 text-left">
            <div className="p-2.5 rounded-[5px] bg-[var(--bg-app)] border border-[var(--border-thin)] space-y-1">
              <Hammer className="w-3.5 h-3.5 text-[var(--amber-accent)]" />
              <div className="text-[11px] font-semibold">Build AI 3D</div>
              <div className="text-[10px] text-[var(--text-muted)]">8 shapes &amp; grades</div>
            </div>
            <div className="p-2.5 rounded-[5px] bg-[var(--bg-app)] border border-[var(--border-thin)] space-y-1">
              <Calculator className="w-3.5 h-3.5 text-[var(--amber-accent)]" />
              <div className="text-[11px] font-semibold">Cost Predictor</div>
              <div className="text-[10px] text-[var(--text-muted)]">Cement &amp; steel BOQ</div>
            </div>
            <div className="p-2.5 rounded-[5px] bg-[var(--bg-app)] border border-[var(--border-thin)] space-y-1">
              <ScanLine className="w-3.5 h-3.5 text-[var(--amber-accent)]" />
              <div className="text-[11px] font-semibold">Scan &amp; Audit</div>
              <div className="text-[10px] text-[var(--text-muted)]">3D check &amp; PDFs</div>
            </div>
          </div>

          {error && (
            <div className="flex items-center justify-center gap-2 px-3 py-2 border border-rose-500/45 bg-rose-950/30 text-rose-300 rounded-[4px] text-xs">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={starting}
              onClick={() => void handleStartConstruction()}
              className="w-full h-11 px-5 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold text-sm rounded-[5px] shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_28px_rgba(224,159,62,0.18)] flex items-center justify-center gap-2 cad-transition cursor-pointer disabled:opacity-60"
            >
              <span>{starting ? 'Starting Workstation...' : 'Start your construction'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <p className="text-[10px] font-mono text-[var(--text-muted)]">
              Press Enter or click above to enter the 3D workstation.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
