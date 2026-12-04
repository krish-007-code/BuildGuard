import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Cpu, X } from 'lucide-react';
import { api } from '../api/client';
import type { ElementItem, Project } from '../api/types';

interface AiInspectorDrawerProps {
  open: boolean;
  onClose: () => void;
  project: Project;
  selectedElement: ElementItem | null;
}

export function AiInspectorDrawer({
  open,
  onClose,
  project,
  selectedElement,
}: AiInspectorDrawerProps) {
  const [question, setQuestion] = useState('');

  const diagMut = useMutation({
    mutationFn: () =>
      api.diagnoseAi(project.id, selectedElement?.id ?? null, question || undefined),
  });

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex justify-end">
      <div className="w-full max-w-md bg-[var(--bg-panel)] border-l border-[var(--border-thin)] h-full p-4 flex flex-col justify-between gap-3 shadow-2xl overflow-y-auto">
        <div className="space-y-3">
          <div className="flex items-center justify-between border-b border-[var(--border-thin)] pb-2">
            <div>
              <h3 className="font-bold text-sm flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-[var(--amber-accent)]" />
                AI Inspector
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                Grounded strictly in stored DB measurements (no invented code clauses).
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1 hover:bg-[var(--bg-hover)] rounded cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-2.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs">
            <div className="font-semibold">{selectedElement ? selectedElement.name : project.name}</div>
            <div className="text-[11px] text-[var(--text-muted)]">
              {selectedElement ? `${selectedElement.category} · ${selectedElement.ifc_type}` : 'Project-wide summary'}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] text-[var(--text-muted)]">Question (optional)</label>
            <input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="e.g. Explain variance and next site check"
              className="w-full px-2.5 py-1.5 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs"
            />
            <button
              type="button"
              disabled={diagMut.isPending}
              onClick={() => diagMut.mutate()}
              className="w-full py-1.5 bg-[var(--accent-bg)] hover:bg-[var(--accent-bg-hover)] text-[var(--accent-fg)] font-semibold rounded-[4px] cad-transition cursor-pointer disabled:opacity-50"
            >
              {diagMut.isPending ? 'Analyzing Stored Measurements...' : 'Run Grounded Diagnosis'}
            </button>
          </div>

          {diagMut.data && (
            <div className="space-y-2">
              <div className="inline-block px-2 py-0.5 text-[10px] font-mono bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 rounded">
                {diagMut.data.badge}
              </div>
              <div className="p-3 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-xs leading-relaxed">
                {diagMut.data.explanation}
              </div>
              <pre className="p-2 bg-[var(--bg-app)] border border-[var(--border-thin)] rounded text-[10px] font-mono overflow-x-auto max-h-48">
                {JSON.stringify(diagMut.data.facts, null, 2)}
              </pre>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full py-1.5 border border-[var(--border-thin)] rounded cursor-pointer"
        >
          Close
        </button>
      </div>
    </div>
  );
}
