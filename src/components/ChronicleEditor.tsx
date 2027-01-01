import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  AtSign,
  BarChart2,
  CalendarClock,
  Check,
  FlipHorizontal2,
  Hash,
  MapPin,
  MessageSquarePlus,
  Music,
  Paintbrush,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Star,
  Sticker,
  Trash2,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  ChronicleDrawStroke,
  ChronicleEditorMeta,
  ChroniclePoll,
  ChronicleStickerOverlay,
  ChronicleTextOverlay,
} from '../types';
import { ChronicleShareSheet } from './ChronicleShareSheets';
import { MentionDropdown, type SearchableUser } from './RichText';

export interface ChronicleEditorResult {
  file: File;
  caption: string;
  editorMeta: ChronicleEditorMeta;
  audience: 'public' | 'close_friends';
  crosspostEcho?: boolean;
  poll: Pick<ChroniclePoll, 'question' | 'optionA' | 'optionB'> | null;
  music: {
    trackTitle: string;
    artist: string;
    audioUrl: string;
  } | null;
}

interface ChronicleEditorProps {
  file: File;
  previewUrl: string;
  initialCaption: string;
  submitting: boolean;
  error: string;
  onCancel: () => void;
  onTrimVideo?: () => void;
  onPublish: (result: ChronicleEditorResult) => void;
}

type EditorTool = 'filters' | 'text' | 'draw' | 'stickers' | 'music' | 'crop';
type BrushKind = 'pen' | 'highlighter' | 'neon';

interface DrawStroke {
  points: Array<{ x: number; y: number }>;
  color: string;
  size: number;
  kind: BrushKind;
}

const FILTER_PRESETS = [
  { name: 'Original', css: 'none' },
  { name: 'Warm', css: 'sepia(0.22) saturate(1.25) brightness(1.04)' },
  { name: 'Cool', css: 'hue-rotate(15deg) saturate(1.05) contrast(1.06)' },
  { name: 'Vintage', css: 'sepia(0.45) contrast(0.95) brightness(1.05)' },
  { name: 'Dramatic', css: 'contrast(1.32) saturate(0.88) brightness(0.95)' },
  { name: 'B&W', css: 'grayscale(1) contrast(1.15)' },
  { name: 'Fade', css: 'contrast(0.85) brightness(1.12) saturate(0.82)' },
  { name: 'Vivid', css: 'saturate(1.55) contrast(1.1)' },
  { name: 'Cinema', css: 'contrast(1.2) saturate(1.15) sepia(0.14)' },
  { name: 'Golden', css: 'sepia(0.28) saturate(1.4) brightness(1.06) contrast(1.05)' },
] as const;

const COLORS = [
  '#ffffff',
  '#111111',
  '#ff3040',
  '#fa7e1e',
  '#ffd600',
  '#22c55e',
  '#0095f6',
  '#a855f7',
  '#ec4899',
  '#38bdf8',
];

const QUICK_EMOJIS = [
  '🔥', '❤️', '😍', '😂', '✨', '🎉',
  '💯', '🙌', '🥹', '😎', '🤩', '🥳',
  '☀️', '🌙', '💫', '🎶', '📍', '☕',
];

function getFontFamily(style: ChronicleTextOverlay['fontStyle']): string {
  switch (style) {
    case 'modern':
      return 'ui-sans-serif, system-ui, sans-serif';
    case 'typewriter':
      return 'ui-monospace, SFMono-Regular, Menlo, monospace';
    case 'strong':
      return 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif';
    case 'neon':
      return 'ui-rounded, system-ui, sans-serif';
    default:
      return 'Georgia, "Times New Roman", serif';
  }
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function isChronicleVideoFile(f: File): boolean {
  if (f.type.startsWith('video/')) return true;
  return /\.(mp4|mov|webm|mkv|m4v|3gp|3g2|avi|ogv|mpeg|mpg|ts)$/i.test(f.name || '');
}

function formatSecLabel(sec: number): string {
  const clean = Math.max(0, Math.floor(sec));
  const m = Math.floor(clean / 60);
  const s = clean % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function ChronicleEditor({
  file,
  previewUrl,
  initialCaption,
  submitting,
  error,
  onCancel,
  onTrimVideo,
  onPublish,
}: ChronicleEditorProps) {
  const isVideo = isChronicleVideoFile(file);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeStrokeRef = useRef<ChronicleDrawStroke | null>(null);

  const [tool, setTool] = useState<EditorTool>('filters');
  const [caption, setCaption] = useState(initialCaption);
  const [audience, setAudience] = useState<'public' | 'close_friends'>('public');
  const [shareSheetOpen, setShareSheetOpen] = useState(false);
  const [crosspostEcho, setCrosspostEcho] = useState(false);
  const [previewMuted, setPreviewMuted] = useState(false);
  const [videoPlaying, setVideoPlaying] = useState(true);
  const [videoTimeSec, setVideoTimeSec] = useState(0);
  const [videoDurationSec, setVideoDurationSec] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [muteVideoAudio, setMuteVideoAudio] = useState(false);

  // Filter & adjustments
  const [presetIndex, setPresetIndex] = useState(0);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [saturation, setSaturation] = useState(100);
  const [blur, setBlur] = useState(0);
  const [vignette, setVignette] = useState(0);

  // Transform / Crop & Duration
  const [rotation, setRotation] = useState(0);
  const [flipX, setFlipX] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [fitMode, setFitMode] = useState<'cover' | 'contain'>('contain');
  const [userPickedFit, setUserPickedFit] = useState(false);
  const [durationSec, setDurationSec] = useState<number>(8);

  // Text overlays
  const [texts, setTexts] = useState<ChronicleTextOverlay[]>([]);
  const [textDraft, setTextDraft] = useState('');
  const [textColor, setTextColor] = useState('#ffffff');
  const [textBg, setTextBg] = useState<ChronicleTextOverlay['bgStyle']>('translucent');
  const [textFont, setTextFont] = useState<ChronicleTextOverlay['fontStyle']>('modern');
  const [textAlign, setTextAlign] = useState<ChronicleTextOverlay['align']>('center');
  const [textSize, setTextSize] = useState(26);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);

  // Drawing strokes
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);
  const [brushColor, setBrushColor] = useState('#ffffff');
  const [brushSize, setBrushSize] = useState(6);
  const [brushKind, setBrushKind] = useState<BrushKind>('pen');

  // Stickers & interactive poll
  const [stickers, setStickers] = useState<ChronicleStickerOverlay[]>([]);
  const [stickerTab, setStickerTab] = useState<'quick' | 'mention' | 'location' | 'poll' | 'question' | 'hashtag'>('quick');
  const [mentionQuery, setMentionQuery] = useState('');
  const [locationInput, setLocationInput] = useState('');
  const [hashtagInput, setHashtagInput] = useState('');
  const [questionInput, setQuestionInput] = useState('');
  const [pollEnabled, setPollEnabled] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptionA, setPollOptionA] = useState('Yes');
  const [pollOptionB, setPollOptionB] = useState('No');
  const [pollPos, setPollPos] = useState<{ x: number; y: number }>({ x: 50, y: 60 });

  // Music
  const [musicQuery, setMusicQuery] = useState('');
  const [musicBusy, setMusicBusy] = useState(false);
  const [musicError, setMusicError] = useState('');
  const [musicResults, setMusicResults] = useState<
    Array<{ trackName: string; artistName: string; previewUrl: string }>
  >([]);
  const [selectedMusic, setSelectedMusic] = useState<{
    trackTitle: string;
    artist: string;
    audioUrl: string;
  } | null>(null);

  // Dragging state
  const draggingRef = useRef<{
    kind: 'text' | 'sticker' | 'poll';
    id: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, previewUrl]);

  const filterCss = useMemo(() => {
    const preset = FILTER_PRESETS[presetIndex].css;
    const parts: string[] = [];
    if (preset !== 'none') parts.push(preset);
    if (brightness !== 100) parts.push(`brightness(${brightness}%)`);
    if (contrast !== 100) parts.push(`contrast(${contrast}%)`);
    if (saturation !== 100) parts.push(`saturate(${saturation}%)`);
    if (blur > 0) parts.push(`blur(${blur}px)`);
    return parts.length > 0 ? parts.join(' ') : 'none';
  }, [presetIndex, brightness, contrast, saturation, blur]);

  // Redraw canvas whenever strokes change
  const redrawCanvas = useCallback((allStrokes: DrawStroke[]) => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (const stroke of allStrokes) {
      if (stroke.points.length < 2) continue;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = stroke.size;
      if (stroke.kind === 'highlighter') {
        ctx.globalAlpha = 0.42;
        ctx.strokeStyle = stroke.color;
      } else if (stroke.kind === 'neon') {
        ctx.strokeStyle = '#ffffff';
        ctx.shadowColor = stroke.color;
        ctx.shadowBlur = stroke.size * 2.4;
      } else {
        ctx.strokeStyle = stroke.color;
      }
      ctx.beginPath();
      ctx.moveTo(stroke.points[0].x * canvas.width, stroke.points[0].y * canvas.height);
      for (let i = 1; i < stroke.points.length; i += 1) {
        ctx.lineTo(stroke.points[i].x * canvas.width, stroke.points[i].y * canvas.height);
      }
      ctx.stroke();
      ctx.restore();
    }
  }, []);

  useEffect(() => {
    redrawCanvas(strokes);
  }, [strokes, redrawCanvas]);

  const handleDrawDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (tool !== 'draw') return;
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const pt = {
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    };
    const stroke: DrawStroke = {
      points: [pt],
      color: brushColor,
      size: brushKind === 'highlighter' ? brushSize * 2.4 : brushSize,
      kind: brushKind,
    };
    activeStrokeRef.current = stroke;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleDrawMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!activeStrokeRef.current || tool !== 'draw') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pt = {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
    activeStrokeRef.current.points.push(pt);
    redrawCanvas([...strokes, activeStrokeRef.current]);
  };

  const handleDrawUp = () => {
    if (!activeStrokeRef.current) return;
    const completed = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (completed.points.length >= 2) {
      setStrokes((prev) => [...prev, completed]);
    }
  };

  // Pointer drag for overlays
  const startDrag = (
    e: ReactPointerEvent,
    kind: 'text' | 'sticker' | 'poll',
    id: string,
    origX: number,
    origY: number
  ) => {
    if (tool === 'draw') return;
    e.stopPropagation();
    setSelectedLayerId(id);
    draggingRef.current = { kind, id, startX: e.clientX, startY: e.clientY, origX, origY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const moveDrag = (e: ReactPointerEvent) => {
    const d = draggingRef.current;
    const stage = stageRef.current;
    if (!d || !stage) return;
    const rect = stage.getBoundingClientRect();
    const nx = Math.min(92, Math.max(8, d.origX + ((e.clientX - d.startX) / rect.width) * 100));
    const ny = Math.min(88, Math.max(12, d.origY + ((e.clientY - d.startY) / rect.height) * 100));
    if (d.kind === 'text') {
      setTexts((prev) => prev.map((t) => (t.id === d.id ? { ...t, x: nx, y: ny } : t)));
    } else if (d.kind === 'sticker') {
      setStickers((prev) => prev.map((s) => (s.id === d.id ? { ...s, x: nx, y: ny } : s)));
    } else if (d.kind === 'poll') {
      setPollPos({ x: nx, y: ny });
    }
  };

  const endDrag = () => {
    draggingRef.current = null;
  };

  const addTextOverlay = () => {
    const val = textDraft.trim();
    if (!val) return;
    const id = uid('txt');
    setTexts((prev) => [
      ...prev,
      {
        id,
        text: val,
        x: 50,
        y: 38 + (prev.length % 3) * 8,
        color: textColor,
        bgStyle: textBg,
        fontStyle: textFont,
        align: textAlign,
        size: textSize,
        rotation: 0,
      },
    ]);
    setSelectedLayerId(id);
    setTextDraft('');
  };

  const addSticker = (sticker: Omit<ChronicleStickerOverlay, 'id' | 'x' | 'y' | 'scale' | 'rotation'>) => {
    const id = uid('stk');
    setStickers((prev) => {
      // Replace previous music sticker cleanly if selecting a song
      const filtered = sticker.type === 'music' ? prev.filter((s) => s.type !== 'music') : prev;
      return [
        ...filtered,
        {
          ...sticker,
          id,
          x: 50,
          y: sticker.type === 'music' ? 22 : 48 + (filtered.length % 3) * 7,
          scale: 1,
          rotation: 0,
        },
      ];
    });
    setSelectedLayerId(id);
  };

  const adjustSelectedLayer = (sizeDelta: number, rotateDelta: number) => {
    if (!selectedLayerId || selectedLayerId === 'poll') return;
    setTexts((prev) =>
      prev.map((t) =>
        t.id === selectedLayerId
          ? {
              ...t,
              size: Math.min(60, Math.max(12, t.size + sizeDelta * 4)),
              rotation: (t.rotation + rotateDelta + 360) % 360,
            }
          : t
      )
    );
    setStickers((prev) =>
      prev.map((s) =>
        s.id === selectedLayerId
          ? {
              ...s,
              scale: Math.min(2.4, Math.max(0.55, Number((s.scale + sizeDelta * 0.14).toFixed(2)))),
              rotation: (s.rotation + rotateDelta + 360) % 360,
            }
          : s
      )
    );
  };

  const deleteSelectedLayer = () => {
    if (!selectedLayerId) return;
    if (selectedLayerId === 'poll') {
      setPollEnabled(false);
    } else {
      setTexts((prev) => prev.filter((t) => t.id !== selectedLayerId));
      setStickers((prev) => prev.filter((s) => s.id !== selectedLayerId));
    }
    setSelectedLayerId(null);
  };

  const searchMusic = async () => {
    const query = musicQuery.trim();
    if (!query) return;
    setMusicBusy(true);
    setMusicError('');
    try {
      const response = await fetch(
        `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=8`
      );
      if (!response.ok) throw new Error('Music search is unavailable right now.');
      const data = (await response.json()) as {
        results: Array<{ trackName: string; artistName: string; previewUrl?: string }>;
      };
      setMusicResults(
        data.results
          .filter((item) => Boolean(item.previewUrl))
          .map((item) => ({
            trackName: item.trackName,
            artistName: item.artistName,
            previewUrl: item.previewUrl!,
          }))
      );
    } catch (err) {
      setMusicError((err as Error).message);
    } finally {
      setMusicBusy(false);
    }
  };

  const bakeEditedImage = async (): Promise<File> => {
    return new Promise<File>((resolve) => {
      const img = new Image();
      img.onload = () => {
        const outW = 1080;
        const outH = 1920;
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, outW, outH);

        ctx.save();
        ctx.filter = filterCss;
        ctx.translate(outW / 2, outH / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.scale(flipX ? -zoom : zoom, zoom);

        const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
        const stageAspect = outW / outH;
        let drawW = outW;
        let drawH = outH;
        if (fitMode === 'cover') {
          if (imgAspect > stageAspect) {
            drawH = outH;
            drawW = outH * imgAspect;
          } else {
            drawW = outW;
            drawH = outW / imgAspect;
          }
        } else {
          if (imgAspect > stageAspect) {
            drawW = outW;
            drawH = outW / imgAspect;
          } else {
            drawH = outH;
            drawW = outH * imgAspect;
          }
        }
        ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();

        // Vignette
        if (vignette > 0) {
          const grad = ctx.createRadialGradient(
            outW / 2,
            outH / 2,
            outW * 0.25,
            outW / 2,
            outH / 2,
            outH * 0.65
          );
          grad.addColorStop(0, 'rgba(0,0,0,0)');
          grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.85, vignette / 100)})`);
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, outW, outH);
        }

        // Bake freehand drawing canvas
        if (drawCanvasRef.current && strokes.length > 0) {
          ctx.drawImage(drawCanvasRef.current, 0, 0, outW, outH);
        }

        canvas.toBlob(
          (blob) => {
            if (!blob) {
              resolve(file);
              return;
            }
            resolve(new File([blob], `chronicle-${Date.now()}.jpg`, { type: 'image/jpeg' }));
          },
          'image/jpeg',
          0.9
        );
      };
      img.onerror = () => resolve(file);
      img.src = previewUrl;
    });
  };

  const handlePublish = async () => {
    const needsBake =
      !isVideo &&
      (filterCss !== 'none' ||
        rotation !== 0 ||
        flipX ||
        zoom !== 1 ||
        vignette > 0 ||
        strokes.length > 0);

    const outputFile = needsBake ? await bakeEditedImage() : file;
    const editorMeta: ChronicleEditorMeta = {
      filterCss: isVideo ? filterCss : undefined,
      filterName: FILTER_PRESETS[presetIndex].name,
      rotation: isVideo ? rotation : 0,
      flipX: isVideo ? flipX : false,
      zoom: isVideo ? zoom : 1,
      fitMode,
      userPickedFit,
      durationSec: isVideo ? undefined : durationSec,
      vignette: isVideo ? vignette : 0,
      drawings: isVideo && strokes.length > 0 ? strokes : undefined,
      playbackRate: isVideo && playbackRate !== 1 ? playbackRate : undefined,
      muteVideoAudio: isVideo && (muteVideoAudio || previewMuted) ? true : undefined,
      texts,
      stickers,
      bakedImage: needsBake,
      pollPosition: pollEnabled ? pollPos : undefined,
    };

    const pollPayload =
      pollEnabled && pollQuestion.trim() && pollOptionA.trim() && pollOptionB.trim()
        ? {
            question: pollQuestion.trim(),
            optionA: pollOptionA.trim(),
            optionB: pollOptionB.trim(),
          }
        : null;

    onPublish({
      file: outputFile,
      caption: caption.trim(),
      editorMeta,
      audience,
      poll: pollPayload,
      music: selectedMusic,
      crosspostEcho,
    });
  };

  const nowTimeLabel = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return (
    <div className="fixed inset-0 z-50 bg-black/95 flex flex-col lg:flex-row items-stretch justify-center overflow-hidden">
      {/* Left/Center Live 9:16 Chronicle Stage */}
      <div className="flex-1 flex flex-col items-center justify-center p-2 sm:p-4 relative min-h-0">
        <div
          ref={stageRef}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onClick={() => setSelectedLayerId(null)}
          className="relative w-full max-w-[380px] aspect-[9/16] max-h-[64vh] lg:max-h-[86vh] rounded-3xl overflow-hidden bg-zinc-950 shadow-2xl border border-white/15 select-none touch-none"
        >
          {/* Media Layer */}
          <div className="absolute inset-0 overflow-hidden flex items-center justify-center">
            {isVideo ? (
              <video
                ref={videoRef}
                src={previewUrl}
                autoPlay
                loop
                muted={previewMuted || muteVideoAudio}
                playsInline
                onLoadedMetadata={(e) => {
                  const vid = e.currentTarget;
                  vid.playbackRate = playbackRate;
                  if (Number.isFinite(vid.duration) && vid.duration > 0) {
                    setVideoDurationSec(vid.duration);
                  }
                }}
                onTimeUpdate={(e) => {
                  setVideoTimeSec(e.currentTarget.currentTime);
                }}
                onClick={(e) => {
                  if (tool === 'draw') return;
                  e.stopPropagation();
                  setSelectedLayerId(null);
                  const vid = videoRef.current;
                  if (!vid) return;
                  if (vid.paused) {
                    void vid.play().catch(() => {});
                    setVideoPlaying(true);
                  } else {
                    vid.pause();
                    setVideoPlaying(false);
                  }
                }}
                className={`w-full h-full ${fitMode === 'contain' ? 'object-contain' : 'object-cover'}`}
                style={{
                  filter: filterCss,
                  transform: `rotate(${rotation}deg) scaleX(${flipX ? -zoom : zoom}) scaleY(${zoom})`,
                }}
              />
            ) : (
              <img
                src={previewUrl}
                alt="Chronicle preview"
                draggable={false}
                className={`w-full h-full ${fitMode === 'contain' ? 'object-contain' : 'object-cover'}`}
                style={{
                  filter: filterCss,
                  transform: `rotate(${rotation}deg) scaleX(${flipX ? -zoom : zoom}) scaleY(${zoom})`,
                }}
              />
            )}
          </div>
          {isVideo && !videoPlaying && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (videoRef.current) {
                  void videoRef.current.play().catch(() => {});
                  setVideoPlaying(true);
                }
              }}
              aria-label="Play video preview"
              className="absolute inset-0 z-15 flex items-center justify-center pointer-events-auto"
            >
              <span className="w-14 h-14 rounded-full bg-black/55 backdrop-blur border border-white/25 text-white flex items-center justify-center shadow-xl">
                <Play className="w-6 h-6 fill-white ml-0.5" />
              </span>
            </button>
          )}

          {/* Vignette overlay */}
          {vignette > 0 && (
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background: `radial-gradient(circle, rgba(0,0,0,0) 40%, rgba(0,0,0,${Math.min(
                  0.85,
                  vignette / 100
                )}) 100%)`,
              }}
            />
          )}

          {/* Freehand drawing canvas */}
          <canvas
            ref={drawCanvasRef}
            width={720}
            height={1280}
            onPointerDown={handleDrawDown}
            onPointerMove={handleDrawMove}
            onPointerUp={handleDrawUp}
            className={`absolute inset-0 w-full h-full ${tool === 'draw' ? 'cursor-crosshair z-20' : 'pointer-events-none z-10'}`}
          />

          {/* Top quick bar inside stage */}
          <div className="absolute top-3 left-3 right-3 z-30 flex items-center justify-between gap-2 pointer-events-none">
            <button
              type="button"
              onClick={onCancel}
              aria-label="Back"
              className="pointer-events-auto w-9 h-9 rounded-full bg-black/50 backdrop-blur text-white flex items-center justify-center hover:bg-black/70"
            >
              <X className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setAudience((a) => (a === 'public' ? 'close_friends' : 'public'));
              }}
              className={`pointer-events-auto px-3 py-1.5 rounded-full text-[11px] font-semibold flex items-center gap-1.5 backdrop-blur border ${
                audience === 'close_friends'
                  ? 'bg-emerald-500/85 border-emerald-200/70 text-white'
                  : 'bg-black/50 border-white/25 text-white'
              }`}
            >
              <Star className={`w-3.5 h-3.5 ${audience === 'close_friends' ? 'fill-white' : ''}`} />
              <span>{audience === 'close_friends' ? 'Inner Circle' : 'Everyone'}</span>
            </button>

            <div className="pointer-events-auto flex items-center gap-1.5">
              {isVideo && onTrimVideo && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTrimVideo();
                  }}
                  aria-label="Trim video"
                  title="Trim video (up to 60s)"
                  className="px-2.5 h-9 rounded-full bg-black/55 backdrop-blur border border-white/25 text-white text-[11px] font-semibold inline-flex items-center gap-1 hover:bg-black/75"
                >
                  <Scissors className="w-3.5 h-3.5" />
                  <span>Trim</span>
                </button>
              )}
              {isVideo && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPreviewMuted((m) => {
                      const next = !m;
                      setMuteVideoAudio(next);
                      return next;
                    });
                  }}
                  aria-label={previewMuted || muteVideoAudio ? 'Unmute video' : 'Mute video'}
                  className="w-9 h-9 rounded-full bg-black/55 backdrop-blur border border-white/25 text-white flex items-center justify-center hover:bg-black/75"
                >
                  {previewMuted || muteVideoAudio ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
              )}
              {selectedLayerId && (
                <div className="flex items-center gap-1">
                  {selectedLayerId !== 'poll' && (
                    <>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          adjustSelectedLayer(-1, 0);
                        }}
                        aria-label="Shrink selected item"
                        className="w-8 h-9 rounded-full bg-black/60 border border-white/25 text-white text-sm font-bold flex items-center justify-center hover:bg-black/80"
                      >
                        −
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          adjustSelectedLayer(1, 0);
                        }}
                        aria-label="Enlarge selected item"
                        className="w-8 h-9 rounded-full bg-black/60 border border-white/25 text-white text-sm font-bold flex items-center justify-center hover:bg-black/80"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          adjustSelectedLayer(0, 15);
                        }}
                        aria-label="Rotate selected item"
                        className="w-8 h-9 rounded-full bg-black/60 border border-white/25 text-white flex items-center justify-center hover:bg-black/80"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteSelectedLayer();
                    }}
                    aria-label="Remove selected item"
                    className="w-9 h-9 rounded-full bg-rose-600/85 text-white flex items-center justify-center hover:bg-rose-500"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Draggable Text Overlays */}
          {texts.map((t) => {
            const active = selectedLayerId === t.id;
            return (
              <div
                key={t.id}
                onPointerDown={(e) => startDrag(e, 'text', t.id, t.x, t.y)}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedLayerId(t.id);
                }}
                className={`absolute z-20 cursor-move px-3 py-1 rounded-xl max-w-[85%] break-words whitespace-pre-wrap ${
                  active ? 'ring-2 ring-white/90' : ''
                }`}
                style={{
                  left: `${t.x}%`,
                  top: `${t.y}%`,
                  transform: `translate(-50%, -50%) rotate(${t.rotation}deg)`,
                  color: t.bgStyle === 'solid' && t.color === '#ffffff' ? '#111111' : t.color,
                  backgroundColor:
                    t.bgStyle === 'solid'
                      ? t.color === '#ffffff'
                        ? '#ffffff'
                        : 'rgba(17,17,17,0.9)'
                      : t.bgStyle === 'translucent'
                        ? 'rgba(0,0,0,0.45)'
                        : 'transparent',
                  fontFamily: getFontFamily(t.fontStyle),
                  fontWeight: t.fontStyle === 'strong' || t.fontStyle === 'modern' ? 700 : 500,
                  fontSize: `${t.size}px`,
                  textAlign: t.align,
                  lineHeight: 1.18,
                  textShadow:
                    t.fontStyle === 'neon'
                      ? `0 0 10px ${t.color}, 0 0 22px ${t.color}`
                      : t.bgStyle === 'none'
                        ? '0 2px 10px rgba(0,0,0,0.7)'
                        : 'none',
                }}
              >
                {t.text}
              </div>
            );
          })}

          {/* Draggable Sticker Overlays */}
          {stickers.map((s) => {
            const active = selectedLayerId === s.id;
            return (
              <div
                key={s.id}
                onPointerDown={(e) => startDrag(e, 'sticker', s.id, s.x, s.y)}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedLayerId(s.id);
                }}
                className={`absolute z-20 cursor-move ${active ? 'ring-2 ring-white/90 rounded-2xl' : ''}`}
                style={{
                  left: `${s.x}%`,
                  top: `${s.y}%`,
                  transform: `translate(-50%, -50%) scale(${s.scale}) rotate(${s.rotation}deg)`,
                }}
              >
                {s.type === 'emoji' && <span className="text-5xl drop-shadow-lg">{s.text}</span>}
                {s.type === 'mention' && (
                  <div className="px-3.5 py-1.5 rounded-xl bg-white text-zinc-900 font-bold text-sm shadow-lg flex items-center gap-1">
                    <span className="bg-gradient-to-r from-[#fa7e1e] via-[#d62976] to-[#4f46e5] bg-clip-text text-transparent">
                      @{s.text.replace(/^@+/, '')}
                    </span>
                  </div>
                )}
                {s.type === 'location' && (
                  <div className="px-3 py-1.5 rounded-xl bg-white/95 text-zinc-900 font-semibold text-xs shadow-lg flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-rose-500" />
                    <span>{s.text}</span>
                  </div>
                )}
                {s.type === 'time' && (
                  <div className="px-3 py-1.5 rounded-xl bg-black/65 backdrop-blur border border-white/25 text-white font-mono text-xs font-bold shadow-lg">
                    {s.text}
                  </div>
                )}
                {s.type === 'hashtag' && (
                  <div className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#0095f6] to-[#962fbf] text-white font-bold text-sm shadow-lg">
                    #{s.text.replace(/^#+/, '')}
                  </div>
                )}
                {s.type === 'question' && (
                  <div className="w-52 rounded-2xl overflow-hidden bg-white text-zinc-900 shadow-xl">
                    <div className="px-3 py-2 text-center text-xs font-bold bg-gradient-to-r from-[#fa7e1e] to-[#d62976] text-white">
                      {s.text}
                    </div>
                    <div className="px-3 py-2 text-[11px] text-zinc-500 text-center">
                      Reply in comments...
                    </div>
                  </div>
                )}
                {s.type === 'music' && (
                  <div className="px-3 py-2 rounded-2xl bg-black/70 backdrop-blur border border-white/20 text-white shadow-xl flex items-center gap-2 max-w-[230px]">
                    <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-pink-500 to-indigo-500 flex items-center justify-center shrink-0">
                      <Music className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold truncate">{s.text}</div>
                      <div className="text-[10px] text-white/75 truncate">{s.subText}</div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {/* Interactive Poll Sticker Preview */}
          {pollEnabled && (
            <div
              onPointerDown={(e) => startDrag(e, 'poll', 'poll', pollPos.x, pollPos.y)}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedLayerId('poll');
              }}
              className={`absolute z-20 cursor-move w-56 rounded-2xl bg-white text-zinc-900 shadow-2xl overflow-hidden ${
                selectedLayerId === 'poll' ? 'ring-2 ring-sky-400' : ''
              }`}
              style={{
                left: `${pollPos.x}%`,
                top: `${pollPos.y}%`,
                transform: 'translate(-50%, -50%)',
              }}
            >
              <div className="px-3 py-2 bg-zinc-900 text-white text-xs font-bold text-center">
                {pollQuestion || 'Ask a question...'}
              </div>
              <div className="grid grid-cols-2 divide-x divide-zinc-200 text-xs font-semibold">
                <div className="py-2.5 px-2 text-center truncate text-emerald-600">{pollOptionA || 'Yes'}</div>
                <div className="py-2.5 px-2 text-center truncate text-rose-600">{pollOptionB || 'No'}</div>
              </div>
            </div>
          )}

          {/* Subtle filter & live video time pill */}
          <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-20 flex items-center justify-between gap-2">
            {FILTER_PRESETS[presetIndex].name !== 'Original' ? (
              <div className="px-2.5 py-1 rounded-full bg-black/55 text-white/90 text-[10px] font-semibold">
                {FILTER_PRESETS[presetIndex].name}
              </div>
            ) : <span />}
            {isVideo && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const vid = videoRef.current;
                  if (!vid) return;
                  if (vid.paused) {
                    void vid.play().catch(() => {});
                    setVideoPlaying(true);
                  } else {
                    vid.pause();
                    setVideoPlaying(false);
                  }
                }}
                className="pointer-events-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/60 backdrop-blur border border-white/20 text-white text-[10.5px] font-mono-num font-semibold"
              >
                {videoPlaying ? <Pause className="w-3 h-3 fill-white" /> : <Play className="w-3 h-3 fill-white" />}
                <span>
                  {formatSecLabel(videoTimeSec)}
                  {videoDurationSec > 0 ? ` / ${formatSecLabel(videoDurationSec)}` : ''}
                </span>
                {playbackRate !== 1 && <span className="text-sky-300">{playbackRate}x</span>}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Right / Bottom Studio Controls Panel */}
      <div className="w-full lg:w-[390px] bg-zinc-950 border-t lg:border-t-0 lg:border-l border-white/15 text-white flex flex-col max-h-[38vh] lg:max-h-full">
        {/* Tool Tabs */}
        <div className="grid grid-cols-6 border-b border-white/10 shrink-0">
          {(
            [
              { id: 'filters', label: 'Filter', icon: Sparkles },
              { id: 'text', label: 'Text', icon: Type },
              { id: 'draw', label: 'Draw', icon: Paintbrush },
              { id: 'stickers', label: 'Stickers', icon: Sticker },
              { id: 'music', label: 'Music', icon: Music },
              { id: 'crop', label: 'Adjust', icon: SlidersHorizontal },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTool(item.id)}
                className={`py-2.5 flex flex-col items-center gap-1 text-[10px] font-semibold border-b-2 transition-colors ${
                  active
                    ? 'border-[#0095f6] text-white bg-white/5'
                    : 'border-transparent text-white/60 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tool Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {tool === 'filters' && (
            <div className="space-y-4">
              <div className="grid grid-cols-5 gap-2">
                {FILTER_PRESETS.map((preset, idx) => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => setPresetIndex(idx)}
                    className={`rounded-xl overflow-hidden border text-center transition-all ${
                      presetIndex === idx ? 'border-[#0095f6] ring-1 ring-[#0095f6]' : 'border-white/15'
                    }`}
                  >
                    <div className="aspect-square bg-zinc-800 overflow-hidden">
                      {isVideo ? (
                        <div
                          className="w-full h-full bg-gradient-to-br from-amber-400 via-pink-500 to-indigo-600"
                          style={{ filter: preset.css }}
                        />
                      ) : (
                        <img
                          src={previewUrl}
                          alt={preset.name}
                          className="w-full h-full object-cover"
                          style={{ filter: preset.css }}
                        />
                      )}
                    </div>
                    <div className="text-[10px] py-1 truncate px-1">{preset.name}</div>
                  </button>
                ))}
              </div>

              <div className="space-y-2.5 text-xs">
                <SliderRow label="Brightness" value={brightness} min={60} max={150} onChange={setBrightness} />
                <SliderRow label="Contrast" value={contrast} min={60} max={160} onChange={setContrast} />
                <SliderRow label="Saturation" value={saturation} min={0} max={200} onChange={setSaturation} />
                <SliderRow label="Blur" value={blur} min={0} max={12} onChange={setBlur} />
                <SliderRow label="Vignette" value={vignette} min={0} max={85} onChange={setVignette} />
              </div>
            </div>
          )}

          {tool === 'text' && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={textDraft}
                  onChange={(e) => setTextDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addTextOverlay();
                    }
                  }}
                  maxLength={120}
                  placeholder="Type text to add to Chronicle..."
                  className="flex-1 px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-sm text-white outline-none"
                />
                <button
                  type="button"
                  onClick={addTextOverlay}
                  disabled={!textDraft.trim()}
                  className="px-3.5 py-2 rounded-xl bg-[#0095f6] text-xs font-semibold disabled:opacity-40"
                >
                  Add
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {(['classic', 'modern', 'neon', 'typewriter', 'strong'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setTextFont(f)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs capitalize border ${
                      textFont === f ? 'bg-white text-zinc-900 border-white font-bold' : 'border-white/20 text-white/80'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex gap-1">
                  {(['none', 'translucent', 'solid'] as const).map((bg) => (
                    <button
                      key={bg}
                      type="button"
                      onClick={() => setTextBg(bg)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] capitalize border ${
                        textBg === bg ? 'border-[#0095f6] bg-[#0095f6]/20 text-white' : 'border-white/15 text-white/70'
                      }`}
                    >
                      {bg === 'none' ? 'Plain' : bg}
                    </button>
                  ))}
                </div>
                <div className="flex gap-1">
                  {(
                    [
                      { id: 'left', icon: AlignLeft },
                      { id: 'center', icon: AlignCenter },
                      { id: 'right', icon: AlignRight },
                    ] as const
                  ).map((a) => {
                    const Icon = a.icon;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => setTextAlign(a.id)}
                        className={`p-1.5 rounded-lg border ${
                          textAlign === a.id ? 'border-white bg-white/15' : 'border-white/15 text-white/60'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    );
                  })}
                </div>
              </div>

              <ColorPalette selected={textColor} onSelect={setTextColor} />
              <SliderRow label="Text Size" value={textSize} min={14} max={48} onChange={setTextSize} />
              <p className="text-[11px] text-white/55">Drag any text layer on the preview to reposition it.</p>
            </div>
          )}

          {tool === 'draw' && (
            <div className="space-y-3">
              <div className="flex gap-2">
                {(['pen', 'highlighter', 'neon'] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setBrushKind(kind)}
                    className={`flex-1 py-2 rounded-xl text-xs font-semibold capitalize border ${
                      brushKind === kind ? 'bg-white text-zinc-900 border-white' : 'border-white/20 text-white/75'
                    }`}
                  >
                    {kind}
                  </button>
                ))}
              </div>
              <ColorPalette selected={brushColor} onSelect={setBrushColor} />
              <SliderRow label="Brush Size" value={brushSize} min={2} max={24} onChange={setBrushSize} />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={strokes.length === 0}
                  onClick={() => setStrokes((prev) => prev.slice(0, -1))}
                  className="flex-1 py-2 rounded-xl border border-white/20 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
                >
                  <Undo2 className="w-3.5 h-3.5" /> Undo
                </button>
                <button
                  type="button"
                  disabled={strokes.length === 0}
                  onClick={() => setStrokes([])}
                  className="flex-1 py-2 rounded-xl border border-white/20 text-xs font-semibold disabled:opacity-40"
                >
                  Clear All
                </button>
              </div>
              <p className="text-[11px] text-white/55">Draw directly on the Chronicle preview with your finger or mouse.</p>
            </div>
          )}

          {tool === 'stickers' && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                {(
                  [
                    { id: 'quick', label: 'Emoji', icon: Sticker },
                    { id: 'mention', label: '@Mention', icon: AtSign },
                    { id: 'location', label: 'Location', icon: MapPin },
                    { id: 'poll', label: 'Poll', icon: BarChart2 },
                    { id: 'hashtag', label: '#Hashtag', icon: Hash },
                    { id: 'question', label: 'Question', icon: MessageSquarePlus },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setStickerTab(item.id)}
                      className={`py-2 rounded-xl border flex items-center justify-center gap-1 font-semibold ${
                        stickerTab === item.id
                          ? 'bg-white text-zinc-900 border-white'
                          : 'border-white/20 text-white/80'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {stickerTab === 'quick' && (
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => addSticker({ type: 'time', text: nowTimeLabel })}
                    className="w-full py-2 rounded-xl border border-white/20 text-xs font-semibold flex items-center justify-center gap-1.5 hover:bg-white/10"
                  >
                    <CalendarClock className="w-4 h-4" /> Add Time Stamp ({nowTimeLabel})
                  </button>
                  <div className="grid grid-cols-6 gap-1.5">
                    {QUICK_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => addSticker({ type: 'emoji', text: emoji })}
                        className="h-10 rounded-xl bg-white/10 hover:bg-white/20 text-2xl flex items-center justify-center"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {stickerTab === 'mention' && (
                <div className="space-y-2">
                  <input
                    type="text"
                    value={mentionQuery}
                    onChange={(e) => setMentionQuery(e.target.value)}
                    placeholder="Search someone to @mention..."
                    className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-sm text-white outline-none"
                  />
                  <MentionDropdown
                    query={mentionQuery}
                    dark
                    onSelect={(u: SearchableUser) => {
                      addSticker({ type: 'mention', text: u.username });
                      setMentionQuery('');
                    }}
                  />
                </div>
              )}

              {stickerTab === 'location' && (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={locationInput}
                    onChange={(e) => setLocationInput(e.target.value)}
                    placeholder="Nairobi, Kenya"
                    maxLength={50}
                    className="flex-1 px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-sm text-white outline-none"
                  />
                  <button
                    type="button"
                    disabled={!locationInput.trim()}
                    onClick={() => {
                      addSticker({ type: 'location', text: locationInput.trim() });
                      setLocationInput('');
                    }}
                    className="px-3.5 py-2 rounded-xl bg-[#0095f6] text-xs font-semibold disabled:opacity-40"
                  >
                    Add
                  </button>
                </div>
              )}

              {stickerTab === 'hashtag' && (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={hashtagInput}
                    onChange={(e) => setHashtagInput(e.target.value)}
                    placeholder="#weekend"
                    maxLength={30}
                    className="flex-1 px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-sm text-white outline-none"
                  />
                  <button
                    type="button"
                    disabled={!hashtagInput.trim()}
                    onClick={() => {
                      addSticker({ type: 'hashtag', text: hashtagInput.trim() });
                      setHashtagInput('');
                    }}
                    className="px-3.5 py-2 rounded-xl bg-[#0095f6] text-xs font-semibold disabled:opacity-40"
                  >
                    Add
                  </button>
                </div>
              )}

              {stickerTab === 'question' && (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={questionInput}
                    onChange={(e) => setQuestionInput(e.target.value)}
                    placeholder="Ask me anything..."
                    maxLength={80}
                    className="flex-1 px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-sm text-white outline-none"
                  />
                  <button
                    type="button"
                    disabled={!questionInput.trim()}
                    onClick={() => {
                      addSticker({ type: 'question', text: questionInput.trim() });
                      setQuestionInput('');
                    }}
                    className="px-3.5 py-2 rounded-xl bg-[#0095f6] text-xs font-semibold disabled:opacity-40"
                  >
                    Add
                  </button>
                </div>
              )}

              {stickerTab === 'poll' && (
                <div className="space-y-2.5">
                  <input
                    type="text"
                    value={pollQuestion}
                    onChange={(e) => setPollQuestion(e.target.value)}
                    placeholder="Poll question..."
                    maxLength={120}
                    className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-sm text-white outline-none"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={pollOptionA}
                      onChange={(e) => setPollOptionA(e.target.value)}
                      placeholder="Option A"
                      maxLength={40}
                      className="px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-xs text-white outline-none"
                    />
                    <input
                      type="text"
                      value={pollOptionB}
                      onChange={(e) => setPollOptionB(e.target.value)}
                      placeholder="Option B"
                      maxLength={40}
                      className="px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-xs text-white outline-none"
                    />
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={!pollQuestion.trim() || !pollOptionA.trim() || !pollOptionB.trim()}
                      onClick={() => {
                        setPollEnabled(true);
                        setSelectedLayerId('poll');
                      }}
                      className="flex-1 py-2 rounded-xl bg-[#0095f6] text-xs font-semibold disabled:opacity-40"
                    >
                      {pollEnabled ? 'Update Poll Sticker' : 'Add Poll Sticker'}
                    </button>
                    {pollEnabled && (
                      <button
                        type="button"
                        onClick={() => setPollEnabled(false)}
                        className="px-3 py-2 rounded-xl border border-white/20 text-xs"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {tool === 'music' && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="search"
                  value={musicQuery}
                  onChange={(e) => setMusicQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void searchMusic();
                    }
                  }}
                  placeholder="Search songs or artists..."
                  className="flex-1 px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-sm text-white outline-none"
                />
                <button
                  type="button"
                  onClick={() => void searchMusic()}
                  disabled={musicBusy || !musicQuery.trim()}
                  className="px-3.5 py-2 rounded-xl bg-[#0095f6] text-xs font-semibold disabled:opacity-40"
                >
                  {musicBusy ? '...' : 'Search'}
                </button>
              </div>
              {musicError && <p className="text-xs text-rose-300">{musicError}</p>}
              {selectedMusic && (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/35 text-xs">
                  <span className="truncate">
                    ♪ {selectedMusic.trackTitle} — {selectedMusic.artist}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedMusic(null);
                      setStickers((prev) => prev.filter((s) => s.type !== 'music'));
                    }}
                    className="text-white/80 hover:text-white shrink-0"
                  >
                    Remove
                  </button>
                </div>
              )}
              {musicResults.length > 0 && (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {musicResults.map((track) => (
                    <button
                      key={`${track.trackName}-${track.artistName}`}
                      type="button"
                      onClick={() => {
                        setSelectedMusic({
                          trackTitle: track.trackName,
                          artist: track.artistName,
                          audioUrl: track.previewUrl,
                        });
                        addSticker({ type: 'music', text: track.trackName, subText: track.artistName });
                        setMusicResults([]);
                      }}
                      className="w-full px-3 py-2 rounded-xl text-left text-xs bg-white/10 hover:bg-white/20 border border-white/10"
                    >
                      <div className="font-semibold truncate">{track.trackName}</div>
                      <div className="text-white/65 truncate">{track.artistName}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {tool === 'crop' && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r - 90 + 360) % 360)}
                  className="py-2 rounded-xl border border-white/20 flex items-center justify-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> -90°
                </button>
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  className="py-2 rounded-xl border border-white/20 flex items-center justify-center gap-1"
                >
                  <RotateCw className="w-3.5 h-3.5" /> +90°
                </button>
                <button
                  type="button"
                  onClick={() => setFlipX((f) => !f)}
                  className={`py-2 rounded-xl border flex items-center justify-center gap-1 ${
                    flipX ? 'bg-white text-zinc-900 border-white' : 'border-white/20'
                  }`}
                >
                  <FlipHorizontal2 className="w-3.5 h-3.5" /> Flip
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {(['contain', 'cover'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setFitMode(m);
                      setUserPickedFit(true);
                    }}
                    className={`py-2 rounded-xl border font-semibold ${
                      fitMode === m ? 'bg-white text-zinc-900 border-white' : 'border-white/20 text-white/75'
                    }`}
                  >
                    {m === 'cover' ? 'Fill Frame' : 'Fit Whole Media'}
                  </button>
                ))}
              </div>
              <SliderRow
                label={`Zoom (${zoom.toFixed(2)}x)`}
                value={Math.round(zoom * 100)}
                min={100}
                max={200}
                onChange={(v) => setZoom(v / 100)}
              />
              {isVideo ? (
                <div className="space-y-2.5 pt-1">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-white/70">Video playback speed</div>
                    <div className="grid grid-cols-5 gap-1.5 text-xs">
                      {[0.5, 1, 1.25, 1.5, 2].map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => setPlaybackRate(rate)}
                          className={`py-1.5 rounded-lg border font-semibold font-mono-num ${
                            playbackRate === rate
                              ? 'bg-white text-zinc-900 border-white'
                              : 'border-white/20 text-white/75'
                          }`}
                        >
                          {rate}x
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-white/15 px-3 py-2 text-xs">
                    <span className="text-white/80 font-medium">Keep original video audio</span>
                    <button
                      type="button"
                      onClick={() => {
                        setMuteVideoAudio((m) => {
                          const next = !m;
                          setPreviewMuted(next);
                          return next;
                        });
                      }}
                      className={`px-2.5 py-1 rounded-lg font-semibold ${
                        !muteVideoAudio && !previewMuted
                          ? 'bg-emerald-500/85 text-white'
                          : 'bg-white/10 text-white/75'
                      }`}
                    >
                      {!muteVideoAudio && !previewMuted ? 'On' : 'Muted'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[11px] font-semibold text-white/70">Display duration (up to 60s)</div>
                  <div className="grid grid-cols-4 gap-1.5 text-xs">
                    {[6, 15, 30, 60].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setDurationSec(sec)}
                        className={`py-1.5 rounded-lg border font-semibold font-mono-num ${
                          durationSec === sec
                            ? 'bg-white text-zinc-900 border-white'
                            : 'border-white/20 text-white/75'
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Optional caption with @mentions */}
          <div className="pt-2 border-t border-white/10 space-y-1.5">
            <label className="text-[11px] font-semibold text-white/70">Caption (use @ to mention)</label>
            <input
              type="text"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              maxLength={200}
              placeholder="Add a brief note or @mention..."
              className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-sm text-white outline-none"
            />
          </div>
        </div>

        {/* Publish Footer */}
        <div className="p-3.5 border-t border-white/10 space-y-2 shrink-0">
          {error && (
            <p className="text-xs px-3 py-2 rounded-xl bg-rose-500/20 border border-rose-400/35 text-rose-100">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2.5 rounded-xl border border-white/20 text-xs font-semibold min-h-[44px]"
            >
              Back
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => setShareSheetOpen(true)}
              className={`flex-1 py-2.5 rounded-xl text-sm font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 min-h-[44px] ${
                audience === 'close_friends'
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-white'
                  : 'bg-[#0095f6] hover:bg-[#1aa1ff] text-white'
              }`}
            >
              <Check className="w-4 h-4" />
              <span>
                {submitting
                  ? 'Sharing Chronicle...'
                  : audience === 'close_friends'
                    ? 'Next · Inner Circle'
                    : 'Next · Share'}
              </span>
            </button>
          </div>
        </div>
      </div>

      <ChronicleShareSheet
        open={shareSheetOpen}
        previewUrl={previewUrl}
        isVideo={isVideo}
        audience={audience}
        crosspostEcho={crosspostEcho}
        submitting={submitting}
        onChangeAudience={setAudience}
        onToggleCrosspostEcho={setCrosspostEcho}
        onOpenHighlightPicker={() => {
          setShareSheetOpen(false);
          void handlePublish();
        }}
        onClose={() => setShareSheetOpen(false)}
        onShare={() => {
          setShareSheetOpen(false);
          void handlePublish();
        }}
      />
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (val: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-white/75">
        <span>{label}</span>
        <span className="font-mono">{value}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[#0095f6]"
      />
    </div>
  );
}

function ColorPalette({
  selected,
  onSelect,
}: {
  selected: string;
  onSelect: (color: string) => void;
}) {
  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {COLORS.map((color) => (
        <button
          key={color}
          type="button"
          onClick={() => onSelect(color)}
          aria-label={`Select color ${color}`}
          className={`w-6 h-6 rounded-full border transition-transform ${
            selected === color ? 'border-white scale-115 ring-2 ring-white/50' : 'border-white/30'
          }`}
          style={{ backgroundColor: color }}
        />
      ))}
    </div>
  );
}
