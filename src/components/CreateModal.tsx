import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type MouseEvent } from 'react';
import { Camera, Check, ChevronDown, Clapperboard, Clock, FileText, Globe, Grid, GripVertical, ImagePlus, Lock, MapPin, Music, Pause, Play, Plus, RefreshCw, Scissors, Sparkles, Tag, Trash2, Users, X, Zap, ZapOff } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import {
  addOfflineDraft,
  getOfflineDrafts,
  removeOfflineDraft,
  subscribeOfflineQueue,
  type OfflineDraftItem,
} from '../lib/offlineCache';
import { registerManagedAudio, registerMediaStopCallback } from '../lib/mediaControl';
import { rememberPickedFiles } from '../lib/deviceGallery';
import { requestCurrentLocationLabel } from '../lib/permissions';
import { ChronicleEditor, type ChronicleEditorResult } from './ChronicleEditor';
import { ChronicleAlsoShareSheet } from './ChronicleShareSheets';
import { DeviceGalleryPicker } from './DeviceGalleryPicker';
import { PhotoPostStudio } from './PhotoPostStudio';
import { SongPickerSheet, type MusicTrack } from './SongPickerSheet';
import { VideoTrimmerModal } from './VideoTrimmerModal';
import {
  applyMentionSelection,
  getActiveMentionQuery,
  MentionDropdown,
  type SearchableUser,
} from './RichText';

export type CreateMode = 'post' | 'chronicle' | 'insight' | 'sneakPeek' | 'reel';

interface CreateModalProps {
  initialMode?: CreateMode;
  onClose: () => void;
  onCreated: (mode: CreateMode) => void;
}

interface PendingTag {
  userId: number;
  username: string;
  displayName: string;
  x: number;
  y: number;
}

export function CreateModal({ initialMode = 'post', onClose, onCreated }: CreateModalProps) {
  const { user } = useAuth();
  const [mode, setMode] = useState<CreateMode>(initialMode);
  const [mediaSlides, setMediaSlides] = useState<Array<{ file: File; previewUrl: string; kind: 'image' | 'video' }>>([]);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [postBgColor, setPostBgColor] = useState('linear-gradient(135deg, #06b6d4 0%, #2563eb 60%, #4f46e5 100%)');
  const [location, setLocation] = useState('');
  const [locatingGps, setLocatingGps] = useState(false);
  const [timeCapsuleEnabled, setTimeCapsuleEnabled] = useState(false);
  const [timeCapsuleUnlockAt, setTimeCapsuleUnlockAt] = useState<string>(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [timeCapsuleTeaser, setTimeCapsuleTeaser] = useState('');
  const [caption, setCaption] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const file = mediaSlides[activeSlideIdx]?.file ?? mediaSlides[0]?.file ?? null;
  const previewUrl = mediaSlides[activeSlideIdx]?.previewUrl ?? mediaSlides[0]?.previewUrl ?? null;
  const [draftNotice, setDraftNotice] = useState('');
  const [draftBusy, setDraftBusy] = useState(false);
  const [aiCaptionBusy, setAiCaptionBusy] = useState(false);
  const [showDrafts, setShowDrafts] = useState(false);
  const [drafts, setDrafts] = useState<Array<{ id: string | number; mode: CreateMode; caption: string; updatedAt: number }>>([]);
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineDraftItem[]>(() => getOfflineDrafts());

  // People tagging state (for posts & insights)
  const [tags, setTags] = useState<PendingTag[]>([]);
  const [taggingMode, setTaggingMode] = useState(false);
  const [pendingPin, setPendingPin] = useState<{ x: number; y: number } | null>(null);
  const [tagSearch, setTagSearch] = useState('');
  const [draggingUserId, setDraggingUserId] = useState<number | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const draggingTagRef = useRef<{ userId: number; startClientX: number; startClientY: number; moved: boolean } | null>(null);
  const suppressNextTapRef = useRef(false);

  // Music + trimmer state for photo posts
  const [selectedSong, setSelectedSong] = useState<MusicTrack | null>(null);
  const [songLyrics, setSongLyrics] = useState('');
  const [songPickerOpen, setSongPickerOpen] = useState(false);
  const [openTrimmerOnPick, setOpenTrimmerOnPick] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [audioCurrentTime, setAudioCurrentTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(30);
  const [audioError, setAudioError] = useState('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeClipRef = useRef<{ startSec: number; endSec: number } | null>(null);
  const intentionalStopRef = useRef(false);

  // 60-second video trimmer & post-publish share sheet for Chronicles
  const [trimSourceFile, setTrimSourceFile] = useState<File | null>(null);
  const [trimRange, setTrimRange] = useState<{ startSec: number; endSec: number } | null>(null);
  const [publishedChronicle, setPublishedChronicle] = useState<{
    id: number;
    mediaUrl: string;
    mediaKind: 'image' | 'video';
    caption: string;
  } | null>(null);
  const [isViewsPublic, setIsViewsPublic] = useState(false);

  // Camera Studio State
  const [cameraFacing, setCameraFacing] = useState<'user' | 'environment'>('user');
  const [flashOn, setFlashOn] = useState(false);
  const [screenFlashing, setScreenFlashing] = useState(false);
  const [gridOn, setGridOn] = useState(false);
  const [audience, setAudience] = useState<'Friends' | 'Public'>('Friends');
  const [showAudienceMenu, setShowAudienceMenu] = useState(false);
  const [cameraStatus, setCameraStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [cameraError, setCameraError] = useState('');
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [capturedPreview, setCapturedPreview] = useState<{
    file: File;
    previewUrl: string;
    enhanced: boolean;
  } | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);

  const stopCameraStream = () => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((t) => t.stop());
      cameraStreamRef.current = null;
    }
    if (cameraVideoRef.current) {
      cameraVideoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    if (!['sneakPeek', 'reel'].includes(mode) || capturedPreview) {
      stopCameraStream();
      setCameraStatus('idle');
      return;
    }

    let cancelled = false;
    setCameraStatus('loading');
    setCameraError('');

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          setCameraStatus('error');
          setCameraError('Live camera preview is not supported in this browser. Tap Take Photo below.');
        }
        return;
      }

      const wantAudio = mode === 'reel';
      const constraintCandidates: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: cameraFacing },
            width: { ideal: 1080 },
            height: { ideal: 1440 },
          },
          audio: wantAudio,
        },
        {
          video: { facingMode: cameraFacing },
          audio: false,
        },
        {
          video: true,
          audio: false,
        },
      ];

      let acquired: MediaStream | null = null;
      let lastErr: unknown = null;

      for (const constraints of constraintCandidates) {
        try {
          acquired = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastErr = err;
        }
      }

      if (cancelled) {
        acquired?.getTracks().forEach((t) => t.stop());
        return;
      }

      if (!acquired) {
        setCameraStatus('error');
        const msg = lastErr instanceof Error ? lastErr.message : '';
        setCameraError(
          msg.toLowerCase().includes('denied') || msg.toLowerCase().includes('permission')
            ? 'Camera permission is blocked. Allow camera access or tap Take Photo below.'
            : 'Could not open live camera preview. Tap Take Photo or Retry.'
        );
        return;
      }

      stopCameraStream();
      cameraStreamRef.current = acquired;
      const videoEl = cameraVideoRef.current;
      if (videoEl) {
        videoEl.srcObject = acquired;
        videoEl.muted = true;
        videoEl.playsInline = true;
        try {
          await videoEl.play();
        } catch {
          // onCanPlay / onLoadedMetadata will still reveal preview
        }
        if (videoEl.videoWidth > 0 && videoEl.readyState >= 2) {
          setCameraStatus('ready');
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [mode, cameraFacing, cameraAttempt, capturedPreview]);

  const mentionQuery = mode === 'chronicle' ? null : getActiveMentionQuery(caption);
  const totalDraftsCount = drafts.length + offlineDrafts.length;

  const stopAudio = () => {
    intentionalStopRef.current = true;
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    activeClipRef.current = null;
    setPlayingId(null);
    setAudioCurrentTime(0);
    window.setTimeout(() => {
      intentionalStopRef.current = false;
    }, 60);
  };

  const toggleStream = (id: string, url: string, startAtSec = 0, clipLengthSec = 30) => {
    const playableUrl = url.trim();
    if (!playableUrl) {
      setAudioError('Audio preview is unavailable for this track.');
      return;
    }
    setAudioError('');
    const clipStart = Math.max(0, startAtSec);
    const clipLen = Math.max(5, clipLengthSec);
    activeClipRef.current = { startSec: clipStart, endSec: clipStart + clipLen };

    if (!audioRef.current) {
      audioRef.current = new Audio();
      audioRef.current.preload = 'auto';
      registerManagedAudio(audioRef.current);
      registerMediaStopCallback(() => {
        setPlayingId(null);
      });
      audioRef.current.addEventListener('timeupdate', () => {
        const el = audioRef.current;
        if (!el) return;
        const now = el.currentTime || 0;
        const clip = activeClipRef.current;
        if (clip && now >= clip.endSec - 0.12 && !el.paused) {
          try {
            el.currentTime = clip.startSec;
            setAudioCurrentTime(clip.startSec);
            return;
          } catch {
            // ignore seek glitch
          }
        }
        setAudioCurrentTime(now);
      });
      audioRef.current.addEventListener('loadedmetadata', () => {
        const dur = audioRef.current?.duration;
        if (dur && Number.isFinite(dur) && dur > 0) setAudioDuration(dur);
      });
      audioRef.current.addEventListener('ended', () => {
        const el = audioRef.current;
        const clip = activeClipRef.current;
        if (el && clip) {
          try {
            el.currentTime = clip.startSec;
            void el.play().catch(() => setPlayingId(null));
            return;
          } catch {
            // fall through
          }
        }
        setPlayingId(null);
        setAudioCurrentTime(0);
      });
      audioRef.current.addEventListener('error', () => {
        if (intentionalStopRef.current || !audioRef.current?.getAttribute('src')) return;
        setPlayingId(null);
        setAudioError('Could not play this audio track right now.');
      });
    }

    const audio = audioRef.current;
    if (playingId === id && !audio.paused) {
      audio.pause();
      setPlayingId(null);
      return;
    }

    const resolvedTarget = new URL(playableUrl, window.location.origin).href;
    const isNewSource = audio.src !== resolvedTarget;
    if (isNewSource) {
      audio.src = playableUrl;
      setAudioCurrentTime(clipStart);
      setAudioDuration(30);
    }

    const applySeek = () => {
      if (clipStart <= 0 && !isNewSource) return;
      try {
        const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 30;
        const boundedStart = Math.min(clipStart, Math.max(0, dur - 1));
        audio.currentTime = boundedStart;
        setAudioCurrentTime(boundedStart);
      } catch {
        // ignore seek before metadata settles
      }
    };

    if (clipStart > 0 && isNewSource) {
      audio.addEventListener('loadedmetadata', applySeek, { once: true });
    }

    audio
      .play()
      .then(() => {
        applySeek();
        setPlayingId(id);
      })
      .catch((err: unknown) => {
        setPlayingId(null);
        const name = err instanceof DOMException ? err.name : '';
        if (name !== 'NotAllowedError') {
          setAudioError('Could not play this audio track right now.');
        }
      });
  };

  const seekPreview = (timeSec: number) => {
    setAudioCurrentTime(timeSec);
    if (audioRef.current) {
      try {
        audioRef.current.currentTime = timeSec;
        if (activeClipRef.current) {
          const len = Math.max(5, activeClipRef.current.endSec - activeClipRef.current.startSec);
          activeClipRef.current = { startSec: timeSec, endSec: timeSec + len };
        }
      } catch {
        // ignore if audio not ready
      }
    }
  };

  useEffect(() => () => stopAudio(), []);

  useEffect(() => {
    return subscribeOfflineQueue(() => setOfflineDrafts(getOfflineDrafts()));
  }, []);

  useEffect(() => {
    if (!user) {
      setDrafts([]);
      return;
    }
    let cancelled = false;
    apiRequest<{ drafts: Array<{ id: number; mode: CreateMode; caption: string; updatedAt: number }> }>('/api/drafts')
      .then((res) => {
        if (!cancelled) setDrafts(res.drafts);
      })
      .catch(() => {
        // ignore if offline
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const handleSaveDraft = async () => {
    if (!caption.trim()) {
      setError('Write a caption first to save a draft.');
      return;
    }
    const draftMode: 'post' | 'chronicle' | 'insight' =
      mode === 'sneakPeek' || mode === 'reel' ? 'post' : mode;
    setDraftBusy(true);
    setError('');
    setDraftNotice('');
    try {
      const online = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (online && user) {
        const res = await apiRequest<{ draft: { id: number; mode: CreateMode; caption: string; updatedAt: number } }>('/api/drafts', {
          method: 'POST',
          body: { mode: draftMode, caption },
        });
        setDrafts((prev) => [res.draft, ...prev.filter((d) => String(d.id) !== String(res.draft.id))]);
        setDraftNotice('Draft saved permanently in Cloud SQL.');
      } else {
        const local = addOfflineDraft({ mode: draftMode, caption });
        setOfflineDrafts((prev) => [local, ...prev.filter((d) => d.id !== local.id)]);
        setDraftNotice('Saved offline on this device — ready when you reconnect.');
      }
    } catch {
      const local = addOfflineDraft({ mode: draftMode, caption });
      setOfflineDrafts((prev) => [local, ...prev.filter((d) => d.id !== local.id)]);
      setDraftNotice('Saved offline on this device — will sync when online.');
    } finally {
      setDraftBusy(false);
    }
  };

  const handleGenerateAiCaption = async () => {
    if (aiCaptionBusy) return;
    setAiCaptionBusy(true);
    setError('');
    setDraftNotice('');
    try {
      const res = await apiRequest<{ caption: string }>('/api/ai/caption', {
        method: 'POST',
        body: {
          mode,
          topic: caption.trim(),
          tone: 'chill',
        },
      });
      setCaption(res.caption);
      setDraftNotice('Nano AI wrote a caption for you!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nano AI could not write a caption right now.');
    } finally {
      setAiCaptionBusy(false);
    }
  };

  const handleDeleteDraft = async (draftId: string | number, isOffline = false) => {
    setDraftBusy(true);
    try {
      if (isOffline) {
        removeOfflineDraft(String(draftId));
        setOfflineDrafts((prev) => prev.filter((d) => d.id !== String(draftId)));
      } else {
        await apiRequest(`/api/drafts/${draftId}`, { method: 'DELETE' });
        setDrafts((prev) => prev.filter((d) => String(d.id) !== String(draftId)));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete draft.');
    } finally {
      setDraftBusy(false);
    }
  };

  const resetMedia = () => {
    stopAudio();
    mediaSlides.forEach((slide) => URL.revokeObjectURL(slide.previewUrl));
    setMediaSlides([]);
    setActiveSlideIdx(0);
    setSelectedSong(null);
    setSongLyrics('');
    setTrimSourceFile(null);
    setTrimRange(null);
    setTags([]);
    setPendingPin(null);
    setTaggingMode(false);
    setTagSearch('');
    setError('');
  };

  const isVideoFile = (f: File) =>
    f.type.startsWith('video/') ||
    /\.(mp4|mov|webm|mkv|m4v|3gp|3g2|avi|ogv|mpeg|mpg|ts)$/i.test(f.name || '');

  const applySelectedFiles = (selectedFiles: File[]) => {
    if (selectedFiles.length === 0) return;
    void rememberPickedFiles(selectedFiles);
    setError('');
    setTags([]);
    setPendingPin(null);
    setTrimRange(null);

    const selected = selectedFiles[0];
    if (isVideoFile(selected) && mode === 'chronicle') {
      const probeUrl = URL.createObjectURL(selected);
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.src = probeUrl;
      probe.onloadedmetadata = () => {
        URL.revokeObjectURL(probeUrl);
        if (Number.isFinite(probe.duration) && probe.duration > 60) {
          setTrimSourceFile(selected);
        } else {
          mediaSlides.forEach((s) => URL.revokeObjectURL(s.previewUrl));
          setMediaSlides([{ file: selected, previewUrl: URL.createObjectURL(selected), kind: 'video' }]);
          setActiveSlideIdx(0);
        }
      };
      probe.onerror = () => {
        URL.revokeObjectURL(probeUrl);
        mediaSlides.forEach((s) => URL.revokeObjectURL(s.previewUrl));
        setMediaSlides([{ file: selected, previewUrl: URL.createObjectURL(selected), kind: 'video' }]);
        setActiveSlideIdx(0);
      };
      return;
    }

    if (mode === 'post') {
      const added = selectedFiles.map((f) => ({
        file: f,
        previewUrl: URL.createObjectURL(f),
        kind: isVideoFile(f) ? ('video' as const) : ('image' as const),
      }));
      setMediaSlides((prev) => {
        const merged = [...prev, ...added].slice(0, 6);
        return merged;
      });
      return;
    }

    mediaSlides.forEach((s) => URL.revokeObjectURL(s.previewUrl));
    setMediaSlides([
      {
        file: selected,
        previewUrl: URL.createObjectURL(selected),
        kind: isVideoFile(selected) ? 'video' : 'image',
      },
    ]);
    setActiveSlideIdx(0);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    e.target.value = '';
    applySelectedFiles(selectedFiles);
  };

  const handlePreviewTap = (e: MouseEvent<HTMLDivElement>) => {
    if (suppressNextTapRef.current || draggingTagRef.current) return;
    if (mode === 'chronicle' || !taggingMode) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.min(0.94, Math.max(0.06, (e.clientX - rect.left) / rect.width));
    const y = Math.min(0.92, Math.max(0.08, (e.clientY - rect.top) / rect.height));
    setPendingPin({ x, y });
    setTagSearch('');
  };

  const handleAddTagUser = (user: SearchableUser) => {
    const coords = pendingPin ?? { x: 0.5, y: 0.5 };
    setTags((prev) => {
      const filtered = prev.filter((item) => item.userId !== user.id);
      return [
        ...filtered,
        {
          userId: user.id,
          username: user.username,
          displayName: user.displayName,
          x: coords.x,
          y: coords.y,
        },
      ].slice(0, 15);
    });
    setPendingPin(null);
    setTagSearch('');
  };

  const handlePublishChronicle = async (result: ChronicleEditorResult) => {
    setSubmitting(true);
    setError('');

    const metaWithTrim = trimRange
      ? { ...result.editorMeta, trimStartSec: trimRange.startSec, trimEndSec: trimRange.endSec }
      : result.editorMeta;

    const formData = new FormData();
    formData.append('media', result.file);
    formData.append('caption', result.caption.trim());
    formData.append('editorMeta', JSON.stringify(metaWithTrim));
    formData.append('audience', result.audience);

    if (result.poll) {
      formData.append('poll', JSON.stringify(result.poll));
    }

    if (result.music?.audioUrl) {
      formData.append('audioUrl', result.music.audioUrl);
      formData.append('audioTitle', result.music.trackTitle);
      formData.append('audioArtist', result.music.artist);
    }

    if (timeCapsuleEnabled && timeCapsuleUnlockAt) {
      const ts = new Date(timeCapsuleUnlockAt).getTime();
      if (Number.isFinite(ts) && ts > Date.now() + 60_000) {
        formData.append('unlockAt', String(ts));
        if (timeCapsuleTeaser.trim()) {
          formData.append('teaserCaption', timeCapsuleTeaser.trim().slice(0, 120));
        }
      }
    }

    try {
      const res = await apiRequest<{
        chronicle?: { id: number; mediaUrl: string; mediaKind: 'image' | 'video'; caption: string };
      }>('/api/chronicles', { method: 'POST', body: formData });
      mediaSlides.forEach((s) => URL.revokeObjectURL(s.previewUrl));
      if (result.crosspostEcho) {
        void apiRequest('/api/echoes', {
          method: 'POST',
          body: {
            body: result.caption.trim() || 'Shared a new Chronicle on Nanogram!',
            topic: 'Daily vibe',
          },
        }).catch(() => {
          // Best-effort crosspost; Chronicle itself succeeded
        });
      }
      onCreated('chronicle');
      if (res.chronicle?.id) {
        setPublishedChronicle({
          id: res.chronicle.id,
          mediaUrl: res.chronicle.mediaUrl,
          mediaKind: res.chronicle.mediaKind,
          caption: res.chronicle.caption || result.caption.trim(),
        });
      } else {
        onClose();
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const submitMediaPost = async (opts?: {
    bakedFiles?: File[];
    fitMode?: 'cover' | 'contain';
    promptText?: string;
    poll?: { question: string; optionA: string; optionB: string } | null;
  }) => {
    const filesToSend =
      opts?.bakedFiles && opts.bakedFiles.length > 0
        ? opts.bakedFiles
        : mediaSlides.map((s) => s.file);

    if (filesToSend.length === 0 && !caption.trim()) {
      setError('Write text or attach a photo/video first.');
      return;
    }

    setSubmitting(true);
    setError('');

    const formData = new FormData();
    if (filesToSend.length > 0) {
      if (mode === 'post') {
        filesToSend.slice(0, 6).forEach((f) => formData.append('media', f));
        if (location.trim()) {
          formData.append('location', location.trim());
        }
        if (opts?.fitMode) {
          formData.append('fitMode', opts.fitMode);
        }
        if (opts?.promptText) {
          formData.append('promptText', opts.promptText);
        }
        if (opts?.poll) {
          formData.append('poll', JSON.stringify(opts.poll));
        }
        if (selectedSong?.previewUrl && mediaSlides.some((s) => s.kind === 'image')) {
          formData.append('audioUrl', selectedSong.previewUrl);
          formData.append('audioTitle', selectedSong.title);
          formData.append('audioArtist', selectedSong.artist);
          if (selectedSong.coverUrl) {
            formData.append('audioCoverUrl', selectedSong.coverUrl);
          }
          formData.append('audioStartSec', String(selectedSong.clipStartSec ?? 0));
          formData.append('audioDurationSec', String(selectedSong.clipLengthSec ?? 15));
        }
      } else {
        formData.append('media', filesToSend[0]);
      }
    }
    if (filesToSend.length === 0) {
      if (mode === 'insight') {
        setError('Please attach a vertical video or photo for your Insight.');
        return;
      }
      formData.append('bgColor', postBgColor);
      if (mode === 'chronicle') {
        formData.append(
          'editorMeta',
          JSON.stringify({ bgColor: postBgColor, isTextOnly: true, text: caption.trim() })
        );
      }
    }
    if (mode === 'chronicle' && timeCapsuleEnabled && timeCapsuleUnlockAt) {
      const ts = new Date(timeCapsuleUnlockAt).getTime();
      if (Number.isFinite(ts) && ts > Date.now() + 60_000) {
        formData.append('unlockAt', String(ts));
        if (timeCapsuleTeaser.trim()) {
          formData.append('teaserCaption', timeCapsuleTeaser.trim().slice(0, 120));
        }
      }
    }
    formData.append('caption', caption.trim());
    if (mode === 'post' || mode === 'insight') {
      formData.append('isViewsPublic', String(isViewsPublic));
    }
    if (tags.length > 0) {
      formData.append(
        'taggedUsers',
        JSON.stringify(
          tags.map((tag) => ({
            userId: tag.userId,
            x: tag.x,
            y: tag.y,
          }))
        )
      );
    }

    const endpoint = mode === 'post' ? '/api/posts' : mode === 'chronicle' ? '/api/chronicles' : '/api/insights';

    try {
      await apiRequest(endpoint, { method: 'POST', body: formData });
      stopAudio();
      mediaSlides.forEach((s) => URL.revokeObjectURL(s.previewUrl));
      onCreated(mode);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await submitMediaPost();
  };

  // Post-publish "Also share to" sheet for Chronicles
  if (publishedChronicle) {
    return (
      <ChronicleAlsoShareSheet
        chronicleId={publishedChronicle.id}
        mediaUrl={publishedChronicle.mediaUrl}
        mediaKind={publishedChronicle.mediaKind}
        caption={publishedChronicle.caption}
        onDone={() => {
          setPublishedChronicle(null);
          onClose();
        }}
      />
    );
  }

  if (['sneakPeek', 'reel'].includes(mode)) {
    const handleNativePhotoPicked = (f: File | undefined) => {
      if (!f) return;
      if (f.type.startsWith('video/')) {
        setMediaSlides([{ file: f, previewUrl: URL.createObjectURL(f), kind: 'video' }]);
        setMode('post');
        return;
      }
      if (capturedPreview) {
        URL.revokeObjectURL(capturedPreview.previewUrl);
      }
      setCapturedPreview({ file: f, previewUrl: URL.createObjectURL(f), enhanced: false });
    };

    const handleCaptureShutter = async () => {
      const video = cameraVideoRef.current;
      const streamReady =
        cameraStatus === 'ready' &&
        video &&
        video.videoWidth > 0 &&
        video.videoHeight > 0 &&
        video.readyState >= 2;

      if (!streamReady) {
        // Fallback to native device camera so the user ALWAYS gets a visible photo
        nativeCameraInputRef.current?.click();
        return;
      }

      if (flashOn) {
        setScreenFlashing(true);
        // Attempt hardware torch briefly if supported
        const track = cameraStreamRef.current?.getVideoTracks?.()[0];
        if (track && 'applyConstraints' in track) {
          try {
            await track.applyConstraints({ advanced: [{ torch: true } as MediaTrackConstraintSet] });
          } catch {
            // ignore unsupported torch
          }
        }
        await new Promise((resolve) => window.setTimeout(resolve, 140));
      }

      try {
        const w = video.videoWidth;
        const h = video.videoHeight;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          nativeCameraInputRef.current?.click();
          return;
        }
        if (cameraFacing === 'user') {
          ctx.translate(w, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(video, 0, 0, w, h);

        // Quick brightness check so we never hand the user a solid black frame
        const sample = ctx.getImageData(
          Math.floor(w * 0.25),
          Math.floor(h * 0.25),
          Math.min(40, Math.floor(w * 0.5)),
          Math.min(40, Math.floor(h * 0.5))
        ).data;
        let brightnessSum = 0;
        for (let i = 0; i < sample.length; i += 4) {
          brightnessSum += sample[i] + sample[i + 1] + sample[i + 2];
        }
        const avgBrightness = brightnessSum / Math.max(1, (sample.length / 4) * 3);
        if (avgBrightness < 3) {
          setCameraError('Camera frame looked blank. Try taking the photo with your device camera.');
          nativeCameraInputRef.current?.click();
          return;
        }

        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.94)
        );
        if (!blob) {
          nativeCameraInputRef.current?.click();
          return;
        }
        const fileObj = new File([blob], `nanogram-${mode}-${Date.now()}.jpg`, { type: 'image/jpeg' });
        if (capturedPreview) {
          URL.revokeObjectURL(capturedPreview.previewUrl);
        }
        setCapturedPreview({
          file: fileObj,
          previewUrl: URL.createObjectURL(fileObj),
          enhanced: false,
        });
      } finally {
        if (flashOn) {
          const track = cameraStreamRef.current?.getVideoTracks?.()[0];
          if (track && 'applyConstraints' in track) {
            try {
              await track.applyConstraints({ advanced: [{ torch: false } as MediaTrackConstraintSet] });
            } catch {
              // ignore
            }
          }
          window.setTimeout(() => setScreenFlashing(false), 180);
        }
      }
    };

    const handleConfirmCaptured = async () => {
      if (!capturedPreview) return;
      let finalFile = capturedPreview.file;
      let finalPreviewUrl = capturedPreview.previewUrl;

      if (capturedPreview.enhanced) {
        try {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = reject;
            el.src = capturedPreview.previewUrl;
          });
          const c = document.createElement('canvas');
          c.width = img.naturalWidth || 1080;
          c.height = img.naturalHeight || 1350;
          const ctx = c.getContext('2d');
          if (ctx) {
            ctx.filter = 'contrast(1.08) saturate(1.16) brightness(1.05)';
            ctx.drawImage(img, 0, 0, c.width, c.height);
            const blob = await new Promise<Blob | null>((resolve) =>
              c.toBlob((b) => resolve(b), 'image/jpeg', 0.94)
            );
            if (blob) {
              finalFile = new File([blob], `nanogram-${mode}-${Date.now()}.jpg`, {
                type: 'image/jpeg',
              });
              finalPreviewUrl = URL.createObjectURL(finalFile);
            }
          }
        } catch {
          // keep original if canvas enhance fails
        }
      }

      void rememberPickedFiles([finalFile]);
      setMediaSlides([{ file: finalFile, previewUrl: finalPreviewUrl, kind: 'image' }]);
      setCapturedPreview(null);
      setMode('post');
    };

    return (
      <div className="fixed inset-0 z-50 bg-black text-white flex flex-col justify-between p-4 select-none">
        {/* Hidden native device camera fallback input */}
        <input
          ref={nativeCameraInputRef}
          type="file"
          accept="image/*"
          capture={cameraFacing === 'user' ? 'user' : 'environment'}
          onChange={(e) => {
            handleNativePhotoPicked(e.target.files?.[0]);
            e.target.value = '';
          }}
          className="sr-only"
        />

        {screenFlashing && (
          <div className="fixed inset-0 z-[60] bg-white pointer-events-none transition-opacity" />
        )}

        <div className="flex items-center justify-between pt-2">
          <button
            type="button"
            onClick={() => {
              if (capturedPreview) {
                URL.revokeObjectURL(capturedPreview.previewUrl);
                setCapturedPreview(null);
              } else {
                stopCameraStream();
                onClose();
              }
            }}
            aria-label="Close camera studio"
            className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center hover:bg-white/20 transition-colors"
          >
            <X className="w-5 h-5 text-white" />
          </button>
          <h2 className="font-display text-base font-bold capitalize">
            {capturedPreview
              ? 'Preview sneak peek'
              : `New ${mode === 'sneakPeek' ? 'sneak peek' : mode}`}
          </h2>
          <button
            type="button"
            onClick={() => setGridOn((v) => !v)}
            aria-label="Toggle grid"
            className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
              gridOn ? 'bg-white text-black' : 'bg-white/10 text-white hover:bg-white/20'
            }`}
          >
            <Grid className="w-5 h-5" />
          </button>
        </div>

        <div className="relative flex-1 my-3 rounded-3xl overflow-hidden bg-zinc-900 border border-white/10 flex items-center justify-center">
          {capturedPreview ? (
            <img
              src={capturedPreview.previewUrl}
              alt="Captured sneak peek"
              className="w-full h-full object-contain bg-black transition-all duration-200"
              style={{
                filter: capturedPreview.enhanced
                  ? 'contrast(1.08) saturate(1.16) brightness(1.05)'
                  : 'none',
              }}
            />
          ) : (
            <>
              <video
                ref={cameraVideoRef}
                playsInline
                muted
                autoPlay
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  void v.play().catch(() => {});
                  if (v.videoWidth > 0) setCameraStatus('ready');
                }}
                onCanPlay={(e) => {
                  if (e.currentTarget.videoWidth > 0) setCameraStatus('ready');
                }}
                onPlaying={(e) => {
                  if (e.currentTarget.videoWidth > 0) setCameraStatus('ready');
                }}
                className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
                  cameraStatus === 'ready' ? 'opacity-100' : 'opacity-0'
                }`}
                style={{ transform: cameraFacing === 'user' ? 'scaleX(-1)' : 'none' }}
              />

              {cameraStatus !== 'ready' && (
                <div className="absolute inset-0 bg-gradient-to-br from-zinc-900 via-neutral-900 to-black flex flex-col items-center justify-center p-6 text-center gap-3">
                  <div className="w-16 h-16 rounded-full bg-white/10 flex items-center justify-center">
                    <Camera className={`w-8 h-8 text-white/75 ${cameraStatus === 'loading' ? 'animate-pulse' : ''}`} />
                  </div>
                  <div className="space-y-1 max-w-xs">
                    <p className="text-sm font-semibold text-white">
                      {cameraStatus === 'loading'
                        ? 'Starting camera preview...'
                        : 'Nanogram Camera Studio'}
                    </p>
                    <p className="text-xs text-white/60">
                      {cameraError || 'Allow camera access or tap Take Photo below to snap a clear picture.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => nativeCameraInputRef.current?.click()}
                      className="px-4 py-2.5 rounded-full bg-white text-black text-xs font-bold inline-flex items-center gap-1.5 shadow-lg hover:bg-white/90"
                    >
                      <Camera className="w-4 h-4" />
                      <span>Take Photo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCameraAttempt((n) => n + 1)}
                      className="px-4 py-2.5 rounded-full bg-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-white/25"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Camera</span>
                    </button>
                  </div>
                </div>
              )}

              {gridOn && (
                <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3 border border-white/20">
                  <div className="border-r border-b border-white/20" />
                  <div className="border-r border-b border-white/20" />
                  <div className="border-b border-white/20" />
                  <div className="border-r border-b border-white/20" />
                  <div className="border-r border-b border-white/20" />
                  <div className="border-b border-white/20" />
                  <div className="border-r border-white/20" />
                  <div className="border-r border-white/20" />
                  <div />
                </div>
              )}

              <div className="absolute top-4 right-4 flex flex-col gap-3 z-20">
                <button
                  type="button"
                  onClick={() => setFlashOn((v) => !v)}
                  aria-label="Toggle flash"
                  className="w-11 h-11 rounded-full bg-black/60 backdrop-blur-md flex items-center justify-center text-white hover:bg-black/80"
                >
                  {flashOn ? (
                    <Zap className="w-5 h-5 text-amber-400 fill-amber-400" />
                  ) : (
                    <ZapOff className="w-5 h-5 text-white/70" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setCameraFacing((f) => (f === 'user' ? 'environment' : 'user'))}
                  aria-label="Flip camera"
                  className="w-11 h-11 rounded-full bg-black/60 backdrop-blur-md flex items-center justify-center text-white hover:bg-black/80"
                >
                  <RefreshCw className="w-5 h-5 text-white" />
                </button>
              </div>
            </>
          )}
        </div>

        {capturedPreview ? (
          <div className="space-y-3 pb-2">
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setCapturedPreview((prev) =>
                    prev ? { ...prev, enhanced: !prev.enhanced } : prev
                  )
                }
                className={`px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                  capturedPreview.enhanced
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                    : 'bg-white/10 border-white/15 text-white'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{capturedPreview.enhanced ? 'Enhanced' : 'Auto Enhance'}</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(capturedPreview.previewUrl);
                  setCapturedPreview(null);
                }}
                className="py-3.5 rounded-2xl bg-white/12 hover:bg-white/20 text-sm font-semibold text-white"
              >
                Retake
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmCaptured()}
                className="py-3.5 rounded-2xl bg-[#0095f6] hover:bg-[#1aa3ff] text-sm font-bold text-white"
              >
                Use Photo
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4 pb-2">
            <div className="relative flex justify-center">
              <button
                type="button"
                onClick={() => setShowAudienceMenu((v) => !v)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/15 backdrop-blur-md text-xs font-semibold text-white shadow-lg hover:bg-white/25 transition-colors"
              >
                <Users className="w-4 h-4 text-[#0095f6]" />
                <span>{audience}</span>
                <ChevronDown className="w-3.5 h-3.5 opacity-70" />
              </button>

              {showAudienceMenu && (
                <div className="absolute bottom-12 bg-[#1a1f26] border border-white/15 rounded-2xl p-2 shadow-2xl z-30 min-w-[160px] space-y-1">
                  {(['Friends', 'Public'] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => {
                        setAudience(opt);
                        setShowAudienceMenu(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors ${
                        audience === opt ? 'bg-[#0095f6] text-white' : 'hover:bg-white/10 text-white/80'
                      }`}
                    >
                      <span>{opt}</span>
                      {audience === opt && <Check className="w-3.5 h-3.5" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-around">
              <label className="p-3 rounded-2xl bg-white/10 hover:bg-white/20 cursor-pointer flex flex-col items-center gap-1 text-[11px] text-white/80">
                <input
                  type="file"
                  accept="image/*,video/*"
                  onChange={(e) => handleNativePhotoPicked(e.target.files?.[0])}
                  className="sr-only"
                />
                <ImagePlus className="w-5 h-5" />
                <span>Gallery</span>
              </label>

              <button
                type="button"
                onClick={() => void handleCaptureShutter()}
                aria-label="Capture photo"
                className="w-20 h-20 rounded-full border-4 border-white flex items-center justify-center p-1 cursor-pointer hover:scale-105 transition-transform"
              >
                <div className="w-16 h-16 rounded-full bg-white transition-transform active:scale-90" />
              </button>

              <button
                type="button"
                onClick={() => {
                  stopCameraStream();
                  setMode('post');
                }}
                className="p-3 rounded-2xl bg-white/10 hover:bg-white/25 cursor-pointer flex flex-col items-center gap-1 text-[11px] text-white"
              >
                <Plus className="w-5 h-5" />
                <span>Studio</span>
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-white/10 text-center">
              {[
                { id: 'post' as const, label: 'POST' },
                { id: 'chronicle' as const, label: 'CHRONICLE' },
                { id: 'sneakPeek' as const, label: 'SNEAK PEEKS' },
                { id: 'reel' as const, label: 'REEL' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMode(tab.id)}
                  className={`py-1.5 text-[11px] font-bold tracking-wider transition-colors ${
                    mode === tab.id ? 'text-white border-b-2 border-white' : 'text-white/50 hover:text-white/80'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  // Open 60-second video trimmer when a long video is chosen for a Chronicle
  if (trimSourceFile) {
    return (
      <VideoTrimmerModal
        file={trimSourceFile}
        maxDurationSec={60}
        onCancel={() => {
          setTrimSourceFile(null);
          setDraftNotice('Trim cancelled — pick a shorter clip or try again.');
        }}
        onTrimComplete={({ file: trimmedFile, startSec, endSec, wasEncoded }) => {
          mediaSlides.forEach((s) => URL.revokeObjectURL(s.previewUrl));
          setTrimSourceFile(null);
          setMediaSlides([{ file: trimmedFile, previewUrl: URL.createObjectURL(trimmedFile), kind: 'video' }]);
          setActiveSlideIdx(0);
          setTrimRange(wasEncoded ? null : { startSec, endSec });
          setDraftNotice(`Ready! Clip trimmed to ${Math.round(endSec - startSec)}s for your Chronicle.`);
        }}
      />
    );
  }

  // Launch full Nanogram pre-post editor when a Chronicle media file is selected
  if (mode === 'chronicle' && file && previewUrl) {
    return (
      <ChronicleEditor
        file={file}
        previewUrl={previewUrl}
        initialCaption={caption}
        submitting={submitting}
        error={error}
        onCancel={resetMedia}
        onTrimVideo={isVideoFile(file) ? () => setTrimSourceFile(file) : undefined}
        onPublish={handlePublishChronicle}
      />
    );
  }

  const isVideo = file ? isVideoFile(file) : false;
  const isPhotoStudioActive =
    mode === 'post' &&
    mediaSlides.length > 0 &&
    mediaSlides.every((s) => s.kind === 'image');
  const canAttachPhotoMusic = mode === 'post' && mediaSlides.some((s) => s.kind === 'image') && !isVideo;
  const formatClipTime = (sec: number) => {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, '0')}`;
  };
  const draftAudioPlaying = playingId === 'post-draft';

  if (isPhotoStudioActive) {
    return (
      <>
        <PhotoPostStudio
          slides={mediaSlides}
          caption={caption}
          location={location}
          tags={tags}
          selectedSong={selectedSong}
          playingAudio={playingId !== null}
          audioCurrentTime={audioCurrentTime}
          submitting={submitting}
          error={error}
          draftNotice={draftNotice}
          draftBusy={draftBusy}
          aiCaptionBusy={aiCaptionBusy}
          totalDraftsCount={totalDraftsCount}
          onChangeSlides={setMediaSlides}
          onAddSlides={handleFileChange}
          onChangeCaption={setCaption}
          onChangeLocation={setLocation}
          onChangeTags={setTags}
          onSelectSong={(track) => {
            if (!track) stopAudio();
            setSelectedSong(track);
          }}
          onToggleSongPreview={(track) =>
            toggleStream(
              'post-draft',
              track.previewUrl,
              track.clipStartSec ?? 0,
              track.clipLengthSec ?? 15
            )
          }
          onOpenSongPicker={(openTrimmer) => {
            setOpenTrimmerOnPick(openTrimmer);
            setSongPickerOpen(true);
          }}
          onSaveDraft={() => void handleSaveDraft()}
          onGenerateAiCaption={() => void handleGenerateAiCaption()}
          onToggleDraftsDrawer={() => setShowDrafts((v) => !v)}
          onCancel={resetMedia}
          onPublish={(payload) => void submitMediaPost(payload)}
        />

        {showDrafts && (
          <div
            className="fixed inset-0 z-[70] bg-black/75 flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setShowDrafts(false)}
          >
            <div
              className="w-full sm:max-w-md bg-[#12161c] text-white border border-white/10 rounded-t-3xl sm:rounded-2xl p-4 space-y-3 max-h-[70vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Saved Drafts ({totalDraftsCount})</h3>
                <button
                  type="button"
                  onClick={() => setShowDrafts(false)}
                  aria-label="Close drafts"
                  className="p-1.5 rounded-full hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {totalDraftsCount === 0 ? (
                <p className="text-xs text-white/60 text-center py-6">No saved drafts yet.</p>
              ) : (
                <div className="space-y-2">
                  {offlineDrafts.map((draft) => (
                    <div
                      key={draft.id}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white/5 border border-white/10"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setCaption(draft.caption);
                          setShowDrafts(false);
                          setDraftNotice('Loaded offline draft.');
                        }}
                        className="text-left flex-1 min-w-0"
                      >
                        <div className="text-[10px] uppercase tracking-wide text-white/50">Device draft</div>
                        <div className="text-xs truncate">{draft.caption || '(empty caption)'}</div>
                      </button>
                      <button
                        type="button"
                        disabled={draftBusy}
                        onClick={() => void handleDeleteDraft(draft.id, true)}
                        className="p-1.5 text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                  {drafts.map((draft) => (
                    <div
                      key={draft.id}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white/5 border border-white/10"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setCaption(draft.caption);
                          setShowDrafts(false);
                          setDraftNotice('Loaded cloud draft.');
                        }}
                        className="text-left flex-1 min-w-0"
                      >
                        <div className="text-[10px] uppercase tracking-wide text-white/50">Cloud draft</div>
                        <div className="text-xs truncate">{draft.caption || '(empty caption)'}</div>
                      </button>
                      <button
                        type="button"
                        disabled={draftBusy}
                        onClick={() => void handleDeleteDraft(draft.id, false)}
                        className="p-1.5 text-rose-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        <SongPickerSheet
          open={songPickerOpen}
          initialSong={selectedSong}
          initialLyrics={songLyrics}
          initialOpenTrimmer={openTrimmerOnPick}
          playingId={playingId}
          audioCurrentTime={audioCurrentTime}
          audioDuration={audioDuration}
          onToggleStream={toggleStream}
          onStopAudio={stopAudio}
          onSeekPreview={seekPreview}
          onClose={() => {
            stopAudio();
            setSongPickerOpen(false);
          }}
          onConfirmSong={(track, lyrics) => {
            stopAudio();
            setSelectedSong(track);
            setSongLyrics(lyrics);
            setSongPickerOpen(false);
          }}
        />
      </>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => {
        stopAudio();
        onClose();
      }}
    >
      <div
        className="w-full sm:max-w-lg ng-surface border rounded-t-3xl sm:rounded-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">Share something new</h2>
          <button
            type="button"
            onClick={() => {
              stopAudio();
              onClose();
            }}
            aria-label="Close creator"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl ng-muted hover:opacity-80"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Segmented Control */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-xl ng-surface-alt border ng-border">
          {[
            { id: 'post' as const, label: 'Post', icon: ImagePlus },
            { id: 'sneakPeek' as const, label: 'Sneak Peek', icon: Camera },
            { id: 'chronicle' as const, label: 'Chronicle', icon: Clock },
            { id: 'insight' as const, label: 'Insight', icon: Clapperboard },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  if (tab.id !== 'post') stopAudio();
                  setMode(tab.id);
                  setTaggingMode(false);
                  setPendingPin(null);
                  setShowDrafts(false);
                }}
                className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px]"
                style={{
                  backgroundColor: active ? 'var(--ng-surface)' : 'transparent',
                  color: active ? 'var(--ng-text)' : 'var(--ng-text-muted)',
                  boxShadow: active ? 'var(--ng-shadow)' : 'none',
                }}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>


        <div className="flex items-center justify-between gap-2">
          <p className="text-xs ng-muted">
            {mode === 'post' && 'Photos or videos published to the main feed. Tap the image to tag people or type @ to mention.'}
            {mode === 'chronicle' && 'Pick a photo or video to open the full Chronicle editor with filters, text, drawing, stickers, polls, and music.'}
            {mode === 'insight' && 'Full-height vertical video or visual clip featured in the Insights tab.'}
          </p>
          <button
            type="button"
            onClick={() => setShowDrafts((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border ng-border ng-surface-alt text-[11px] font-semibold shrink-0 hover:opacity-85"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Drafts ({totalDraftsCount})</span>
          </button>
        </div>

        {showDrafts && (
          <div className="p-3 rounded-xl border ng-border ng-surface-alt space-y-2 max-h-48 overflow-y-auto">
            {totalDraftsCount === 0 ? (
              <p className="text-xs ng-muted text-center py-2">
                No saved drafts yet. Drafts save offline too when mobile data is off.
              </p>
            ) : (
              <>
                {offlineDrafts.map((draft) => (
                  <div
                    key={draft.id}
                    className="flex items-start justify-between gap-2 p-2.5 rounded-lg ng-surface border ng-border"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMode(draft.mode);
                        setCaption(draft.caption);
                        setShowDrafts(false);
                        setDraftNotice('Loaded offline draft.');
                      }}
                      className="text-left flex-1 min-w-0"
                    >
                      <div className="text-[10px] font-semibold uppercase tracking-wide ng-muted">
                        {draft.mode} · Saved on device
                      </div>
                      <div className="text-xs truncate">{draft.caption || '(empty caption)'}</div>
                    </button>
                    <button
                      type="button"
                      disabled={draftBusy}
                      onClick={() => void handleDeleteDraft(draft.id, true)}
                      aria-label="Delete offline draft"
                      className="p-1.5 rounded-lg ng-muted hover:opacity-100 shrink-0"
                      style={{ color: 'var(--ng-danger)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                {drafts.map((draft) => (
                  <div
                    key={draft.id}
                    className="flex items-start justify-between gap-2 p-2.5 rounded-lg ng-surface border ng-border"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMode(draft.mode);
                        setCaption(draft.caption);
                        setShowDrafts(false);
                        setDraftNotice('Loaded cloud draft.');
                      }}
                      className="text-left flex-1 min-w-0"
                    >
                      <div className="text-[10px] font-semibold uppercase tracking-wide ng-muted">
                        {draft.mode} · Cloud
                      </div>
                      <div className="text-xs truncate">{draft.caption || '(empty caption)'}</div>
                    </button>
                    <button
                      type="button"
                      disabled={draftBusy}
                      onClick={() => void handleDeleteDraft(draft.id, false)}
                      aria-label="Delete draft"
                      className="p-1.5 rounded-lg ng-muted hover:opacity-100 shrink-0"
                      style={{ color: 'var(--ng-danger)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {previewUrl ? (
            <div className="space-y-2">
              <div
                ref={previewContainerRef}
                onClick={handlePreviewTap}
                className={`w-full rounded-2xl border ng-border overflow-hidden relative select-none ${
                  mode === 'insight' ? 'aspect-[4/5] max-h-[340px]' : 'aspect-[4/3] max-h-[300px]'
                } ${taggingMode ? 'cursor-crosshair' : ''} bg-black/10`}
              >
                {isVideo ? (
                  <video src={previewUrl} controls={!taggingMode} className="w-full h-full object-contain bg-black" />
                ) : (
                  <img src={previewUrl} alt="Upload preview" className="w-full h-full object-contain bg-black" />
                )}

                {/* Draggable tag pins (move anywhere so they never cover the subject) */}
                {tags.map((tag) => {
                  const isDragging = draggingUserId === tag.userId;
                  return (
                    <div
                      key={tag.userId}
                      role="group"
                      aria-label={`Tag @${tag.username} — drag to move`}
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        try {
                          e.currentTarget.setPointerCapture(e.pointerId);
                        } catch {
                          // ignore if unsupported
                        }
                        draggingTagRef.current = {
                          userId: tag.userId,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          moved: false,
                        };
                        setDraggingUserId(tag.userId);
                      }}
                      onPointerMove={(e) => {
                        const active = draggingTagRef.current;
                        const container = previewContainerRef.current;
                        if (!active || active.userId !== tag.userId || !container) return;
                        const dist = Math.hypot(e.clientX - active.startClientX, e.clientY - active.startClientY);
                        if (dist > 3) active.moved = true;
                        const rect = container.getBoundingClientRect();
                        if (!rect.width || !rect.height) return;
                        const nx = Math.min(0.94, Math.max(0.06, (e.clientX - rect.left) / rect.width));
                        const ny = Math.min(0.92, Math.max(0.08, (e.clientY - rect.top) / rect.height));
                        setTags((prev) =>
                          prev.map((item) => (item.userId === tag.userId ? { ...item, x: nx, y: ny } : item))
                        );
                      }}
                      onPointerUp={(e) => {
                        const active = draggingTagRef.current;
                        if (active?.moved) {
                          suppressNextTapRef.current = true;
                          window.setTimeout(() => {
                            suppressNextTapRef.current = false;
                          }, 120);
                        }
                        draggingTagRef.current = null;
                        setDraggingUserId(null);
                        try {
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        } catch {
                          // ignore
                        }
                      }}
                      onPointerCancel={() => {
                        draggingTagRef.current = null;
                        setDraggingUserId(null);
                      }}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 pl-1.5 pr-1 py-1 rounded-lg bg-black/85 text-white text-[11px] font-semibold flex items-center gap-1 shadow-lg touch-none select-none z-20 transition-transform ${
                        isDragging ? 'scale-110 ring-2 ring-[#5b9bff] cursor-grabbing' : 'cursor-grab hover:bg-black'
                      }`}
                      style={{ left: `${tag.x * 100}%`, top: `${tag.y * 100}%` }}
                    >
                      <GripVertical className="w-3 h-3 text-white/60 shrink-0" />
                      <span className="whitespace-nowrap">@{tag.username}</span>
                      <button
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          setTags((prev) => prev.filter((item) => item.userId !== tag.userId));
                        }}
                        aria-label={`Remove @${tag.username}`}
                        className="w-4 h-4 rounded-full bg-white/15 hover:bg-rose-500 flex items-center justify-center ml-0.5 shrink-0"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  );
                })}

                {/* Active pending pin */}
                {pendingPin && (
                  <span
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 border-white bg-[#0095f6] shadow-lg animate-pulse z-10"
                    style={{ left: `${pendingPin.x * 100}%`, top: `${pendingPin.y * 100}%` }}
                  />
                )}

                {taggingMode ? (
                  <div className="pointer-events-none absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/75 text-white text-[11px] font-medium z-10">
                    Tap photo to drop a pin · drag tags to move
                  </div>
                ) : tags.length > 0 ? (
                  <div className="pointer-events-none absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/70 text-white text-[11px] font-medium z-10">
                    Drag any @tag to reposition
                  </div>
                ) : null}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (mode === 'post' && mediaSlides.length > 1) {
                      const target = mediaSlides[activeSlideIdx];
                      if (target) URL.revokeObjectURL(target.previewUrl);
                      setMediaSlides((prev) => prev.filter((_, idx) => idx !== activeSlideIdx));
                      setActiveSlideIdx((idx) => Math.max(0, idx - 1));
                    } else {
                      resetMedia();
                    }
                  }}
                  aria-label="Remove media"
                  className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-black/85 z-20"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* FrameStack Multi-slide strip (Post mode) */}
              {mode === 'post' && (
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
                  {mediaSlides.map((slide, idx) => (
                    <button
                      key={slide.previewUrl}
                      type="button"
                      onClick={() => setActiveSlideIdx(idx)}
                      className={`relative w-12 h-12 rounded-xl overflow-hidden shrink-0 border-2 transition-all ${
                        idx === activeSlideIdx ? 'border-[#0095f6]' : 'border-transparent opacity-70'
                      }`}
                    >
                      {slide.kind === 'video' ? (
                        <video src={slide.previewUrl} muted className="w-full h-full object-cover" />
                      ) : (
                        <img src={slide.previewUrl} alt={`Slide ${idx + 1}`} className="w-full h-full object-cover" />
                      )}
                      <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/70 text-[9px] text-white font-mono-num">
                        {idx + 1}
                      </span>
                    </button>
                  ))}
                  {mediaSlides.length < 6 && (
                    <label className="w-12 h-12 rounded-xl border border-dashed ng-border ng-surface-alt flex flex-col items-center justify-center cursor-pointer shrink-0 hover:opacity-85">
                      <input
                        type="file"
                        multiple
                        accept="image/*,video/*"
                        onChange={handleFileChange}
                        className="sr-only"
                      />
                      <Plus className="w-4 h-4 ng-muted" />
                      <span className="text-[9px] ng-muted">{mediaSlides.length}/6</span>
                    </label>
                  )}
                </div>
              )}

              {/* Photo Post Music & Trim Live Pre-Listen Bar */}
              {canAttachPhotoMusic && selectedSong && (
                <div className="p-3 rounded-xl border ng-border ng-surface-alt space-y-2">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        toggleStream(
                          'post-draft',
                          selectedSong.previewUrl,
                          selectedSong.clipStartSec ?? 0,
                          selectedSong.clipLengthSec ?? 15
                        )
                      }
                      aria-label={draftAudioPlaying ? 'Pause music preview' : 'Listen to trimmed music'}
                      className="relative w-11 h-11 rounded-lg overflow-hidden shrink-0 bg-black/30 flex items-center justify-center"
                    >
                      {selectedSong.coverUrl ? (
                        <img src={selectedSong.coverUrl} alt={selectedSong.title} className="w-full h-full object-cover" />
                      ) : (
                        <Music className="w-5 h-5 ng-muted" />
                      )}
                      <span className="absolute inset-0 bg-black/45 flex items-center justify-center text-white">
                        {draftAudioPlaying ? <Pause className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white ml-0.5" />}
                      </span>
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate">{selectedSong.title}</div>
                      <div className="text-[11px] ng-muted truncate">
                        {selectedSong.artist} · {formatClipTime(selectedSong.clipStartSec ?? 0)}–
                        {formatClipTime((selectedSong.clipStartSec ?? 0) + (selectedSong.clipLengthSec ?? 15))} (
                        {selectedSong.clipLengthSec ?? 15}s)
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenTrimmerOnPick(true);
                        setSongPickerOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border ng-border ng-surface text-[11px] font-semibold shrink-0 hover:opacity-85 min-h-[34px]"
                    >
                      <Scissors className="w-3.5 h-3.5" />
                      <span>Trim</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        stopAudio();
                        setSelectedSong(null);
                        setSongLyrics('');
                      }}
                      aria-label="Remove music"
                      className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg ng-muted hover:opacity-100 shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {draftAudioPlaying && (
                    <div className="h-1 w-full rounded-full bg-black/15 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-[width] duration-150"
                        style={{
                          backgroundColor: 'var(--ng-brand-blue)',
                          width: `${Math.min(
                            100,
                            Math.max(
                              4,
                              ((audioCurrentTime - (selectedSong.clipStartSec ?? 0)) /
                                Math.max(1, selectedSong.clipLengthSec ?? 15)) *
                                100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                  )}
                  {audioError && <p className="text-[11px] text-rose-500">{audioError}</p>}
                </div>
              )}

              {/* People tagging & Photo Music toolbar */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next = !taggingMode;
                    setTaggingMode(next);
                    if (!next) {
                      setPendingPin(null);
                      setTagSearch('');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors min-h-[36px]"
                  style={{
                    backgroundColor: taggingMode ? 'var(--ng-brand-blue)' : 'var(--ng-surface-alt)',
                    color: taggingMode ? '#ffffff' : 'var(--ng-text)',
                    borderColor: taggingMode ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
                  }}
                >
                  <Tag className="w-3.5 h-3.5" />
                  <span>{taggingMode ? 'Done tagging' : 'Tag people'}</span>
                </button>

                {canAttachPhotoMusic && !selectedSong && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenTrimmerOnPick(true);
                      setSongPickerOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border ng-border ng-surface-alt hover:opacity-85 transition-opacity min-h-[36px]"
                  >
                    <Music className="w-3.5 h-3.5" />
                    <span>Add music</span>
                  </button>
                )}

                {tags.map((tag) => (
                  <span
                    key={tag.userId}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border ng-border ng-surface-alt"
                  >
                    @{tag.username}
                    <button
                      type="button"
                      onClick={() => setTags((prev) => prev.filter((item) => item.userId !== tag.userId))}
                      aria-label={`Remove tag @${tag.username}`}
                      className="ng-muted hover:opacity-100"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>

              {/* Tag user search popover */}
              {(pendingPin || taggingMode) && (
                <div className="space-y-1.5 p-3 rounded-xl border ng-border ng-surface-alt">
                  <div className="flex items-center justify-between text-[11px] ng-muted">
                    <span>
                      {pendingPin
                        ? 'Search who to tag at this pin'
                        : 'Search a member (or tap the photo first to place the pin)'}
                    </span>
                    {pendingPin && (
                      <button
                        type="button"
                        onClick={() => setPendingPin(null)}
                        className="font-semibold hover:opacity-80"
                      >
                        Cancel pin
                      </button>
                    )}
                  </div>
                  <input
                    type="search"
                    value={tagSearch}
                    onChange={(e) => setTagSearch(e.target.value)}
                    placeholder="Search username or name..."
                    className="w-full px-3 py-2 rounded-lg border ng-border ng-surface text-xs outline-none"
                    style={{ color: 'var(--ng-text)' }}
                  />
                  <MentionDropdown query={tagSearch} onSelect={handleAddTagUser} />
                </div>
              )}
            </div>
          ) : mediaSlides.length === 0 ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="text-xs font-semibold ng-muted">Choose post background style</div>
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1">
                  {[
                    { label: 'Ocean', value: 'linear-gradient(135deg, #06b6d4 0%, #2563eb 60%, #4f46e5 100%)' },
                    { label: 'Berry', value: 'linear-gradient(135deg, #ec4899 0%, #9333ea 55%, #4f46e5 100%)' },
                    { label: 'Emerald', value: 'linear-gradient(135deg, #10b981 0%, #0d9488 60%, #0284c7 100%)' },
                    { label: 'Sunset', value: 'linear-gradient(135deg, #f97316 0%, #ec4899 55%, #db2777 100%)' },
                    { label: 'Purple', value: 'linear-gradient(135deg, #6366f1 0%, #a855f7 100%)' },
                    { label: 'Crimson', value: 'linear-gradient(135deg, #ef4444 0%, #b91c1c 100%)' },
                    { label: 'Sunshine', value: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)' },
                    { label: 'Noir', value: 'linear-gradient(135deg, #27272a 0%, #09090b 100%)' },
                  ].map((bg) => (
                    <button
                      key={bg.label}
                      type="button"
                      onClick={() => setPostBgColor(bg.value)}
                      className={`w-9 h-9 rounded-full shrink-0 border-2 transition-all shadow-sm ${
                        postBgColor === bg.value ? 'border-white scale-110 ring-2 ring-[#0095f6]' : 'border-transparent opacity-80 hover:opacity-100'
                      }`}
                      style={{ background: bg.value }}
                      title={bg.label}
                    />
                  ))}
                </div>
              </div>

              <div
                className="w-full aspect-[4/3] max-h-[220px] rounded-2xl p-6 flex items-center justify-center text-center shadow-inner relative overflow-hidden"
                style={{ background: postBgColor }}
              >
                <p className="text-white text-lg sm:text-xl font-bold tracking-tight leading-snug drop-shadow">
                  {caption.trim() || 'Type your text below to post with this background...'}
                </p>
              </div>

              <DeviceGalleryPicker
                multiple={mode === 'post'}
                maxSelection={6}
                modeLabel={mode === 'chronicle' ? 'Chronicle' : mode === 'insight' ? 'Insight' : 'post'}
                onSelectFiles={applySelectedFiles}
                onOpenCamera={() => {
                  stopAudio();
                  setMode('sneakPeek');
                }}
              />
            </div>
          ) : (
            <DeviceGalleryPicker
              multiple={mode === 'post'}
              maxSelection={6}
              modeLabel={mode === 'chronicle' ? 'Chronicle' : mode === 'insight' ? 'Insight' : 'post'}
              onSelectFiles={applySelectedFiles}
              onOpenCamera={() => {
                stopAudio();
                setMode('sneakPeek');
              }}
            />
          )}

          {/* Quick caption templates + Nano AI writer */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <button
              type="button"
              disabled={aiCaptionBusy}
              onClick={() => void handleGenerateAiCaption()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--ng-brand-blue)',
                color: '#ffffff',
              }}
            >
              <Sparkles className={`w-3 h-3 ${aiCaptionBusy ? 'animate-pulse' : ''}`} />
              <span>{aiCaptionBusy ? 'Writing...' : 'Write with Nano AI'}</span>
            </button>
            {[
              { label: 'Daily vibe', text: 'Current mood and daily vibe ✨ #dailyvibe' },
              { label: 'Now playing', text: 'This track has been on repeat all day 🎧 #nowplaying' },
              { label: 'Throwback', text: 'Taking it back to a favorite moment 📸 #throwback' },
              { label: 'Grateful', text: 'Small wins and good energy today 🙌 #grateful' },
            ].map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                onClick={() => setCaption((prev) => (prev.trim() ? `${prev.trim()} ${tpl.text}` : tpl.text).slice(0, 600))}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium border ng-border ng-surface-alt shrink-0 hover:opacity-80 transition-opacity"
                style={{ color: 'var(--ng-text-muted)' }}
              >
                + {tpl.label}
              </button>
            ))}
          </div>

          {/* Caption with @mention autocomplete */}
          <div className="space-y-1.5 relative">
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              rows={3}
              maxLength={600}
              placeholder="Write a caption... Use @username to mention or #hashtag"
              className="w-full px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-sm outline-none resize-none"
              style={{ color: 'var(--ng-text)' }}
            />
            {mentionQuery !== null && (
              <MentionDropdown
                query={mentionQuery}
                onSelect={(selected) => setCaption((prev) => applyMentionSelection(prev, selected.username))}
              />
            )}
          </div>

          {mode === 'post' && (
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <MapPin className="w-4 h-4 ng-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  maxLength={80}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Add location (optional)"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt text-xs outline-none min-h-[40px]"
                  style={{ color: 'var(--ng-text)' }}
                />
              </div>
              <button
                type="button"
                disabled={locatingGps}
                onClick={() => {
                  setLocatingGps(true);
                  setError('');
                  void requestCurrentLocationLabel()
                    .then((res) => {
                      if (res.ok) setLocation(res.label);
                      else setError(res.error);
                    })
                    .finally(() => setLocatingGps(false));
                }}
                className="px-3 py-2.5 rounded-xl border ng-border ng-surface-alt text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 min-h-[40px] hover:opacity-90 disabled:opacity-50"
                style={{ color: '#00D4FF' }}
              >
                <MapPin className={`w-3.5 h-3.5 ${locatingGps ? 'animate-pulse' : ''}`} />
                <span>{locatingGps ? 'Locating…' : 'Use GPS'}</span>
              </button>
            </div>
          )}

          {mode === 'chronicle' && (
            <div
              className="rounded-2xl border p-3.5 space-y-3"
              style={{
                backgroundColor: timeCapsuleEnabled ? 'rgba(0,212,255,0.08)' : 'var(--ng-surface-alt)',
                borderColor: timeCapsuleEnabled ? 'rgba(0,212,255,0.38)' : 'var(--ng-border)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4" style={{ color: '#00D4FF' }} />
                  <div>
                    <div className="text-xs font-bold">Time-Capsule Lock</div>
                    <div className="text-[10.5px] ng-muted">Lock this Chronicle until a future reveal time</div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={timeCapsuleEnabled}
                  onClick={() => setTimeCapsuleEnabled((v) => !v)}
                  className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${
                    timeCapsuleEnabled ? 'bg-[#00D4FF]' : 'bg-white/15'
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                      timeCapsuleEnabled ? 'translate-x-5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
              {timeCapsuleEnabled && (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {[
                      { label: '+1 Hour', ms: 3600_000 },
                      { label: '+6 Hours', ms: 6 * 3600_000 },
                      { label: 'Tomorrow', ms: 24 * 3600_000 },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          const d = new Date(Date.now() + preset.ms);
                          setTimeCapsuleUnlockAt(
                            new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
                          );
                        }}
                        className="px-2.5 py-1 rounded-full text-[11px] font-semibold border border-[#00D4FF]/35 bg-[#00D4FF]/10 text-[#00D4FF] hover:bg-[#00D4FF]/20"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="datetime-local"
                    value={timeCapsuleUnlockAt}
                    onChange={(e) => setTimeCapsuleUnlockAt(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border ng-border bg-black/20 text-xs outline-none"
                    style={{ color: 'var(--ng-text)' }}
                  />
                  <input
                    type="text"
                    maxLength={120}
                    value={timeCapsuleTeaser}
                    onChange={(e) => setTimeCapsuleTeaser(e.target.value)}
                    placeholder="Teaser hint shown while locked (optional)"
                    className="w-full px-3 py-2 rounded-xl border ng-border bg-black/20 text-xs outline-none"
                    style={{ color: 'var(--ng-text)' }}
                  />
                </div>
              )}
            </div>
          )}

          {(mode === 'post' || mode === 'insight') && (
            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border ng-border ng-surface-alt">
              <div className="min-w-0">
                <div className="text-xs font-semibold">Show view count to everyone</div>
                <div className="text-[11px] ng-muted">
                  {isViewsPublic ? 'Public — everyone sees total views live' : 'Private — only you can see views & viewers'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isViewsPublic}
                onClick={() => setIsViewsPublic((v) => !v)}
                className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${
                  isViewsPublic ? 'bg-[#00D4FF]' : 'bg-white/15'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
                    isViewsPublic ? 'translate-x-5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
          )}

          {draftNotice && (
            <p className="text-xs px-3 py-2 rounded-lg" style={{ color: 'var(--ng-brand-blue)', backgroundColor: 'var(--ng-surface-alt)' }}>
              {draftNotice}
            </p>
          )}

          {error && (
            <p className="text-xs px-3 py-2 rounded-lg" style={{ color: 'var(--ng-danger)', backgroundColor: 'var(--ng-danger-bg)' }}>
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={draftBusy || !caption.trim()}
              onClick={() => void handleSaveDraft()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold border ng-border ng-surface-alt disabled:opacity-45 min-h-[44px]"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{draftBusy ? 'Saving...' : 'Save draft'}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  stopAudio();
                  onClose();
                }}
                className="px-4 py-2.5 rounded-xl text-sm font-semibold border ng-border min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || (!file && !caption.trim())}
                className="px-5 py-2.5 rounded-xl text-sm font-semibold ng-btn-primary disabled:opacity-45 min-h-[44px]"
              >
                {submitting ? 'Publishing...' : `Publish ${mode === 'post' ? 'Post' : mode === 'chronicle' ? 'Chronicle' : 'Insight'}`}
              </button>
            </div>
          </div>
        </form>
      </div>

      <SongPickerSheet
        open={songPickerOpen}
        initialSong={selectedSong}
        initialLyrics={songLyrics}
        initialOpenTrimmer={openTrimmerOnPick}
        playingId={playingId}
        audioCurrentTime={audioCurrentTime}
        audioDuration={audioDuration}
        onToggleStream={toggleStream}
        onStopAudio={stopAudio}
        onSeekPreview={seekPreview}
        onClose={() => {
          stopAudio();
          setSongPickerOpen(false);
        }}
        onConfirmSong={(track, lyrics) => {
          stopAudio();
          setSelectedSong(track);
          setSongLyrics(lyrics);
          setSongPickerOpen(false);
        }}
      />
    </div>
  );
}
