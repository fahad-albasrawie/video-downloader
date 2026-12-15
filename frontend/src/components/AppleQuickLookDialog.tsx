import { useEffect, useState } from "react";
import type { DownloadJob } from "../types";

interface AppleQuickLookDialogProps {
  job: DownloadJob | null;
  onClose: () => void;
}

export default function AppleQuickLookDialog({
  job,
  onClose,
}: AppleQuickLookDialogProps) {
  const [renderedJob, setRenderedJob] = useState<DownloadJob | null>(job);
  const [closing, setClosing] = useState(false);
  const [mediaError, setMediaError] = useState(false);

  useEffect(() => {
    if (job) {
      setRenderedJob(job);
      setClosing(false);
      setMediaError(false);
    } else if (renderedJob) {
      setClosing(true);
      const timer = setTimeout(() => {
        setRenderedJob(null);
        setClosing(false);
        setMediaError(false);
      }, 200);
      return () => clearTimeout(timer);
    }
  }, [job, renderedJob]);

  useEffect(() => {
    if (!job) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [job, onClose]);

  if (!renderedJob) return null;

  const mediaSrc = `/api/v1/downloads/${renderedJob.id}/file?inline=1`;

  return (
    <div
      className={`mac-alert-backdrop ${closing ? "closing" : "opening"}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="mac-ql-title"
      onClick={onClose}
    >
      <div
        className={`mac-alert-box mac-quicklook-box ${closing ? "closing" : "opening"}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mac-quicklook-header">
          <span id="mac-ql-title" className="mac-quicklook-title">
            {renderedJob.title || "Quick Look"}
          </span>
          <button
            type="button"
            className="apple-icon-btn"
            aria-label="Close Quick Look"
            onClick={onClose}
          >
            <i className="f7-icons">xmark</i>
          </button>
        </div>

        <div className="mac-quicklook-stage">
          {mediaError ? (
            <div className="mac-quicklook-audio">
              <div className="mac-quicklook-audio-icon" style={{ color: "#ff9f0a", background: "rgba(255, 159, 10, 0.16)" }}>
                <i className="f7-icons">exclamationmark_triangle_fill</i>
              </div>
              <div style={{ textAlign: "center", fontSize: 13, color: "var(--apple-muted)" }}>
                File could not be loaded from disk. It may have been moved or deleted.
              </div>
            </div>
          ) : renderedJob.preset === "image" || renderedJob.preset === "gif" ? (
            <img
              className="mac-quicklook-media"
              src={mediaSrc}
              alt={renderedJob.title || "Downloaded image"}
              onError={() => setMediaError(true)}
            />
          ) : renderedJob.preset === "audio" ? (
            <div className="mac-quicklook-audio">
              <div className="mac-quicklook-audio-icon">
                <i className="f7-icons">music_note_2</i>
              </div>
              <audio
                controls
                autoPlay
                src={mediaSrc}
                style={{ width: "100%" }}
                onError={() => setMediaError(true)}
              />
            </div>
          ) : (
            <video
              className="mac-quicklook-media"
              controls
              autoPlay
              playsInline
              src={mediaSrc}
              onError={() => setMediaError(true)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
