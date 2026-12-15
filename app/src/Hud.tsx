// Jarvis's holographic heads-up display: an original design (no film or comic artwork).
// A living "core" of rings that never stops moving: it powers up when the app opens,
// ripples with your voice while listening, sweeps like radar while thinking, and
// pulses while Jarvis talks. Purely decorative: everything it shows is also given
// as text for screen readers.

import {useEffect, useState, type CSSProperties} from 'react';
import hudFontUrl from './assets/hud-font.woff2';

// The thin "tech" lettering for HUD labels only (answers keep Meta's readable font).
// A 5 KB subset of Rajdhani (SIL Open Font License, see assets/hud-font-OFL.txt).
if (typeof FontFace === 'function' && document.fonts) {
  const face = new FontFace('JarvisHUD', `url(${hudFontUrl})`);
  face.load().then(f => document.fonts.add(f)).catch(() => {});
}

export type HudMode =
  | 'boot'
  | 'standby'
  | 'listening'
  | 'hearing'
  | 'thinking'
  | 'searching'
  | 'speaking'
  | 'offline';

const MODE_LABEL: Record<HudMode, string> = {
  boot: 'INITIALISING',
  standby: 'ONLINE',
  listening: 'LISTENING',
  hearing: 'HEARING YOU',
  thinking: 'PROCESSING',
  searching: 'SEARCHING WEB',
  speaking: 'SPEAKING',
  offline: 'AWAITING KEY',
};

// The core's drawing space (scales to fit whatever height is free).
const CX = 160;
const CY = 160;
// The label strips are drawn at the lens's real width so their lettering never shrinks.
const W = 600;

const polar = (r: number, deg: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return {x: CX + Math.cos(a) * r, y: CY + Math.sin(a) * r};
};

function arc(r: number, startDeg: number, endDeg: number): string {
  const s = polar(r, startDeg);
  const e = polar(r, endDeg);
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${s.x} ${s.y} A ${r} ${r} 0 ${large} 1 ${e.x} ${e.y}`;
}

const TICKS = Array.from({length: 72}, (_, i) => {
  const deg = i * 5;
  const long = i % 6 === 0;
  return {a: polar(long ? 138 : 143, deg), b: polar(150, deg), long};
});

const SEGMENTS = [0, 60, 120, 180, 240, 300].map((start, i) => arc(128, start + 4, start + (i % 2 ? 40 : 52)));

// Audio bars around the core. Each gets its own fixed "personality" so the ripple looks organic.
const BARS = Array.from({length: 60}, (_, i) => ({
  deg: i * 6,
  k: 0.45 + 0.55 * Math.abs(Math.sin(i * 12.9898) * 0.5 + Math.sin(i * 4.1414) * 0.5),
  delay: -((i * 7) % 11) / 11,
}));

const BAR_BASE = polar(100, 0);
const SWEEP = `M ${CX} ${CY} L ${polar(86, 0).x} ${polar(86, 0).y} A 86 86 0 0 1 ${polar(86, 50).x} ${polar(86, 50).y} Z`;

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

// The microphone loudness is written straight onto the drawing (no React redraw) so it stays smooth.
let hudElement: SVGSVGElement | null = null;
export function setHudLevel(level: number): void {
  hudElement?.style.setProperty('--lvl', level.toFixed(2));
}

/** Jarvis's own voice: sets each ripple bar from the live sound (null = back to normal). */
export function setHudVoice(shape: {level: number; bands: number[]} | null): void {
  if (!hudElement) return;
  // Set on the drawing itself (not its frame), so screen updates never wipe it mid-sentence.
  hudElement.classList.toggle('hud--live', Boolean(shape));
  hudElement.style.setProperty('--lvl', (shape?.level ?? 0).toFixed(2));
  if (!shape) return;
  const bars = hudElement.querySelectorAll<SVGPathElement>('.hud-bar');
  const n = shape.bands.length;
  bars.forEach((bar, i) => {
    // Mirror the bands so low notes sit at the top and bottom, high notes at the sides.
    const half = bars.length / 2;
    const pos = i < half ? i : bars.length - 1 - i;
    const band = shape.bands[Math.min(n - 1, Math.floor((pos / half) * n))] ?? 0;
    bar.style.setProperty('--b', band.toFixed(2));
  });
}

const cssVars = (vars: Record<string, string | number>): CSSProperties => {
  const style: Record<string, string | number> = {...vars};
  return style;
};

export function Hud({
  mode,
  leftLabel,
  rightLabel,
  description,
  onBootDone,
}: {
  mode: HudMode;
  leftLabel: string;
  rightLabel: string;
  description: string;
  onBootDone?: () => void;
}) {
  const time = useClock();

  return (
    <div className={`hud-frame hud--${mode}`} role="img" aria-label={description}>
      <svg className="hud-strip" viewBox={`0 0 ${W} 58`} aria-hidden="true" focusable="false">
        <g className="hud-text" fontFamily="JarvisHUD, sans-serif">
          <text x={20} y={30} fontSize={30} letterSpacing={7}>
            J.A.R.V.I.S
          </text>
          <text x={W - 20} y={30} fontSize={26} letterSpacing={3} textAnchor="end">
            {time}
          </text>
          <text x={20} y={54} fontSize={18} letterSpacing={3} className="hud-dim">
            {leftLabel}
          </text>
          <text x={W - 20} y={54} fontSize={18} letterSpacing={3} textAnchor="end" className="hud-dim">
            {rightLabel}
          </text>
        </g>
      </svg>
      <svg
        ref={el => {
          hudElement = el;
        }}
        className="hud"
        viewBox={`0 0 ${CX * 2} ${CY * 2}`}
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
        focusable="false"
      >
        {/* Outer tick ring: slow, steady rotation. */}
        <g className="hud-boot" style={cssVars({'--boot': 0})}>
          <g className="hud-spin hud-ring-ticks">
            <circle cx={CX} cy={CY} r={150} className="hud-stroke" strokeWidth={1} strokeOpacity={0.35} fill="none" />
            {TICKS.map((t, i) => (
              <line
                key={i}
                x1={t.a.x}
                y1={t.a.y}
                x2={t.b.x}
                y2={t.b.y}
                className="hud-stroke"
                strokeWidth={t.long ? 2.5 : 1}
                strokeOpacity={t.long ? 0.9 : 0.5}
              />
            ))}
          </g>
        </g>

        {/* Segmented ring: turns the other way. */}
        <g className="hud-boot" style={cssVars({'--boot': 1})}>
          <g className="hud-spin hud-ring-segments">
            <circle cx={CX} cy={CY} r={131} fill="none" stroke="none" />
            {SEGMENTS.map((d, i) => (
              <path key={i} d={d} className="hud-stroke" strokeWidth={i % 2 ? 3 : 6} strokeOpacity={i % 2 ? 0.55 : 0.85} fill="none" />
            ))}
          </g>
        </g>

        {/* Voice ripple bars. */}
        <g className="hud-boot" style={cssVars({'--boot': 2})}>
          <g className="hud-spin hud-bars">
            {BARS.map((b, i) => (
              <g key={i} transform={`rotate(${b.deg} ${CX} ${CY})`}>
                <path
                  d={`M ${BAR_BASE.x} ${BAR_BASE.y} V ${BAR_BASE.y - 22}`}
                  className="hud-stroke hud-bar"
                  strokeWidth={3}
                  strokeLinecap="round"
                  style={cssVars({'--k': b.k.toFixed(2), '--delay': b.delay.toFixed(2)})}
                />
              </g>
            ))}
          </g>
        </g>

        {/* Orbiting markers: always circling. */}
        <g className="hud-boot" style={cssVars({'--boot': 3})}>
          <g className="hud-spin hud-orbit-a">
            <circle cx={CX} cy={CY} r={116} fill="none" stroke="none" />
            <circle cx={CX} cy={CY - 116} r={5} className="hud-fill" />
            <path d={arc(116, -16, -3)} className="hud-stroke" strokeWidth={2} strokeOpacity={0.6} fill="none" />
          </g>
          <g className="hud-spin hud-orbit-b">
            <circle cx={CX} cy={CY} r={70} fill="none" stroke="none" />
            <circle cx={CX} cy={CY + 70} r={4} className="hud-fill" fillOpacity={0.8} />
          </g>
          <g className="hud-spin hud-orbit-c">
            <circle cx={CX} cy={CY} r={60} fill="none" stroke="none" />
            <circle cx={CX + 60} cy={CY} r={3} className="hud-fill" fillOpacity={0.9} />
          </g>
        </g>

        {/* Dashed ring and radar sweep. */}
        <g className="hud-boot" style={cssVars({'--boot': 4})}>
          <g className="hud-spin hud-ring-dash">
            <circle cx={CX} cy={CY} r={88} className="hud-stroke" strokeWidth={1.5} strokeDasharray="10 7" fill="none" strokeOpacity={0.7} />
          </g>
          <g className="hud-spin hud-sweep">
            <circle cx={CX} cy={CY} r={86} fill="none" stroke="none" />
            <path d={SWEEP} className="hud-fill" fillOpacity={0.2} />
            <path d={`M ${CX} ${CY} V ${CY - 86}`} className="hud-stroke" strokeWidth={2} />
          </g>
        </g>

        {/* The core. */}
        <g className="hud-boot" style={cssVars({'--boot': 5})}>
          <circle cx={CX} cy={CY} r={52} className="hud-stroke" strokeWidth={1} strokeOpacity={0.5} fill="none" />
          <g className="hud-core">
            <circle cx={CX} cy={CY} r={40} className="hud-stroke" strokeWidth={3} fill="none" />
            <circle cx={CX} cy={CY} r={30} className="hud-fill" fillOpacity={0.16} />
            <circle cx={CX} cy={CY} r={15} className="hud-fill" fillOpacity={0.9} />
          </g>
        </g>

        {/* Invisible marker whose animation ends when the start-up sequence is complete. */}
        <circle
          cx={CX}
          cy={CY}
          r={1}
          className="hud-boot-timer"
          fill="none"
          onAnimationEnd={() => {
            if (mode === 'boot') onBootDone?.();
          }}
        />
      </svg>
      <svg className="hud-strip" viewBox={`0 0 ${W} 30`} aria-hidden="true" focusable="false">
        <g className="hud-text" fontFamily="JarvisHUD, sans-serif">
          <path d={`M 20 4 H ${W - 20}`} className="hud-stroke" strokeWidth={1} strokeOpacity={0.4} />
          <path d="M 20 4 H 140" className="hud-stroke" strokeWidth={3} />
          <text x={W / 2} y={26} fontSize={22} letterSpacing={6} textAnchor="middle" className="hud-status">
            {MODE_LABEL[mode]}
          </text>
        </g>
      </svg>
    </div>
  );
}
