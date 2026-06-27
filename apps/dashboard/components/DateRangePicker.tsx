'use client';
import { useEffect, useRef, useState } from 'react';

const MONTHS = [
  'Ιανουάριος',
  'Φεβρουάριος',
  'Μάρτιος',
  'Απρίλιος',
  'Μάιος',
  'Ιούνιος',
  'Ιούλιος',
  'Αύγουστος',
  'Σεπτέμβριος',
  'Οκτώβριος',
  'Νοέμβριος',
  'Δεκέμβριος',
];
const MONTHS_GEN = [
  'Ιανουαρίου',
  'Φεβρουαρίου',
  'Μαρτίου',
  'Απριλίου',
  'Μαΐου',
  'Ιουνίου',
  'Ιουλίου',
  'Αυγούστου',
  'Σεπτεμβρίου',
  'Οκτωβρίου',
  'Νοεμβρίου',
  'Δεκεμβρίου',
];
const SHORT = [
  'Ιαν',
  'Φεβ',
  'Μαρ',
  'Απρ',
  'Μαΐ',
  'Ιουν',
  'Ιουλ',
  'Αυγ',
  'Σεπ',
  'Οκτ',
  'Νοε',
  'Δεκ',
];
const WK = ['Δε', 'Τρ', 'Τε', 'Πε', 'Πα', 'Σα', 'Κυ'];

const pad2 = (n: number) => String(n).padStart(2, '0');
const toISO = (y: number, m: number, d: number) => `${y}-${pad2(m + 1)}-${pad2(d)}`;
const parts = (iso: string) => iso.split('-').map(Number) as [number, number, number];

function todayISO(): string {
  const d = new Date();
  return toISO(d.getFullYear(), d.getMonth(), d.getDate());
}
function shiftDays(iso: string, days: number): string {
  const [y, m, d] = parts(iso);
  const dt = new Date(y, m - 1, d + days);
  return toISO(dt.getFullYear(), dt.getMonth(), dt.getDate());
}
function shiftMonths(iso: string, months: number): string {
  const [y, m, d] = parts(iso);
  const end = new Date(y, m - 1 + months + 1, 0);
  return toISO(end.getFullYear(), end.getMonth(), Math.min(d, end.getDate()));
}
function startOfWeek(iso: string): string {
  const [y, m, d] = parts(iso);
  const off = (new Date(y, m - 1, d).getDay() + 6) % 7;
  return shiftDays(iso, -off);
}
function fmtDay(iso: string): string {
  const [y, m, d] = parts(iso);
  return `${d} ${MONTHS_GEN[m - 1]} ${y}`;
}
function fmtRange(from?: string, to?: string, placeholder = 'Επιλογή περιόδου'): string {
  if (!from) return placeholder;
  const [y1, m1, d1] = parts(from);
  if (!to || to === from) return `${d1} ${SHORT[m1 - 1]} ${y1}`;
  const [y2, m2, d2] = parts(to);
  if (y1 !== y2) return `${d1} ${SHORT[m1 - 1]} ${y1} – ${d2} ${SHORT[m2 - 1]} ${y2}`;
  if (m1 !== m2) return `${d1} ${SHORT[m1 - 1]} – ${d2} ${SHORT[m2 - 1]} ${y2}`;
  return `${d1} – ${d2} ${SHORT[m2 - 1]} ${y2}`;
}

const CalIcon = () => (
  <svg viewBox="0 0 24 24" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="17" rx="2" />
    <path d="M3 9h18M8 2v4M16 2v4" />
  </svg>
);

export interface DateRange {
  from?: string;
  to?: string;
}
interface Props {
  value: DateRange;
  onChange: (r: DateRange) => void;
  label?: string;
  placeholder?: string;
}

export function DateRangePicker({
  value,
  onChange,
  label = 'Περίοδος',
  placeholder = 'Επιλογή περιόδου',
}: Props) {
  const [today] = useState(todayISO);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => {
    const [y, m] = parts(value.from || value.to || today);
    return { y, m: m - 1 };
  });
  const [active, setActive] = useState(value.from || value.to || today);
  const [selecting, setSelecting] = useState(false);
  const [draftFrom, setDraftFrom] = useState<string | undefined>(undefined);
  const [hover, setHover] = useState<string | undefined>(undefined);

  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);

  function openCal() {
    const base = value.from || value.to || today;
    const [y, m] = parts(base);
    setView({ y, m: m - 1 });
    setActive(base);
    setSelecting(false);
    setDraftFrom(undefined);
    setHover(undefined);
    setOpen(true);
  }
  function close(focusTrigger = true) {
    setOpen(false);
    setSelecting(false);
    setDraftFrom(undefined);
    setHover(undefined);
    if (focusTrigger) triggerRef.current?.focus();
  }
  function moveActive(iso: string) {
    setHover(undefined);
    setActive(iso);
    const [y, m] = parts(iso);
    if (y !== view.y || m - 1 !== view.m) setView({ y, m: m - 1 });
  }
  function pickDay(iso: string) {
    if (!selecting) {
      setDraftFrom(iso);
      setSelecting(true);
      setHover(iso);
      setActive(iso);
    } else {
      let from = draftFrom!;
      let to = iso;
      if (to < from) [from, to] = [to, from];
      setSelecting(false);
      setDraftFrom(undefined);
      setHover(undefined);
      setActive(iso);
      onChange({ from, to });
    }
  }
  function applyRange(from: string, to: string) {
    setSelecting(false);
    setDraftFrom(undefined);
    setHover(undefined);
    const [y, m] = parts(to);
    setActive(to);
    setView({ y, m: m - 1 });
    onChange({ from, to });
  }

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => {
    if (open) activeRef.current?.focus();
  }, [open, active]);

  function onGridKey(e: React.KeyboardEvent) {
    const k = e.key;
    let next: string | null = null;
    if (k === 'ArrowLeft') next = shiftDays(active, -1);
    else if (k === 'ArrowRight') next = shiftDays(active, 1);
    else if (k === 'ArrowUp') next = shiftDays(active, -7);
    else if (k === 'ArrowDown') next = shiftDays(active, 7);
    else if (k === 'PageUp') next = shiftMonths(active, -1);
    else if (k === 'PageDown') next = shiftMonths(active, 1);
    else if (k === 'Home') next = startOfWeek(active);
    else if (k === 'End') next = shiftDays(startOfWeek(active), 6);
    else if (k === 'Enter' || k === ' ') {
      e.preventDefault();
      pickDay(active);
      return;
    } else if (k === 'Escape') {
      e.preventDefault();
      close();
      return;
    } else return;
    e.preventDefault();
    moveActive(next);
  }

  const previewEnd = selecting ? (hover ?? active) : undefined;
  const firstOfMonth = (() => {
    const [y, m] = parts(today);
    return toISO(y, m - 1, 1);
  })();
  const presets: Array<{ label: string; from: string; to: string }> = [
    { label: '30 ημέρες', from: shiftDays(today, -29), to: today },
    { label: 'Αυτός ο μήνας', from: firstOfMonth, to: today },
  ];

  function dayClasses(iso: string, cellMonth: number): { cls: string; selected: boolean } {
    const cls = ['calday'];
    if (cellMonth !== view.m) cls.push('out');
    if (iso === today) cls.push('today');
    let selected = false;
    if (selecting && draftFrom && previewEnd) {
      const lo = draftFrom < previewEnd ? draftFrom : previewEnd;
      const hi = draftFrom < previewEnd ? previewEnd : draftFrom;
      if (lo === hi) {
        if (iso === draftFrom) cls.push('is-single');
      } else if (iso === draftFrom) cls.push(draftFrom === lo ? 'is-start' : 'is-end');
      else if (iso === previewEnd) cls.push(previewEnd === lo ? 'prev-start' : 'prev-end');
      else if (iso > lo && iso < hi) cls.push('in-prev');
    } else if (value.from && value.to) {
      if (value.from === value.to) {
        if (iso === value.from) {
          cls.push('is-single');
          selected = true;
        }
      } else if (iso === value.from) {
        cls.push('is-start');
        selected = true;
      } else if (iso === value.to) {
        cls.push('is-end');
        selected = true;
      } else if (iso > value.from && iso < value.to) {
        cls.push('in-range');
        selected = true;
      }
    } else if (value.from && iso === value.from) {
      cls.push('is-single');
      selected = true;
    }
    return { cls: cls.join(' '), selected };
  }

  const startIdx = (new Date(view.y, view.m, 1).getDay() + 6) % 7;
  const cells = Array.from({ length: 42 }, (_, i) => {
    const dt = new Date(view.y, view.m, 1 - startIdx + i);
    return {
      iso: toISO(dt.getFullYear(), dt.getMonth(), dt.getDate()),
      day: dt.getDate(),
      month: dt.getMonth(),
    };
  });

  const status =
    selecting && draftFrom
      ? `Επιλέχθηκε έναρξη ${fmtDay(draftFrom)}. Επιλέξτε λήξη.`
      : value.from && value.to
        ? `Επιλεγμένη περίοδος ${fmtRange(value.from, value.to)}.`
        : '';

  return (
    <div className="dpwrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`dptrig range${value.from ? ' set' : ' empty'}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        onClick={() => (open ? close(false) : openCal())}
      >
        {fmtRange(value.from, value.to, placeholder)}
        <CalIcon />
      </button>

      {open ? (
        <div className="cal" role="dialog" aria-label={`${label} — επιλογή περιόδου`}>
          <div className="calhead">
            <button
              type="button"
              className="calnav"
              aria-label="Προηγούμενος μήνας"
              onClick={() =>
                setView((v) => (v.m === 0 ? { y: v.y - 1, m: 11 } : { y: v.y, m: v.m - 1 }))
              }
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
            <div className="calmy" aria-live="polite">
              {MONTHS[view.m]} {view.y}
            </div>
            <button
              type="button"
              className="calnav"
              aria-label="Επόμενος μήνας"
              onClick={() =>
                setView((v) => (v.m === 11 ? { y: v.y + 1, m: 0 } : { y: v.y, m: v.m + 1 }))
              }
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
          </div>

          <div className="calwk" aria-hidden="true">
            {WK.map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>

          <div
            className="calgrid"
            role="grid"
            aria-label={MONTHS[view.m] + ' ' + view.y}
            onKeyDown={onGridKey}
            onMouseLeave={() => setHover(undefined)}
          >
            {cells.map((c) => {
              const { cls, selected } = dayClasses(c.iso, c.month);
              const [, gm] = parts(c.iso);
              return (
                <button
                  key={c.iso}
                  ref={c.iso === active ? activeRef : undefined}
                  type="button"
                  className={cls}
                  tabIndex={c.iso === active ? 0 : -1}
                  aria-label={`${c.day} ${MONTHS_GEN[gm - 1]} ${parts(c.iso)[0]}`}
                  aria-current={c.iso === today ? 'date' : undefined}
                  aria-selected={selected}
                  onClick={() => pickDay(c.iso)}
                  onMouseEnter={() => selecting && setHover(c.iso)}
                >
                  {c.day}
                </button>
              );
            })}
          </div>

          <div className="calpresets">
            {presets.map((p) => {
              const on = value.from === p.from && value.to === p.to;
              return (
                <button
                  key={p.label}
                  type="button"
                  className={`calpreset${on ? ' on' : ''}`}
                  onClick={() => applyRange(p.from, p.to)}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div className="calfoot">
            <button type="button" className="caltoday" onClick={() => applyRange(today, today)}>
              Σήμερα
            </button>
            <button
              type="button"
              className="calclear"
              onClick={() => {
                onChange({ from: undefined, to: undefined });
                close();
              }}
            >
              Καθαρισμός
            </button>
          </div>

          <span className="sr-only" aria-live="polite">
            {status}
          </span>
        </div>
      ) : null}
    </div>
  );
}
