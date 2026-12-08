import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, ShieldCheck } from 'lucide-react';
import { api, consumePrewarmedDemoSession, setStoredToken } from '../api/client';
import { useWorkstationStore } from '../stores/useWorkstationStore';

const WORKSPACE_ENTRY_NAME = 'BuildGuard AI Workspace';

export function LoginGate({ autoEnterEnabled = true }: { autoEnterEnabled?: boolean }) {
  const setUser = useWorkstationStore((s) => s.setUser);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  async function handleStartConstruction() {
    if (starting) return;
    setError(null);
    setStatusNote(null);
    setStarting(true);
    const wakeTimer = window.setTimeout(() => {
      setStatusNote('Waking backend server… cold starts on free hosting can take 15-25s.');
    }, 1500);
    try {
      const warmed = consumePrewarmedDemoSession();
      const preRes = warmed ? await warmed : null;
      let res = preRes;
      if (!res) {
        try {
          res = await api.demoSession();
        } catch (firstErr) {
          const msg = firstErr instanceof Error ? firstErr.message : '';
          const transient = /502|503|504|Failed to fetch|NetworkError/i.test(msg);
          if (!transient) throw firstErr;
          setStatusNote('Server is still warming up… retrying automatically.');
          await api.probeHealth(20000);
          res = await api.demoSession();
        }
      }
      setStoredToken(res.access_token, res.refresh_token);
      setUser(res.user);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Unable to launch ${WORKSPACE_ENTRY_NAME} right now`
      );
    } finally {
      window.clearTimeout(wakeTimer);
      setStatusNote(null);
      setStarting(false);
    }
  }

  const enterHandlerRef = useRef<() => Promise<void>>(handleStartConstruction);
  enterHandlerRef.current = handleStartConstruction;

  useEffect(() => {
    if (!autoEnterEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter') return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
      e.preventDefault();
      void enterHandlerRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [autoEnterEnabled]);

  return (
    <div className="relative h-full w-full flex flex-col items-center justify-center bg-[var(--bg-app)] text-[var(--text-main)] p-6 overflow-y-auto cad-panel-enter">
      <div className="w-[min(92vw,680px)] flex flex-col items-center gap-6">
        <div className="flex items-center gap-3 text-[var(--text-main)]">
          <span className="h-10 w-10 rounded-[8px] bg-[#141513] border border-[#262723] flex items-center justify-center text-[#F7CE1E]">
            <ShieldCheck className="w-5 h-5" />
          </span>
          <span className="type-page-title text-[var(--text-main)]">BuildGuard AI</span>
        </div>

        <img
          src="/splash-completed.png"
          alt="Completed 3D building construction"
          className="w-full h-auto block"
        />

        {statusNote && !error && (
          <div
            role="status"
            aria-live="polite"
            className="w-full px-4 py-2.5 border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-main)] rounded-[8px] type-secondary text-center"
          >
            {statusNote}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="w-full flex items-center gap-2 px-4 py-3 border border-rose-700/40 bg-rose-50 text-rose-900 dark:bg-rose-950/75 dark:text-rose-200 rounded-[8px] type-secondary"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="button"
          disabled={starting}
          onClick={() => void handleStartConstruction()}
          className="w-full max-w-sm min-h-[44px] px-6 py-2 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[8px] flex items-center justify-center gap-2 cad-transition cursor-pointer disabled:opacity-60"
        >
          <span>{starting ? 'Starting workstation...' : 'Start your construction'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
