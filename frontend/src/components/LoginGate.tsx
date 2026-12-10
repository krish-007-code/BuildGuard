import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, MailCheck, ShieldCheck, X } from 'lucide-react';
import { api, setStoredToken } from '../api/client';
import { useWorkstationStore } from '../stores/useWorkstationStore';
import { useDialogAccessibility } from '../utils/dialogAccessibility';

export function LoginGate() {
  const setUser = useWorkstationStore((s) => s.setUser);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [serverWaking, setServerWaking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const privacyDialogRef = useRef<HTMLDivElement>(null);
  useDialogAccessibility(privacyOpen, () => setPrivacyOpen(false), privacyDialogRef);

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

  return (
    <main
      id="main-content"
      className="relative h-full w-full flex flex-col items-center justify-center bg-[var(--bg-app)] text-[var(--text-main)] p-6 overflow-y-auto cad-panel-enter"
    >
      <div className="w-[min(94vw,680px)] stitch-card p-6 sm:p-8 space-y-5 text-center">
        <div className="flex items-center justify-center gap-3 text-[var(--text-main)]">
          <span className="h-11 w-11 rounded-[10px] bg-[#141513] border border-[#262723] flex items-center justify-center text-[#F7CE1E]">
            <ShieldCheck className="w-6 h-6" />
          </span>
          <div className="text-left">
            <h1 className="type-page-title text-[var(--text-main)]">BuildGuard AI</h1>
            <p className="type-secondary text-[var(--text-muted)]">BIM × LiDAR Workstation</p>
          </div>
        </div>

        <div className="rounded-[12px] overflow-hidden border border-[var(--border-thin)] bg-[var(--bg-app)]">
          <img
            src="/splash-completed.png"
            alt="3D architectural structural BIM twin preview"
            className="w-full max-h-[340px] object-cover block"
          />
        </div>

        <p className="type-body text-[var(--text-muted)] max-w-xl mx-auto">
          Construct multi-floor 3D BIM models, align LiDAR point clouds (.PLY/.PCD/.LAS/.XYZ),
          inspect structural deviations &amp; surface defects, and export multi-page PDF &amp; IFC
          audit reports.
        </p>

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
            className="flex items-center justify-center gap-2 px-3 py-2.5 border border-rose-700/40 bg-rose-50 text-rose-900 dark:bg-rose-950/75 dark:text-rose-200 rounded-[8px] type-secondary"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleStartConstruction()}
          className="w-full sm:w-auto sm:min-w-[280px] mx-auto min-h-[48px] px-8 py-3 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-bold type-body rounded-[10px] flex items-center justify-center gap-2 cad-transition cursor-pointer disabled:opacity-60"
        >
          <span>{submitting ? 'Opening Workstation...' : 'Start Your Construction'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>

        <div className="pt-3 border-t border-[var(--border-thin)] flex flex-wrap items-center justify-between gap-2 type-secondary text-[var(--text-muted)]">
          <span className="flex items-center gap-1">
            <MailCheck className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>Parametric BIM · LiDAR Deviations · PDF &amp; IFC Export</span>
          </span>
          <button
            type="button"
            onClick={() => setPrivacyOpen(true)}
            className="underline hover:text-[var(--text-main)] cursor-pointer font-bold"
          >
            Privacy &amp; Terms
          </button>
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
            <ul className="space-y-2 type-secondary text-[var(--text-main)] list-disc pl-5 text-left">
              <li>
                EXIF, GPS, and device tags are stripped from all uploaded construction site photos.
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
