import { useEffect, useState } from "react";
import { APP_STRINGS, type AppLang } from "../i18n";

interface AppleShortcutsDialogProps {
  open: boolean;
  lang: AppLang;
  onClose: () => void;
}

const SHORTCUT_ITEMS: Record<AppLang, { keys: string; desc: string }[]> = {
  en: [
    { keys: "⌘ / Ctrl + K", desc: "Focus the URL input bar" },
    { keys: "⌘ / Ctrl + 1–4", desc: "Switch between Downloader, Queue, Subs & Engine" },
    { keys: "⌘ / Ctrl + /", desc: "Open this Shortcuts & Tips guide" },
    { keys: "Drag & Drop", desc: "Drop any video link onto the window to inspect" },
    { keys: "Long-Press", desc: "Hold a row on mobile to select multiple items" },
    { keys: "?url=...", desc: "Auto-inspect a shared link on launch" },
  ],
  ar: [
    { keys: "⌘ / Ctrl + K", desc: "الانتقال المباشر إلى حقل إدخال الرابط" },
    { keys: "⌘ / Ctrl + 1–4", desc: "التبديل بين التحميل، التنزيلات، الاشتراكات، والمحرك" },
    { keys: "⌘ / Ctrl + /", desc: "فتح نافذة الاختصارات والتلميحات" },
    { keys: "السحب والإفلات", desc: "أسقط أي رابط فيديو داخل النافذة لفحصه فوراً" },
    { keys: "الضغط المطوّل", desc: "اضغط مطولاً على أي صف في الجوال لتحديد متعدد" },
    { keys: "?url=...", desc: "فحص الرابط المُمرَّر تلقائياً عند فتح التطبيق" },
  ],
};

export default function AppleShortcutsDialog({
  open,
  lang,
  onClose,
}: AppleShortcutsDialogProps) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const t = APP_STRINGS[lang];
  const items = SHORTCUT_ITEMS[lang];

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
    } else if (rendered) {
      setClosing(true);
      const timer = setTimeout(() => {
        setRendered(false);
        setClosing(false);
      }, 220);
      return () => clearTimeout(timer);
    }
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!rendered) return null;

  return (
    <div
      className={`mac-alert-backdrop ${closing ? "closing" : "opening"}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="mac-shortcuts-title"
      onClick={onClose}
    >
      <div
        className={`mac-alert-box mac-info-box ${closing ? "closing" : "opening"}`}
        style={{ maxWidth: 460, textAlign: lang === "ar" ? "right" : "left", padding: "18px 20px" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            marginBottom: 14,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <span className="status-icon-box blue" style={{ flexShrink: 0 }}>
              <i className="f7-icons">keyboard</i>
            </span>
            <div style={{ minWidth: 0 }}>
              <h3 id="mac-shortcuts-title" className="mac-info-title" style={{ margin: 0 }}>
                {t.shortcutsTitle}
              </h3>
              <div className="mac-info-sub">{t.shortcutsSubtitle}</div>
            </div>
          </div>
          <button
            type="button"
            className="apple-icon-btn"
            aria-label={t.done}
            onClick={onClose}
          >
            <i className="f7-icons">xmark</i>
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {items.map((item) => (
            <div
              key={item.keys}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 14,
                padding: "7px 10px",
                borderRadius: 10,
                background: "var(--apple-pill-bg)",
              }}
            >
              <span
                className="mono"
                dir="ltr"
                style={{
                  padding: "3px 8px",
                  borderRadius: 6,
                  background: "var(--apple-surface)",
                  border: "1px solid var(--apple-border)",
                  fontSize: 11.5,
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  color: "var(--apple-text)",
                }}
              >
                {item.keys}
              </span>
              <span
                style={{
                  fontSize: 12.5,
                  color: "var(--apple-text-secondary)",
                  textAlign: lang === "ar" ? "left" : "right",
                  lineHeight: 1.35,
                }}
              >
                {item.desc}
              </span>
            </div>
          ))}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
          <button
            type="button"
            className="apple-btn apple-btn-primary"
            onClick={onClose}
          >
            {t.done}
          </button>
        </div>
      </div>
    </div>
  );
}
