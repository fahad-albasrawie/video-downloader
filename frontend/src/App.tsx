import React, { FormEvent, useEffect, useRef, useState } from "react";
import AppleConfirmDialog from "./components/AppleConfirmDialog";
import AppleFormatPicker from "./components/AppleFormatPicker";
import AppleJobInfoDialog from "./components/AppleJobInfoDialog";
import AppleMiniPlayer from "./components/AppleMiniPlayer";
import AppleQrDialog from "./components/AppleQrDialog";
import AppleQuickLookDialog from "./components/AppleQuickLookDialog";
import AppleShortcutsDialog from "./components/AppleShortcutsDialog";
import AppleSubtitlePicker from "./components/AppleSubtitlePicker";
import { APP_STRINGS, type AppLang } from "./i18n";
import type {
  AudioFormat,
  DownloadJob,
  DownloadPreset,
  FilenameTemplate,
  FolderOrganization,
  NetworkSettings,
  QualityPreset,
  Subscription,
  SystemStatus,
  VideoMetadata,
} from "./types";

type ActiveTab = "downloader" | "downloads" | "subscriptions" | "system";

function detectUrlPlatform(rawUrl: string): string | null {
  const lower = rawUrl.toLowerCase();
  if (!lower.trim()) return null;
  if (lower.includes("youtube.com") || lower.includes("youtu.be")) return "YouTube";
  if (lower.includes("instagram.com")) return "Instagram";
  if (lower.includes("facebook.com") || lower.includes("fb.com") || lower.includes("fb.watch")) {
    return "Facebook";
  }
  if (/\.(jpg|jpeg|png|webp|gif|avif)(\?|$)/i.test(lower)) return "Image";
  return null;
}

function getTransferIcon(preset: QualityPreset): string {
  if (preset === "image" || preset === "gif") return "photo_fill";
  if (preset === "audio") return "music_note";
  return "film_fill";
}

function formatDuration(seconds: number | null): string {
  if (!seconds) return "Unknown";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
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

export default function App() {
  const [darkMode, setDarkMode] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>("downloader");
  const [url, setUrl] = useState("");
  const [inspecting, setInspecting] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<VideoMetadata | null>(null);
  const [previewClosing, setPreviewClosing] = useState(false);
  const [preset, setPreset] = useState<QualityPreset>("best");
  const [formatId, setFormatId] = useState<string>("");
  const [audioFormat, setAudioFormat] = useState<AudioFormat>("mp3");
  const [audioBitrate, setAudioBitrate] = useState<string>("192");
  const [subtitleLang, setSubtitleLang] = useState<string>("");
  const [embedSubtitles, setEmbedSubtitles] = useState<boolean>(true);
  const [embedMetadata, setEmbedMetadata] = useState<boolean>(true);
  const [clipStart, setClipStart] = useState<string>("");
  const [clipEnd, setClipEnd] = useState<string>("");
  const [sponsorblock, setSponsorblock] = useState<boolean>(false);
  const [scheduledTime, setScheduledTime] = useState<string>("");
  const [qrModal, setQrModal] = useState<{ title: string; subtitle?: string; url: string } | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [lang, setLang] = useState<AppLang>(() => {
    const saved = localStorage.getItem("vd_lang");
    return saved === "ar" ? "ar" : "en";
  });
  const t = APP_STRINGS[lang];
  const [lanIp, setLanIp] = useState<string | null>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const multiTextareaRef = useRef<HTMLTextAreaElement>(null);
  const importBackupInputRef = useRef<HTMLInputElement>(null);
  const [networkSettings, setNetworkSettings] = useState<NetworkSettings>({
    proxy_url: "",
    cookies_browser: "",
    rate_limit_mbps: 0,
    folder_organization: "flat",
    filename_template: "title",
    max_concurrent: 2,
    auto_retry: true,
    auto_check_hours: 0,
    auto_cleanup_minutes: 0,
  });
  const [clipboardAutoDetect, setClipboardAutoDetect] = useState<boolean>(() => {
    return localStorage.getItem("vd_clipboard_detect") === "true";
  });
  const [detectedClipboardUrl, setDetectedClipboardUrl] = useState<string | null>(null);
  const [cookiesFileLoaded, setCookiesFileLoaded] = useState(false);
  const [notifyOnComplete, setNotifyOnComplete] = useState<boolean>(() => {
    return localStorage.getItem("vd_notify_complete") === "true";
  });
  const notifyRef = useRef(notifyOnComplete);
  const triggeredNotifyRef = useRef<Set<string>>(new Set());
  const cookiesFileInputRef = useRef<HTMLInputElement>(null);
  const [networkFeedback, setNetworkFeedback] = useState<string | null>(null);
  const [presets, setPresets] = useState<DownloadPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [savePresetOpen, setSavePresetOpen] = useState(false);
  const [newPresetName, setNewPresetName] = useState("");
  const [urlMode, setUrlMode] = useState<"single" | "multi">("single");
  const [multiUrlsText, setMultiUrlsText] = useState("");
  const [multiFeedback, setMultiFeedback] = useState<string | null>(null);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [subName, setSubName] = useState("");
  const [subUrl, setSubUrl] = useState("");
  const [subPreset, setSubPreset] = useState<QualityPreset>("1080p");
  const [subCheckLatest, setSubCheckLatest] = useState<number>(10);
  const [checkingSubId, setCheckingSubId] = useState<string | null>(null);
  const [subFeedback, setSubFeedback] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    id: number;
    message: string;
    tone: "success" | "warning" | "error" | "info";
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  function showToast(
    message: string,
    tone: "success" | "warning" | "error" | "info" = "info"
  ) {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), message, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3600);
  }
  const [selectedPlaylistUrls, setSelectedPlaylistUrls] = useState<string[]>([]);
  const [rangeInput, setRangeInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [jobs, setJobs] = useState<DownloadJob[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmCancelJob, setConfirmCancelJob] = useState<DownloadJob | null>(null);
  const [infoJob, setInfoJob] = useState<DownloadJob | null>(null);
  const [quickLookJob, setQuickLookJob] = useState<DownloadJob | null>(null);
  const [miniPlayerJob, setMiniPlayerJob] = useState<DownloadJob | null>(null);
  const [updatingEngine, setUpdatingEngine] = useState(false);
  const [engineFeedback, setEngineFeedback] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "completed" | "failed">("all");
  const [selectedJobIds, setSelectedJobIds] = useState<string[]>([]);
  const [mobileSelectionMode, setMobileSelectionMode] = useState(false);
  const longPressTimerRef = useRef<number | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    cancelLabel?: string;
    destructive?: boolean;
    extraCheckboxLabel?: string;
    onConfirm: (extraChecked?: boolean) => void;
  } | null>(null);
  const [deleteDiskFile, setDeleteDiskFile] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const dragCounterRef = useRef(0);
  const [installPromptEvent, setInstallPromptEvent] = useState<
    (Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }) | null
  >(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  });
  const [system, setSystem] = useState<SystemStatus | null>(null);
  const [customDir, setCustomDir] = useState("");
  const [savingDir, setSavingDir] = useState(false);
  const [dirFeedback, setDirFeedback] = useState<string | null>(null);
  const [autoSaveDevice, setAutoSaveDevice] = useState<boolean>(() => {
    const saved = localStorage.getItem("vd_auto_save_device");
    if (saved !== null) return saved === "true";
    return typeof window !== "undefined" && window.innerWidth < 768;
  });
  const autoSaveRef = useRef(autoSaveDevice);
  const triggeredAutoSaveRef = useRef<Set<string>>(new Set());
  const streamsRef = useRef<Record<string, EventSource>>({});

  useEffect(() => {
    notifyRef.current = notifyOnComplete;
    localStorage.setItem("vd_notify_complete", String(notifyOnComplete));
  }, [notifyOnComplete]);

  useEffect(() => {
    autoSaveRef.current = autoSaveDevice;
    localStorage.setItem("vd_auto_save_device", String(autoSaveDevice));
  }, [autoSaveDevice]);

  useEffect(() => {
    localStorage.setItem("vd_clipboard_detect", String(clipboardAutoDetect));
    if (!clipboardAutoDetect) {
      setDetectedClipboardUrl(null);
      return;
    }
    async function checkClipboard() {
      try {
        const text = (await navigator.clipboard.readText()).trim();
        if (
          text.startsWith("http://") ||
          text.startsWith("https://")
        ) {
          if (text !== url.trim()) {
            setDetectedClipboardUrl(text);
          }
        }
      } catch {
        // Ignore clipboard permission errors on focus
      }
    }
    window.addEventListener("focus", checkClipboard);
    return () => window.removeEventListener("focus", checkClipboard);
  }, [clipboardAutoDetect, url]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    document.documentElement.style.colorScheme = darkMode ? "dark" : "light";
  }, [darkMode]);

  useEffect(() => {
    fetch("/api/v1/system/status")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: SystemStatus | null) => {
        if (data) {
          setSystem(data);
          setCustomDir(data.download_dir);
          if (data.server_mode && localStorage.getItem("vd_auto_save_device") === null) {
            setAutoSaveDevice(true);
          }
        }
      })
      .catch(() => {});

    fetch("/api/v1/system/network")
      .then((res) => (res.ok ? res.json() : null))
      .then((net: NetworkSettings | null) => {
        if (net) setNetworkSettings(net);
      })
      .catch(() => {});

    fetch("/api/v1/system/cookies-file")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { loaded: boolean } | null) => {
        if (data) setCookiesFileLoaded(data.loaded);
      })
      .catch(() => {});

    fetch("/api/v1/presets")
      .then((res) => (res.ok ? res.json() : []))
      .then((list: DownloadPreset[]) => setPresets(list))
      .catch(() => {});

    fetch("/api/v1/subscriptions")
      .then((res) => (res.ok ? res.json() : []))
      .then((list: Subscription[]) => setSubscriptions(list))
      .catch(() => {});

    fetch("/api/v1/downloads")
      .then((res) => (res.ok ? res.json() : []))
      .then((data: DownloadJob[]) => {
        setJobs(data);
        data.forEach((job) => {
          if (
            job.status !== "completed" &&
            job.status !== "failed" &&
            job.status !== "cancelled"
          ) {
            subscribeToJob(job.id);
          }
        });
      })
      .catch(() => {});

    return () => {
      Object.values(streamsRef.current).forEach((es) => es.close());
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sharedUrl = (params.get("url") || "").trim();
    if (sharedUrl.startsWith("http://") || sharedUrl.startsWith("https://")) {
      setActiveTab("downloader");
      setUrl(sharedUrl);
      handleInspect(undefined, sharedUrl);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(
        e as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
      );
    };
    const onAppInstalled = () => {
      setInstallPromptEvent(null);
      setIsStandalone(true);
      showToast("Video Downloader installed as an app!", "success");
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === "1") {
        e.preventDefault();
        setActiveTab("downloader");
      } else if (key === "2") {
        e.preventDefault();
        setActiveTab("downloads");
      } else if (key === "3") {
        e.preventDefault();
        setActiveTab("subscriptions");
      } else if (key === "4") {
        e.preventDefault();
        setActiveTab("system");
      } else if (key === "k") {
        e.preventDefault();
        setActiveTab("downloader");
        setUrlMode("single");
        setTimeout(() => urlInputRef.current?.focus(), 40);
      } else if (e.key === "/" || e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    localStorage.setItem("vd_lang", lang);
  }, [lang]);

  async function resolveLanBaseUrl(): Promise<string> {
    let ip = lanIp;
    if (!ip) {
      try {
        const res = await fetch("/api/v1/system/lan-url");
        if (res.ok) {
          const data = (await res.json()) as { ip: string };
          ip = data.ip;
          setLanIp(ip);
        }
      } catch {
        // fallback to current host
      }
    }
    const { protocol, hostname, port } = window.location;
    const host =
      (hostname === "localhost" || hostname === "127.0.0.1") && ip && ip !== "127.0.0.1"
        ? ip
        : hostname;
    return `${protocol}//${host}${port ? `:${port}` : ""}`;
  }

  async function handleOpenQrForJob(job: DownloadJob) {
    const fallbackUrl = `${window.location.origin}/api/v1/downloads/${job.id}/file`;
    setQrModal({
      title: "Send to Phone",
      subtitle: `Scan with your iPhone camera on the same Wi-Fi to download “${job.title || "media"}”.`,
      url: fallbackUrl,
    });
    const base = await resolveLanBaseUrl();
    setQrModal((curr) =>
      curr ? { ...curr, url: `${base}/api/v1/downloads/${job.id}/file` } : curr
    );
  }

  async function handleOpenAppQr() {
    setQrModal({
      title: "Open on Phone",
      subtitle: "Scan with your iPhone camera on the same Wi-Fi to open Video Downloader.",
      url: window.location.origin,
    });
    const base = await resolveLanBaseUrl();
    setQrModal((curr) => (curr ? { ...curr, url: base } : curr));
  }

  async function handleConvertJob(jobId: string, mode: "mp3" | "compress_mp4") {
    try {
      const res = await fetch(`/api/v1/downloads/${jobId}/convert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Conversion failed");
      const converted = data as DownloadJob;
      setJobs((prev) => [converted, ...prev]);
      subscribeToJob(converted.id);
      showToast(
        mode === "mp3" ? "Extracting MP3 in background…" : "Compressing MP4 in background…",
        "info"
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not convert media.", "error");
    }
  }

  async function handleImportBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await fetch("/api/v1/system/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Import failed");
      const [pRes, sRes, dRes] = await Promise.all([
        fetch("/api/v1/presets"),
        fetch("/api/v1/subscriptions"),
        fetch("/api/v1/downloads"),
      ]);
      if (pRes.ok) setPresets(await pRes.json());
      if (sRes.ok) setSubscriptions(await sRes.json());
      if (dRes.ok) setJobs(await dRes.json());
      showToast(
        `Restored ${data.imported_presets} preset(s), ${data.imported_subscriptions} subscription(s), and ${data.imported_downloads} item(s).`,
        "success"
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Invalid backup JSON file.", "error");
    }
  }

  async function handleInstallApp() {
    if (installPromptEvent) {
      try {
        await installPromptEvent.prompt();
        const choice = await installPromptEvent.userChoice;
        setInstallPromptEvent(null);
        if (choice.outcome === "accepted") {
          return;
        }
      } catch {
        setInstallPromptEvent(null);
      }
    }
    const isIos = /iPad|iPhone|iPod/i.test(navigator.userAgent);
    setConfirmAction({
      title: "Install Video Downloader",
      message: isIos
        ? "In Safari, tap the Share button (square with upward arrow) at the bottom of your screen, then choose “Add to Home Screen”."
        : "In Chrome or Edge, click the Install icon in the right side of the address bar (or open Menu ⋮ → Cast, save, and share → Install Video Downloader). On macOS Safari, click File → Add to Dock.",
      confirmLabel: "Got It",
      cancelLabel: "Close",
      destructive: false,
      onConfirm: () => {},
    });
  }

  function refreshSystemStatus() {
    fetch("/api/v1/system/status")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: SystemStatus | null) => {
        if (data) {
          setSystem(data);
          setCustomDir(data.download_dir);
          if (data.server_mode && localStorage.getItem("vd_auto_save_device") === null) {
            setAutoSaveDevice(true);
          }
        }
      })
      .catch(() => {});
  }

  function subscribeToJob(jobId: string) {
    if (streamsRef.current[jobId]) return;
    const es = new EventSource(`/api/v1/downloads/${jobId}/events`);
    streamsRef.current[jobId] = es;

    es.onmessage = (event) => {
      const updated: DownloadJob = JSON.parse(event.data);
      setJobs((prev) => {
        const exists = prev.some((j) => j.id === updated.id);
        if (!exists) return [updated, ...prev];
        return prev.map((j) => (j.id === updated.id ? updated : j));
      });
      if (updated.status === "completed" && autoSaveRef.current && !triggeredAutoSaveRef.current.has(updated.id)) {
        triggeredAutoSaveRef.current.add(updated.id);
        const link = document.createElement("a");
        link.href = `/api/v1/downloads/${updated.id}/file`;
        link.download = "";
        document.body.appendChild(link);
        link.click();
        link.remove();
      }
      if (
        updated.status === "completed" &&
        notifyRef.current &&
        !triggeredNotifyRef.current.has(updated.id) &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        triggeredNotifyRef.current.add(updated.id);
        new Notification("Download Complete", {
          body: updated.title || updated.url,
        });
      }
      if (
        updated.status === "completed" ||
        updated.status === "failed" ||
        updated.status === "cancelled"
      ) {
        es.close();
        delete streamsRef.current[jobId];
      }
    };

    es.onerror = () => {
      es.close();
      delete streamsRef.current[jobId];
    };
  }

  function dismissPreviewSmoothly() {
    if (!metadata || previewClosing) return;
    setPreviewClosing(true);
    setTimeout(() => {
      setMetadata(null);
      setPreviewClosing(false);
    }, 230);
  }

  async function handleInspect(e?: FormEvent, overrideUrl?: string) {
    e?.preventDefault();
    const trimmed = (overrideUrl || url).trim();
    if (!trimmed) {
      showToast("Please paste or enter a video or image URL first.", "warning");
      return;
    }
    if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
      showToast("Please enter a valid link starting with http:// or https://.", "warning");
      return;
    }
    if (overrideUrl) setUrl(trimmed);
    setDetectedClipboardUrl(null);
    setError(null);
    setInspecting(true);
    setMetadata(null);
    setPreviewClosing(false);
    setFormatId("");
    setSubtitleLang("");
    setClipStart("");
    setClipEnd("");

    try {
      const res = await fetch("/api/v1/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || `Failed to inspect URL (HTTP ${res.status})`);
      }
      const meta = data as VideoMetadata;
      setMetadata(meta);
      if (meta.media_type === "playlist" && meta.playlist_items) {
        setSelectedPlaylistUrls(meta.playlist_items.map((item) => item.url));
      } else {
        setSelectedPlaylistUrls([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to inspect URL");
    } finally {
      setInspecting(false);
    }
  }

  async function handleDownload(
    targetUrl?: string,
    overridePreset?: QualityPreset,
    force = false
  ) {
    const finalUrl = (targetUrl || metadata?.url || url).trim();
    if (!finalUrl) {
      showToast("Please paste or enter a video or image URL first.", "warning");
      return;
    }
    if (!finalUrl.startsWith("http://") && !finalUrl.startsWith("https://")) {
      showToast("Please enter a valid link starting with http:// or https://.", "warning");
      return;
    }
    setError(null);
    setStarting(true);

    const activePreset = overridePreset || preset;
    const scheduledEpoch = scheduledTime ? new Date(scheduledTime).getTime() / 1000 : null;

    try {
      const res = await fetch("/api/v1/downloads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: finalUrl,
          preset: activePreset,
          format_id: activePreset === "image" ? null : formatId || null,
          audio_format: audioFormat,
          audio_bitrate: audioBitrate,
          subtitle_lang: activePreset === "audio" || activePreset === "image" ? null : subtitleLang || null,
          embed_subtitles: embedSubtitles,
          embed_metadata: embedMetadata,
          clip_start: clipStart.trim() || null,
          clip_end: clipEnd.trim() || null,
          sponsorblock: activePreset === "audio" || activePreset === "image" ? false : sponsorblock,
          scheduled_for: scheduledEpoch && scheduledEpoch > Date.now() / 1000 ? scheduledEpoch : null,
          force,
        }),
      });
      const payload = await res.json();
      if (res.status === 409 && !force) {
        setConfirmAction({
          title: "Already Downloaded",
          message: `${payload.detail || "This media is already in your downloads."} Would you like to download a fresh copy anyway?`,
          confirmLabel: "Download Again",
          cancelLabel: "Cancel",
          destructive: false,
          onConfirm: () => handleDownload(finalUrl, activePreset, true),
        });
        return;
      }
      if (!res.ok) {
        throw new Error(payload.detail || "Failed to start download");
      }
      const job = payload as DownloadJob;
      setJobs((prev) => [job, ...prev]);
      subscribeToJob(job.id);
      setScheduledTime("");
      if (!(metadata?.media_type === "video" && overridePreset === "image")) {
        dismissPreviewSmoothly();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start download");
    } finally {
      setStarting(false);
    }
  }

  async function handleBatchDownload() {
    if (selectedPlaylistUrls.length === 0) return;
    setError(null);
    setStarting(true);
    try {
      const res = await fetch("/api/v1/downloads/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          urls: selectedPlaylistUrls,
          preset,
          audio_format: audioFormat,
          audio_bitrate: audioBitrate,
          subtitle_lang: preset === "audio" ? null : subtitleLang || null,
          embed_subtitles: embedSubtitles,
          embed_metadata: embedMetadata,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Batch download failed");
      const queued = (data.queued || []) as DownloadJob[];
      if (queued.length > 0) {
        setJobs((prev) => [...queued.reverse(), ...prev]);
        queued.forEach((j) => subscribeToJob(j.id));
        dismissPreviewSmoothly();
      }
      if (data.skipped_duplicates > 0) {
        setError(
          `Queued ${queued.length} item(s); skipped ${data.skipped_duplicates} duplicate(s).`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Batch download failed");
    } finally {
      setStarting(false);
    }
  }

  function applyPlaylistRange(raw: string) {
    setRangeInput(raw);
    if (!metadata?.playlist_items) return;
    const trimmed = raw.trim();
    if (!trimmed) {
      setSelectedPlaylistUrls(metadata.playlist_items.map((i) => i.url));
      return;
    }
    const indices = new Set<number>();
    for (const part of trimmed.split(",")) {
      const token = part.trim();
      if (!token) continue;
      if (token.includes("-")) {
        const [aStr, bStr] = token.split("-", 2);
        const a = parseInt(aStr, 10);
        const b = parseInt(bStr, 10);
        if (!Number.isNaN(a) && !Number.isNaN(b)) {
          for (let n = Math.min(a, b); n <= Math.max(a, b); n++) {
            indices.add(n);
          }
        }
      } else {
        const n = parseInt(token, 10);
        if (!Number.isNaN(n)) indices.add(n);
      }
    }
    setSelectedPlaylistUrls(
      metadata.playlist_items.filter((i) => indices.has(i.index)).map((i) => i.url)
    );
  }

  async function handlePaste() {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        showToast("Clipboard is empty.", "warning");
        return;
      }
      setUrl(text);
      if (text.startsWith("http://") || text.startsWith("https://")) {
        handleInspect(undefined, text);
      } else {
        showToast("Clipboard text does not look like an http(s) link.", "warning");
      }
    } catch {
      urlInputRef.current?.focus();
      showToast("Browser blocked clipboard read — press Ctrl+V / ⌘V in the URL box.", "info");
    }
  }

  async function handleCancelJob(jobId: string) {
    try {
      const res = await fetch(`/api/v1/downloads/${jobId}/cancel`, { method: "POST" });
      if (res.ok) {
        const updated: DownloadJob = await res.json();
        setJobs((prev) => prev.map((j) => (j.id === jobId ? updated : j)));
      }
    } catch {
      setError("Could not cancel download.");
    }
  }

  async function handlePrioritizeJob(jobId: string) {
    try {
      const res = await fetch(`/api/v1/downloads/${jobId}/prioritize`, { method: "POST" });
      if (res.ok) {
        const updated: DownloadJob = await res.json();
        setJobs((prev) => [updated, ...prev.filter((j) => j.id !== jobId)]);
        showToast(lang === "ar" ? "تم تقديم التنزيل للأولوية." : "Moved to front of queue.", "info");
      }
    } catch {
      showToast("Could not prioritize download.", "error");
    }
  }

  async function handleRetryJob(jobId: string) {
    try {
      const res = await fetch(`/api/v1/downloads/${jobId}/retry`, { method: "POST" });
      if (res.ok) {
        const updated: DownloadJob = await res.json();
        setJobs((prev) => prev.map((j) => (j.id === jobId ? updated : j)));
        subscribeToJob(updated.id);
      }
    } catch {
      setError("Could not retry download.");
    }
  }

  async function handleRevealFile(jobId: string) {
    try {
      const res = await fetch(`/api/v1/downloads/${jobId}/reveal`, { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.detail || "Could not open file folder.");
      }
    } catch {
      setError("Could not open file folder.");
    }
  }

  async function handleDeleteJob(jobId: string, deleteFile = false) {
    try {
      const res = await fetch(`/api/v1/downloads/${jobId}?delete_file=${deleteFile}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setJobs((prev) => prev.filter((j) => j.id !== jobId));
        setSelectedJobIds((prev) => prev.filter((id) => id !== jobId));
        if (deleteFile) refreshSystemStatus();
        showToast(
          deleteFile ? "Removed from list and deleted file from disk." : "Removed from list.",
          "info"
        );
      }
    } catch {
      setError("Could not remove item.");
    }
  }

  async function handleClearCompleted() {
    try {
      const res = await fetch("/api/v1/downloads/completed", { method: "DELETE" });
      if (res.ok) {
        setJobs((prev) =>
          prev.filter(
            (j) => j.status === "queued" || j.status === "downloading" || j.status === "processing"
          )
        );
        setSelectedJobIds([]);
      }
    } catch {
      setError("Could not clear completed items.");
    }
  }

  async function handleBulkDeleteSelected(targetIds?: string[], deleteFiles = false) {
    const targets = targetIds ? [...targetIds] : [...selectedJobIds];
    if (targets.length === 0) return;
    try {
      const res = await fetch("/api/v1/downloads/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: targets, delete_files: deleteFiles }),
      });
      if (!res.ok) throw new Error("Bulk delete failed");
      setJobs((prev) => prev.filter((j) => !targets.includes(j.id)));
      setSelectedJobIds((prev) => prev.filter((id) => !targets.includes(id)));
      if (deleteFiles) refreshSystemStatus();
      showToast(
        deleteFiles
          ? `Removed ${targets.length} item(s) and deleted files from disk.`
          : `Removed ${targets.length} item(s).`,
        "info"
      );
    } catch {
      setError("Could not delete selected items.");
    }
  }

  async function handleBulkCancelSelected() {
    const targets = jobs.filter(
      (j) =>
        selectedJobIds.includes(j.id) &&
        (j.status === "queued" || j.status === "downloading" || j.status === "processing")
    );
    for (const job of targets) {
      await handleCancelJob(job.id);
    }
    setSelectedJobIds([]);
  }

  async function handleBulkRetrySelected() {
    const targets = jobs.filter(
      (j) =>
        selectedJobIds.includes(j.id) &&
        (j.status === "failed" || j.status === "cancelled")
    );
    for (const job of targets) {
      await handleRetryJob(job.id);
    }
    setSelectedJobIds([]);
  }

  async function handleCopyJobUrl(jobUrl: string, jobId: string) {
    try {
      await navigator.clipboard.writeText(jobUrl);
      setCopiedId(jobId);
      setTimeout(() => setCopiedId((curr) => (curr === jobId ? null : curr)), 1500);
    } catch {
      setError("Clipboard access denied.");
    }
  }

  async function handleChooseFolder() {
    setDirFeedback(null);
    setSavingDir(true);
    try {
      const res = await fetch("/api/v1/system/choose-folder", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not open folder picker");
      if (data.download_dir) {
        setCustomDir(data.download_dir);
        setSystem((prev) => (prev ? { ...prev, download_dir: data.download_dir } : prev));
        setDirFeedback("Download folder updated.");
      }
    } catch (err) {
      setDirFeedback(err instanceof Error ? err.message : "Could not choose folder.");
    } finally {
      setSavingDir(false);
    }
  }

  async function handleSaveCustomDir(e: FormEvent) {
    e.preventDefault();
    if (!customDir.trim()) {
      showToast("Please enter a valid folder path.", "warning");
      return;
    }
    setDirFeedback(null);
    setSavingDir(true);
    try {
      const res = await fetch("/api/v1/system/download-dir", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ download_dir: customDir.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Invalid folder path");
      setCustomDir(data.download_dir);
      setSystem((prev) => (prev ? { ...prev, download_dir: data.download_dir } : prev));
      setDirFeedback("Download folder updated.");
    } catch (err) {
      setDirFeedback(err instanceof Error ? err.message : "Failed to update folder.");
    } finally {
      setSavingDir(false);
    }
  }

  async function handleSaveNetwork(override?: NetworkSettings) {
    const payload = override || networkSettings;
    setNetworkFeedback(null);
    try {
      const res = await fetch("/api/v1/system/network", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error("Failed to save network settings");
      const saved: NetworkSettings = await res.json();
      setNetworkSettings(saved);
      setNetworkFeedback("Network settings saved.");
    } catch (err) {
      setNetworkFeedback(err instanceof Error ? err.message : "Could not save settings.");
    }
  }

  async function handleSavePreset(e: FormEvent) {
    e.preventDefault();
    const trimmed = newPresetName.trim();
    if (!trimmed) {
      showToast("Please enter a name for your preset.", "warning");
      return;
    }
    try {
      const res = await fetch("/api/v1/presets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmed,
          preset: preset === "image" ? "best" : preset,
          audio_format: audioFormat,
          audio_bitrate: audioBitrate,
          subtitle_lang: subtitleLang || null,
          embed_subtitles: embedSubtitles,
          embed_metadata: embedMetadata,
          sponsorblock,
        }),
      });
      if (!res.ok) throw new Error("Could not save preset");
      const created: DownloadPreset = await res.json();
      setPresets((prev) => [...prev, created]);
      setActivePresetId(created.id);
      setNewPresetName("");
      setSavePresetOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save preset");
    }
  }

  async function handleDeletePreset(presetId: string) {
    try {
      const res = await fetch(`/api/v1/presets/${presetId}`, { method: "DELETE" });
      if (res.ok) {
        setPresets((prev) => prev.filter((p) => p.id !== presetId));
        if (activePresetId === presetId) setActivePresetId(null);
      }
    } catch {
      showToast("Could not delete preset.", "error");
    }
  }

  async function handleUploadCookiesFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const content = await file.text();
      const res = await fetch("/api/v1/system/cookies-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not upload cookies.txt");
      setCookiesFileLoaded(true);
      showToast("cookies.txt loaded successfully.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Upload failed.", "error");
    }
  }

  async function handleClearCookiesFile() {
    try {
      const res = await fetch("/api/v1/system/cookies-file", { method: "DELETE" });
      if (res.ok) {
        setCookiesFileLoaded(false);
        showToast("cookies.txt removed.", "info");
      }
    } catch {
      showToast("Could not remove cookies.txt.", "error");
    }
  }

  async function handleToggleNotifications(enabled: boolean) {
    if (!enabled) {
      setNotifyOnComplete(false);
      return;
    }
    if (typeof Notification === "undefined") {
      showToast("Browser notifications are not supported here.", "warning");
      return;
    }
    if (Notification.permission === "granted") {
      setNotifyOnComplete(true);
      showToast("Completion notifications enabled.", "success");
    } else {
      const perm = await Notification.requestPermission();
      if (perm === "granted") {
        setNotifyOnComplete(true);
        showToast("Completion notifications enabled.", "success");
      } else {
        setNotifyOnComplete(false);
        showToast("Notification permission was denied.", "warning");
      }
    }
  }

  function applySavedPreset(p: DownloadPreset) {
    setActivePresetId(p.id);
    setPreset(p.preset);
    setFormatId("");
    setAudioFormat(p.audio_format);
    setAudioBitrate(p.audio_bitrate);
    setSubtitleLang(p.subtitle_lang || "");
    setEmbedSubtitles(p.embed_subtitles);
    setEmbedMetadata(p.embed_metadata);
    setSponsorblock(p.sponsorblock);
  }

  async function handleUpdateEngine() {
    setEngineFeedback(null);
    setUpdatingEngine(true);
    try {
      const res = await fetch("/api/v1/system/update-engine", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Update failed");
      setSystem((prev) =>
        prev ? { ...prev, yt_dlp_version: data.yt_dlp_version } : prev
      );
      setEngineFeedback(`yt-dlp updated to ${data.yt_dlp_version}`);
    } catch (err) {
      setEngineFeedback(err instanceof Error ? err.message : "Could not update yt-dlp.");
    } finally {
      setUpdatingEngine(false);
    }
  }

  function parseMultiUrls(raw: string): string[] {
    const seen = new Set<string>();
    const valid: string[] = [];
    // Matches URLs separated by newlines, spaces, commas, or pasted back-to-back without any separator
    const matches = raw.match(/https?:\/\/[^\s,"'<>]+?(?=https?:\/\/|[\s,"'<>]|$)/gi) || [];
    for (const m of matches) {
      const cleaned = m.trim();
      if (cleaned && !seen.has(cleaned)) {
        seen.add(cleaned);
        valid.push(cleaned);
      }
    }
    return valid;
  }

  async function handleMultiPaste() {
    setError(null);
    if (!navigator.clipboard?.readText) {
      multiTextareaRef.current?.focus();
      showToast("Press Ctrl+V / ⌘V in the box to paste links.", "info");
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      const extracted = parseMultiUrls(text);
      if (extracted.length === 0) {
        showToast("No valid http(s) links found in clipboard.", "warning");
        return;
      }
      setMultiUrlsText((prev) => {
        const existing = parseMultiUrls(prev);
        const merged = Array.from(new Set([...existing, ...extracted]));
        return merged.join("\n") + "\n";
      });
    } catch {
      multiTextareaRef.current?.focus();
      showToast("Browser blocked clipboard read — press Ctrl+V / ⌘V in the box.", "info");
    }
  }

  function handleMultiTextareaPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = e.clipboardData.getData("text");
    const extracted = parseMultiUrls(pasted);
    if (extracted.length === 0) return;
    e.preventDefault();
    setMultiUrlsText((prev) => {
      const existing = parseMultiUrls(prev);
      const merged = Array.from(new Set([...existing, ...extracted]));
      return merged.join("\n") + "\n";
    });
  }

  async function handleMultiQueue() {
    const urls = parseMultiUrls(multiUrlsText);
    if (urls.length === 0) return;
    setError(null);
    setMultiFeedback(null);
    setStarting(true);
    try {
      const res = await fetch("/api/v1/downloads/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          urls,
          preset,
          audio_format: audioFormat,
          audio_bitrate: audioBitrate,
          embed_metadata: embedMetadata,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to queue links");
      const queued = (data.queued || []) as DownloadJob[];
      if (queued.length > 0) {
        setJobs((prev) => [...queued.reverse(), ...prev]);
        queued.forEach((j) => subscribeToJob(j.id));
      }
      setMultiUrlsText("");
      setMultiFeedback(
        `Queued ${queued.length} download(s)${
          data.skipped_duplicates ? ` (${data.skipped_duplicates} duplicate(s) skipped)` : ""
        }.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to queue links");
    } finally {
      setStarting(false);
    }
  }

  async function handleAddSubscription(e: FormEvent) {
    e.preventDefault();
    if (!subName.trim()) {
      showToast("Please enter a name for this channel or playlist.", "warning");
      return;
    }
    const trimmedUrl = subUrl.trim();
    if (!trimmedUrl || (!trimmedUrl.startsWith("http://") && !trimmedUrl.startsWith("https://"))) {
      showToast("Please enter a valid channel or playlist URL (http:// or https://).", "warning");
      return;
    }
    setSubFeedback(null);
    try {
      const res = await fetch("/api/v1/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: subName.trim(),
          url: subUrl.trim(),
          preset: subPreset,
          audio_format: audioFormat,
          audio_bitrate: audioBitrate,
          check_latest: subCheckLatest,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not add subscription");
      setSubscriptions((prev) => [data as Subscription, ...prev]);
      setSubName("");
      setSubUrl("");
      setSubFeedback("Subscription added.");
      showToast("Subscription added.", "success");
    } catch (err) {
      setSubFeedback(err instanceof Error ? err.message : "Could not add subscription.");
    }
  }

  async function handleCheckSubscription(subId: string) {
    setSubFeedback(null);
    setCheckingSubId(subId);
    try {
      const res = await fetch(`/api/v1/subscriptions/${subId}/check`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Check failed");
      const queued = (data.queued || []) as DownloadJob[];
      if (queued.length > 0) {
        setJobs((prev) => [...queued.reverse(), ...prev]);
        queued.forEach((j) => subscribeToJob(j.id));
      }
      if (data.subscription) {
        setSubscriptions((prev) =>
          prev.map((s) => (s.id === subId ? data.subscription : s))
        );
      }
      setSubFeedback(
        `Checked: queued ${queued.length} new video(s), ${data.skipped_duplicates} already downloaded.`
      );
    } catch (err) {
      setSubFeedback(err instanceof Error ? err.message : "Could not check subscription.");
    } finally {
      setCheckingSubId(null);
    }
  }

  async function handleCheckAllSubscriptions() {
    if (subscriptions.length === 0) return;
    setSubFeedback(null);
    setCheckingSubId("all");
    try {
      const res = await fetch("/api/v1/subscriptions/check-all", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Check failed");
      const queued = (data.queued || []) as DownloadJob[];
      if (queued.length > 0) {
        setJobs((prev) => [...queued.reverse(), ...prev]);
        queued.forEach((j) => subscribeToJob(j.id));
      }
      const listRes = await fetch("/api/v1/subscriptions");
      if (listRes.ok) setSubscriptions(await listRes.json());
      setSubFeedback(
        `Checked ${data.checked} subscription(s): queued ${queued.length} new video(s), ${data.skipped_duplicates} skipped.`
      );
    } catch (err) {
      setSubFeedback(err instanceof Error ? err.message : "Could not check subscriptions.");
    } finally {
      setCheckingSubId(null);
    }
  }

  async function handleDeleteSubscription(subId: string) {
    try {
      const res = await fetch(`/api/v1/subscriptions/${subId}`, { method: "DELETE" });
      if (res.ok) {
        setSubscriptions((prev) => prev.filter((s) => s.id !== subId));
      }
    } catch {
      setSubFeedback("Could not remove subscription.");
    }
  }

  const activeDownloadsCount = jobs.filter(
    (j) => j.status === "queued" || j.status === "downloading" || j.status === "processing"
  ).length;

  const detectedPlatform = detectUrlPlatform(url);

  const pageTitle =
    activeTab === "downloader"
      ? t.appTitle
      : activeTab === "downloads"
      ? t.downloads
      : activeTab === "subscriptions"
      ? t.subscriptions
      : t.engineStatus;

  const renderTransferRow = (job: DownloadJob, selectable = false) => {
    const isActive =
      job.status === "queued" ||
      job.status === "downloading" ||
      job.status === "processing";
    const isSelected = selectedJobIds.includes(job.id);

    const cancelLongPress = () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    };

    return (
      <div
        key={job.id}
        className="mac-transfer-row"
        onPointerDown={(e) => {
          if (!selectable || e.button !== 0) return;
          if ((e.target as HTMLElement).closest("button, a, input")) return;
          cancelLongPress();
          longPressTimerRef.current = window.setTimeout(() => {
            setMobileSelectionMode(true);
            setSelectedJobIds((prev) => (prev.includes(job.id) ? prev : [...prev, job.id]));
            longPressTimerRef.current = null;
          }, 420);
        }}
        onPointerUp={cancelLongPress}
        onPointerCancel={cancelLongPress}
        onPointerLeave={cancelLongPress}
      >
        {selectable && (
          <input
            type="checkbox"
            className="mac-row-checkbox"
            checked={isSelected}
            aria-label={`Select ${job.title || job.url}`}
            onChange={(e) => {
              if (e.target.checked) {
                setSelectedJobIds((prev) => [...prev, job.id]);
              } else {
                setSelectedJobIds((prev) => {
                  const next = prev.filter((id) => id !== job.id);
                  if (next.length === 0) setMobileSelectionMode(false);
                  return next;
                });
              }
            }}
          />
        )}
        <span className={`mac-transfer-icon ${job.status}`}>
          <i className="f7-icons">{getTransferIcon(job.preset)}</i>
        </span>

        <div className="mac-transfer-body">
          <div className="mac-transfer-top">
            <button
              type="button"
              className="mac-title-btn"
              title="Click for full details"
              onClick={() => setInfoJob(job)}
            >
              {job.title || job.url}
            </button>
          </div>

          {job.status === "queued" && (
            <button
              type="button"
              className="mac-row-action-btn primary"
              title={t.prioritize}
              aria-label={t.prioritize}
              onClick={() => handlePrioritizeJob(job.id)}
            >
              <i className="f7-icons">arrow_up_circle</i>
            </button>
          )}

          {isActive && (
            <div className="apple-progress-track">
              <div
                className={`apple-progress-fill ${job.status}`}
                style={{
                  width: `${Math.min(100, Math.max(0, job.progress))}%`,
                }}
              />
            </div>
          )}

          <div className="job-meta">
            <span>
              {job.platform || "Media"} •{" "}
              {job.preset === "audio"
                ? `${job.audio_format.toUpperCase()} ${job.audio_bitrate}k`
                : job.preset}
              {job.speed ? ` • ${job.speed}` : ""}
              {job.eta ? ` • ETA ${job.eta}` : ""}
            </span>
            {isActive && job.downloaded_bytes ? (
              <span>
                {formatSize(job.downloaded_bytes)} / {formatSize(job.total_bytes)}
              </span>
            ) : job.error ? (
              <span style={{ color: "#ff453a" }}>Error — tap … for details</span>
            ) : null}
          </div>
        </div>

        <div className="mac-row-actions">
          <span
            className={`mac-transfer-status ${
              isActive ? "active" : job.status
            }`}
          >
            {job.status === "completed" && (
              <>
                <i className="f7-icons">checkmark_circle_fill</i>
                <span>{t.statusCompleted}</span>
              </>
            )}
            {job.status === "failed" && (
              <>
                <i className="f7-icons">exclamationmark_circle_fill</i>
                <span>{t.statusFailed}</span>
              </>
            )}
            {job.status === "cancelled" && (
              <>
                <i className="f7-icons">slash_circle_fill</i>
                <span>{t.statusCancelled}</span>
              </>
            )}
            {job.status === "queued" && (
            <button
              type="button"
              className="mac-row-action-btn primary"
              title={t.prioritize}
              aria-label={t.prioritize}
              onClick={() => handlePrioritizeJob(job.id)}
            >
              <i className="f7-icons">arrow_up_circle</i>
            </button>
          )}

          {isActive && (
              <span>
                {job.status === "processing"
                  ? t.statusProcessing
                  : `${job.progress.toFixed(0)}%`}
              </span>
            )}
          </span>
          <button
            type="button"
            className="mac-row-action-btn primary"
            title="Details"
            aria-label="Media Details"
            onClick={() => setInfoJob(job)}
          >
            <i className="f7-icons">ellipsis</i>
          </button>

          {job.status === "completed" && (
            <>
              {job.preset !== "image" && job.preset !== "subtitles" && job.preset !== "transcript" && (
                <button
                  type="button"
                  className="mac-row-action-btn primary"
                  title={t.playMini}
                  aria-label={t.playMini}
                  onClick={() => setMiniPlayerJob(job)}
                >
                  <i className="f7-icons">play_fill</i>
                </button>
              )}
              <button
                type="button"
                className="mac-row-action-btn primary"
                title="Quick Look Preview"
                aria-label="Quick Look Preview"
                onClick={() => setQuickLookJob(job)}
              >
                <i className="f7-icons">eye</i>
              </button>
              <a
                href={`/api/v1/downloads/${job.id}/file`}
                download
                className="mac-row-action-btn primary"
                title="Save File to Device"
                aria-label="Save File to Device"
              >
                <i className="f7-icons">arrow_down_to_line</i>
              </a>
              {!system?.server_mode && (
                <button
                  type="button"
                  className="mac-row-action-btn primary"
                  title="Reveal in Folder"
                  aria-label="Reveal in Folder"
                  onClick={() => handleRevealFile(job.id)}
                >
                  <i className="f7-icons">folder</i>
                </button>
              )}
            </>
          )}

          {job.status === "queued" && (
            <button
              type="button"
              className="mac-row-action-btn primary"
              title={t.prioritize}
              aria-label={t.prioritize}
              onClick={() => handlePrioritizeJob(job.id)}
            >
              <i className="f7-icons">arrow_up_circle</i>
            </button>
          )}

          {isActive && (
            <button
              type="button"
              className="mac-row-action-btn danger"
              title="Cancel Download"
              aria-label="Cancel Download"
              onClick={() => setConfirmCancelJob(job)}
            >
              <i className="f7-icons">stop_circle</i>
            </button>
          )}

          {(job.status === "failed" || job.status === "cancelled") && (
            <button
              type="button"
              className="mac-row-action-btn primary"
              title="Retry Download"
              aria-label="Retry Download"
              onClick={() => handleRetryJob(job.id)}
            >
              <i className="f7-icons">arrow_clockwise</i>
            </button>
          )}

          {!isActive && (
            <button
              type="button"
              className="mac-row-action-btn danger"
              title="Remove from List"
              aria-label="Remove from List"
              onClick={() => {
                setDeleteDiskFile(false);
                setConfirmAction({
                  title: "Remove from list?",
                  message: `Remove “${job.title || job.url}” from your download history?`,
                  confirmLabel: "Remove",
                  cancelLabel: "Keep",
                  extraCheckboxLabel:
                    job.status === "completed" && job.filename
                      ? "Also delete file from disk"
                      : undefined,
                  onConfirm: (alsoDelete) => handleDeleteJob(job.id, Boolean(alsoDelete)),
                });
              }}
            >
              <i className="f7-icons">xmark</i>
            </button>
          )}
        </div>
      </div>
    );
  };

  function handleDragEnter(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    dragCounterRef.current += 1;
    if (e.dataTransfer.types.includes("text/uri-list") || e.dataTransfer.types.includes("text/plain")) {
      setDragActive(true);
    }
  }

  function handleDragOver(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }

  function handleDragLeave(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setDragActive(false);
    }
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    dragCounterRef.current = 0;
    setDragActive(false);
    const raw =
      e.dataTransfer.getData("text/uri-list") ||
      e.dataTransfer.getData("text/plain") ||
      "";
    const candidate = raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith("#") && (line.startsWith("http://") || line.startsWith("https://")));
    if (!candidate) {
      showToast("Drop a valid http:// or https:// video link.", "warning");
      return;
    }
    setActiveTab("downloader");
    setUrlMode("single");
    setUrl(candidate);
    handleInspect(undefined, candidate);
  }

  return (
    <div
      dir={lang === "ar" ? "rtl" : "ltr"}
      className={`apple-shell ${darkMode ? "theme-dark" : "theme-light"} ${
        mobileSelectionMode || selectedJobIds.length > 0 ? "mobile-selecting" : ""
      }`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {dragActive && (
        <div className="mac-drop-overlay" aria-hidden="true">
          <div className="mac-drop-card">
            <i className="f7-icons">arrow_down_doc_fill</i>
            <div className="mac-drop-title">Drop Link to Inspect</div>
            <div className="mac-drop-sub">Release to fetch video formats & preview</div>
          </div>
        </div>
      )}
      <div className="apple-window">
        {/* macOS Desktop & Tablet Sidebar (>= 768px) */}
        <aside className="mac-sidebar">
          <div className="mac-traffic-lights" aria-hidden="true">
            <span className="traffic-dot red" />
            <span className="traffic-dot yellow" />
            <span className="traffic-dot green" />
          </div>

          <div className="mac-sidebar-heading">{t.library}</div>
          <button
            type="button"
            className={`mac-nav-item ${activeTab === "downloader" ? "active" : ""}`}
            onClick={() => setActiveTab("downloader")}
          >
            <span className="mac-nav-left">
              <i className="f7-icons">arrow_down_circle_fill</i>
              <span>{t.downloader}</span>
            </span>
          </button>

          <button
            type="button"
            className={`mac-nav-item ${activeTab === "downloads" ? "active" : ""}`}
            onClick={() => setActiveTab("downloads")}
          >
            <span className="mac-nav-left">
              <i className="f7-icons">tray_full_fill</i>
              <span>{t.downloads}</span>
            </span>
            {jobs.length > 0 && (
              <span className="mac-badge">
                {activeDownloadsCount > 0 ? activeDownloadsCount : jobs.length}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`mac-nav-item ${activeTab === "subscriptions" ? "active" : ""}`}
            onClick={() => setActiveTab("subscriptions")}
          >
            <span className="mac-nav-left">
              <i className="f7-icons">bell_fill</i>
              <span>{t.subscriptions}</span>
            </span>
            {subscriptions.length > 0 && (
              <span className="mac-badge">{subscriptions.length}</span>
            )}
          </button>

          <div className="mac-sidebar-heading">{t.system}</div>
          <button
            type="button"
            className={`mac-nav-item ${activeTab === "system" ? "active" : ""}`}
            onClick={() => setActiveTab("system")}
          >
            <span className="mac-nav-left">
              <i className="f7-icons">gear_alt_fill</i>
              <span>{t.engineStatus}</span>
            </span>
          </button>

          <div className="mac-sidebar-footer">YouTube • Instagram • Facebook</div>
        </aside>

        {/* Main Content Pane (macOS Titlebar + Content / iPhone Navbar + Content) */}
        <main className="apple-main">
          <header className="apple-toolbar">
            <div className="apple-toolbar-title">{pageTitle}</div>
            <div className="apple-toolbar-actions">
              {!isStandalone && (
                <button
                  type="button"
                  className="apple-btn apple-btn-secondary"
                  style={{ height: 30, padding: "0 10px", fontSize: 12 }}
                  title="Install as App"
                  onClick={handleInstallApp}
                >
                  <i className="f7-icons" style={{ fontSize: 14 }}>
                    square_arrow_down
                  </i>
                  <span>{installPromptEvent ? t.installApp : t.install}</span>
                </button>
              )}
              <button
                type="button"
                className="apple-icon-btn"
                title={t.shortcutsTitle}
                aria-label={t.shortcutsTitle}
                onClick={() => setShortcutsOpen(true)}
              >
                <i className="f7-icons">question_circle</i>
              </button>
              <button
                type="button"
                className="apple-icon-btn"
                title={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
                aria-label={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
                onClick={() => setDarkMode((d) => !d)}
              >
                <i className="f7-icons">{darkMode ? "sun_max_fill" : "moon_fill"}</i>
              </button>
            </div>
          </header>

          <div className="apple-content-scroll">
            <div key={activeTab} className="apple-view-transition">
              {activeTab === "downloader" && (
              <>
                <div className="apple-section-header-row">
                  <div className="apple-section-title" style={{ margin: 0 }}>
                    {t.downloadFromUrl}
                  </div>
                  <div className="apple-segmented" role="group" aria-label="URL input mode">
                    <button
                      type="button"
                      className={`apple-seg-btn ${urlMode === "single" ? "active" : ""}`}
                      onClick={() => {
                        setUrlMode("single");
                        setMultiFeedback(null);
                      }}
                    >
                      {t.singleLink}
                    </button>
                    <button
                      type="button"
                      className={`apple-seg-btn ${urlMode === "multi" ? "active" : ""}`}
                      onClick={() => {
                        setUrlMode("multi");
                        setError(null);
                      }}
                    >
                      {t.multiLink}
                    </button>
                  </div>
                </div>
                <section className="apple-card">
                  {urlMode === "single" ? (
                    <form className="url-bar-form" onSubmit={handleInspect} noValidate>
                      <div className="mac-url-well">
                        <i className="f7-icons mac-url-leading-icon">link</i>
                        <input
                          ref={urlInputRef}
                          type="url"
                          className="mac-url-input-bare"
                          placeholder={t.urlPlaceholder}
                          value={url}
                          onChange={(e) => setUrl(e.target.value)}
                          onPaste={(e) => {
                            const pasted = e.clipboardData.getData("text").trim();
                            if (pasted.startsWith("http://") || pasted.startsWith("https://")) {
                              e.preventDefault();
                              setUrl(pasted);
                              handleInspect(undefined, pasted);
                            }
                          }}
                          required
                        />
                        {detectedPlatform && (
                          <span className="mac-url-platform-tag">{detectedPlatform}</span>
                        )}
                        {url && (
                          <button
                            type="button"
                            className="mac-url-clear-btn"
                            title="Clear"
                            aria-label="Clear URL"
                            onClick={() => {
                              setUrl("");
                              setMetadata(null);
                              setError(null);
                            }}
                          >
                            <i className="f7-icons">xmark_circle_fill</i>
                          </button>
                        )}
                        <button
                          type="button"
                          className="mac-url-inline-btn"
                          title="Paste from Clipboard"
                          onClick={handlePaste}
                        >
                          <i className="f7-icons">doc_on_clipboard</i>
                          <span>{t.paste}</span>
                        </button>
                      </div>
                      <div className="url-btn-group">
                        <button
                          type="submit"
                          className="apple-btn apple-btn-primary"
                          disabled={inspecting || !url.trim()}
                        >
                          <i className={`f7-icons ${inspecting ? "apple-spin" : ""}`}>
                            {inspecting ? "arrow_2_circlepath" : "search"}
                          </i>
                          <span>{inspecting ? t.inspecting : t.inspect}</span>
                        </button>
                        <button
                          type="button"
                          className="apple-btn apple-btn-secondary mac-quick-dl-btn"
                          title="Download immediately with current preset without previewing"
                          aria-label="Quick Download"
                          disabled={starting || !url.trim()}
                          onClick={() => handleDownload(url)}
                        >
                          <i className="f7-icons">arrow_down_to_line</i>
                          <span className="mac-quick-dl-label">{t.quickDownload}</span>
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div>
                      <textarea
                        ref={multiTextareaRef}
                        className="mac-textarea"
                        placeholder="Paste links here — each pasted link is automatically placed on a new line..."
                        value={multiUrlsText}
                        onChange={(e) => setMultiUrlsText(e.target.value)}
                        onPaste={handleMultiTextareaPaste}
                      />
                      <div className="mac-inspector-rows" style={{ marginTop: 10 }}>
                        <div className="mac-setting-row">
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span className="mac-setting-label">
                              {parseMultiUrls(multiUrlsText).length} link(s)
                            </span>
                            <button
                              type="button"
                              className="apple-btn apple-btn-secondary"
                              style={{ height: 26, fontSize: 12, padding: "0 10px" }}
                              onClick={handleMultiPaste}
                            >
                              <i className="f7-icons">doc_on_clipboard</i>
                              <span>+ Paste</span>
                            </button>
                            {multiUrlsText && (
                              <button
                                type="button"
                                className="mac-link-btn"
                                onClick={() => setMultiUrlsText("")}
                              >
                                Clear
                              </button>
                            )}
                          </div>
                          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                            <div className="apple-segmented" role="group" aria-label="Multi-link quality">
                              {(
                                [
                                  ["best", "Best"],
                                  ["1080p", "1080p"],
                                  ["720p", "720p"],
                                  ["audio", "Audio"],
                                ] as [QualityPreset, string][]
                              ).map(([val, label]) => (
                                <button
                                  key={val}
                                  type="button"
                                  className={`apple-seg-btn ${preset === val ? "active" : ""}`}
                                  onClick={() => setPreset(val)}
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                            <button
                              type="button"
                              className="apple-btn apple-btn-primary"
                              disabled={starting || parseMultiUrls(multiUrlsText).length === 0}
                              onClick={handleMultiQueue}
                            >
                              <i className={`f7-icons ${starting ? "apple-spin" : ""}`}>
                                {starting ? "arrow_2_circlepath" : "arrow_down_circle_fill"}
                              </i>
                              <span>
                                Queue All ({parseMultiUrls(multiUrlsText).length})
                              </span>
                            </button>
                          </div>
                        </div>
                      </div>
                      {multiFeedback && (
                        <div style={{ marginTop: 8, fontSize: 12.5, color: "var(--apple-accent)" }}>
                          {multiFeedback}
                        </div>
                      )}
                    </div>
                  )}
                  {error && <div className="apple-error">{error}</div>}
                  {detectedClipboardUrl && (
                    <div
                      style={{
                        marginTop: 10,
                        padding: "8px 12px",
                        borderRadius: 8,
                        background: "rgba(10, 132, 255, 0.12)",
                        border: "1px solid rgba(10, 132, 255, 0.28)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        flexWrap: "wrap",
                        fontSize: 12.5,
                      }}
                    >
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                        Copied link detected: <strong>{detectedClipboardUrl}</strong>
                      </span>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          className="apple-btn apple-btn-primary"
                          style={{ height: 26, fontSize: 12 }}
                          onClick={(e) => handleInspect(e, detectedClipboardUrl)}
                        >
                          Inspect
                        </button>
                        <button
                          type="button"
                          className="apple-btn apple-btn-secondary"
                          style={{ height: 26, fontSize: 12 }}
                          onClick={() => setDetectedClipboardUrl(null)}
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}
                </section>

                {metadata && (
                  <div className={previewClosing ? "apple-card-exit" : "apple-card-enter"}>
                    <div className="apple-section-header-row">
                      <div className="apple-section-title" style={{ margin: 0 }}>
                        {metadata.media_type === "image"
                          ? "Image Preview"
                          : metadata.media_type === "playlist"
                          ? "Playlist & Batch Download"
                          : "Preview & Quality"}
                      </div>
                      <span className="apple-section-hint">
                        {metadata.media_type === "image"
                          ? "Ready to save original image"
                          : metadata.media_type === "playlist"
                          ? `${metadata.playlist_items.length} items in playlist`
                          : `${metadata.formats.length} formats detected`}
                      </span>
                    </div>
                    <section className="apple-card">
                      <div className="preview-layout">
                        {metadata.thumbnail && (
                          <div className="preview-thumb-wrap">
                            <img
                              className="preview-thumb"
                              src={metadata.thumbnail}
                              alt={metadata.title}
                            />
                            {metadata.media_type !== "image" && metadata.duration && (
                              <span className="preview-duration-pill">
                                {formatDuration(metadata.duration)}
                              </span>
                            )}
                          </div>
                        )}
                        <div className="preview-info">
                          <div className="preview-meta-row">
                            <span className="apple-chip blue">{metadata.platform}</span>
                            {metadata.media_type === "playlist" ? (
                        <>
                          <div className="mac-inspector-rows">
                            <div className="mac-setting-row">
                              <span className="mac-setting-label">Presets</span>
                              <div className="mac-presets-row">
                                {presets.map((p) => (
                                  <div
                                    key={p.id}
                                    className={`mac-preset-pill ${
                                      activePresetId === p.id ? "active" : ""
                                    }`}
                                    onClick={() => applySavedPreset(p)}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" || e.key === " ") applySavedPreset(p);
                                    }}
                                  >
                                    <span>{p.name}</span>
                                    <button
                                      type="button"
                                      className="mac-preset-del"
                                      aria-label={`Delete preset ${p.name}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeletePreset(p.id);
                                      }}
                                    >
                                      <i className="f7-icons">xmark</i>
                                    </button>
                                  </div>
                                ))}
                                <button
                                  type="button"
                                  className="mac-preset-pill"
                                  onClick={() => setSavePresetOpen(true)}
                                >
                                  <i className="f7-icons" style={{ fontSize: 11 }}>plus</i>
                                  <span>Save Preset</span>
                                </button>
                              </div>
                            </div>

                            <div className="mac-setting-row">
                              <span className="mac-setting-label">{t.quality}</span>
                              <div
                                className="apple-segmented"
                                role="group"
                                aria-label="Playlist quality preset"
                              >
                                {(
                                  [
                                    ["best", "Best"],
                                    ["1080p", "1080p"],
                                    ["720p", "720p"],
                                    ["480p", "480p"],
                                    ["audio", "Audio"],
                                    ["gif", "GIF"],
                                  ] as [QualityPreset, string][]
                                ).map(([val, label]) => (
                                  <button
                                    key={val}
                                    type="button"
                                    className={`apple-seg-btn ${preset === val ? "active" : ""}`}
                                    onClick={() => setPreset(val)}
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>

                          <div className="mac-playlist-toolbar">
                            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                              <button
                                type="button"
                                className="apple-btn apple-btn-secondary"
                                onClick={() =>
                                  setSelectedPlaylistUrls(
                                    metadata.playlist_items.map((i) => i.url)
                                  )
                                }
                              >
                                Select All
                              </button>
                              <button
                                type="button"
                                className="apple-btn apple-btn-secondary"
                                onClick={() => setSelectedPlaylistUrls([])}
                              >
                                None
                              </button>
                            </div>
                            <input
                              type="text"
                              className="apple-input"
                              style={{ maxWidth: 180, height: 30, fontSize: 12 }}
                              placeholder="Range e.g. 1-5, 8"
                              value={rangeInput}
                              onChange={(e) => applyPlaylistRange(e.target.value)}
                            />
                          </div>

                          <div className="mac-playlist-scroll">
                            {metadata.playlist_items.map((item) => {
                              const checked = selectedPlaylistUrls.includes(item.url);
                              return (
                                <label key={`${item.index}-${item.url}`} className="mac-playlist-item">
                                  <input
                                    type="checkbox"
                                    className="mac-row-checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setSelectedPlaylistUrls((prev) => [...prev, item.url]);
                                      } else {
                                        setSelectedPlaylistUrls((prev) =>
                                          prev.filter((u) => u !== item.url)
                                        );
                                      }
                                    }}
                                  />
                                  <span className="mac-playlist-index">{item.index}</span>
                                  <span className="mac-playlist-title">{item.title}</span>
                                  {item.duration && (
                                    <span className="mac-playlist-dur">
                                      {formatDuration(item.duration)}
                                    </span>
                                  )}
                                </label>
                              );
                            })}
                          </div>

                          <div className="mac-inspector-footer">
                            <button
                              type="button"
                              className="apple-btn apple-btn-primary"
                              disabled={starting || selectedPlaylistUrls.length === 0}
                              onClick={handleBatchDownload}
                            >
                              <i className={`f7-icons ${starting ? "apple-spin" : ""}`}>
                                {starting ? "arrow_2_circlepath" : "arrow_down_circle_fill"}
                              </i>
                              <span>
                                {starting
                                  ? "Queueing..."
                                  : `Download Selected (${selectedPlaylistUrls.length})`}
                              </span>
                            </button>
                          </div>
                        </>
                      ) : metadata.media_type === "image" ? (
                              <span className="apple-chip green">
                                {metadata.images.length > 1
                                  ? `${metadata.images.length} Images`
                                  : "Image"}
                              </span>
                            ) : (
                              metadata.uploader && <span>{metadata.uploader}</span>
                            )}
                          </div>
                          <div className="preview-title">{metadata.title}</div>
                        </div>
                      </div>

                      {metadata.media_type === "playlist" ? (
                        <>
                          <div className="mac-inspector-rows">
                            <div className="mac-setting-row">
                              <span className="mac-setting-label">Presets</span>
                              <div className="mac-presets-row">
                                {presets.map((p) => (
                                  <div
                                    key={p.id}
                                    className={`mac-preset-pill ${
                                      activePresetId === p.id ? "active" : ""
                                    }`}
                                    onClick={() => applySavedPreset(p)}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" || e.key === " ") applySavedPreset(p);
                                    }}
                                  >
                                    <span>{p.name}</span>
                                    <button
                                      type="button"
                                      className="mac-preset-del"
                                      aria-label={`Delete preset ${p.name}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeletePreset(p.id);
                                      }}
                                    >
                                      <i className="f7-icons">xmark</i>
                                    </button>
                                  </div>
                                ))}
                                <button
                                  type="button"
                                  className="mac-preset-pill"
                                  onClick={() => setSavePresetOpen(true)}
                                >
                                  <i className="f7-icons" style={{ fontSize: 11 }}>plus</i>
                                  <span>Save Preset</span>
                                </button>
                              </div>
                            </div>

                            <div className="mac-setting-row">
                              <span className="mac-setting-label">{t.quality}</span>
                              <div
                                className="apple-segmented"
                                role="group"
                                aria-label="Playlist quality preset"
                              >
                                {(
                                  [
                                    ["best", "Best"],
                                    ["1080p", "1080p"],
                                    ["720p", "720p"],
                                    ["480p", "480p"],
                                    ["audio", "Audio"],
                                    ["gif", "GIF"],
                                  ] as [QualityPreset, string][]
                                ).map(([val, label]) => (
                                  <button
                                    key={val}
                                    type="button"
                                    className={`apple-seg-btn ${preset === val ? "active" : ""}`}
                                    onClick={() => setPreset(val)}
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>

                          <div className="mac-playlist-toolbar">
                            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                              <button
                                type="button"
                                className="apple-btn apple-btn-secondary"
                                onClick={() =>
                                  setSelectedPlaylistUrls(
                                    metadata.playlist_items.map((i) => i.url)
                                  )
                                }
                              >
                                Select All
                              </button>
                              <button
                                type="button"
                                className="apple-btn apple-btn-secondary"
                                onClick={() => setSelectedPlaylistUrls([])}
                              >
                                None
                              </button>
                            </div>
                            <input
                              type="text"
                              className="apple-input"
                              style={{ maxWidth: 180, height: 30, fontSize: 12 }}
                              placeholder="Range e.g. 1-5, 8"
                              value={rangeInput}
                              onChange={(e) => applyPlaylistRange(e.target.value)}
                            />
                          </div>

                          <div className="mac-playlist-scroll">
                            {metadata.playlist_items.map((item) => {
                              const checked = selectedPlaylistUrls.includes(item.url);
                              return (
                                <label key={`${item.index}-${item.url}`} className="mac-playlist-item">
                                  <input
                                    type="checkbox"
                                    className="mac-row-checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setSelectedPlaylistUrls((prev) => [...prev, item.url]);
                                      } else {
                                        setSelectedPlaylistUrls((prev) =>
                                          prev.filter((u) => u !== item.url)
                                        );
                                      }
                                    }}
                                  />
                                  <span className="mac-playlist-index">{item.index}</span>
                                  <span className="mac-playlist-title">{item.title}</span>
                                  {item.duration && (
                                    <span className="mac-playlist-dur">
                                      {formatDuration(item.duration)}
                                    </span>
                                  )}
                                </label>
                              );
                            })}
                          </div>

                          <div className="mac-inspector-footer">
                            <button
                              type="button"
                              className="apple-btn apple-btn-primary"
                              disabled={starting || selectedPlaylistUrls.length === 0}
                              onClick={handleBatchDownload}
                            >
                              <i className={`f7-icons ${starting ? "apple-spin" : ""}`}>
                                {starting ? "arrow_2_circlepath" : "arrow_down_circle_fill"}
                              </i>
                              <span>
                                {starting
                                  ? "Queueing..."
                                  : `Download Selected (${selectedPlaylistUrls.length})`}
                              </span>
                            </button>
                          </div>
                        </>
                      ) : metadata.media_type === "image" ? (
                        <div className="mac-inspector-footer">
                          <button
                            type="button"
                            className="apple-btn apple-btn-primary"
                            disabled={starting}
                            onClick={() => {
                              const targets =
                                metadata.images.length > 0
                                  ? metadata.images
                                  : [metadata.url];
                              targets.forEach((imgUrl) => handleDownload(imgUrl, "image"));
                            }}
                          >
                            <i className={`f7-icons ${starting ? "apple-spin" : ""}`}>
                              {starting ? "arrow_2_circlepath" : "photo_fill"}
                            </i>
                            <span>
                              {starting
                                ? "Starting..."
                                : metadata.images.length > 1
                                ? `Download All (${metadata.images.length} Images)`
                                : "Download Image"}
                            </span>
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="mac-inspector-rows">
                            <div className="mac-setting-row">
                              <span className="mac-setting-label">Presets</span>
                              <div className="mac-presets-row">
                                {presets.map((p) => (
                                  <div
                                    key={p.id}
                                    className={`mac-preset-pill ${
                                      activePresetId === p.id ? "active" : ""
                                    }`}
                                    onClick={() => applySavedPreset(p)}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" || e.key === " ") applySavedPreset(p);
                                    }}
                                  >
                                    <span>{p.name}</span>
                                    <button
                                      type="button"
                                      className="mac-preset-del"
                                      aria-label={`Delete preset ${p.name}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeletePreset(p.id);
                                      }}
                                    >
                                      <i className="f7-icons">xmark</i>
                                    </button>
                                  </div>
                                ))}
                                <button
                                  type="button"
                                  className="mac-preset-pill"
                                  onClick={() => setSavePresetOpen(true)}
                                >
                                  <i className="f7-icons" style={{ fontSize: 11 }}>plus</i>
                                  <span>Save Preset</span>
                                </button>
                              </div>
                            </div>

                            <div className="mac-setting-row">
                              <span className="mac-setting-label">{t.quality}</span>
                              <div
                                className="apple-segmented"
                                role="group"
                                aria-label="Quality preset"
                              >
                                {(
                                  [
                                    ["best", "Best"],
                                    ["1080p", "1080p"],
                                    ["720p", "720p"],
                                    ["480p", "480p"],
                                    ["audio", "Audio"],
                                    ["gif", "GIF"],
                                  ] as [QualityPreset, string][]
                                ).map(([val, label]) => (
                                  <button
                                    key={val}
                                    type="button"
                                    className={`apple-seg-btn ${preset === val ? "active" : ""}`}
                                    onClick={() => {
                                      setPreset(val);
                                      setFormatId("");
                                    }}
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {preset === "audio" ? (
                              <>
                                <div className="mac-setting-row">
                                  <span className="mac-setting-label">Audio</span>
                                  <div className="apple-segmented" role="group" aria-label="Audio format">
                                    {(["mp3", "m4a", "flac", "opus", "wav"] as AudioFormat[]).map(
                                      (fmt) => (
                                        <button
                                          key={fmt}
                                          type="button"
                                          className={`apple-seg-btn ${
                                            audioFormat === fmt ? "active" : ""
                                          }`}
                                          onClick={() => setAudioFormat(fmt)}
                                        >
                                          {fmt.toUpperCase()}
                                        </button>
                                      )
                                    )}
                                  </div>
                                </div>

                                <div className="mac-setting-row">
                                  <span className="mac-setting-label">Bitrate</span>
                                  <div className="apple-segmented" role="group" aria-label="Audio bitrate">
                                    {(
                                      [
                                        ["320", "320 kbps"],
                                        ["192", "192 kbps"],
                                        ["128", "128 kbps"],
                                      ] as [string, string][]
                                    ).map(([rate, label]) => (
                                      <button
                                        key={rate}
                                        type="button"
                                        className={`apple-seg-btn ${
                                          audioBitrate === rate ? "active" : ""
                                        }`}
                                        onClick={() => setAudioBitrate(rate)}
                                      >
                                        {label}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </>
                            ) : preset === "gif" ? (
                              <div className="mac-setting-row">
                                <span className="mac-setting-label">GIF Export</span>
                                <span style={{ fontSize: 12.5, color: "var(--apple-muted)" }}>
                                  Exports 480p 12fps animated GIF (use Trim Clip below for short loops)
                                </span>
                              </div>
                            ) : (
                              <>
                                <div className="mac-setting-row">
                                  <span className="mac-setting-label">{t.format}</span>
                                  <AppleFormatPicker
                                    formats={metadata.formats}
                                    value={formatId}
                                    onChange={setFormatId}
                                  />
                                </div>

                                {metadata.subtitles && metadata.subtitles.length > 0 && (
                                  <div className="mac-setting-row">
                                    <span className="mac-setting-label">{t.subtitles}</span>
                                    <div style={{ display: "flex", gap: 10, alignItems: "center", flex: 1, flexWrap: "wrap" }}>
                                      <AppleSubtitlePicker
                                        subtitles={metadata.subtitles}
                                        value={subtitleLang}
                                        onChange={setSubtitleLang}
                                      />
                                      {subtitleLang && (
                                        <>
                                          <label
                                            style={{
                                              display: "inline-flex",
                                              alignItems: "center",
                                              gap: 8,
                                              fontSize: 12.5,
                                              color: "var(--apple-text)",
                                              cursor: "pointer",
                                            }}
                                          >
                                            <span className="mac-switch">
                                              <input
                                                type="checkbox"
                                                checked={embedSubtitles}
                                                onChange={(e) => setEmbedSubtitles(e.target.checked)}
                                              />
                                              <span className="mac-switch-slider" />
                                            </span>
                                            <span>{t.embedInVideo}</span>
                                          </label>
                                          <button
                                            type="button"
                                            className="apple-btn apple-btn-secondary"
                                            style={{ height: 26, padding: "0 9px", fontSize: 11.5 }}
                                            disabled={starting}
                                            onClick={() => handleDownload(metadata.url, "subtitles")}
                                          >
                                            {t.saveSrt}
                                          </button>
                                          <button
                                            type="button"
                                            className="apple-btn apple-btn-secondary"
                                            style={{ height: 26, padding: "0 9px", fontSize: 11.5 }}
                                            disabled={starting}
                                            onClick={() => handleDownload(metadata.url, "transcript")}
                                          >
                                            {t.saveTxt}
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </div>
                                )}

                                <div className="mac-setting-row">
                                  <span className="mac-setting-label">{t.trimClip}</span>
                                  <div className="mac-trim-group">
                                    <label className="mac-time-field">
                                      <i className="f7-icons">clock</i>
                                      <input
                                        type="text"
                                        className="mac-time-input"
                                        placeholder="00:00"
                                        aria-label="Start timestamp"
                                        value={clipStart}
                                        onChange={(e) => setClipStart(e.target.value)}
                                      />
                                    </label>
                                    <span style={{ color: "var(--apple-muted)", fontSize: 12 }}>to</span>
                                    <label className="mac-time-field">
                                      <i className="f7-icons">clock</i>
                                      <input
                                        type="text"
                                        className="mac-time-input"
                                        placeholder="01:30"
                                        aria-label="End timestamp"
                                        value={clipEnd}
                                        onChange={(e) => setClipEnd(e.target.value)}
                                      />
                                    </label>
                                  </div>
                                </div>

                                <div className="mac-setting-row">
                                  <span className="mac-setting-label">{t.sponsorblock}</span>
                                  <label
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      gap: 8,
                                      fontSize: 12.5,
                                      color: "var(--apple-muted)",
                                      cursor: "pointer",
                                    }}
                                  >
                                    <span className="mac-switch">
                                      <input
                                        type="checkbox"
                                        checked={sponsorblock}
                                        onChange={(e) => setSponsorblock(e.target.checked)}
                                      />
                                      <span className="mac-switch-slider" />
                                    </span>
                                    <span>{t.sponsorblockDesc}</span>
                                  </label>
                                </div>
                              </>
                            )}

                            <div className="mac-setting-row">
                              <span className="mac-setting-label">{t.metadata}</span>
                              <label
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 8,
                                  fontSize: 12.5,
                                  color: "var(--apple-muted)",
                                  cursor: "pointer",
                                }}
                              >
                                <span className="mac-switch">
                                  <input
                                    type="checkbox"
                                    checked={embedMetadata}
                                    onChange={(e) => setEmbedMetadata(e.target.checked)}
                                  />
                                  <span className="mac-switch-slider" />
                                </span>
                                <span>{t.metadataDesc}</span>
                              </label>
                            </div>

                            <div className="mac-setting-row">
                              <span className="mac-setting-label">{t.schedule}</span>
                              <div className="mac-trim-group">
                                <input
                                  type="datetime-local"
                                  className="apple-input"
                                  style={{ height: 28, fontSize: 12, maxWidth: 210 }}
                                  value={scheduledTime}
                                  onChange={(e) => setScheduledTime(e.target.value)}
                                  aria-label="Schedule download start time"
                                />
                                {scheduledTime && (
                                  <button
                                    type="button"
                                    className="mac-link-btn"
                                    onClick={() => setScheduledTime("")}
                                  >
                                    Now
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="mac-inspector-footer">
                            {metadata.thumbnail && (
                              <button
                                type="button"
                                className="apple-btn apple-btn-secondary"
                                disabled={starting}
                                onClick={() => handleDownload(metadata.thumbnail!, "image")}
                              >
                                <i className="f7-icons">photo</i>
                                <span>{t.saveThumbnail}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              className="apple-btn apple-btn-primary"
                              disabled={starting}
                              onClick={() => handleDownload()}
                            >
                              <i className={`f7-icons ${starting ? "apple-spin" : ""}`}>
                                {starting ? "arrow_2_circlepath" : "arrow_down_circle_fill"}
                              </i>
                              <span>{starting ? t.startingDownload : t.startDownload}</span>
                            </button>
                          </div>
                        </>
                      )}
                    </section>
                  </div>
                )}

                {jobs.length > 0 && (
                  <>
                    <div className="apple-section-header-row">
                      <div className="apple-section-title" style={{ margin: 0 }}>
                        {t.recentActivity}
                      </div>
                      <div className="mac-header-actions">
                        <button
                          type="button"
                          className="mac-link-btn"
                          onClick={() => {
                            const visibleIds = jobs.slice(0, 3).map((j) => j.id);
                            const allSelected =
                              visibleIds.length > 0 &&
                              visibleIds.every((id) => selectedJobIds.includes(id));
                            if (allSelected) {
                              setSelectedJobIds([]);
                              setMobileSelectionMode(false);
                            } else {
                              setMobileSelectionMode(true);
                              setSelectedJobIds(visibleIds);
                            }
                          }}
                        >
                          {jobs.slice(0, 3).every((j) => selectedJobIds.includes(j.id))
                            ? t.deselectAll
                            : t.selectAll}
                        </button>
                        {jobs.some(
                          (j) =>
                            j.status === "completed" ||
                            j.status === "failed" ||
                            j.status === "cancelled"
                        ) && (
                          <button
                            type="button"
                            className="mac-link-btn"
                            onClick={() =>
                              setConfirmAction({
                                title: "Clear finished items?",
                                message:
                                  "Remove all completed, failed, and cancelled items from the list?",
                                confirmLabel: "Clear Finished",
                                cancelLabel: "Keep",
                                onConfirm: handleClearCompleted,
                              })
                            }
                          >
                            {t.clearFinished}
                          </button>
                        )}
                        {jobs.length > 3 && (
                          <button
                            type="button"
                            className="mac-link-btn"
                            onClick={() => setActiveTab("downloads")}
                          >
                            {t.viewAll} ({jobs.length})
                          </button>
                        )}
                      </div>
                    </div>
                    <section className="apple-card">
                      <div className="job-list-stack">
                        {jobs.slice(0, 3).map((job) => renderTransferRow(job, true))}
                      </div>
                    </section>
                  </>
                )}
              </>
            )}

            {activeTab === "downloads" && (() => {
              const filteredJobs = jobs.filter((j) => {
                if (statusFilter === "active") {
                  if (j.status !== "queued" && j.status !== "downloading" && j.status !== "processing") {
                    return false;
                  }
                } else if (statusFilter === "completed" && j.status !== "completed") {
                  return false;
                } else if (statusFilter === "failed" && j.status !== "failed" && j.status !== "cancelled") {
                  return false;
                }
                const q = searchQuery.trim().toLowerCase();
                if (!q) return true;
                return (
                  (j.title || "").toLowerCase().includes(q) ||
                  j.url.toLowerCase().includes(q) ||
                  (j.platform || "").toLowerCase().includes(q) ||
                  j.status.toLowerCase().includes(q)
                );
              });

              return (
              <>
                <div className="apple-section-header-row">
                  <div className="apple-section-title" style={{ margin: 0 }}>
                    {t.allDownloads} ({filteredJobs.length})
                  </div>
                  <div className="mac-header-actions">
                    {filteredJobs.length > 0 && (
                      <button
                        type="button"
                        className="mac-link-btn"
                        onClick={() => {
                          if (selectedJobIds.length === filteredJobs.length) {
                            setSelectedJobIds([]);
                          } else {
                            setSelectedJobIds(filteredJobs.map((j) => j.id));
                          }
                        }}
                      >
                        {selectedJobIds.length === filteredJobs.length
                          ? "Deselect All"
                          : "Select All"}
                      </button>
                    )}
                    {jobs.some(
                      (j) =>
                        j.status === "completed" ||
                        j.status === "failed" ||
                        j.status === "cancelled"
                    ) && (
                      <button
                        type="button"
                        className="mac-link-btn"
                        onClick={() =>
                          setConfirmAction({
                            title: "Clear finished items?",
                            message:
                              "Remove all completed, failed, and cancelled items from your download history?",
                            confirmLabel: "Clear Finished",
                            cancelLabel: "Keep",
                            onConfirm: handleClearCompleted,
                          })
                        }
                      >
                        Clear Finished
                      </button>
                    )}
                  </div>
                </div>
                <section className="apple-card">
                  {jobs.length > 0 && (
                    <>
                      <div className="mac-downloads-toolbar">
                        <div className="mac-url-well" style={{ flex: 1, minWidth: 200 }}>
                          <i className="f7-icons mac-url-leading-icon">search</i>
                          <input
                            type="text"
                            className="mac-url-input-bare"
                            placeholder={t.searchPlaceholder}
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                          />
                          {searchQuery && (
                            <button
                              type="button"
                              className="mac-url-clear-btn"
                              onClick={() => setSearchQuery("")}
                            >
                              <i className="f7-icons">xmark_circle_fill</i>
                            </button>
                          )}
                        </div>

                        <div className="apple-segmented" role="group" aria-label="Filter downloads">
                          {(
                            [
                              ["all", "All"],
                              ["active", "Active"],
                              ["completed", "Done"],
                              ["failed", "Failed"],
                            ] as ["all" | "active" | "completed" | "failed", string][]
                          ).map(([val, label]) => (
                            <button
                              key={val}
                              type="button"
                              className={`apple-seg-btn ${statusFilter === val ? "active" : ""}`}
                              onClick={() => setStatusFilter(val)}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                  {filteredJobs.length === 0 ? (
                    <div style={{ color: "var(--apple-muted)", fontSize: "13px" }}>
                      {jobs.length === 0
                        ? "No downloads yet. Paste a YouTube, Instagram, or Facebook link in the Downloader tab to start."
                        : "No downloads match the current filter."}
                    </div>
                  ) : (
                    <div className="job-list-stack" style={{ paddingBottom: 56 }}>
                      {filteredJobs.map((job) => renderTransferRow(job, true))}
                    </div>
                  )}
                </section>
              </>
              );
            })()}

            {activeTab === "subscriptions" && (
              <>
                <div className="apple-section-header-row">
                  <div className="apple-section-title" style={{ margin: 0 }}>
                    Subscribe to Channel or Playlist
                  </div>
                </div>
                <section className="apple-card">
                  <form onSubmit={handleAddSubscription} noValidate style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div className="mac-folder-controls" style={{ marginTop: 0 }}>
                      <input
                        type="text"
                        className="apple-input"
                        placeholder="Channel or Playlist Name"
                        value={subName}
                        onChange={(e) => setSubName(e.target.value)}
                        required
                      />
                      <input
                        type="url"
                        className="apple-input"
                        placeholder="https://www.youtube.com/@channel or playlist URL"
                        value={subUrl}
                        onChange={(e) => setSubUrl(e.target.value)}
                        required
                      />
                    </div>
                    <div className="mac-setting-row">
                      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        <div className="apple-segmented" role="group" aria-label="Subscription quality">
                          {(
                            [
                              ["best", "Best"],
                              ["1080p", "1080p"],
                              ["720p", "720p"],
                              ["audio", "Audio"],
                            ] as [QualityPreset, string][]
                          ).map(([val, label]) => (
                            <button
                              key={val}
                              type="button"
                              className={`apple-seg-btn ${subPreset === val ? "active" : ""}`}
                              onClick={() => setSubPreset(val)}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--apple-muted)" }}>
                          <span>Latest</span>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            className="apple-input"
                            style={{ width: 62, minWidth: 62, textAlign: "center" }}
                            value={subCheckLatest}
                            onChange={(e) => setSubCheckLatest(Math.max(1, Math.min(50, Number(e.target.value) || 10)))}
                          />
                        </label>
                      </div>
                      <button type="submit" className="apple-btn apple-btn-primary">
                        <i className="f7-icons">bell_fill</i>
                        <span>Subscribe</span>
                      </button>
                    </div>
                  </form>
                  {subFeedback && (
                    <div style={{ marginTop: 8, fontSize: 12.5, color: "var(--apple-accent)" }}>
                      {subFeedback}
                    </div>
                  )}
                </section>

                <div className="apple-section-header-row" style={{ flexWrap: "wrap", gap: 10 }}>
                  <div className="apple-section-title" style={{ margin: 0 }}>
                    {t.followedTitle} ({subscriptions.length})
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <div className="apple-segmented" role="group" aria-label="Auto-check interval">
                      {(
                        [
                          [0, "Off"],
                          [1, "1h"],
                          [6, "6h"],
                          [24, "24h"],
                        ] as [number, string][]
                      ).map(([hrs, lbl]) => (
                        <button
                          key={hrs}
                          type="button"
                          className={`apple-seg-btn ${
                            networkSettings.auto_check_hours === hrs ? "active" : ""
                          }`}
                          onClick={() => {
                            const next = { ...networkSettings, auto_check_hours: hrs };
                            setNetworkSettings(next);
                            handleSaveNetwork(next);
                          }}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    {subscriptions.length > 0 && (
                      <button
                        type="button"
                        className="mac-link-btn"
                        disabled={checkingSubId !== null}
                        onClick={handleCheckAllSubscriptions}
                      >
                        {checkingSubId === "all" ? "Checking All..." : "Check All Now"}
                      </button>
                    )}
                  </div>
                </div>
                <section className="apple-card">
                  {subscriptions.length === 0 ? (
                    <div style={{ color: "var(--apple-muted)", fontSize: 13 }}>
                      No subscriptions yet. Add a YouTube channel or playlist above to check for new videos in 1 click.
                    </div>
                  ) : (
                    <div className="job-list-stack">
                      {subscriptions.map((sub) => (
                        <div key={sub.id} className="mac-transfer-row">
                          <span className="mac-transfer-icon">
                            <i className="f7-icons">bell_fill</i>
                          </span>
                          <div className="mac-transfer-body">
                            <div className="mac-transfer-top">
                              <span className="job-title">{sub.name}</span>
                              <span className="mac-transfer-status">
                                {sub.last_checked_at
                                  ? `Checked ${new Date(sub.last_checked_at * 1000).toLocaleTimeString()}`
                                  : "Not checked yet"}
                              </span>
                            </div>
                            <div className="job-meta">
                              <span>
                                {sub.preset} • Latest {sub.check_latest}
                                {sub.last_item_count > 0 ? ` • ${sub.last_item_count} items found` : ""}
                              </span>
                            </div>
                          </div>
                          <div className="mac-row-actions">
                            <button
                              type="button"
                              className="mac-row-action-btn primary"
                              title="Check for New Videos"
                              aria-label="Check for New Videos"
                              disabled={checkingSubId !== null}
                              onClick={() => handleCheckSubscription(sub.id)}
                            >
                              <i className={`f7-icons ${checkingSubId === sub.id ? "apple-spin" : ""}`}>
                                arrow_clockwise
                              </i>
                            </button>
                            <button
                              type="button"
                              className="mac-row-action-btn"
                              title="Copy URL"
                              aria-label="Copy URL"
                              onClick={() => handleCopyJobUrl(sub.url, sub.id)}
                            >
                              <i className="f7-icons">
                                {copiedId === sub.id ? "checkmark" : "link"}
                              </i>
                            </button>
                            <button
                              type="button"
                              className="mac-row-action-btn danger"
                              title="Unsubscribe"
                              aria-label="Unsubscribe"
                              onClick={() =>
                                setConfirmAction({
                                  title: "Unsubscribe?",
                                  message: `Stop following “${sub.name}”? Already downloaded files will not be deleted.`,
                                  confirmLabel: "Unsubscribe",
                                  cancelLabel: "Keep",
                                  onConfirm: () => handleDeleteSubscription(sub.id),
                                })
                              }
                            >
                              <i className="f7-icons">xmark</i>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}

            {activeTab === "system" && (
              <>
                <div className="apple-section-header-row">
                  <div className="apple-section-title" style={{ margin: 0 }}>
                    {t.downloadLocationTitle}
                  </div>
                </div>
                <section className="apple-card">
                  <div className="status-row">
                    <div className="status-left">
                      <span className="status-icon-box green">
                        <i className="f7-icons">device_phone_portrait</i>
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div className="status-title">{t.autoSaveTitle}</div>
                        <div className="status-sub">
                          {t.autoSaveSub}
                        </div>
                      </div>
                    </div>
                    <label className="mac-switch" aria-label="Auto-Save to Phone or Browser">
                      <input
                        type="checkbox"
                        checked={autoSaveDevice}
                        onChange={(e) => setAutoSaveDevice(e.target.checked)}
                      />
                      <span className="mac-switch-slider" />
                    </label>
                  </div>

                  <div className="status-row status-row-wrap" style={{ borderBottom: "none", paddingBottom: 0 }}>
                    <div className="status-left">
                      <span className="status-icon-box blue">
                        <i className="f7-icons">folder_fill</i>
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div className="status-title">{t.saveFolderTitle}</div>
                        <div
                          className="status-sub"
                          style={{
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                          title={system?.download_dir || undefined}
                        >
                          {system?.download_dir || "Loading..."}
                        </div>
                      </div>
                    </div>
                    {!system?.server_mode && (
                      <button
                        type="button"
                        className="apple-btn apple-btn-secondary"
                        disabled={savingDir}
                        onClick={handleChooseFolder}
                      >
                        <i className="f7-icons">folder_badge_plus</i>
                        <span>{t.chooseFolder}</span>
                      </button>
                    )}
                  </div>

                  {!system?.server_mode && (
                    <form className="mac-folder-controls" onSubmit={handleSaveCustomDir} noValidate>
                      <input
                        type="text"
                        className="apple-input"
                        style={{ height: 32, fontSize: 12.5 }}
                        value={customDir}
                        onChange={(e) => setCustomDir(e.target.value)}
                        placeholder="Custom folder path on host computer"
                      />
                      <button
                        type="submit"
                        className="apple-btn apple-btn-primary"
                        disabled={savingDir || !customDir.trim()}
                      >
                        Apply
                      </button>
                    </form>
                  )}
                  {dirFeedback && (
                    <div style={{ marginTop: 8, fontSize: 12, color: "var(--apple-accent)" }}>
                      {dirFeedback}
                    </div>
                  )}

                  <div className="status-row" style={{ marginTop: 12 }}>
                    <div className="status-left">
                      <span className="status-icon-box blue">
                        <i className="f7-icons">square_arrow_down</i>
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div className="status-title">Install App</div>
                        <div className="status-sub">
                          {isStandalone
                            ? "Running in standalone app mode"
                            : "Add to Desktop Dock or iPhone Home Screen"}
                        </div>
                      </div>
                    </div>
                    {!isStandalone && (
                      <button
                        type="button"
                        className="apple-btn apple-btn-primary"
                        onClick={handleInstallApp}
                      >
                        <i className="f7-icons">square_arrow_down</i>
                        <span>Install</span>
                      </button>
                    )}
                  </div>

                  <div className="status-row" style={{ marginTop: 12 }}>
                    <div className="status-left">
                      <span className="status-icon-box" style={{ background: "rgba(175, 82, 222, 0.16)", color: "#bf5af2" }}>
                        <i className="f7-icons">internaldrive_fill</i>
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div className="status-title">{t.storageUsed}</div>
                        <div className="status-sub">
                          {system
                            ? `${formatSize(system.storage_bytes ?? 0) || "0 KB"} • ${system.file_count ?? 0} file(s) in download folder`
                            : "Calculating…"}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="apple-btn apple-btn-secondary"
                      onClick={refreshSystemStatus}
                    >
                      <i className="f7-icons">arrow_clockwise</i>
                      <span>{t.refresh}</span>
                    </button>
                  </div>

                  <div className="status-row" style={{ marginTop: 12 }}>
                    <div className="status-left">
                      <span className="status-icon-box blue">
                        <i className="f7-icons">doc_on_clipboard</i>
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div className="status-title">{t.clipboardDetect}</div>
                        <div className="status-sub">
                          {t.clipboardDetectSub}
                        </div>
                      </div>
                    </div>
                    <label className="mac-switch" aria-label="Clipboard Auto-Detect">
                      <input
                        type="checkbox"
                        checked={clipboardAutoDetect}
                        onChange={(e) => setClipboardAutoDetect(e.target.checked)}
                      />
                      <span className="mac-switch-slider" />
                    </label>
                  </div>

                  <div className="status-row" style={{ marginTop: 12 }}>
                    <div className="status-left">
                      <span className="status-icon-box green">
                        <i className="f7-icons">bell_fill</i>
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div className="status-title">{t.notifications}</div>
                        <div className="status-sub">
                          {t.notificationsSub}
                        </div>
                      </div>
                    </div>
                    <label className="mac-switch" aria-label="Completion Notifications">
                      <input
                        type="checkbox"
                        checked={notifyOnComplete}
                        onChange={(e) => handleToggleNotifications(e.target.checked)}
                      />
                      <span className="mac-switch-slider" />
                    </label>
                  </div>

                  <div className="mac-setting-row" style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--apple-border)" }}>
                    <span className="mac-setting-label">{t.filename}</span>
                    <div className="apple-segmented" role="group" aria-label="Filename template">
                      {(
                        [
                          ["title", "Title"],
                          ["uploader_title", "Creator - Title"],
                          ["date_title", "Date - Title"],
                        ] as [FilenameTemplate, string][]
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          className={`apple-seg-btn ${
                            networkSettings.filename_template === val ? "active" : ""
                          }`}
                          onClick={() => {
                            const next = { ...networkSettings, filename_template: val };
                            setNetworkSettings(next);
                            handleSaveNetwork(next);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mac-setting-row" style={{ marginTop: 10 }}>
                    <span className="mac-setting-label">{t.folderLayout}</span>
                    <div className="apple-segmented" role="group" aria-label="Folder organization">
                      {(
                        [
                          ["flat", "Flat"],
                          ["platform", "By Platform"],
                          ["platform_uploader", "Platform / Creator"],
                        ] as [FolderOrganization, string][]
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          className={`apple-seg-btn ${
                            networkSettings.folder_organization === val ? "active" : ""
                          }`}
                          onClick={() => {
                            const next = { ...networkSettings, folder_organization: val };
                            setNetworkSettings(next);
                            handleSaveNetwork(next);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mac-setting-row" style={{ marginTop: 10 }}>
                    <span className="mac-setting-label">{t.autoCleanup}</span>
                    <div className="apple-segmented" role="group" aria-label="Server auto-cleanup TTL">
                      {(
                        [
                          [0, "Off"],
                          [15, "15m"],
                          [60, "1h"],
                          [1440, "24h"],
                        ] as [number, string][]
                      ).map(([mins, label]) => (
                        <button
                          key={mins}
                          type="button"
                          className={`apple-seg-btn ${
                            networkSettings.auto_cleanup_minutes === mins ? "active" : ""
                          }`}
                          onClick={() => {
                            const next = { ...networkSettings, auto_cleanup_minutes: mins };
                            setNetworkSettings(next);
                            handleSaveNetwork(next);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </section>

                <div className="apple-section-title">{t.networkTitle}</div>
                <section className="apple-card">
                  <div className="mac-setting-row" style={{ marginBottom: 12 }}>
                    <span className="mac-setting-label">{t.cookies}</span>
                    <div className="apple-segmented" role="group" aria-label="Browser cookies">
                      {(
                        [
                          ["", "None"],
                          ["chrome", "Chrome"],
                          ["edge", "Edge"],
                          ["firefox", "Firefox"],
                          ["brave", "Brave"],
                        ] as [string, string][]
                      ).map(([val, label]) => (
                        <button
                          key={val || "none"}
                          type="button"
                          className={`apple-seg-btn ${
                            networkSettings.cookies_browser === val ? "active" : ""
                          }`}
                          onClick={() => {
                            const next = { ...networkSettings, cookies_browser: val };
                            setNetworkSettings(next);
                            handleSaveNetwork(next);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="status-row" style={{ marginBottom: 12 }}>
                    <div className="status-left">
                      <span className={`status-icon-box ${cookiesFileLoaded ? "green" : "blue"}`}>
                        <i className="f7-icons">doc_text_fill</i>
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div className="status-title">cookies.txt File (Bypasses Windows DPAPI)</div>
                        <div className="status-sub">
                          {cookiesFileLoaded
                            ? "Custom Netscape cookies.txt is active"
                            : "Optional Netscape cookies.txt for private/login-only posts"}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                      <input
                        ref={cookiesFileInputRef}
                        type="file"
                        accept=".txt,text/plain"
                        style={{ display: "none" }}
                        onChange={handleUploadCookiesFile}
                      />
                      <button
                        type="button"
                        className="apple-btn apple-btn-secondary"
                        onClick={() => cookiesFileInputRef.current?.click()}
                      >
                        Upload…
                      </button>
                      {cookiesFileLoaded && (
                        <button
                          type="button"
                          className="apple-btn apple-btn-secondary"
                          onClick={handleClearCookiesFile}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="mac-setting-row" style={{ marginBottom: 12 }}>
                    <span className="mac-setting-label">{t.speedLimit}</span>
                    <div className="apple-segmented" role="group" aria-label="Speed limit">
                      {(
                        [
                          [0, "Unlimited"],
                          [5, "5 MB/s"],
                          [2, "2 MB/s"],
                          [1, "1 MB/s"],
                        ] as [number, string][]
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          className={`apple-seg-btn ${
                            networkSettings.rate_limit_mbps === val ? "active" : ""
                          }`}
                          onClick={() => {
                            const next = { ...networkSettings, rate_limit_mbps: val };
                            setNetworkSettings(next);
                            handleSaveNetwork(next);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mac-setting-row" style={{ marginBottom: 12 }}>
                    <span className="mac-setting-label">{t.concurrent}</span>
                    <div className="apple-segmented" role="group" aria-label="Concurrent downloads">
                      {([1, 2, 3, 4] as number[]).map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={`apple-seg-btn ${
                            networkSettings.max_concurrent === n ? "active" : ""
                          }`}
                          onClick={() => {
                            const next = { ...networkSettings, max_concurrent: n };
                            setNetworkSettings(next);
                            handleSaveNetwork(next);
                          }}
                        >
                          {n}x
                        </button>
                      ))}
                    </div>
                  </div>

                  <form
                    className="mac-folder-controls"
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSaveNetwork();
                    }}
                  >
                    <input
                      type="text"
                      className="apple-input"
                      style={{ height: 32, fontSize: 12.5 }}
                      value={networkSettings.proxy_url}
                      onChange={(e) =>
                        setNetworkSettings((prev) => ({ ...prev, proxy_url: e.target.value }))
                      }
                      placeholder="Optional Proxy URL (e.g. http://127.0.0.1:7890 or socks5://...)"
                    />
                    <button type="submit" className="apple-btn apple-btn-primary">
                      Save Proxy
                    </button>
                  </form>
                  {networkFeedback && (
                    <div style={{ marginTop: 8, fontSize: 12, color: "var(--apple-accent)" }}>
                      {networkFeedback}
                    </div>
                  )}
                </section>

                <div className="apple-section-title">{t.runtimeTitle}</div>
                <section className="apple-card">
                  <div className="status-row">
                    <div className="status-left">
                      <span className="status-icon-box blue">
                        <i className="f7-icons">bolt_fill</i>
                      </span>
                      <div>
                        <div className="status-title">{t.ytdlpTitle}</div>
                        <div className="status-sub">{t.ytdlpSub}</div>
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span className="status-val">
                        {system ? system.yt_dlp_version : "Checking..."}
                      </span>
                      <button
                        type="button"
                        className="apple-btn apple-btn-secondary"
                        disabled={updatingEngine}
                        onClick={handleUpdateEngine}
                      >
                        <i className={`f7-icons ${updatingEngine ? "apple-spin" : ""}`}>
                          arrow_2_circlepath
                        </i>
                        <span>{updatingEngine ? "Updating..." : "Update"}</span>
                      </button>
                    </div>
                  </div>
                  {engineFeedback && (
                    <div style={{ padding: "4px 0 8px", fontSize: 12, color: "var(--apple-accent)" }}>
                      {engineFeedback}
                    </div>
                  )}

                  <div className="status-row">
                    <div className="status-left">
                      <span
                        className={`status-icon-box ${
                          system?.ffmpeg_available ? "green" : "orange"
                        }`}
                      >
                        <i className="f7-icons">film_fill</i>
                      </span>
                      <div>
                        <div className="status-title">{t.ffmpegTitle}</div>
                        <div className="status-sub">{t.ffmpegSub}</div>
                      </div>
                    </div>
                    <span className="status-val">
                      {system
                        ? system.ffmpeg_available
                          ? "Ready"
                          : "Missing"
                        : "Checking..."}
                    </span>
                  </div>

                  <div className="status-row">
                    <div className="status-left">
                      <span className="status-icon-box blue">
                        <i className="f7-icons">arrow_clockwise</i>
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div className="status-title">{t.autoRetryTitle}</div>
                        <div className="status-sub">
                          {t.autoRetrySub}
                        </div>
                      </div>
                    </div>
                    <label className="mac-switch" aria-label="Auto-Retry on Error">
                      <input
                        type="checkbox"
                        checked={networkSettings.auto_retry}
                        onChange={(e) => {
                          const next = { ...networkSettings, auto_retry: e.target.checked };
                          setNetworkSettings(next);
                          handleSaveNetwork(next);
                        }}
                      />
                      <span className="mac-switch-slider" />
                    </label>
                  </div>

                  <div className="status-row">
                    <div className="status-left">
                      <span className="status-icon-box blue">
                        <i className="f7-icons">qrcode</i>
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div className="status-title">{t.openOnPhone}</div>
                        <div className="status-sub">
                          {t.openOnPhoneSub}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="apple-btn apple-btn-secondary"
                      onClick={handleOpenAppQr}
                    >
                      <i className="f7-icons">qrcode</i>
                      <span>{t.showQr}</span>
                    </button>
                  </div>

                  <div className="status-row">
                    <div className="status-left">
                      <span className="status-icon-box blue">
                        <i className="f7-icons">square_arrow_down</i>
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div className="status-title">{t.backupData}</div>
                        <div className="status-sub">
                          {t.backupDataSub}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      <input
                        ref={importBackupInputRef}
                        type="file"
                        accept="application/json,.json"
                        style={{ display: "none" }}
                        onChange={handleImportBackup}
                      />
                      <button
                        type="button"
                        className="apple-btn apple-btn-secondary"
                        onClick={() => importBackupInputRef.current?.click()}
                      >
                        <i className="f7-icons">arrow_up_doc</i>
                        <span>{t.importJson}</span>
                      </button>
                      <a
                        href="/api/v1/system/export"
                        download="video-downloader-backup.json"
                        className="apple-btn apple-btn-secondary"
                        style={{ textDecoration: "none" }}
                      >
                        <i className="f7-icons">arrow_down_doc</i>
                        <span>{t.exportJson}</span>
                      </a>
                    </div>
                  </div>

                  <div className="mac-setting-row" style={{ marginTop: 10 }}>
                    <span className="mac-setting-label">{t.autoCleanup}</span>
                    <div className="apple-segmented" role="group" aria-label="Server auto-cleanup TTL">
                      {(
                        [
                          [0, "Off"],
                          [15, "15m"],
                          [60, "1h"],
                          [1440, "24h"],
                        ] as [number, string][]
                      ).map(([mins, label]) => (
                        <button
                          key={mins}
                          type="button"
                          className={`apple-seg-btn ${
                            networkSettings.auto_cleanup_minutes === mins ? "active" : ""
                          }`}
                          onClick={() => {
                            const next = { ...networkSettings, auto_cleanup_minutes: mins };
                            setNetworkSettings(next);
                            handleSaveNetwork(next);
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="mac-setting-row" style={{ marginTop: 10 }}>
                    <span className="mac-setting-label">{t.language}</span>
                    <div className="apple-segmented" role="group" aria-label="Interface language">
                      <button
                        type="button"
                        className={`apple-seg-btn ${lang === "en" ? "active" : ""}`}
                        onClick={() => setLang("en")}
                      >
                        English
                      </button>
                      <button
                        type="button"
                        className={`apple-seg-btn ${lang === "ar" ? "active" : ""}`}
                        onClick={() => setLang("ar")}
                      >
                        العربية
                      </button>
                    </div>
                  </div>
                </section>
              </>
            )}
            </div>
          </div>

          {/* Floating Liquid Glass Bulk Toolbar at Bottom (only when >= 1 item selected) */}
          {(activeTab === "downloads" || activeTab === "downloader") && selectedJobIds.length > 0 && (
            <div className="mac-floating-bulk-bar" role="toolbar" aria-label="Bulk download actions">
              <div className="mac-bulk-actions">
                <button
                  type="button"
                  className="apple-btn apple-btn-secondary"
                  onClick={() => {
                    if (selectedJobIds.length === jobs.length) {
                      setSelectedJobIds([]);
                      setMobileSelectionMode(false);
                    } else {
                      setMobileSelectionMode(true);
                      setSelectedJobIds(jobs.map((j) => j.id));
                    }
                  }}
                >
                  {selectedJobIds.length === jobs.length ? "Deselect All" : "Select All"}
                </button>
                {selectedJobIds.length > 0 && (
                  <span style={{ fontSize: 12, fontWeight: 500, color: "var(--apple-text)" }}>
                    {selectedJobIds.length} selected
                  </span>
                )}
              </div>

              {selectedJobIds.length > 0 && (
                <div className="mac-bulk-actions">
                  <button
                    type="button"
                    className="apple-btn apple-btn-secondary"
                    onClick={handleBulkRetrySelected}
                  >
                    <i className="f7-icons">arrow_clockwise</i>
                    <span>Retry</span>
                  </button>
                  <button
                    type="button"
                    className="apple-btn apple-btn-secondary"
                    onClick={() =>
                      setConfirmAction({
                        title: "Cancel selected downloads?",
                        message: `Stop all active downloads among the ${selectedJobIds.length} selected item(s)?`,
                        confirmLabel: "Cancel Selected",
                        cancelLabel: "Keep Downloading",
                        onConfirm: handleBulkCancelSelected,
                      })
                    }
                  >
                    <i className="f7-icons">stop_circle</i>
                    <span>Cancel</span>
                  </button>
                  <button
                    type="button"
                    className="apple-btn apple-btn-destructive"
                    onClick={() => {
                      const snapshotIds = [...selectedJobIds];
                      const hasFiles = jobs.some(
                        (j) => snapshotIds.includes(j.id) && j.status === "completed" && Boolean(j.filename)
                      );
                      setDeleteDiskFile(false);
                      setConfirmAction({
                        title: "Delete selected items?",
                        message: `Remove ${snapshotIds.length} selected item(s) from your download list?`,
                        confirmLabel: "Delete Selected",
                        cancelLabel: "Keep",
                        extraCheckboxLabel: hasFiles ? "Also delete files from disk" : undefined,
                        onConfirm: (alsoDelete) => handleBulkDeleteSelected(snapshotIds, Boolean(alsoDelete)),
                      });
                    }}
                  >
                    <i className="f7-icons">trash</i>
                    <span>Delete</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* iPhone Mobile Bottom Tab Bar (< 768px) */}
          <nav className="ios-bottom-tabbar" aria-label="Main navigation">
            <button
              type="button"
              className={`ios-tab-btn ${activeTab === "downloader" ? "active" : ""}`}
              onClick={() => setActiveTab("downloader")}
            >
              <i className="f7-icons">arrow_down_circle_fill</i>
              <span>{t.tabDownload}</span>
            </button>
            <button
              type="button"
              className={`ios-tab-btn ${activeTab === "downloads" ? "active" : ""}`}
              onClick={() => setActiveTab("downloads")}
            >
              <i className="f7-icons">tray_full_fill</i>
              <span>{t.tabQueue}</span>
              {jobs.length > 0 && (
                <span className="ios-tab-badge">
                  {activeDownloadsCount > 0 ? activeDownloadsCount : jobs.length}
                </span>
              )}
            </button>
            <button
              type="button"
              className={`ios-tab-btn ${activeTab === "subscriptions" ? "active" : ""}`}
              onClick={() => setActiveTab("subscriptions")}
            >
              <i className="f7-icons">bell_fill</i>
              <span>{t.tabSubs}</span>
            </button>
            <button
              type="button"
              className={`ios-tab-btn ${activeTab === "system" ? "active" : ""}`}
              onClick={() => setActiveTab("system")}
            >
              <i className="f7-icons">gear_alt_fill</i>
              <span>{t.tabEngine}</span>
            </button>
          </nav>
        </main>
      </div>

      <AppleConfirmDialog
        open={confirmCancelJob !== null || confirmAction !== null}
        title={confirmAction ? confirmAction.title : "Cancel this download?"}
        message={
          confirmAction
            ? confirmAction.message
            : confirmCancelJob
            ? `Are you sure you want to stop downloading “${
                confirmCancelJob.title || confirmCancelJob.url
              }”? You can resume it later.`
            : ""
        }
        confirmLabel={confirmAction ? confirmAction.confirmLabel : "Cancel Download"}
        cancelLabel={
          confirmAction?.cancelLabel ? confirmAction.cancelLabel : "Keep Downloading"
        }
        destructive={confirmAction?.destructive !== false}
        extraCheckboxLabel={confirmAction?.extraCheckboxLabel}
        extraCheckboxChecked={deleteDiskFile}
        onExtraCheckboxChange={setDeleteDiskFile}
        onCancel={() => {
          setConfirmCancelJob(null);
          setConfirmAction(null);
          setDeleteDiskFile(false);
        }}
        onConfirm={() => {
          if (confirmAction) {
            confirmAction.onConfirm(deleteDiskFile);
            setConfirmAction(null);
            setDeleteDiskFile(false);
          } else if (confirmCancelJob) {
            handleCancelJob(confirmCancelJob.id);
            setConfirmCancelJob(null);
          }
        }}
      />
      <AppleJobInfoDialog
        job={infoJob}
        onClose={() => setInfoJob(null)}
        onReveal={system?.server_mode ? undefined : handleRevealFile}
        onCopyUrl={handleCopyJobUrl}
        onShareQr={handleOpenQrForJob}
        onConvert={handleConvertJob}
        ffmpegAvailable={Boolean(system?.ffmpeg_available)}
        copied={infoJob !== null && copiedId === infoJob.id}
      />

      <AppleQrDialog
        open={qrModal !== null}
        title={qrModal?.title || ""}
        subtitle={qrModal?.subtitle}
        url={qrModal?.url || ""}
        onClose={() => setQrModal(null)}
      />

      <AppleShortcutsDialog
        open={shortcutsOpen}
        lang={lang}
        onClose={() => setShortcutsOpen(false)}
      />

      <AppleMiniPlayer
        job={miniPlayerJob}
        onExpand={(j) => {
          setMiniPlayerJob(null);
          setQuickLookJob(j);
        }}
        onClose={() => setMiniPlayerJob(null)}
      />

      <AppleQuickLookDialog
        job={quickLookJob}
        onClose={() => setQuickLookJob(null)}
      />

      {savePresetOpen && (
        <div
          className="mac-alert-backdrop opening"
          role="dialog"
          aria-modal="true"
          onClick={() => setSavePresetOpen(false)}
        >
          <div
            className="mac-alert-box opening"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mac-alert-icon">
              <i className="f7-icons">bookmark_fill</i>
            </div>
            <h3 className="mac-alert-title">Save Quality Preset</h3>
            <p className="mac-alert-message">
              Save your current quality, audio, subtitle, and metadata options for 1-click reuse.
            </p>
            <form onSubmit={handleSavePreset} noValidate>
              <input
                type="text"
                className="apple-input"
                style={{ width: "100%", marginBottom: 14 }}
                placeholder="e.g. YouTube 1080p + Subtitles"
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                autoFocus
                required
              />
              <div className="mac-alert-actions">
                <button
                  type="button"
                  className="apple-btn apple-btn-secondary mac-alert-btn"
                  onClick={() => setSavePresetOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="apple-btn apple-btn-primary mac-alert-btn"
                  disabled={!newPresetName.trim()}
                >
                  Save Preset
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {toast && (
        <div key={toast.id} className={`mac-toast ${toast.tone}`} role="status" aria-live="polite">
          <i className="f7-icons mac-toast-icon">
            {toast.tone === "success"
              ? "checkmark_circle_fill"
              : toast.tone === "warning"
              ? "exclamationmark_triangle_fill"
              : toast.tone === "error"
              ? "xmark_circle_fill"
              : "info_circle_fill"}
          </i>
          <span className="mac-toast-text">{toast.message}</span>
          <button
            type="button"
            className="mac-toast-close"
            aria-label="Dismiss notification"
            onClick={() => setToast(null)}
          >
            <i className="f7-icons">xmark</i>
          </button>
        </div>
      )}
    </div>
  );
}
