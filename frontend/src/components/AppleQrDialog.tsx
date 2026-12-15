import { useEffect, useMemo, useState } from "react";
import qrcode from "qrcode-generator";

interface AppleQrDialogProps {
  open: boolean;
  title: string;
  subtitle?: string;
  url: string;
  onClose: () => void;
}

export default function AppleQrDialog({
  open,
  title,
  subtitle,
  url,
  onClose,
}: AppleQrDialogProps) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      setCopied(false);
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

  const svgMarkup = useMemo(() => {
    if (!url) return "";
    try {
      const qrFactory =
        (qrcode as unknown as { default?: typeof qrcode }).default ?? qrcode;
      const qr = qrFactory(0, "M");
      qr.addData(url);
      qr.make();
      return qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true });
    } catch {
      return "";
    }
  }, [url]);

  if (!rendered) return null;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div
      className={`mac-alert-backdrop ${closing ? "closing" : "opening"}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="mac-qr-title"
      onClick={onClose}
    >
      <div
        className={`mac-alert-box ${closing ? "closing" : "opening"}`}
        style={{ maxWidth: 360 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mac-alert-icon">
          <i className="f7-icons">qrcode</i>
        </div>
        <h3 id="mac-qr-title" className="mac-alert-title">
          {title}
        </h3>
        {subtitle && <p className="mac-alert-message">{subtitle}</p>}
        <div
          style={{
            margin: "10px auto 12px",
            width: 164,
            height: 164,
            padding: 8,
            borderRadius: 14,
            background: "rgba(255, 255, 255, 0.92)",
            border: "1px solid rgba(255, 255, 255, 0.75)",
            boxShadow: "0 6px 20px rgba(0, 0, 0, 0.14)",
          }}
          dangerouslySetInnerHTML={{ __html: svgMarkup }}
        />
        <div
          style={{
            fontSize: 11,
            color: "var(--apple-muted)",
            wordBreak: "break-all",
            marginBottom: 14,
            padding: "6px 8px",
            borderRadius: 8,
            background: "var(--apple-pill-bg)",
          }}
        >
          {url}
        </div>
        <div className="mac-alert-actions">
          <button
            type="button"
            className="apple-btn apple-btn-secondary mac-alert-btn"
            onClick={handleCopy}
          >
            <i className="f7-icons">{copied ? "checkmark" : "doc_on_doc"}</i>
            <span>{copied ? "Copied" : "Copy Link"}</span>
          </button>
          <button
            type="button"
            className="apple-btn apple-btn-primary mac-alert-btn"
            onClick={onClose}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
