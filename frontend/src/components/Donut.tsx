/** SVG donut chart used for live job progress and summary ratios. */

interface DonutProps {
  percent: number | null; // null = indeterminate
  size?: number;
  label?: string;
  sublabel?: string;
  color?: string;
}

export function Donut({ percent, size = 120, label, sublabel, color = "#22d3ee" }: DonutProps) {
  const stroke = Math.max(8, size / 12);
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = percent === null ? 30 : Math.max(0, Math.min(100, percent));
  const dash = (clamped / 100) * circumference;

  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className="relative" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          className={percent === null ? "animate-spin" : ""}
          style={percent === null ? { animationDuration: "2.5s" } : undefined}
        >
          <circle
            cx={size / 2} cy={size / 2} r={radius}
            fill="none" stroke="#1a2332" strokeWidth={stroke}
          />
          <circle
            cx={size / 2} cy={size / 2} r={radius}
            fill="none" stroke={color} strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${dash} ${circumference - dash}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            style={{ transition: "stroke-dasharray 0.6s ease" }}
          />
        </svg>
        {percent !== null && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="font-mono font-bold text-ink-200" style={{ fontSize: size / 5.5 }}>
              {Math.round(percent)}%
            </span>
          </div>
        )}
      </div>
      {label && <div className="text-xs font-semibold text-ink-300">{label}</div>}
      {sublabel && <div className="text-[11px] text-ink-400">{sublabel}</div>}
    </div>
  );
}

/** Multi-segment donut for status breakdowns (e.g. 30-day run outcomes). */
export function SegmentDonut({
  segments, size = 140, centerLabel, centerSub,
}: {
  segments: { value: number; color: string; label: string }[];
  size?: number;
  centerLabel?: string;
  centerSub?: string;
}) {
  const stroke = Math.max(10, size / 11);
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  let offset = 0;

  return (
    <div className="flex items-center gap-5">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size}>
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#1a2332" strokeWidth={stroke} />
          {total > 0 &&
            segments.filter(s => s.value > 0).map((s, i) => {
              const frac = s.value / total;
              const dash = frac * circumference;
              const el = (
                <circle
                  key={i}
                  cx={size / 2} cy={size / 2} r={radius}
                  fill="none" stroke={s.color} strokeWidth={stroke}
                  strokeDasharray={`${dash} ${circumference - dash}`}
                  strokeDashoffset={-offset}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
              );
              offset += dash;
              return el;
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-bold text-white">{centerLabel}</span>
          {centerSub && <span className="text-[10px] uppercase tracking-wide text-ink-400">{centerSub}</span>}
        </div>
      </div>
      <div className="space-y-1.5">
        {segments.map((s, i) => (
          <div key={i} className="flex items-center gap-2 text-xs">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} />
            <span className="text-ink-300">{s.label}</span>
            <span className="font-mono text-ink-400">{s.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
