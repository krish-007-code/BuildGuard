/* ── Shape-Matched Architectural Building SVG Previews ──────── */
export function ShapeBuildingIllustration({
  shape,
  floors = 4,
  structuralSystem = 'rcc',
}: {
  shape?: string;
  floors?: number;
  structuralSystem?: string;
}) {
  const norm = (shape || 'rectangle').toLowerCase();
  const tierCount = Math.max(2, Math.min(7, floors || 4));
  const isComposite = structuralSystem.toLowerCase().includes('comp');
  const wallLight = isComposite ? '#F3ECE0' : '#F6F3EB';
  const wallMid = isComposite ? '#DED3BE' : '#E7E2D4';
  const wallDark = isComposite ? '#C2B39B' : '#CFC8B6';
  const glassFill = '#6E96B8';
  const slabStroke = '#B45309';

  const renderStackedY = () => {
    const layers = Array.from({ length: tierCount }, (_, idx) => idx);
    const step = Math.min(13, 68 / tierCount);
    const baseY = 122;
    return (
      <g>
        <ellipse cx="160" cy="134" rx="82" ry="18" fill="#DED8C8" />
        {layers.map((i) => {
          const y = baseY - i * step;
          const h = step - 2;
          return (
            <g key={i}>
              <polygon
                points={`160,${y} 102,${y + 16} 102,${y + 16 - h} 160,${y - h}`}
                fill={wallLight}
                stroke={slabStroke}
                strokeWidth="0.9"
              />
              <polygon
                points={`154,${y - 1.5} 108,${y + 12} 108,${y + 12 - h * 0.68} 154,${y - 1.5 - h * 0.68}`}
                fill={glassFill}
                fillOpacity="0.62"
              />
              <polygon
                points={`160,${y} 218,${y + 16} 218,${y + 16 - h} 160,${y - h}`}
                fill={wallDark}
                stroke={slabStroke}
                strokeWidth="0.9"
              />
              <polygon
                points={`166,${y - 1.5} 212,${y + 12} 212,${y + 12 - h * 0.68} 166,${y - 1.5 - h * 0.68}`}
                fill={glassFill}
                fillOpacity="0.82"
              />
              <polygon
                points={`160,${y - h} 144,${y - h - 14} 176,${y - h - 14}`}
                fill={wallMid}
                stroke={slabStroke}
                strokeWidth="0.9"
              />
            </g>
          );
        })}
        {(() => {
          const topY = baseY - (tierCount - 1) * step - (step - 2);
          return (
            <polygon
              points={`160,${topY} 102,${topY + 16} 160,${topY - 16} 218,${topY + 16}`}
              fill="#FAF7EE"
              stroke={slabStroke}
              strokeWidth="1.2"
            />
          );
        })()}
      </g>
    );
  };

  const renderHexagon = () => {
    const layers = Array.from({ length: tierCount }, (_, idx) => idx);
    const step = Math.min(14, 70 / tierCount);
    const baseY = 122;
    return (
      <g>
        <ellipse cx="160" cy="134" rx="76" ry="16" fill="#DED8C8" />
        {layers.map((i) => {
          const y = baseY - i * step;
          const h = step - 1.8;
          return (
            <g key={i}>
              <polygon
                points={`112,${y + 6} 136,${y + 14} 136,${y + 14 - h} 112,${y + 6 - h}`}
                fill={wallLight}
                stroke={slabStroke}
                strokeWidth="0.9"
              />
              <polygon
                points={`136,${y + 14} 184,${y + 14} 184,${y + 14 - h} 136,${y + 14 - h}`}
                fill={wallMid}
                stroke={slabStroke}
                strokeWidth="0.9"
              />
              <rect
                x="141"
                y={y + 14 - h * 0.8}
                width="38"
                height={h * 0.62}
                rx="1"
                fill={glassFill}
                fillOpacity="0.72"
              />
              <polygon
                points={`184,${y + 14} 208,${y + 6} 208,${y + 6 - h} 184,${y + 14 - h}`}
                fill={wallDark}
                stroke={slabStroke}
                strokeWidth="0.9"
              />
            </g>
          );
        })}
        {(() => {
          const topY = baseY - (tierCount - 1) * step - (step - 1.8);
          return (
            <g>
              <polygon
                points={`112,${topY + 6} 136,${topY + 14} 184,${topY + 14} 208,${topY + 6} 184,${topY - 6} 136,${topY - 6}`}
                fill="#FAF7EE"
                stroke={slabStroke}
                strokeWidth="1.2"
              />
              <polygon
                points={`138,${topY + 4} 160,${topY + 9} 182,${topY + 4} 160,${topY - 2}`}
                fill="#F7CE1E"
                fillOpacity="0.28"
                stroke={slabStroke}
                strokeWidth="0.8"
              />
            </g>
          );
        })()}
      </g>
    );
  };

  const renderCylinder = () => {
    const layers = Array.from({ length: tierCount }, (_, idx) => idx);
    const step = Math.min(12.5, 74 / tierCount);
    const baseY = 124;
    const topY = baseY - (tierCount - 1) * step - step;
    const hTotal = baseY - topY;
    return (
      <g>
        <ellipse cx="160" cy="133" rx="64" ry="15" fill="#DED8C8" />
        <path
          d={`M 118,${topY} L 118,${baseY} A 42 12 0 0 0 202,${baseY} L 202,${topY} Z`}
          fill="url(#stitch-cyl-grad)"
          stroke={slabStroke}
          strokeWidth="1.1"
        />
        <defs>
          <linearGradient id="stitch-cyl-grad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={wallLight} />
            <stop offset="55%" stopColor={wallMid} />
            <stop offset="100%" stopColor={wallDark} />
          </linearGradient>
        </defs>
        {layers.map((i) => {
          const y = baseY - i * step;
          return (
            <g key={i}>
              <path
                d={`M 118,${y} A 42 11 0 0 0 202,${y}`}
                fill="none"
                stroke={slabStroke}
                strokeWidth="1"
              />
              <path
                d={`M 124,${y - step * 0.25} A 36 8 0 0 0 196,${y - step * 0.25}`}
                fill="none"
                stroke={glassFill}
                strokeOpacity="0.72"
                strokeWidth={Math.max(2.5, step * 0.42)}
              />
            </g>
          );
        })}
        {[136, 152, 168, 184].map((rx) => (
          <line
            key={rx}
            x1={rx}
            y1={topY + 8}
            x2={rx}
            y2={baseY + Math.min(8, hTotal * 0.08)}
            stroke={slabStroke}
            strokeOpacity="0.25"
            strokeWidth="0.9"
          />
        ))}
        <ellipse
          cx="160"
          cy={topY}
          rx="42"
          ry="11.5"
          fill="#FAF7EE"
          stroke={slabStroke}
          strokeWidth="1.2"
        />
        <ellipse
          cx="160"
          cy={topY - 3}
          rx="20"
          ry="5.5"
          fill={glassFill}
          fillOpacity="0.3"
          stroke={slabStroke}
          strokeWidth="0.8"
        />
      </g>
    );
  };

  const renderLShape = () => (
    <g>
      <ellipse cx="160" cy="134" rx="82" ry="15" fill="#DED8C8" />
      <polygon
        points="104,126 104,54 156,42 156,118"
        fill={wallLight}
        stroke={slabStroke}
        strokeWidth="1.1"
      />
      <polygon
        points="156,118 156,42 184,54 184,126"
        fill={wallDark}
        stroke={slabStroke}
        strokeWidth="1.1"
      />
      <polygon
        points="104,54 156,42 184,54 132,66"
        fill="#FAF7EE"
        stroke={slabStroke}
        strokeWidth="1.1"
      />
      <polygon points="112,72 148,64 148,84 112,92" fill={glassFill} fillOpacity="0.74" />
      <polygon points="112,100 148,92 148,112 112,120" fill={glassFill} fillOpacity="0.74" />
      <polygon
        points="152,126 152,82 216,90 216,130"
        fill={wallMid}
        stroke={slabStroke}
        strokeWidth="1.1"
      />
      <polygon
        points="152,82 178,74 234,82 216,90"
        fill="#FAF7EE"
        stroke={slabStroke}
        strokeWidth="1.1"
      />
      <polygon points="162,94 206,100 206,120 162,114" fill={glassFill} fillOpacity="0.78" />
    </g>
  );

  const renderUOrHOrTShape = () => {
    const isH = norm.includes('h');
    const isT = norm.includes('t');
    return (
      <g>
        <ellipse cx="160" cy="134" rx="86" ry="16" fill="#DED8C8" />
        <rect
          x="128"
          y={isT ? 46 : 64}
          width="64"
          height="58"
          rx="2"
          fill={wallMid}
          stroke={slabStroke}
          strokeWidth="1"
        />
        <rect
          x="136"
          y={isT ? 56 : 74}
          width="48"
          height="18"
          fill={glassFill}
          fillOpacity="0.72"
        />
        <rect
          x="92"
          y="54"
          width="38"
          height="72"
          rx="2"
          fill={wallLight}
          stroke={slabStroke}
          strokeWidth="1.1"
        />
        <rect x="98" y="64" width="26" height="14" fill={glassFill} fillOpacity="0.75" />
        <rect x="98" y="88" width="26" height="14" fill={glassFill} fillOpacity="0.75" />
        <rect
          x="190"
          y={isH ? 54 : 62}
          width="38"
          height={isH ? 72 : 64}
          rx="2"
          fill={wallDark}
          stroke={slabStroke}
          strokeWidth="1.1"
        />
        <rect x="196" y="72" width="26" height="14" fill={glassFill} fillOpacity="0.82" />
        <rect x="196" y="96" width="26" height="14" fill={glassFill} fillOpacity="0.82" />
        {isT && (
          <rect
            x="142"
            y="78"
            width="36"
            height="52"
            rx="2"
            fill="#FAF7EE"
            stroke={slabStroke}
            strokeWidth="1.1"
          />
        )}
      </g>
    );
  };

  const renderRectangle = () => {
    const layers = Array.from({ length: tierCount }, (_, idx) => idx);
    const step = Math.min(13.5, 74 / tierCount);
    const baseY = 124;
    return (
      <g>
        <ellipse cx="160" cy="134" rx="84" ry="15" fill="#DED8C8" />
        {layers.map((i) => {
          const y = baseY - i * step;
          const h = step - 2;
          return (
            <g key={i}>
              <polygon
                points={`104,${y} 166,${y + 14} 166,${y + 14 - h} 104,${y - h}`}
                fill={wallLight}
                stroke={slabStroke}
                strokeWidth="0.95"
              />
              <polygon
                points={`111,${y - 2} 159,${y + 9} 159,${y + 9 - h * 0.65} 111,${y - 2 - h * 0.65}`}
                fill={glassFill}
                fillOpacity="0.7"
              />
              <polygon
                points={`166,${y + 14} 216,${y} 216,${y - h} 166,${y + 14 - h}`}
                fill={wallDark}
                stroke={slabStroke}
                strokeWidth="0.95"
              />
              <polygon
                points={`172,${y + 9} 210,${y - 2} 210,${y - 2 - h * 0.65} 172,${y + 9 - h * 0.65}`}
                fill={glassFill}
                fillOpacity="0.85"
              />
            </g>
          );
        })}
        {(() => {
          const topY = baseY - (tierCount - 1) * step - (step - 2);
          return (
            <polygon
              points={`100,${topY} 166,${topY + 15} 220,${topY} 154,${topY - 14}`}
              fill="#FAF7EE"
              stroke={slabStroke}
              strokeWidth="1.2"
            />
          );
        })()}
      </g>
    );
  };

  let artwork = renderRectangle();
  if (norm.includes('y-wing')) artwork = renderStackedY();
  else if (norm.includes('hex')) artwork = renderHexagon();
  else if (norm.includes('cyl')) artwork = renderCylinder();
  else if (norm.includes('l-')) artwork = renderLShape();
  else if (norm.includes('u-') || norm.includes('h-') || norm.includes('t-'))
    artwork = renderUOrHOrTShape();

  const formattedShape = norm.charAt(0).toUpperCase() + norm.slice(1);

  return (
    <div className="relative w-full h-full flex items-center justify-center overflow-hidden bg-[var(--bg-surface)]">
      <svg
        viewBox="0 0 320 156"
        className="w-full h-full select-none"
        aria-label={`${formattedShape} house illustration`}
      >
        <defs>
          <pattern id={`grid-${norm}`} width="20" height="20" patternUnits="userSpaceOnUse">
            <path
              d="M 20 0 L 0 0 0 20"
              fill="none"
              stroke="rgba(20, 20, 18, 0.055)"
              strokeWidth="0.7"
            />
          </pattern>
        </defs>
        <rect width="320" height="156" fill={`url(#grid-${norm})`} />
        <circle cx="72" cy="118" r="14" fill="#CFCAB8" fillOpacity="0.55" />
        <circle cx="86" cy="124" r="10" fill="#B8B29D" fillOpacity="0.55" />
        <circle cx="246" cy="119" r="13" fill="#CFCAB8" fillOpacity="0.55" />
        <circle cx="234" cy="125" r="9" fill="#B8B29D" fillOpacity="0.55" />
        {artwork}
      </svg>
      <span className="absolute bottom-2 right-2 px-3 py-1 rounded-[8px] type-secondary font-bold bg-[#141513] text-[#F7CE1E] border border-[#262723]">
        {formattedShape} · {floors} floors
      </span>
    </div>
  );
}
