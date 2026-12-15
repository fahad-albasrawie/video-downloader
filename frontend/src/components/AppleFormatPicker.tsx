import { CSSProperties, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FormatOption } from "../types";

interface AppleFormatPickerProps {
  formats: FormatOption[];
  value: string;
  onChange: (formatId: string) => void;
}

function formatSize(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.round(bytes / 1024)} KB`;
}

function formatCodecLabel(vcodec: string | null, acodec: string | null): string {
  const parts: string[] = [];
  if (vcodec && vcodec !== "none") parts.push(vcodec.split(".")[0].toUpperCase());
  if (acodec && acodec !== "none") parts.push(acodec.split(".")[0].toUpperCase());
  return parts.join(" + ");
}

function formatLabel(f: FormatOption): string {
  const parts = [f.resolution || f.kind, f.ext.toUpperCase()];
  if (f.fps) parts.push(`${f.fps}fps`);
  const size = formatSize(f.filesize);
  if (size) parts.push(size);
  return parts.join(" • ");
}

export default function AppleFormatPicker({
  formats,
  value,
  onChange,
}: AppleFormatPickerProps) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const [query, setQuery] = useState("");
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selected = formats.find((f) => f.format_id === value) || null;
  const triggerText = selected ? formatLabel(selected) : "Auto Format (Recommended)";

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

  function handleSelect(id: string) {
    onChange(id);
    closeMenu();
  }

  const normalizedQuery = query.trim().toLowerCase();
  const filteredFormats = normalizedQuery
    ? formats.filter((f) => {
        const hay = `${f.resolution || ""} ${f.ext} ${f.kind} ${f.vcodec || ""} ${f.acodec || ""} ${f.format_id}`.toLowerCase();
        return hay.includes(normalizedQuery);
      })
    : formats;

  const videoAudio = filteredFormats.filter((f) => f.kind === "video+audio");
  const videoOnly = filteredFormats.filter((f) => f.kind === "video");
  const audioOnly = filteredFormats.filter((f) => f.kind === "audio");

  const renderGroup = (title: string, items: FormatOption[]) => {
    if (items.length === 0) return null;
    return (
      <div className="mac-menu-group">
        <div className="mac-menu-group-title">{title}</div>
        {items.map((f) => {
          const isSelected = value === f.format_id;
          const codecInfo = formatCodecLabel(f.vcodec, f.acodec);
          const shortId = f.format_id.length <= 8 ? f.format_id : null;
          const subText = [codecInfo, shortId ? `ID ${shortId}` : ""].filter(Boolean).join(" • ");
          const sizeText = formatSize(f.filesize);
          return (
            <button
              key={f.format_id}
              type="button"
              role="option"
              aria-selected={isSelected}
              className={`mac-menu-item ${isSelected ? "selected" : ""}`}
              onClick={() => handleSelect(f.format_id)}
            >
              <span className="mac-menu-check">
                {isSelected && <i className="f7-icons">checkmark</i>}
              </span>
              <span className="mac-menu-item-text">
                <span className="mac-menu-item-main">
                  {f.resolution || f.kind} • {f.ext.toUpperCase()}
                  {f.fps ? ` • ${f.fps}fps` : ""}
                </span>
                {subText && <span className="mac-menu-item-sub">{subText}</span>}
              </span>
              {sizeText && <span className="mac-menu-item-meta">{sizeText}</span>}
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
                <span className="ios-sheet-title">Choose Format</span>
                <button type="button" className="mac-link-btn" onClick={closeMenu}>
                  Done
                </button>
              </div>
              {formats.length > 8 && (
                <div className="mac-menu-search-wrap">
                  <input
                    type="search"
                    className="mac-menu-search"
                    placeholder="Filter formats (e.g. 1080p, mp4, m4a)..."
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
                      <span className="mac-menu-item-main">Auto Format (Recommended)</span>
                      <span className="mac-menu-item-sub">
                        Automatically picks best compatible stream
                      </span>
                    </span>
                  </button>
                )}

                {renderGroup("Video + Audio", videoAudio)}
                {renderGroup("Video Only (Auto-Muxed)", videoOnly)}
                {renderGroup("Audio Only", audioOnly)}
                {filteredFormats.length === 0 && (
                  <div style={{ padding: "12px 10px", fontSize: 12, color: "var(--apple-muted)" }}>
                    No formats match “{query}”.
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
