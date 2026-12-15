import { useEffect, useState } from "react";
import type { DownloadJob } from "../types";

interface AppleJobInfoDialogProps {
  job: DownloadJob | null;
  onClose: () => void;
  onReveal?: (jobId: string) => void;
  onCopyUrl: (url: string, jobId: string) => void;
  onShareQr?: (job: DownloadJob) => void;
  onConvert?: (jobId: string, mode: "mp3" | "compress_mp4") => void;
  ffmpegAvailable?: boolean;
  copied: boolean;
}

export default function AppleJobInfoDialog({
  job,
  onClose,
  onReveal,
  onCopyUrl,
  onShareQr,
  onConvert,
  ffmpegAvailable = false,
  copied,
}: AppleJobInfoDialogProps) {
  const [renderedJob, setRenderedJob] = useState<DownloadJob | null>(job);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (job) {
      setRenderedJob(job);
      setClosing(false);
    } else if (renderedJob) {
      setClosing(true);
      const timer = setTimeout(() => {
        setRenderedJob(null);
        setClosing(false);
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

  return (
    <div
      className={`mac-alert-backdrop ${closing ? "closing" : "opening"}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="mac-info-title"
      onClick={onClose}
    >
      <div
        className={`mac-alert-box mac-info-box ${closing ? "closing" : "opening"}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mac-info-header">
          <span className="mac-info-badge">
            <i className="f7-icons">info_circle_fill</i>
          </span>
          <h3 id="mac-info-title" className="mac-info-title">
            {renderedJob.title || "Media Details"}
          </h3>
        </div>

        <div className="mac-info-rows">
          <div className="mac-info-row">
            <span className="mac-info-key">Platform</span>
            <span className="mac-info-val">{renderedJob.platform || "Media"}</span>
          </div>
          <div className="mac-info-row">
            <span className="mac-info-key">Quality</span>
            <span className="mac-info-val">
              {renderedJob.preset === "audio"
                ? `${renderedJob.audio_format.toUpperCase()} • ${renderedJob.audio_bitrate} kbps`
                : renderedJob.preset}
            </span>
          </div>
          {renderedJob.subtitle_lang && (
            <div className="mac-info-row">
              <span className="mac-info-key">Subtitles</span>
              <span className="mac-info-val">{renderedJob.subtitle_lang}</span>
            </div>
          )}
          <div className="mac-info-row">
            <span className="mac-info-key">Status</span>
            <span className="mac-info-val" style={{ textTransform: "capitalize" }}>
              {renderedJob.status} ({renderedJob.progress.toFixed(0)}%)
            </span>
          </div>
          <div className="mac-info-row mac-info-row-col">
            <span className="mac-info-key">Source URL</span>
            <span className="mac-info-val mono">{renderedJob.url}</span>
          </div>
          {renderedJob.filename && (
            <div className="mac-info-row mac-info-row-col">
              <span className="mac-info-key">Saved Path</span>
              <span className="mac-info-val mono">{renderedJob.filename}</span>
            </div>
          )}
          {renderedJob.error && (
            <div className="mac-info-row mac-info-row-col">
              <span className="mac-info-key">Error</span>
              <span className="mac-info-val" style={{ color: "#ff453a" }}>
                {renderedJob.error}
              </span>
            </div>
          )}
        </div>

        <div className="mac-info-footer" style={{ flexWrap: "wrap" }}>
          {renderedJob.status === "completed" && onShareQr && (
            <button
              type="button"
              className="apple-btn apple-btn-secondary"
              onClick={() => onShareQr(renderedJob)}
            >
              <i className="f7-icons">qrcode</i>
              <span>Send to Phone</span>
            </button>
          )}
          {renderedJob.status === "completed" &&
            ffmpegAvailable &&
            onConvert &&
            renderedJob.preset !== "image" && (
              <>
                {renderedJob.preset !== "audio" && (
                  <button
                    type="button"
                    className="apple-btn apple-btn-secondary"
                    onClick={() => {
                      onConvert(renderedJob.id, "mp3");
                      onClose();
                    }}
                  >
                    <i className="f7-icons">music_note</i>
                    <span>Extract MP3</span>
                  </button>
                )}
                <button
                  type="button"
                  className="apple-btn apple-btn-secondary"
                  onClick={() => {
                    onConvert(renderedJob.id, "compress_mp4");
                    onClose();
                  }}
                >
                  <i className="f7-icons">arrow_down_right_and_arrow_up_left</i>
                  <span>Compress</span>
                </button>
              </>
            )}
          {renderedJob.status === "completed" && onReveal && (
            <button
              type="button"
              className="apple-btn apple-btn-secondary"
              onClick={() => onReveal(renderedJob.id)}
            >
              <i className="f7-icons">folder</i>
              <span>Reveal</span>
            </button>
          )}
          <button
            type="button"
            className="apple-btn apple-btn-secondary"
            onClick={() => onCopyUrl(renderedJob.url, renderedJob.id)}
          >
            <i className="f7-icons">{copied ? "checkmark" : "link"}</i>
            <span>{copied ? "Copied" : "Copy Link"}</span>
          </button>
          <button
            type="button"
            className="apple-btn apple-btn-primary"
            onClick={onClose}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
