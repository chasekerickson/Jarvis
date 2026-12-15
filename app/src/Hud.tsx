// Jarvis's holographic heads-up display: an original design (no film or comic artwork).
// Purely decorative: everything it shows is also given as text elsewhere for screen readers.

import {useEffect, useState} from 'react';
import hudFontUrl from './assets/hud-font.woff2';

// The thin "tech" lettering for HUD labels only (answers keep Meta's readable font).
// A 5 KB subset of Rajdhani (SIL Open Font License, see assets/hud-font-OFL.txt).
if (typeof FontFace === 'function' && document.fonts) {
  const face = new FontFace('JarvisHUD', `url(${hudFontUrl})`);
  face.load().then(f => document.fonts.add(f)).catch(() => {});
}

export type HudMode = 'standby' | 'thinking' | 'searching' | 'speaking' | 'offline';

const MODE_LABEL: Record<HudMode, string> = {
  standby: 'STANDBY',
  thinking: 'PROCESSING',
  searching: 'SEARCHING WEB',
  speaking: 'SPEAKING',
  offline: 'AWAITING KEY',
};

// Ring geometry is in the drawing's own coordinate space (viewBox), which scales to fit the lens.
const CX = 70;
const CY = 70;
const TICKS = Array.from({length: 48}, (_, i) => {
  const a = (i / 48) * Math.PI * 2;
  const long = i % 4 === 0;
  const r1 = long ? 50 : 54;
  const r2 = 58;
  return {
    x1: CX + Math.cos(a) * r1,
    y1: CY + Math.sin(a) * r1,
    x2: CX + Math.cos(a) * r2,
    y2: CY + Math.sin(a) * r2,
    long,
  };
});

function arc(r: number, startDeg: number, endDeg: number): string {
  const s = (startDeg * Math.PI) / 180;
  const e = (endDeg * Math.PI) / 180;
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${CX + Math.cos(s) * r} ${CY + Math.sin(s) * r} A ${r} ${r} 0 ${large} 1 ${CX + Math.cos(e) * r} ${CY + Math.sin(e) * r}`;
}

/** How often the clock checks the time; it only redraws when the minute changes. */
const CLOCK_CHECK_MS = 10000;

function useClock(): string {
  const fmt = () => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const [time, setTime] = useState(fmt);
  useEffect(() => {
    let intervalId = 0;
    const start = () => {
      setTime(fmt());
      intervalId = window.setInterval(() => setTime(fmt()), CLOCK_CHECK_MS);
    };
    const onVisibility = () => {
      window.clearInterval(intervalId);
      if (document.visibilityState === 'visible') start();
    };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
  return time;
}

export function Hud({
  mode,
  voiceLabel,
  memoryLabel,
  description,
}: {
  mode: HudMode;
  voiceLabel: string;
  memoryLabel: string;
  description: string;
}) {
  const time = useClock();

  return (
    <div role="img" aria-label={description}>
    <svg className={`hud hud--${mode === 'searching' ? 'thinking' : mode}`} viewBox="0 0 520 140" aria-hidden="true" focusable="false">
      {/* ---- circular readout ---- */}
      <g className="hud-ring">
        <circle cx={CX} cy={CY} r={64} className="hud-stroke" strokeWidth={1} strokeOpacity={0.5} fill="none" />
        {TICKS.map((t, i) => (
          <line
            key={i}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            className="hud-stroke"
            strokeWidth={t.long ? 2 : 1}
            strokeOpacity={t.long ? 0.9 : 0.45}
          />
        ))}
        <g className="hud-spin-slow">
          <circle cx={CX} cy={CY} r={42} className="hud-stroke" strokeWidth={1.5} strokeDasharray="6 5" fill="none" strokeOpacity={0.7} />
        </g>
        <g className="hud-spin-fast">
          {/* invisible full circle keeps the spin centred on the ring */}
          <circle cx={CX} cy={CY} r={38} fill="none" stroke="none" />
          {/* soft wide stroke under a thin bright one reads as a glow without costly blur filters */}
          <path d={arc(34, -90, 30)} className="hud-stroke" strokeWidth={7} strokeOpacity={0.25} fill="none" strokeLinecap="round" />
          <path d={arc(34, -90, 30)} className="hud-stroke" strokeWidth={2.5} fill="none" strokeLinecap="round" />
          <path d={arc(34, 110, 150)} className="hud-stroke" strokeWidth={2.5} fill="none" strokeLinecap="round" strokeOpacity={0.6} />
        </g>
        <circle cx={CX} cy={CY} r={22} className="hud-stroke" strokeWidth={1} fill="none" strokeOpacity={0.6} />
        <g className="hud-core">
          <circle cx={CX} cy={CY} r={14} className="hud-fill" fillOpacity={0.18} />
          <circle cx={CX} cy={CY} r={8} className="hud-fill" fillOpacity={0.85} />
        </g>
      </g>

      {/* ---- text readouts ---- */}
      <g className="hud-text" fontFamily="JarvisHUD, sans-serif">
        <text x={152} y={44} className="hud-title" fontSize={34} letterSpacing={9}>
          J.A.R.V.I.S
        </text>
        <text x={508} y={44} className="hud-label hud-dim" fontSize={18} letterSpacing={3} textAnchor="end">
          {memoryLabel}
        </text>
        <line x1={152} y1={56} x2={508} y2={56} className="hud-stroke" strokeWidth={1} strokeOpacity={0.5} />
        <line x1={152} y1={56} x2={232} y2={56} className="hud-stroke" strokeWidth={3} />
        <text x={152} y={84} className="hud-label" fontSize={20} letterSpacing={3}>
          {`STATUS · ${MODE_LABEL[mode]}`}
        </text>
        <text x={508} y={84} className="hud-label" fontSize={20} letterSpacing={3} textAnchor="end">
          {time}
        </text>
        <text x={152} y={112} className="hud-label hud-dim" fontSize={18} letterSpacing={3}>
          {voiceLabel}
        </text>
        {/* level meter: animates while speaking */}
        <g className="hud-meter">
          {[0, 1, 2, 3, 4, 5].map(i => (
            <path key={i} d={`M ${452 + i * 10} 100 h 5 v 14 h -5 z`} className="hud-fill" fillOpacity={0.35 + i * 0.1} />
          ))}
        </g>
        {/* scan line: sweeps across while thinking */}
        <path d="M 152 122 h 60 v 2 h -60 z" className="hud-fill hud-scan" />
      </g>
    </svg>
    </div>
  );
}
