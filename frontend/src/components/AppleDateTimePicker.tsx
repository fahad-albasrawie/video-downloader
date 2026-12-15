import { CSSProperties, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface AppleDateTimePickerProps {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toLocalValue(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(
    d.getHours()
  )}:${pad2(d.getMinutes())}`;
}

function parseLocalValue(val: string): Date | null {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatTrigger(val: string, placeholder: string): string {
  const d = parseLocalValue(val);
  if (!d) return placeholder;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function AppleDateTimePicker({
  value,
  onChange,
  placeholder = "Start Immediately",
}: AppleDateTimePickerProps) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const parsed = parseLocalValue(value) || new Date(Date.now() + 15 * 60 * 1000);
  const [viewYear, setViewYear] = useState(parsed.getFullYear());
  const [viewMonth, setViewMonth] = useState(parsed.getMonth());
  const [selHour, setSelHour] = useState(parsed.getHours());
  const [selMinute, setSelMinute] = useState(parsed.getMinutes());

  function syncFromValue(v: string) {
    const d = parseLocalValue(v) || new Date(Date.now() + 15 * 60 * 1000);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
    setSelHour(d.getHours());
    setSelMinute(d.getMinutes());
  }

  function updatePosition() {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const upward = spaceBelow < 360 && rect.top > spaceBelow;
    setOpenUpward(upward);
    const width = Math.max(300, rect.width);
    const left = Math.min(rect.left, window.innerWidth - width - 16);
    setMenuStyle(
      upward
        ? {
            left: Math.max(12, left),
            width,
            bottom: window.innerHeight - rect.top + 6,
            top: "auto",
          }
        : {
            left: Math.max(12, left),
            width,
            top: rect.bottom + 6,
            bottom: "auto",
          }
    );
  }

  function closeMenu() {
    if (!open || closing) return;
    setClosing(true);
    setTimeout(() => {
      setOpen(false);
      setClosing(false);
    }, 180);
  }

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        closeMenu();
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") closeMenu();
    }
    function handleReposition() {
      updatePosition();
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, closing]);

  function toggleMenu() {
    if (open) {
      closeMenu();
      return;
    }
    syncFromValue(value);
    updatePosition();
    setClosing(false);
    setOpen(true);
  }

  function commitDate(year: number, month: number, day: number, hour: number, minute: number) {
    const next = new Date(year, month, day, hour, minute, 0, 0);
    onChange(toLocalValue(next));
  }

  function applyQuickOffset(minutesFromNow: number) {
    const target = new Date(Date.now() + minutesFromNow * 60 * 1000);
    onChange(toLocalValue(target));
    syncFromValue(toLocalValue(target));
  }

  const activeDate = parseLocalValue(value);
  const activeDay = activeDate ? activeDate.getDate() : parsed.getDate();
  const activeMonth = activeDate ? activeDate.getMonth() : viewMonth;
  const activeYear = activeDate ? activeDate.getFullYear() : viewYear;

  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const today = new Date();

  const cells: (number | null)[] = [];
  for (let i = 0; i < firstWeekday; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const portalRoot =
    typeof document !== "undefined"
      ? document.querySelector(".apple-shell") || document.body
      : null;

  return (
    <div className="mac-popup-wrapper" style={{ maxWidth: 230 }} ref={containerRef}>
      <button
        type="button"
        className={`mac-popup-trigger ${open ? "open" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggleMenu}
      >
        <span className="mac-popup-label" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <i className="f7-icons" style={{ fontSize: 13, color: "var(--apple-accent)" }}>
            calendar
          </i>
          <span>{formatTrigger(value, placeholder)}</span>
        </span>
        <span className="mac-popup-arrows">
          <i className="f7-icons">chevron_up_chevron_down</i>
        </span>
      </button>

      {open &&
        portalRoot &&
        createPortal(
          <>
            <div
              className={`ios-sheet-backdrop ${closing ? "closing" : ""}`}
              onClick={closeMenu}
            />
            <div
              ref={menuRef}
              role="dialog"
              aria-label="Schedule download date and time"
              style={menuStyle}
              className={`mac-popup-menu mac-date-popover ${openUpward ? "upward" : "downward"} ${
                closing ? "closing" : ""
              }`}
            >
              <div className="ios-sheet-handle" />
              <div className="ios-sheet-header">
                <span className="ios-sheet-title">Schedule Download</span>
                <button type="button" className="mac-link-btn" onClick={closeMenu}>
                  Done
                </button>
              </div>

              <div className="mac-date-quick-row">
                <button type="button" className="mac-preset-pill" onClick={() => applyQuickOffset(15)}>
                  +15m
                </button>
                <button type="button" className="mac-preset-pill" onClick={() => applyQuickOffset(60)}>
                  +1h
                </button>
                <button type="button" className="mac-preset-pill" onClick={() => applyQuickOffset(180)}>
                  +3h
                </button>
                <button
                  type="button"
                  className="mac-preset-pill"
                  onClick={() => {
                    const tmr = new Date();
                    tmr.setDate(tmr.getDate() + 1);
                    tmr.setHours(8, 0, 0, 0);
                    const v = toLocalValue(tmr);
                    onChange(v);
                    syncFromValue(v);
                  }}
                >
                  8:00 AM
                </button>
              </div>

              <div className="mac-cal-header">
                <button
                  type="button"
                  className="mac-row-action-btn"
                  aria-label="Previous month"
                  onClick={() => {
                    if (viewMonth === 0) {
                      setViewMonth(11);
                      setViewYear((y) => y - 1);
                    } else {
                      setViewMonth((m) => m - 1);
                    }
                  }}
                >
                  <i className="f7-icons">chevron_left</i>
                </button>
                <span className="mac-cal-month">
                  {MONTHS[viewMonth]} {viewYear}
                </span>
                <button
                  type="button"
                  className="mac-row-action-btn"
                  aria-label="Next month"
                  onClick={() => {
                    if (viewMonth === 11) {
                      setViewMonth(0);
                      setViewYear((y) => y + 1);
                    } else {
                      setViewMonth((m) => m + 1);
                    }
                  }}
                >
                  <i className="f7-icons">chevron_right</i>
                </button>
              </div>

              <div className="mac-cal-grid">
                {WEEKDAYS.map((wd) => (
                  <span key={wd} className="mac-cal-weekday">
                    {wd}
                  </span>
                ))}
                {cells.map((day, idx) => {
                  if (day === null) return <span key={`empty-${idx}`} />;
                  const isSelected =
                    Boolean(value) &&
                    day === activeDay &&
                    viewMonth === activeMonth &&
                    viewYear === activeYear;
                  const isToday =
                    day === today.getDate() &&
                    viewMonth === today.getMonth() &&
                    viewYear === today.getFullYear();
                  return (
                    <button
                      key={day}
                      type="button"
                      className={`mac-cal-day ${isSelected ? "selected" : ""} ${
                        isToday ? "today" : ""
                      }`}
                      onClick={() => commitDate(viewYear, viewMonth, day, selHour, selMinute)}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>

              <div className="mac-date-time-row">
                <span className="mac-setting-label" style={{ width: "auto" }}>
                  Time
                </span>
                <div className="mac-date-time-inputs">
                  <div className="mac-time-stepper" role="group" aria-label="Hour">
                    <button
                      type="button"
                      className="mac-step-btn"
                      aria-label="Decrease hour"
                      onClick={() => {
                        const h = (selHour + 23) % 24;
                        setSelHour(h);
                        commitDate(activeYear, activeMonth, activeDay, h, selMinute);
                      }}
                    >
                      −
                    </button>
                    <span className="mac-step-val">{pad2(selHour)}</span>
                    <button
                      type="button"
                      className="mac-step-btn"
                      aria-label="Increase hour"
                      onClick={() => {
                        const h = (selHour + 1) % 24;
                        setSelHour(h);
                        commitDate(activeYear, activeMonth, activeDay, h, selMinute);
                      }}
                    >
                      +
                    </button>
                  </div>
                  <span style={{ fontWeight: 600 }}>:</span>
                  <div className="mac-time-stepper" role="group" aria-label="Minute">
                    <button
                      type="button"
                      className="mac-step-btn"
                      aria-label="Decrease minute"
                      onClick={() => {
                        const m = (selMinute + 55) % 60;
                        setSelMinute(m);
                        commitDate(activeYear, activeMonth, activeDay, selHour, m);
                      }}
                    >
                      −
                    </button>
                    <span className="mac-step-val">{pad2(selMinute)}</span>
                    <button
                      type="button"
                      className="mac-step-btn"
                      aria-label="Increase minute"
                      onClick={() => {
                        const m = (selMinute + 5) % 60;
                        setSelMinute(m);
                        commitDate(activeYear, activeMonth, activeDay, selHour, m);
                      }}
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              <div className="mac-date-footer">
                <button
                  type="button"
                  className="mac-link-btn"
                  onClick={() => {
                    onChange("");
                    closeMenu();
                  }}
                >
                  Start Now
                </button>
                <button
                  type="button"
                  className="apple-btn apple-btn-primary"
                  style={{ height: 28, padding: "0 12px", fontSize: 12 }}
                  onClick={() => {
                    if (!value) {
                      commitDate(viewYear, viewMonth, activeDay, selHour, selMinute);
                    }
                    closeMenu();
                  }}
                >
                  Apply
                </button>
              </div>
            </div>
          </>,
          portalRoot
        )}
    </div>
  );
}
