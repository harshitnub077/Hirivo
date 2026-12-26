import React from 'react';
import { clsx } from 'clsx';

export type Tone = 'ok' | 'caution' | 'risk' | 'neutral';

/** The Hirivo mark: a check that is also the stem of an "h". Colours follow the theme tokens. */
export function Mark({ size = 20 }: { size?: number }) {
  const stroke = { fill: 'none', strokeWidth: 3.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <g transform="translate(4.4 0.3) skewX(-16)">
        <path d="M8.7 13 A5 5 0 0 1 18.7 13 V19.8" stroke="var(--ink)" {...stroke} />
        <path d="M4.6 15.4 L8.7 19.8 L8.7 3.6" stroke="var(--brand)" {...stroke} />
      </g>
    </svg>
  );
}

export function Pill({
  tone = 'neutral',
  children,
  onClick,
  expanded,
  title,
}: {
  tone?: Tone;
  children: React.ReactNode;
  onClick?: () => void;
  expanded?: boolean;
  title?: string;
}) {
  const cls = clsx('pill', tone !== 'neutral' && tone);
  return onClick ? (
    <button type="button" className={cls} onClick={onClick} aria-expanded={expanded} title={title}>
      {children}
    </button>
  ) : (
    <span className={cls} title={title}>
      {children}
    </span>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** A segmented control (or underline tabs) with one indicator that slides to the chosen option. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  variant,
}: {
  options: { value: T; label: string; n?: number }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  variant?: 'tabs';
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [ready, setReady] = React.useState(false);
  const shape = options.map((o) => `${o.label}${o.n ?? ''}`).join(); // a new count moves the options
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const on = el.querySelector<HTMLElement>('button[aria-pressed="true"]');
      if (!on) return;
      el.style.setProperty('--x', `${on.offsetLeft}px`);
      el.style.setProperty('--w', `${on.offsetWidth}px`);
    };
    place();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : undefined;
    ro?.observe(el);
    // The first placement doesn't animate; every change after it slides.
    const id = requestAnimationFrame(() => setReady(true));
    return () => {
      ro?.disconnect();
      cancelAnimationFrame(id);
    };
  }, [value, shape]);
  return (
    <div ref={ref} className={clsx('seg', variant, ready && 'ready')} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}{o.n ? <span className="n"> {o.n}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Empty({
  icon,
  title,
  children,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="card empty fade-in">
      {icon}
      <div className="h2">{title}</div>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

const reducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A number that counts up to its value once, so a fresh result reads as just measured. */
export function CountUp({ value, suffix = '', duration = 650 }: { value: number; suffix?: string; duration?: number }) {
  // A hidden or motion-reduced panel shows the real number at once: a count that never runs must
  // never leave a wrong value (0%) on screen.
  const still = () => reducedMotion() || (typeof document !== 'undefined' && document.hidden);
  const [shown, setShown] = React.useState(() => (still() ? value : 0));
  React.useEffect(() => {
    if (still()) return setShown(value);
    // If frames stop (panel hidden mid-count), land on the value anyway.
    const settle = setTimeout(() => setShown(value), duration + 150);
    let raf = 0;
    const start = performance.now();
    const from = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - k, 4);
      setShown(Math.round(from + (value - from) * eased));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(settle);
    };
  }, [value, duration]);
  return (
    <span className="num" aria-label={`${value}${suffix}`}>
      {shown}
      {suffix}
    </span>
  );
}

/** Two letters to find a company or person by. Square for companies, round for people. The letters
 * are drawn by CSS, so they are never read out or copied with the name beside them. */
export function Avatar({ name, person, children }: { name: string; person?: boolean; children?: React.ReactNode }) {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  const letters = (words.length > 1 ? words[0][0] + words[person ? words.length - 1 : 1][0] : (words[0] || '?').slice(0, 2)).toUpperCase();
  return <span className={clsx('avatar', person && 'person')} data-letters={letters} aria-hidden="true">{children}</span>;
}

/** The match score as a dial that fills to its value. */
export function Score({ value, tone, title }: { value: number; tone: Tone; title?: string }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <span className={clsx('dial', tone)} title={title} role="img" aria-label={`Match score ${v} out of 100`}>
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r="17.5" pathLength={100} />
        <circle cx="20" cy="20" r="17.5" pathLength={100} className="fill" style={{ '--v': v, strokeDasharray: `${v} 100` } as React.CSSProperties} />
      </svg>
      <b>{v}</b>
    </span>
  );
}

/** A thin line of progress. Without a value it only says that something is happening. */
export function Progress({ value, label }: { value?: number; label: string }) {
  return (
    <div className={clsx('progress', value === undefined && 'open')} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      <i style={value === undefined ? undefined : { transform: `scaleX(${value / 100})` }} />
    </div>
  );
}

/** Rows that are on their way, in the shape they will have. */
export function SkeletonRows({ n = 3 }: { n?: number }) {
  return (
    <div className="list" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="match ghost">
          <div className="match-top"><span className="skeleton sq" /><span className="grow stack"><span className="skeleton" style={{ width: '58%' }} /><span className="skeleton" style={{ width: '82%' }} /></span></div>
          <span className="skeleton" style={{ width: '40%' }} />
        </div>
      ))}
    </div>
  );
}

/** Closes a row before it leaves the list, so the rows below move up instead of jumping. */
export async function collapse(el: HTMLElement | null): Promise<void> {
  if (!el?.animate || reducedMotion() || document.hidden) return;
  el.style.overflow = 'hidden';
  const box = getComputedStyle(el);
  const a = el.animate(
    [{ height: `${el.offsetHeight}px`, paddingTop: box.paddingTop, paddingBottom: box.paddingBottom, opacity: 1 }, { height: '0px', paddingTop: 0, paddingBottom: 0, opacity: 0 }],
    { duration: 220, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' }
  );
  await Promise.race([a.finished.catch(() => undefined), new Promise((r) => setTimeout(r, 320))]);
}

export function Callout({ tone = 'neutral', children }: { tone?: Tone; children: React.ReactNode }) {
  return <div className={clsx('callout', tone !== 'neutral' && tone)}>{children}</div>;
}

export function toneForScore(score: number | undefined, { good, ok }: { good: number; ok: number }): Tone {
  if (score === undefined) return 'neutral';
  return score >= good ? 'ok' : score >= ok ? 'caution' : 'risk';
}

export function useCopy(): [string | null, (key: string, text: string) => void] {
  const [copied, setCopied] = React.useState<string | null>(null);
  const copy = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied((c) => (c === key ? null : c)), 1600);
  };
  return [copied, copy];
}

export function timeAgo(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}\u00a0min\u00a0ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}\u00a0h\u00a0ago`;
  return `${Math.floor(s / 86400)}\u00a0d\u00a0ago`;
}

/** Per-job scratch state that survives switching tabs (the Now view unmounts on a non-job tab)
 * but not closing the panel. Session storage, so nothing about a draft lingers on disk. */
export function loadSession<T>(key: string): T | undefined {
  try {
    const raw = sessionStorage.getItem(`hirivo:${key}`);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

export function saveSession(key: string, value: unknown) {
  try {
    sessionStorage.setItem(`hirivo:${key}`, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the draft just won't survive a tab switch */
  }
}
