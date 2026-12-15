import { useEffect, useState } from "react";

interface AppleConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  extraCheckboxLabel?: string;
  extraCheckboxChecked?: boolean;
  onExtraCheckboxChange?: (checked: boolean) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function AppleConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = false,
  extraCheckboxLabel,
  extraCheckboxChecked = false,
  onExtraCheckboxChange,
  onConfirm,
  onCancel,
}: AppleConfirmDialogProps) {
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [snapshot, setSnapshot] = useState({
    title,
    message,
    confirmLabel,
    cancelLabel,
    destructive,
    extraCheckboxLabel,
    extraCheckboxChecked,
  });

  useEffect(() => {
    if (open) {
      setSnapshot({
        title,
        message,
        confirmLabel,
        cancelLabel,
        destructive,
        extraCheckboxLabel,
        extraCheckboxChecked,
      });
    }
  }, [
    open,
    title,
    message,
    confirmLabel,
    cancelLabel,
    destructive,
    extraCheckboxLabel,
    extraCheckboxChecked,
  ]);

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
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onCancel]);

  if (!rendered) return null;

  const display = open
    ? {
        title,
        message,
        confirmLabel,
        cancelLabel,
        destructive,
        extraCheckboxLabel,
        extraCheckboxChecked,
      }
    : snapshot;

  return (
    <div
      className={`mac-alert-backdrop ${closing ? "closing" : "opening"}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="mac-alert-title"
      onClick={onCancel}
    >
      <div
        className={`mac-alert-box ${closing ? "closing" : "opening"}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`mac-alert-icon ${display.destructive ? "destructive" : ""}`}>
          <i className="f7-icons">
            {display.destructive ? "exclamationmark_triangle_fill" : "questionmark_circle_fill"}
          </i>
        </div>
        <h3 id="mac-alert-title" className="mac-alert-title">
          {display.title}
        </h3>
        <p className="mac-alert-message">{display.message}</p>
        {display.extraCheckboxLabel && (
          <label className="mac-alert-checkbox-row">
            <input
              type="checkbox"
              className="mac-checkbox"
              checked={display.extraCheckboxChecked}
              onChange={(e) => onExtraCheckboxChange?.(e.target.checked)}
            />
            <span>{display.extraCheckboxLabel}</span>
          </label>
        )}
        <div className="mac-alert-actions">
          <button
            type="button"
            className="apple-btn apple-btn-secondary mac-alert-btn"
            onClick={onCancel}
          >
            {display.cancelLabel}
          </button>
          <button
            type="button"
            className={`apple-btn mac-alert-btn ${
              display.destructive ? "apple-btn-destructive" : "apple-btn-primary"
            }`}
            onClick={onConfirm}
          >
            {display.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
