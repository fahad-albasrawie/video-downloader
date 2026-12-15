import { useEffect, useRef, useState } from "react";
import type { DownloadJob } from "../types";

interface AppleMiniPlayerProps {
  job: DownloadJob | null;
  onExpand: (job: DownloadJob) => void;
  onClose: () => void;
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function AppleMiniPlayer({
  job,
  onExpand,
  onClose,
}: AppleMiniPlayerProps) {
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    const el = mediaRef.current;
    if (el && job) {
      el.load();
      el.play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    }
  }, [job]);

  if (!job) return null;

  const isAudio = job.preset === "audio";
  const src = `/api/v1/downloads/${job.id}/file?inline=1`;

  function togglePlay() {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      el.play()
        .then(() => setPlaying(true))
        .catch(() => {});
    } else {
      el.pause();
      setPlaying(false);
    }
  }

  function handleSeek(e: React.ChangeEvent<HTMLInputElement>) {
    const el = mediaRef.current;
    const next = Number(e.target.value);
    if (el && Number.isFinite(next)) {
      el.currentTime = next;
      setCurrentTime(next);
    }
  }

  return (
    <div className="mac-mini-player" role="region" aria-label="Mini media player">
      {isAudio ? (
        <>
          <audio
            ref={(el) => {
              mediaRef.current = el;
            }}
            src={src}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
            onEnded={() => setPlaying(false)}
          />
          <span className="mac-mini-thumb audio">
            <i className="f7-icons">music_note</i>
          </span>
        </>
      ) : (
        <video
          ref={(el) => {
            mediaRef.current = el;
          }}
          className="mac-mini-thumb"
          src={src}
          playsInline
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
          onEnded={() => setPlaying(false)}
          onClick={togglePlay}
        />
      )}

      <div className="mac-mini-info">
        <div className="mac-mini-title" title={job.title || job.url}>
          {job.title || job.url}
        </div>
        <div className="mac-mini-scrubber">
          <span className="mac-mini-time">{fmtTime(currentTime)}</span>
          <input
            type="range"
            min={0}
            max={duration || 100}
            step={0.5}
            value={Math.min(currentTime, duration || 100)}
            onChange={handleSeek}
            aria-label="Seek media"
            className="mac-mini-range"
          />
          <span className="mac-mini-time">{fmtTime(duration)}</span>
        </div>
      </div>

      <div className="mac-mini-controls">
        <button
          type="button"
          className="mac-row-action-btn primary"
          aria-label={playing ? "Pause" : "Play"}
          onClick={togglePlay}
        >
          <i className="f7-icons">{playing ? "pause_fill" : "play_fill"}</i>
        </button>
        <button
          type="button"
          className="mac-row-action-btn primary"
          title="Expand Quick Look"
          aria-label="Expand Quick Look"
          onClick={() => onExpand(job)}
        >
          <i className="f7-icons">arrow_up_left_and_arrow_down_right</i>
        </button>
        <button
          type="button"
          className="mac-row-action-btn danger"
          title="Close Player"
          aria-label="Close Player"
          onClick={() => {
            mediaRef.current?.pause();
            onClose();
          }}
        >
          <i className="f7-icons">xmark</i>
        </button>
      </div>
    </div>
  );
}
