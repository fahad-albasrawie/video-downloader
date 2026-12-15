import { CSSProperties, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SubtitleOption } from "../types";

interface AppleSubtitlePickerProps {
  subtitles: SubtitleOption[];
  value: string;
  onChange: (lang: string) => void;
}

export default function AppleSubtitlePicker({
  subtitles,
  value,
  onChange,
}: AppleSubtitlePickerProps) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const [query, setQuery] = useState("");
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selected = subtitles.find((s) => s.lang === value) || null;
  const triggerText = selected
    ? `${selected.name} (${selected.lang})${selected.is_auto ? " • Auto" : ""}`
    : "No Subtitles";

  function updatePosition() {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const upward = spaceBelow < 320 && rect.top > spaceBelow;
    setOpenUpward(upward);
    setMenuStyle(
      upward
        ? {
            left: rect.left,
            width: rect.width,
            bottom: window.innerHeight - rect.top + 6,
            top: "auto",
          }
        : {
            left: rect.left,
            width: rect.width,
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
      setQuery("");
    }, 180);
  }

  useEffect(() => {
    if (!open) return;

    function handleClickOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        closeMenu();
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") closeMenu();
    }

    function handleReposition() {
      updatePosition();
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, closing]);

  function toggleMenu() {
    if (open) {
      closeMenu();
      return;
    }
    updatePosition();
    setClosing(false);
    setOpen(true);
  }

  function handleSelect(lang: string) {
    onChange(lang);
    closeMenu();
  }

  const normalizedQuery = query.trim().toLowerCase();
  const filteredSubs = normalizedQuery
    ? subtitles.filter((s) =>
        `${s.name} ${s.lang} ${s.is_auto ? "auto" : "original"}`
          .toLowerCase()
          .includes(normalizedQuery)
      )
    : subtitles;

  const manualSubs = filteredSubs.filter((s) => !s.is_auto);
  const autoSubs = filteredSubs.filter((s) => s.is_auto);

  const renderGroup = (title: string, items: SubtitleOption[]) => {
    if (items.length === 0) return null;
    return (
      <div className="mac-menu-group">
        <div className="mac-menu-group-title">{title}</div>
        {items.map((sub) => {
          const isSelected = value === sub.lang;
          return (
            <button
              key={sub.lang}
              type="button"
              role="option"
              aria-selected={isSelected}
              className={`mac-menu-item ${isSelected ? "selected" : ""}`}
              onClick={() => handleSelect(sub.lang)}
            >
              <span className="mac-menu-check">
                {isSelected && <i className="f7-icons">checkmark</i>}
              </span>
              <span className="mac-menu-item-text">
                <span className="mac-menu-item-main">{sub.name}</span>
                <span className="mac-menu-item-sub">
                  {sub.lang}
                  {sub.is_auto ? " • Auto-generated" : " • Original"}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  const portalRoot =
    typeof document !== "undefined"
      ? document.querySelector(".apple-shell") || document.body
      : null;

  return (
    <div className="mac-popup-wrapper" ref={containerRef}>
      <button
        type="button"
        className={`mac-popup-trigger ${open ? "open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggleMenu}
      >
        <span className="mac-popup-label">{triggerText}</span>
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
              role="listbox"
              style={menuStyle}
              className={`mac-popup-menu ${openUpward ? "upward" : "downward"} ${
                closing ? "closing" : ""
              }`}
            >
              <div className="ios-sheet-handle" />
              <div className="ios-sheet-header">
                <span className="ios-sheet-title">Choose Subtitles</span>
                <button type="button" className="mac-link-btn" onClick={closeMenu}>
                  Done
                </button>
              </div>
              {subtitles.length > 8 && (
                <div className="mac-menu-search-wrap">
                  <input
                    type="search"
                    className="mac-menu-search"
                    placeholder="Filter languages (e.g. English, ar, auto)..."
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
              )}
              <div className="mac-menu-scroll">
                {!normalizedQuery && (
                  <button
                    type="button"
                    role="option"
                    aria-selected={value === ""}
                    className={`mac-menu-item ${value === "" ? "selected" : ""}`}
                    onClick={() => handleSelect("")}
                  >
                    <span className="mac-menu-check">
                      {value === "" && <i className="f7-icons">checkmark</i>}
                    </span>
                    <span className="mac-menu-item-text">
                      <span className="mac-menu-item-main">No Subtitles</span>
                      <span className="mac-menu-item-sub">
                        Download video without subtitle track
                      </span>
                    </span>
                  </button>
                )}

                {renderGroup("Creator Subtitles", manualSubs)}
                {renderGroup("Auto-Generated Captions", autoSubs)}
                {filteredSubs.length === 0 && (
                  <div style={{ padding: "12px 10px", fontSize: 12, color: "var(--apple-muted)" }}>
                    No languages match “{query}”.
                  </div>
                )}
              </div>
            </div>
          </>,
          portalRoot
        )}
    </div>
  );
}
