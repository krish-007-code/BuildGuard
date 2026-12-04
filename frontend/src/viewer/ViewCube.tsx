import { Home } from 'lucide-react';

interface ViewCubeProps {
  yawRad: number;
  pitchRad: number;
  onSelectPreset: (preset: string) => void;
}

const FACES: Array<{ label: string; preset: string; transform: string }> = [
  { label: 'FRONT', preset: 'Front', transform: 'translateZ(26px)' },
  { label: 'BACK', preset: 'Back', transform: 'rotateY(180deg) translateZ(26px)' },
  { label: 'RIGHT', preset: 'Right', transform: 'rotateY(90deg) translateZ(26px)' },
  { label: 'LEFT', preset: 'Left', transform: 'rotateY(-90deg) translateZ(26px)' },
  { label: 'TOP', preset: 'Top', transform: 'rotateX(90deg) translateZ(26px)' },
  { label: 'BOT', preset: 'Bottom', transform: 'rotateX(-90deg) translateZ(26px)' },
];

export function ViewCube({ yawRad, pitchRad, onSelectPreset }: ViewCubeProps) {
  const rotX = -((pitchRad * 180) / Math.PI);
  const rotY = -((yawRad * 180) / Math.PI);

  return (
    <div className="absolute top-2 right-2 z-20 flex flex-col items-end gap-1 pointer-events-auto">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onSelectPreset('Iso')}
          title="Home / Isometric View"
          className="p-1 bg-[var(--bg-panel)]/95 border border-[var(--border-thin)] rounded-[4px] hover:border-[var(--accent-border)] hover:bg-[var(--bg-surface)] cad-transition cursor-pointer"
        >
          <Home className="w-3 h-3 text-[var(--accent)]" />
        </button>
      </div>

      <div
        style={{ perspective: '220px' }}
        className="w-16 h-16 flex items-center justify-center"
      >
        <div
          style={{
            width: '52px',
            height: '52px',
            position: 'relative',
            transformStyle: 'preserve-3d',
            transform: `rotateX(${rotX.toFixed(1)}deg) rotateY(${rotY.toFixed(1)}deg)`,
            transition: 'transform 60ms linear',
          }}
        >
          {FACES.map((f) => (
            <button
              key={f.label}
              type="button"
              onClick={() => onSelectPreset(f.preset)}
              style={{ transform: f.transform, backfaceVisibility: 'hidden' }}
              className="absolute inset-0 bg-[var(--bg-panel)]/95 hover:bg-[var(--accent-bg)] hover:text-[var(--accent-fg)] border border-[var(--border-strong)] text-[9px] font-mono font-semibold flex items-center justify-center cursor-pointer cad-transition"
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 flex items-center gap-1 text-[9px] font-mono">
        {['Iso', 'Top', 'Front', 'Right'].map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onSelectPreset(p)}
            className="px-1.5 py-0.5 bg-[var(--bg-panel)]/95 border border-[var(--border-thin)] rounded-[4px] hover:border-[var(--accent-border)] hover:text-[var(--accent)] cad-transition cursor-pointer"
          >
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}
