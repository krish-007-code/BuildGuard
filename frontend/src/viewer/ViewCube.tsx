import { Home } from 'lucide-react';

interface ViewCubeProps {
  yawRad: number;
  pitchRad: number;
  onSelectPreset: (preset: string) => void;
}

const FACES: Array<{ label: string; preset: string; transform: string }> = [
  { label: 'Front', preset: 'Front', transform: 'translateZ(26px)' },
  { label: 'Back', preset: 'Back', transform: 'rotateY(180deg) translateZ(26px)' },
  { label: 'Right', preset: 'Right', transform: 'rotateY(90deg) translateZ(26px)' },
  { label: 'Left', preset: 'Left', transform: 'rotateY(-90deg) translateZ(26px)' },
  { label: 'Top', preset: 'Top', transform: 'rotateX(90deg) translateZ(26px)' },
  { label: 'Bot', preset: 'Bottom', transform: 'rotateX(-90deg) translateZ(26px)' },
];

export function ViewCube({ yawRad, pitchRad, onSelectPreset }: ViewCubeProps) {
  const rotX = -((pitchRad * 180) / Math.PI);
  const rotY = -((yawRad * 180) / Math.PI);

  return (
    <div className="absolute top-2 right-2 z-20 flex flex-col items-end gap-2 pointer-events-auto">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onSelectPreset('Iso')}
          title="Home isometric view"
          className="min-h-[40px] min-w-[40px] p-2 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] cad-transition cursor-pointer flex items-center justify-center"
        >
          <Home className="w-4 h-4 text-[var(--text-main)]" />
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
            <div
              key={f.label}
              onClick={() => onSelectPreset(f.preset)}
              style={{ transform: f.transform, backfaceVisibility: 'hidden' }}
              className="absolute inset-0 bg-[var(--bg-panel)] hover:bg-[var(--accent-bg)] hover:text-[var(--accent-fg)] border border-[var(--border-strong)] type-secondary font-bold flex items-center justify-center cursor-pointer cad-transition select-none"
            >
              {f.label}
            </div>
          ))}
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1">
        {['Iso', 'Top', 'Front', 'Right'].map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onSelectPreset(p)}
            className="min-h-[40px] px-3 py-1 bg-[var(--bg-panel)] border border-[var(--border-thin)] rounded-[8px] hover:border-[var(--border-strong)] type-secondary font-normal text-[var(--text-main)] cad-transition cursor-pointer"
          >
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}
