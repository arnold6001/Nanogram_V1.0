import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowLeft,
  BarChart2,
  Calendar,
  Check,
  ChevronRight,
  Contrast,
  Crop,
  Droplets,
  FileText,
  FlipHorizontal,
  Grid3x3,
  GripVertical,
  ImagePlus,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  MessageSquarePlus,
  Music,
  Palette,
  Pause,
  Play,
  Plus,
  RotateCw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Tag,
  Thermometer,
  Trash2,
  Type,
  UserPlus,
  Wand2,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { MusicTrack } from './SongPickerSheet';
import {
  applyMentionSelection,
  getActiveMentionQuery,
  MentionDropdown,
  type SearchableUser,
} from './RichText';

export interface StudioMediaSlide {
  file: File;
  previewUrl: string;
  kind: 'image' | 'video';
}

export interface StudioPendingTag {
  userId: number;
  username: string;
  displayName: string;
  x: number;
  y: number;
}

export interface StudioTextOverlay {
  id: string;
  text: string;
  x: number; // 0..1
  y: number; // 0..1
  color: string;
  bgStyle: 'none' | 'solid' | 'translucent';
  fontStyle: 'classic' | 'modern' | 'neon' | 'typewriter' | 'strong';
  align: 'left' | 'center' | 'right';
}

export interface StudioStickerOverlay {
  id: string;
  kind: 'badge' | 'image';
  text: string;
  imageUrl?: string;
  x: number; // 0..1
  y: number; // 0..1
}

export interface SlideEditState {
  filterId: string;
  filterIntensity: number; // 0..100
  aspectRatio: 'fit' | '1:1' | '4:5' | '16:9';
  straighten: number; // -25..25
  rotateQuarter: number; // 0 | 90 | 180 | 270
  flipX: boolean;
  zoom: number; // 1..2
  lux: number; // 0..100
  brightness: number; // -100..100
  contrast: number; // -100..100
  structure: number; // 0..100
  warmth: number; // -100..100
  saturation: number; // -100..100
  colorTint: number; // -100..100
  fade: number; // 0..100
  highlights: number; // -100..100
  shadows: number; // -100..100
  vignette: number; // 0..100
  tiltShift: number; // 0..100
  sharpen: number; // 0..100
  texts: StudioTextOverlay[];
  stickers: StudioStickerOverlay[];
}

export function createDefaultSlideEdit(): SlideEditState {
  return {
    filterId: 'original',
    filterIntensity: 100,
    aspectRatio: 'fit',
    straighten: 0,
    rotateQuarter: 0,
    flipX: false,
    zoom: 1,
    lux: 0,
    brightness: 0,
    contrast: 0,
    structure: 0,
    warmth: 0,
    saturation: 0,
    colorTint: 0,
    fade: 0,
    highlights: 0,
    shadows: 0,
    vignette: 0,
    tiltShift: 0,
    sharpen: 0,
    texts: [],
    stickers: [],
  };
}

interface NanogramFilterPreset {
  id: string;
  name: string;
  brightness: number;
  contrast: number;
  saturate: number;
  sepia: number;
  hueRotate: number;
  grayscale: number;
}

const NANOGRAM_FILTERS: NanogramFilterPreset[] = [
  { id: 'original', name: 'Original', brightness: 1, contrast: 1, saturate: 1, sepia: 0, hueRotate: 0, grayscale: 0 },
  { id: 'nordic', name: 'Nordic', brightness: 1.06, contrast: 0.94, saturate: 0.84, sepia: 0.04, hueRotate: -6, grayscale: 0 },
  { id: 'kyoto', name: 'Kyoto', brightness: 1.03, contrast: 1.08, saturate: 1.24, sepia: 0.12, hueRotate: 6, grayscale: 0 },
  { id: 'obsidian', name: 'Obsidian', brightness: 0.96, contrast: 1.22, saturate: 0.82, sepia: 0, hueRotate: -8, grayscale: 0 },
  { id: 'amber', name: 'Amber', brightness: 1.04, contrast: 1.06, saturate: 1.15, sepia: 0.28, hueRotate: -4, grayscale: 0 },
  { id: 'solstice', name: 'Solstice', brightness: 1.08, contrast: 1.05, saturate: 1.32, sepia: 0.14, hueRotate: 10, grayscale: 0 },
  { id: 'velvet', name: 'Velvet', brightness: 0.95, contrast: 1.14, saturate: 0.92, sepia: 0.18, hueRotate: -12, grayscale: 0 },
  { id: 'mono', name: 'Mono', brightness: 1.02, contrast: 1.2, saturate: 0, sepia: 0, hueRotate: 0, grayscale: 1 },
];

type EditDialKey =
  | 'adjust'
  | 'lux'
  | 'brightness'
  | 'contrast'
  | 'structure'
  | 'warmth'
  | 'saturation'
  | 'colorTint'
  | 'fade'
  | 'highlights'
  | 'shadows'
  | 'vignette'
  | 'tiltShift'
  | 'sharpen';

const EDIT_DIALS: Array<{
  key: EditDialKey;
  label: string;
  min: number;
  max: number;
}> = [
  { key: 'adjust', label: 'Adjust', min: -25, max: 25 },
  { key: 'lux', label: 'Lux', min: 0, max: 100 },
  { key: 'brightness', label: 'Brightness', min: -100, max: 100 },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100 },
  { key: 'structure', label: 'Structure', min: 0, max: 100 },
  { key: 'warmth', label: 'Warmth', min: -100, max: 100 },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
  { key: 'colorTint', label: 'Color', min: -100, max: 100 },
  { key: 'fade', label: 'Fade', min: 0, max: 100 },
  { key: 'highlights', label: 'Highlights', min: -100, max: 100 },
  { key: 'shadows', label: 'Shadows', min: -100, max: 100 },
  { key: 'vignette', label: 'Vignette', min: 0, max: 100 },
  { key: 'tiltShift', label: 'Tilt Shift', min: 0, max: 100 },
  { key: 'sharpen', label: 'Sharpen', min: 0, max: 100 },
];

const TEXT_COLORS = ['#ffffff', '#0b0d10', '#5b9bff', '#f43f5e', '#f59e0b', '#10b981', '#a855f7'];
const FONT_STYLES: Array<{ id: StudioTextOverlay['fontStyle']; label: string }> = [
  { id: 'classic', label: 'Classic' },
  { id: 'modern', label: 'Modern' },
  { id: 'neon', label: 'Neon' },
  { id: 'typewriter', label: 'Mono' },
  { id: 'strong', label: 'Bold' },
];

function computeCssFilter(edit: SlideEditState): string {
  const preset = NANOGRAM_FILTERS.find((f) => f.id === edit.filterId) || NANOGRAM_FILTERS[0];
  const mix = Math.max(0, Math.min(1, edit.filterIntensity / 100));
  const lerp = (base: number, target: number) => base + (target - base) * mix;

  const pBright = lerp(1, preset.brightness);
  const pContrast = lerp(1, preset.contrast);
  const pSat = lerp(1, preset.saturate);
  const pSepia = lerp(0, preset.sepia);
  const pHue = lerp(0, preset.hueRotate);
  const pGray = lerp(0, preset.grayscale);

  const luxBoost = edit.lux / 100;
  const bright =
    pBright +
    edit.brightness / 240 +
    edit.highlights / 450 +
    edit.shadows / 420 +
    edit.fade / 550;
  const contrast =
    pContrast +
    edit.contrast / 220 +
    luxBoost * 0.24 +
    edit.structure / 320 +
    edit.sharpen / 500 -
    edit.fade / 360;
  const sat = pSat + edit.saturation / 160 + luxBoost * 0.12;
  const sepia = Math.max(0, pSepia + (edit.warmth > 0 ? edit.warmth / 280 : 0));
  const hue = pHue + edit.colorTint * 0.45 + (edit.warmth < 0 ? edit.warmth * 0.25 : 0);

  return [
    `brightness(${Math.max(0.35, Math.min(1.9, bright)).toFixed(3)})`,
    `contrast(${Math.max(0.45, Math.min(2.1, contrast)).toFixed(3)})`,
    `saturate(${Math.max(0, Math.min(2.2, sat)).toFixed(3)})`,
    sepia > 0.005 ? `sepia(${Math.min(1, sepia).toFixed(3)})` : '',
    Math.abs(hue) > 0.5 ? `hue-rotate(${Math.round(hue)}deg)` : '',
    pGray > 0.005 ? `grayscale(${Math.min(1, pGray).toFixed(3)})` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function isSlideEdited(edit: SlideEditState): boolean {
  return (
    edit.filterId !== 'original' ||
    edit.aspectRatio !== 'fit' ||
    edit.straighten !== 0 ||
    edit.rotateQuarter !== 0 ||
    edit.flipX ||
    edit.zoom !== 1 ||
    edit.lux !== 0 ||
    edit.brightness !== 0 ||
    edit.contrast !== 0 ||
    edit.structure !== 0 ||
    edit.warmth !== 0 ||
    edit.saturation !== 0 ||
    edit.colorTint !== 0 ||
    edit.fade !== 0 ||
    edit.highlights !== 0 ||
    edit.shadows !== 0 ||
    edit.vignette !== 0 ||
    edit.tiltShift !== 0 ||
    edit.sharpen !== 0 ||
    edit.texts.length > 0 ||
    edit.stickers.length > 0
  );
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load image for export.'));
    img.src = src;
  });
}

async function bakeEditedImage(slide: StudioMediaSlide, edit: SlideEditState): Promise<File> {
  if (slide.kind !== 'image' || !isSlideEdited(edit)) return slide.file;

  const img = await loadImage(slide.previewUrl);
  const rotated90 = edit.rotateQuarter === 90 || edit.rotateQuarter === 270;
  const srcW = rotated90 ? img.naturalHeight : img.naturalWidth;
  const srcH = rotated90 ? img.naturalWidth : img.naturalHeight;

  let targetRatio = srcW / Math.max(1, srcH);
  if (edit.aspectRatio === '1:1') targetRatio = 1;
  else if (edit.aspectRatio === '4:5') targetRatio = 0.8;
  else if (edit.aspectRatio === '16:9') targetRatio = 16 / 9;

  const maxDim = 1440;
  let canvasW = targetRatio >= 1 ? maxDim : Math.round(maxDim * targetRatio);
  let canvasH = targetRatio >= 1 ? Math.round(maxDim / targetRatio) : maxDim;
  if (srcW < maxDim && srcH < maxDim && edit.aspectRatio === 'fit') {
    canvasW = srcW;
    canvasH = srcH;
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(320, canvasW);
  canvas.height = Math.max(320, canvasH);
  const ctx = canvas.getContext('2d');
  if (!ctx) return slide.file;

  ctx.fillStyle = '#0b0d10';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Draw filtered transformed base image
  ctx.save();
  ctx.filter = computeCssFilter(edit);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  const totalRad = ((edit.rotateQuarter + edit.straighten) * Math.PI) / 180;
  ctx.rotate(totalRad);
  if (edit.flipX) ctx.scale(-1, 1);

  const coverScale = Math.max(canvas.width / srcW, canvas.height / srcH) * edit.zoom;
  const drawW = img.naturalWidth * coverScale;
  const drawH = img.naturalHeight * coverScale;
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  // Warmth / Fade atmospheric tint
  if (edit.warmth !== 0) {
    ctx.save();
    ctx.fillStyle = edit.warmth > 0 ? `rgba(255, 165, 65, ${(edit.warmth / 100) * 0.14})` : `rgba(80, 150, 255, ${(Math.abs(edit.warmth) / 100) * 0.14})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }
  if (edit.fade > 0) {
    ctx.save();
    ctx.fillStyle = `rgba(34, 38, 48, ${(edit.fade / 100) * 0.24})`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }
  if (edit.vignette > 0) {
    const grad = ctx.createRadialGradient(
      canvas.width / 2,
      canvas.height / 2,
      canvas.width * 0.26,
      canvas.width / 2,
      canvas.height / 2,
      canvas.width * 0.78
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${(edit.vignette / 100) * 0.68})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // Draw PiP / badge stickers
  for (const sticker of edit.stickers) {
    const cx = sticker.x * canvas.width;
    const cy = sticker.y * canvas.height;
    if (sticker.kind === 'image' && sticker.imageUrl) {
      try {
        const pip = await loadImage(sticker.imageUrl);
        const pipW = canvas.width * 0.28;
        const pipH = (pip.naturalHeight / Math.max(1, pip.naturalWidth)) * pipW;
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = Math.max(3, canvas.width * 0.004);
        ctx.beginPath();
        ctx.roundRect(cx - pipW / 2, cy - pipH / 2, pipW, pipH, 16);
        ctx.clip();
        ctx.drawImage(pip, cx - pipW / 2, cy - pipH / 2, pipW, pipH);
        ctx.restore();
      } catch {
        // ignore PiP load error
      }
    } else if (sticker.text.trim()) {
      const fontSize = Math.max(22, Math.round(canvas.width * 0.036));
      ctx.save();
      ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
      const metrics = ctx.measureText(sticker.text);
      const padX = fontSize * 0.65;
      const boxW = metrics.width + padX * 2;
      const boxH = fontSize * 1.7;
      ctx.fillStyle = 'rgba(11, 13, 16, 0.82)';
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(cx - boxW / 2, cy - boxH / 2, boxW, boxH, boxH / 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(sticker.text, cx, cy);
      ctx.restore();
    }
  }

  // Draw text overlays
  for (const t of edit.texts) {
    if (!t.text.trim()) continue;
    const fontSize = Math.max(28, Math.round(canvas.width * 0.05));
    const fontFamily =
      t.fontStyle === 'typewriter'
        ? 'ui-monospace, monospace'
        : t.fontStyle === 'classic'
          ? 'Georgia, serif'
          : 'system-ui, -apple-system, sans-serif';
    const fontWeight = t.fontStyle === 'strong' || t.fontStyle === 'neon' ? '800' : '700';
    ctx.save();
    ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
    const lines = t.text.split('\n');
    const lineHeight = fontSize * 1.24;
    const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width));
    const tx = t.x * canvas.width;
    const ty = t.y * canvas.height;
    const boxW = maxLineW + fontSize * 0.9;
    const boxH = lines.length * lineHeight + fontSize * 0.45;

    if (t.bgStyle !== 'none') {
      ctx.fillStyle = t.bgStyle === 'solid' ? 'rgba(11, 13, 16, 0.92)' : 'rgba(11, 13, 16, 0.56)';
      ctx.beginPath();
      ctx.roundRect(tx - boxW / 2, ty - boxH / 2, boxW, boxH, 16);
      ctx.fill();
    }
    if (t.fontStyle === 'neon') {
      ctx.shadowColor = t.color === '#0b0d10' ? '#5b9bff' : t.color;
      ctx.shadowBlur = 20;
    } else if (t.bgStyle === 'none') {
      ctx.shadowColor = 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = 10;
    }
    ctx.fillStyle = t.color;
    ctx.textAlign = t.align;
    ctx.textBaseline = 'middle';
    const textAnchorX =
      t.align === 'left' ? tx - boxW / 2 + fontSize * 0.45 : t.align === 'right' ? tx + boxW / 2 - fontSize * 0.45 : tx;
    lines.forEach((line, idx) => {
      const ly = ty - ((lines.length - 1) * lineHeight) / 2 + idx * lineHeight;
      ctx.fillText(line, textAnchorX, ly);
    });
    ctx.restore();
  }

  return new Promise<File>((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          resolve(slide.file);
          return;
        }
        const safeName = slide.file.name.replace(/\.[^.]+$/, '') || 'nanogram-photo';
        resolve(new File([blob], `${safeName}-studio.jpg`, { type: 'image/jpeg' }));
      },
      'image/jpeg',
      0.92
    );
  });
}

function getAspectClass(ratio: SlideEditState['aspectRatio']): string {
  if (ratio === '1:1') return 'aspect-square';
  if (ratio === '4:5') return 'aspect-[4/5]';
  if (ratio === '16:9') return 'aspect-video';
  return 'aspect-[4/5] sm:aspect-square';
}

interface PhotoPostStudioProps {
  slides: StudioMediaSlide[];
  caption: string;
  location: string;
  tags: StudioPendingTag[];
  selectedSong: MusicTrack | null;
  playingAudio: boolean;
  audioCurrentTime: number;
  submitting: boolean;
  error: string;
  draftNotice: string;
  draftBusy: boolean;
  aiCaptionBusy: boolean;
  totalDraftsCount: number;
  onChangeSlides: (next: StudioMediaSlide[]) => void;
  onAddSlides: (e: ChangeEvent<HTMLInputElement>) => void;
  onChangeCaption: (val: string) => void;
  onChangeLocation: (val: string) => void;
  onChangeTags: (next: StudioPendingTag[]) => void;
  onSelectSong: (track: MusicTrack | null) => void;
  onToggleSongPreview: (track: MusicTrack) => void;
  onOpenSongPicker: (openTrimmer: boolean) => void;
  onSaveDraft: () => void;
  onGenerateAiCaption: () => void;
  onToggleDraftsDrawer: () => void;
  onCancel: () => void;
  onPublish: (payload: {
    bakedFiles: File[];
    fitMode: 'cover' | 'contain';
    promptText: string;
    poll: { question: string; optionA: string; optionB: string } | null;
  }) => void;
}

export function PhotoPostStudio({
  slides,
  caption,
  location,
  tags,
  selectedSong,
  playingAudio,
  audioCurrentTime,
  submitting,
  error,
  draftNotice,
  draftBusy,
  aiCaptionBusy,
  totalDraftsCount,
  onChangeSlides,
  onAddSlides,
  onChangeCaption,
  onChangeLocation,
  onChangeTags,
  onSelectSong,
  onToggleSongPreview,
  onOpenSongPicker,
  onSaveDraft,
  onGenerateAiCaption,
  onToggleDraftsDrawer,
  onCancel,
  onPublish,
}: PhotoPostStudioProps) {
  const [step, setStep] = useState<'edit' | 'details'>('edit');
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [editsByUrl, setEditsByUrl] = useState<Record<string, SlideEditState>>({});
  const [bakedUrls, setBakedUrls] = useState<Record<string, string>>({});
  const [bakedFiles, setBakedFiles] = useState<File[]>([]);
  const [baking, setBaking] = useState(false);

  // Studio Step 1 state
  const [showGrid, setShowGrid] = useState(false);
  const [activeTool, setActiveTool] = useState<'none' | 'filter' | 'edit' | 'text' | 'overlay' | 'ratio'>('none');
  const [editSnapshot, setEditSnapshot] = useState<SlideEditState | null>(null);
  const [activeDial, setActiveDial] = useState<EditDialKey>('lux');

  // Text composer
  const [draftText, setDraftText] = useState('');
  const [draftColor, setDraftColor] = useState('#ffffff');
  const [draftBgStyle, setDraftBgStyle] = useState<StudioTextOverlay['bgStyle']>('translucent');
  const [draftFontStyle, setDraftFontStyle] = useState<StudioTextOverlay['fontStyle']>('modern');
  const [draftAlign, setDraftAlign] = useState<StudioTextOverlay['align']>('center');

  // Suggested audio for floating pill & Step 2 chips
  const [suggestedTracks, setSuggestedTracks] = useState<MusicTrack[]>([]);

  // Details Step 2 state (Poll, Prompt, FitMode, Tag modal)
  const [fitMode, setFitMode] = useState<'cover' | 'contain'>('cover');
  const [pollOpen, setPollOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptionA, setPollOptionA] = useState('');
  const [pollOptionB, setPollOptionB] = useState('');
  const [promptOpen, setPromptOpen] = useState(false);
  const [promptText, setPromptText] = useState('');

  // Draggable overlay state (Step 1)
  const stageRef = useRef<HTMLDivElement | null>(null);
  const draggingOverlayRef = useRef<{ kind: 'text' | 'sticker'; id: string } | null>(null);

  // Tag modal state (Step 2)
  const [tagModalOpen, setTagModalOpen] = useState(false);
  const [pendingPin, setPendingPin] = useState<{ x: number; y: number } | null>(null);
  const [tagSearch, setTagSearch] = useState('');
  const [draggingTagId, setDraggingTagId] = useState<number | null>(null);
  const tagStageRef = useRef<HTMLDivElement | null>(null);
  const dragTagRef = useRef<{ userId: number; startX: number; startY: number; moved: boolean } | null>(null);
  const suppressTagTapRef = useRef(false);

  const safeIdx = Math.min(activeSlideIdx, Math.max(0, slides.length - 1));
  const activeSlide = slides[safeIdx] || slides[0];
  const currentEdit = useMemo(
    () => (activeSlide ? editsByUrl[activeSlide.previewUrl] || createDefaultSlideEdit() : createDefaultSlideEdit()),
    [activeSlide, editsByUrl]
  );

  const mentionQuery = getActiveMentionQuery(caption);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ tracks: MusicTrack[] }>('/api/music/feed?tab=for_you')
      .then((res) => {
        if (!cancelled && Array.isArray(res.tracks)) {
          setSuggestedTracks(res.tracks.slice(0, 8));
        }
      })
      .catch(() => {
        // optional
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return () => {
      Object.values(bakedUrls).forEach((u) => URL.revokeObjectURL(u));
    };
  }, [bakedUrls]);

  const updateCurrentEdit = (updater: (prev: SlideEditState) => SlideEditState) => {
    if (!activeSlide) return;
    setEditsByUrl((prev) => ({
      ...prev,
      [activeSlide.previewUrl]: updater(prev[activeSlide.previewUrl] || createDefaultSlideEdit()),
    }));
  };

  const openToolPanel = (tool: 'filter' | 'edit') => {
    setEditSnapshot(JSON.parse(JSON.stringify(currentEdit)) as SlideEditState);
    setActiveTool(tool);
  };

  const cancelToolPanel = () => {
    if (activeSlide && editSnapshot) {
      setEditsByUrl((prev) => ({ ...prev, [activeSlide.previewUrl]: editSnapshot }));
    }
    setEditSnapshot(null);
    setActiveTool('none');
  };

  const commitToolPanel = () => {
    setEditSnapshot(null);
    setActiveTool('none');
  };

  const addTextOverlay = () => {
    const clean = draftText.trim();
    if (!clean) return;
    updateCurrentEdit((prev) => ({
      ...prev,
      texts: [
        ...prev.texts,
        {
          id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          text: clean,
          x: 0.5,
          y: 0.45,
          color: draftColor,
          bgStyle: draftBgStyle,
          fontStyle: draftFontStyle,
          align: draftAlign,
        },
      ],
    }));
    setDraftText('');
  };

  const addStickerOverlay = (text: string, imageUrl?: string) => {
    updateCurrentEdit((prev) => ({
      ...prev,
      stickers: [
        ...prev.stickers,
        {
          id: `stk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: imageUrl ? 'image' : 'badge',
          text,
          imageUrl,
          x: 0.5,
          y: 0.35 + (prev.stickers.length % 3) * 0.14,
        },
      ],
    }));
  };

  const handlePipUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    addStickerOverlay('Photo overlay', url);
    e.target.value = '';
  };

  const handleProceedToDetails = async () => {
    if (baking || slides.length === 0) return;
    setBaking(true);
    try {
      const nextFiles: File[] = [];
      const nextUrls: Record<string, string> = {};
      for (const slide of slides) {
        const slideEdit = editsByUrl[slide.previewUrl] || createDefaultSlideEdit();
        const resultFile = await bakeEditedImage(slide, slideEdit);
        nextFiles.push(resultFile);
        nextUrls[slide.previewUrl] = resultFile !== slide.file ? URL.createObjectURL(resultFile) : slide.previewUrl;
      }
      setBakedFiles(nextFiles);
      setBakedUrls(nextUrls);
      const primaryRatio = (editsByUrl[slides[0].previewUrl] || createDefaultSlideEdit()).aspectRatio;
      setFitMode(primaryRatio === 'fit' ? 'contain' : 'cover');
      setStep('details');
    } finally {
      setBaking(false);
    }
  };

  const handleAddTagUser = (picked: SearchableUser) => {
    const coords = pendingPin ?? { x: 0.5, y: 0.5 };
    const filtered = tags.filter((t) => t.userId !== picked.id);
    onChangeTags(
      [
        ...filtered,
        {
          userId: picked.id,
          username: picked.username,
          displayName: picked.displayName,
          x: coords.x,
          y: coords.y,
        },
      ].slice(0, 15)
    );
    setPendingPin(null);
    setTagSearch('');
  };

  const featuredAudio = selectedSong || suggestedTracks[0] || null;
  const activeFilterStyle = computeCssFilter(currentEdit);
  const activeDialMeta = EDIT_DIALS.find((d) => d.key === activeDial) || EDIT_DIALS[1];
  const activeDialValue =
    activeDial === 'adjust' ? currentEdit.straighten : Number(currentEdit[activeDial] ?? 0);

  const previewStageUrl = activeSlide
    ? bakedUrls[activeSlide.previewUrl] || activeSlide.previewUrl
    : '';

  if (step === 'edit' && activeSlide) {
    return (
      <div className="fixed inset-0 z-50 bg-[#0b0d10] text-white flex flex-col select-none">
        {/* Top Studio Bar with floating Nanogram Audio Pill */}
        <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            aria-label="Back"
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          {/* Floating Audio Pill */}
          <div className="flex flex-col items-center min-w-0 max-w-[66%]">
            <div className="inline-flex items-center gap-2 pl-1.5 pr-1.5 py-1 rounded-full bg-[#1a1f28] border border-white/10 shadow-lg max-w-full">
              <button
                type="button"
                onClick={() => {
                  if (featuredAudio) onToggleSongPreview(featuredAudio);
                  else onOpenSongPicker(false);
                }}
                className="relative w-7 h-7 rounded-lg overflow-hidden bg-white/10 shrink-0 flex items-center justify-center"
                aria-label="Preview audio"
              >
                {featuredAudio?.coverUrl ? (
                  <img src={featuredAudio.coverUrl} alt={featuredAudio.title} className="w-full h-full object-cover" />
                ) : (
                  <Music className="w-3.5 h-3.5 text-[#5b9bff]" />
                )}
                {playingAudio && (
                  <span className="absolute inset-0 bg-black/50 flex items-center justify-center">
                    <Pause className="w-3 h-3 fill-white" />
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => onOpenSongPicker(Boolean(selectedSong))}
                className="min-w-0 text-left truncate text-xs font-medium text-white/95"
              >
                {selectedSong
                  ? `${selectedSong.title} · ${selectedSong.artist}`
                  : featuredAudio
                    ? `${featuredAudio.title} · ${featuredAudio.artist}`
                    : 'Add audio'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!selectedSong && featuredAudio) {
                    onSelectSong({ ...featuredAudio, clipStartSec: 0, clipLengthSec: 15 });
                  } else {
                    onOpenSongPicker(Boolean(selectedSong));
                  }
                }}
                aria-label={selectedSong ? 'Trim or change audio' : 'Attach suggested audio'}
                className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-white/10 shrink-0 text-white"
              >
                {selectedSong ? <Scissors className="w-3.5 h-3.5 text-[#5b9bff]" /> : <Plus className="w-4 h-4" />}
              </button>
            </div>
            <span className="text-[10px] text-white/45 mt-1 font-medium">
              {selectedSong ? 'Selected audio' : 'Suggested Audio'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setShowGrid((g) => !g)}
            aria-label={showGrid ? 'Hide alignment grid' : 'Show alignment grid'}
            className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors ${
              showGrid ? 'bg-[#5b9bff] text-white' : 'hover:bg-white/10 text-white/80'
            }`}
          >
            <Grid3x3 className="w-5 h-5" />
          </button>
        </div>

        {/* Center Photo Canvas Stage */}
        <div className="flex-1 min-h-0 flex items-center justify-center px-3 py-2 overflow-hidden">
          <div
            ref={stageRef}
            onPointerMove={(e) => {
              const active = draggingOverlayRef.current;
              const box = stageRef.current;
              if (!active || !box) return;
              const rect = box.getBoundingClientRect();
              if (!rect.width || !rect.height) return;
              const nx = Math.min(0.92, Math.max(0.08, (e.clientX - rect.left) / rect.width));
              const ny = Math.min(0.92, Math.max(0.08, (e.clientY - rect.top) / rect.height));
              updateCurrentEdit((prev) => ({
                ...prev,
                texts:
                  active.kind === 'text'
                    ? prev.texts.map((t) => (t.id === active.id ? { ...t, x: nx, y: ny } : t))
                    : prev.texts,
                stickers:
                  active.kind === 'sticker'
                    ? prev.stickers.map((s) => (s.id === active.id ? { ...s, x: nx, y: ny } : s))
                    : prev.stickers,
              }));
            }}
            onPointerUp={() => {
              draggingOverlayRef.current = null;
            }}
            onPointerCancel={() => {
              draggingOverlayRef.current = null;
            }}
            className={`relative w-full max-w-md max-h-full overflow-hidden rounded-2xl bg-black flex items-center justify-center ${getAspectClass(
              currentEdit.aspectRatio
            )}`}
          >
            <img
              src={activeSlide.previewUrl}
              alt={`Slide ${safeIdx + 1}`}
              className={`w-full h-full ${
                currentEdit.aspectRatio === 'fit' ? 'object-contain' : 'object-cover'
              } transition-transform duration-150`}
              style={{
                filter: activeFilterStyle,
                transform: `rotate(${currentEdit.rotateQuarter + currentEdit.straighten}deg) scaleX(${
                  currentEdit.flipX ? -1 : 1
                }) scale(${currentEdit.zoom})`,
              }}
            />

            {/* Vignette & atmospheric warmth/fade preview layers */}
            {currentEdit.warmth !== 0 && (
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  backgroundColor:
                    currentEdit.warmth > 0
                      ? `rgba(255, 165, 65, ${(currentEdit.warmth / 100) * 0.14})`
                      : `rgba(80, 150, 255, ${(Math.abs(currentEdit.warmth) / 100) * 0.14})`,
                }}
              />
            )}
            {currentEdit.fade > 0 && (
              <div
                className="pointer-events-none absolute inset-0"
                style={{ backgroundColor: `rgba(34, 38, 48, ${(currentEdit.fade / 100) * 0.24})` }}
              />
            )}
            {currentEdit.vignette > 0 && (
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  background: `radial-gradient(circle, rgba(0,0,0,0) 40%, rgba(0,0,0,${(currentEdit.vignette / 100) * 0.7}) 100%)`,
                }}
              />
            )}
            {currentEdit.tiltShift > 0 && (
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  backdropFilter: `blur(${Math.round((currentEdit.tiltShift / 100) * 6)}px)`,
                  WebkitMaskImage:
                    'radial-gradient(circle at center, transparent 36%, black 85%)',
                  maskImage: 'radial-gradient(circle at center, transparent 36%, black 85%)',
                }}
              />
            )}

            {/* 3x3 Alignment Grid Overlay */}
            {showGrid && (
              <div className="pointer-events-none absolute inset-0 z-10">
                <div className="absolute inset-y-0 left-1/3 w-px bg-white/40" />
                <div className="absolute inset-y-0 left-2/3 w-px bg-white/40" />
                <div className="absolute inset-x-0 top-1/3 h-px bg-white/40" />
                <div className="absolute inset-x-0 top-2/3 h-px bg-white/40" />
              </div>
            )}

            {/* Draggable Sticker / Image-in-Image Overlays */}
            {currentEdit.stickers.map((stk) => (
              <div
                key={stk.id}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                  draggingOverlayRef.current = { kind: 'sticker', id: stk.id };
                }}
                className="absolute -translate-x-1/2 -translate-y-1/2 z-20 touch-none cursor-grab group"
                style={{ left: `${stk.x * 100}%`, top: `${stk.y * 100}%` }}
              >
                {stk.kind === 'image' && stk.imageUrl ? (
                  <div className="relative w-24 rounded-xl overflow-hidden border-2 border-white/85 shadow-xl">
                    <img src={stk.imageUrl} alt={stk.text} className="w-full h-auto object-cover" />
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() =>
                        updateCurrentEdit((prev) => ({
                          ...prev,
                          stickers: prev.stickers.filter((s) => s.id !== stk.id),
                        }))
                      }
                      aria-label="Remove image overlay"
                      className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 text-white flex items-center justify-center"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <div className="relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/80 border border-white/20 text-xs font-semibold text-white shadow-lg whitespace-nowrap">
                    <span>{stk.text}</span>
                    <button
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() =>
                        updateCurrentEdit((prev) => ({
                          ...prev,
                          stickers: prev.stickers.filter((s) => s.id !== stk.id),
                        }))
                      }
                      aria-label={`Remove ${stk.text}`}
                      className="w-4 h-4 rounded-full bg-white/15 hover:bg-rose-500 flex items-center justify-center"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}

            {/* Draggable Text Overlays */}
            {currentEdit.texts.map((t) => (
              <div
                key={t.id}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                  draggingOverlayRef.current = { kind: 'text', id: t.id };
                }}
                className="absolute -translate-x-1/2 -translate-y-1/2 z-20 touch-none cursor-grab max-w-[82%]"
                style={{ left: `${t.x * 100}%`, top: `${t.y * 100}%` }}
              >
                <div
                  className="relative px-3 py-1.5 rounded-xl text-base font-bold leading-snug break-words"
                  style={{
                    color: t.color,
                    textAlign: t.align,
                    fontFamily:
                      t.fontStyle === 'typewriter'
                        ? 'ui-monospace, monospace'
                        : t.fontStyle === 'classic'
                          ? 'Georgia, serif'
                          : 'inherit',
                    backgroundColor:
                      t.bgStyle === 'solid'
                        ? 'rgba(11,13,16,0.92)'
                        : t.bgStyle === 'translucent'
                          ? 'rgba(11,13,16,0.55)'
                          : 'transparent',
                    textShadow:
                      t.fontStyle === 'neon'
                        ? `0 0 14px ${t.color === '#0b0d10' ? '#5b9bff' : t.color}`
                        : t.bgStyle === 'none'
                          ? '0 2px 10px rgba(0,0,0,0.8)'
                          : 'none',
                  }}
                >
                  {t.text}
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() =>
                      updateCurrentEdit((prev) => ({
                        ...prev,
                        texts: prev.texts.filter((item) => item.id !== t.id),
                      }))
                    }
                    aria-label="Remove text"
                    className=" -top-2 -right-2 absolute w-5 h-5 rounded-full bg-black/85 border border-white/25 text-white flex items-center justify-center"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom Drawer: Sub-tool Panels OR Main 6-Tool Dock */}
        <div className="bg-[#12161c] border-t border-white/10 rounded-t-3xl shrink-0">
          {activeTool === 'filter' && (
            <div className="pt-2.5 pb-2 space-y-3">
              <div className="mx-auto w-9 h-1 rounded-full bg-white/25" />
              <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar px-4 py-1">
                {NANOGRAM_FILTERS.map((preset) => {
                  const selected = currentEdit.filterId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        updateCurrentEdit((prev) => ({ ...prev, filterId: preset.id }))
                      }
                      className="flex flex-col items-center gap-1.5 shrink-0"
                    >
                      <div
                        className={`w-16 h-16 rounded-xl overflow-hidden border-2 transition-all ${
                          selected ? 'border-[#5b9bff] scale-105' : 'border-white/10 opacity-85'
                        }`}
                      >
                        <img
                          src={activeSlide.previewUrl}
                          alt={preset.name}
                          className="w-full h-full object-cover"
                          style={{
                            filter: `brightness(${preset.brightness}) contrast(${preset.contrast}) saturate(${preset.saturate}) sepia(${preset.sepia}) hue-rotate(${preset.hueRotate}deg) grayscale(${preset.grayscale})`,
                          }}
                        />
                      </div>
                      <span
                        className={`text-[11px] font-medium ${
                          selected ? 'text-[#5b9bff] font-semibold' : 'text-white/75'
                        }`}
                      >
                        {preset.name}
                      </span>
                    </button>
                  );
                })}
              </div>

              {currentEdit.filterId !== 'original' && (
                <div className="px-5 flex items-center gap-3">
                  <span className="text-xs text-white/65 w-16 shrink-0">Intensity</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={currentEdit.filterIntensity}
                    onChange={(e) =>
                      updateCurrentEdit((prev) => ({ ...prev, filterIntensity: Number(e.target.value) }))
                    }
                    className="flex-1 accent-[#5b9bff]"
                  />
                  <span className="text-xs font-mono-num text-white/80 w-8 text-right">
                    {currentEdit.filterIntensity}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between px-5 pt-2 pb-3 border-t border-white/10 text-sm">
                <button type="button" onClick={cancelToolPanel} className="py-1.5 px-2 text-white/85 font-medium">
                  Cancel
                </button>
                <span className="font-semibold text-white">Filter</span>
                <button type="button" onClick={commitToolPanel} className="py-1.5 px-2 text-[#5b9bff] font-semibold">
                  Done
                </button>
              </div>
            </div>
          )}

          {activeTool === 'edit' && (
            <div className="pt-2.5 pb-2 space-y-3">
              <div className="mx-auto w-9 h-1 rounded-full bg-white/25" />

              {/* Horizontal Circular Adjustment Dials */}
              <div className="flex items-center gap-4 overflow-x-auto no-scrollbar px-4 py-1">
                {EDIT_DIALS.map((dial) => {
                  const selected = activeDial === dial.key;
                  const val = dial.key === 'adjust' ? currentEdit.straighten : Number(currentEdit[dial.key] ?? 0);
                  const modified =
                    dial.key === 'adjust'
                      ? currentEdit.straighten !== 0 || currentEdit.rotateQuarter !== 0 || currentEdit.flipX || currentEdit.zoom !== 1
                      : val !== 0;

                  const iconNode =
                    dial.key === 'adjust' ? (
                      <Crop className="w-6 h-6" />
                    ) : dial.key === 'lux' ? (
                      <Wand2 className="w-6 h-6" />
                    ) : dial.key === 'brightness' ? (
                      <Sun className="w-6 h-6" />
                    ) : dial.key === 'contrast' ? (
                      <Contrast className="w-6 h-6" />
                    ) : dial.key === 'warmth' ? (
                      <Thermometer className="w-6 h-6" />
                    ) : dial.key === 'saturation' || dial.key === 'colorTint' ? (
                      <Droplets className="w-6 h-6" />
                    ) : (
                      <SlidersHorizontal className="w-6 h-6" />
                    );

                  return (
                    <button
                      key={dial.key}
                      type="button"
                      onClick={() => setActiveDial(dial.key)}
                      className="flex flex-col items-center gap-1.5 shrink-0"
                    >
                      <span
                        className={`w-14 h-14 rounded-full border-2 flex items-center justify-center transition-all ${
                          selected
                            ? 'border-[#5b9bff] bg-[#5b9bff]/15 text-white'
                            : modified
                              ? 'border-white/75 text-white'
                              : 'border-white/30 text-white/85'
                        }`}
                      >
                        {iconNode}
                      </span>
                      <span className={`text-[11px] whitespace-nowrap ${selected ? 'text-[#5b9bff] font-semibold' : 'text-white/80'}`}>
                        {dial.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Active Dial Controls */}
              <div className="px-5 space-y-2">
                {activeDial === 'adjust' && (
                  <div className="flex items-center justify-between gap-2 pb-1">
                    <button
                      type="button"
                      onClick={() =>
                        updateCurrentEdit((prev) => ({ ...prev, rotateQuarter: (prev.rotateQuarter + 90) % 360 }))
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 text-xs font-medium min-h-[36px]"
                    >
                      <RotateCw className="w-3.5 h-3.5" /> Rotate 90°
                    </button>
                    <button
                      type="button"
                      onClick={() => updateCurrentEdit((prev) => ({ ...prev, flipX: !prev.flipX }))}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 text-xs font-medium min-h-[36px]"
                    >
                      <FlipHorizontal className="w-3.5 h-3.5" /> Flip
                    </button>
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-white/60">Zoom</span>
                      <button
                        type="button"
                        onClick={() =>
                          updateCurrentEdit((prev) => ({
                            ...prev,
                            zoom: prev.zoom >= 1.8 ? 1 : Number((prev.zoom + 0.2).toFixed(1)),
                          }))
                        }
                        className="px-2.5 py-1.5 rounded-xl bg-white/10 font-mono-num min-h-[36px]"
                      >
                        {currentEdit.zoom.toFixed(1)}×
                      </button>
                    </div>
                  </div>
                )}
                <div className="flex items-center gap-3">
                  <span className="text-xs text-white/70 w-20 shrink-0">
                    {activeDial === 'adjust' ? 'Straighten' : activeDialMeta.label}
                  </span>
                  <input
                    type="range"
                    min={activeDialMeta.min}
                    max={activeDialMeta.max}
                    value={activeDialValue}
                    onChange={(e) => {
                      const nextVal = Number(e.target.value);
                      updateCurrentEdit((prev) =>
                        activeDial === 'adjust'
                          ? { ...prev, straighten: nextVal }
                          : { ...prev, [activeDial]: nextVal }
                      );
                    }}
                    className="flex-1 accent-[#5b9bff]"
                  />
                  <span className="text-xs font-mono-num text-white/85 w-9 text-right">
                    {activeDial === 'adjust' ? `${activeDialValue}°` : activeDialValue}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between px-5 pt-2 pb-3 border-t border-white/10 text-sm">
                <button type="button" onClick={cancelToolPanel} className="py-1.5 px-2 text-white/85 font-medium">
                  Cancel
                </button>
                <span className="font-semibold text-white">Edit</span>
                <button type="button" onClick={commitToolPanel} className="py-1.5 px-2 text-[#5b9bff] font-semibold">
                  Done
                </button>
              </div>
            </div>
          )}

          {activeTool === 'text' && (
            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">Add Text</span>
                <button type="button" onClick={() => setActiveTool('none')} className="text-xs font-semibold text-[#5b9bff]">
                  Done
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addTextOverlay();
                    }
                  }}
                  maxLength={90}
                  placeholder="Type text to drop on photo..."
                  className="flex-1 px-3 py-2.5 rounded-xl bg-white/10 border border-white/15 text-sm text-white outline-none"
                />
                <button
                  type="button"
                  disabled={!draftText.trim()}
                  onClick={addTextOverlay}
                  className="px-4 py-2.5 rounded-xl bg-[#5b9bff] text-white text-xs font-semibold disabled:opacity-40"
                >
                  Place
                </button>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                {FONT_STYLES.map((fs) => (
                  <button
                    key={fs.id}
                    type="button"
                    onClick={() => setDraftFontStyle(fs.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 border ${
                      draftFontStyle === fs.id ? 'border-[#5b9bff] bg-[#5b9bff]/20 text-white' : 'border-white/15 text-white/70'
                    }`}
                  >
                    {fs.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setDraftBgStyle((s) => (s === 'none' ? 'translucent' : s === 'translucent' ? 'solid' : 'none'))
                  }
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-white/15 text-white/85 shrink-0"
                >
                  Bg: {draftBgStyle}
                </button>
                <button
                  type="button"
                  onClick={() => setDraftAlign((a) => (a === 'center' ? 'left' : a === 'left' ? 'right' : 'center'))}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-white/15 text-white/85 shrink-0"
                >
                  Align: {draftAlign}
                </button>
              </div>
              <div className="flex items-center gap-2.5">
                {TEXT_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setDraftColor(hex)}
                    aria-label={`Color ${hex}`}
                    className={`w-7 h-7 rounded-full border-2 ${draftColor === hex ? 'border-[#5b9bff] scale-110' : 'border-white/30'}`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>
          )}

          {activeTool === 'overlay' && (
            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">Overlays & Stickers</span>
                <button type="button" onClick={() => setActiveTool('none')} className="text-xs font-semibold text-[#5b9bff]">
                  Done
                </button>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#5b9bff]/20 border border-[#5b9bff]/40 text-xs font-semibold text-white cursor-pointer shrink-0">
                  <ImagePlus className="w-4 h-4 text-[#5b9bff]" />
                  <span>Photo overlay</span>
                  <input type="file" accept="image/*" onChange={handlePipUpload} className="sr-only" />
                </label>
                <button
                  type="button"
                  onClick={() =>
                    addStickerOverlay(
                      new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 text-xs font-semibold shrink-0"
                >
                  <Calendar className="w-3.5 h-3.5" /> Date stamp
                </button>
                {location.trim() && (
                  <button
                    type="button"
                    onClick={() => addStickerOverlay(`📍 ${location.trim()}`)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 text-xs font-semibold shrink-0"
                  >
                    <MapPin className="w-3.5 h-3.5" /> {location.trim()}
                  </button>
                )}
                {selectedSong && (
                  <button
                    type="button"
                    onClick={() => addStickerOverlay(`🎵 ${selectedSong.title}`)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 text-xs font-semibold shrink-0"
                  >
                    <Music className="w-3.5 h-3.5" /> Music tag
                  </button>
                )}
                {['✨ Shot on Nanogram', '🔥 Mood', '📸 Behind the lens', '💛 Weekend'].map((label) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => addStickerOverlay(label)}
                    className="px-3 py-2 rounded-xl bg-white/10 text-xs font-semibold shrink-0"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeTool === 'ratio' && (
            <div className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">Frame Ratio</span>
                <button type="button" onClick={() => setActiveTool('none')} className="text-xs font-semibold text-[#5b9bff]">
                  Done
                </button>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {(
                  [
                    { id: 'fit', label: 'Full / Fit' },
                    { id: '1:1', label: '1:1 Square' },
                    { id: '4:5', label: '4:5 Portrait' },
                    { id: '16:9', label: '16:9 Wide' },
                  ] as const
                ).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => updateCurrentEdit((prev) => ({ ...prev, aspectRatio: r.id }))}
                    className={`py-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                      currentEdit.aspectRatio === r.id
                        ? 'border-[#5b9bff] bg-[#5b9bff]/20 text-white'
                        : 'border-white/15 bg-white/5 text-white/75'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {activeTool === 'none' && (
            <div className="px-3 pt-3 pb-4 space-y-3.5">
              {/* 6 Nanogram Studio Tool Tiles */}
              <div className="grid grid-cols-6 gap-1.5">
                <button
                  type="button"
                  onClick={() => onOpenSongPicker(Boolean(selectedSong))}
                  className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-xl bg-[#1b212c] hover:bg-[#222938] text-white transition-colors min-h-[56px]"
                >
                  <Music className={`w-4 h-4 ${selectedSong ? 'text-[#5b9bff]' : 'text-white/90'}`} />
                  <span className="text-[11px] font-medium">Audio</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTool('text')}
                  className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-xl bg-[#1b212c] hover:bg-[#222938] text-white transition-colors min-h-[56px]"
                >
                  <Type className="w-4 h-4 text-white/90" />
                  <span className="text-[11px] font-medium">Text</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTool('overlay')}
                  className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-xl bg-[#1b212c] hover:bg-[#222938] text-white transition-colors min-h-[56px]"
                >
                  <Layers className="w-4 h-4 text-white/90" />
                  <span className="text-[11px] font-medium">Overlay</span>
                </button>
                <button
                  type="button"
                  onClick={() => openToolPanel('filter')}
                  className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-xl bg-[#1b212c] hover:bg-[#222938] text-white transition-colors min-h-[56px]"
                >
                  <Palette className={`w-4 h-4 ${currentEdit.filterId !== 'original' ? 'text-[#5b9bff]' : 'text-white/90'}`} />
                  <span className="text-[11px] font-medium">Filter</span>
                </button>
                <button
                  type="button"
                  onClick={() => openToolPanel('edit')}
                  className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-xl bg-[#1b212c] hover:bg-[#222938] text-white transition-colors min-h-[56px]"
                >
                  <SlidersHorizontal className="w-4 h-4 text-white/90" />
                  <span className="text-[11px] font-medium">Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTool('ratio')}
                  className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-xl bg-[#1b212c] hover:bg-[#222938] text-white transition-colors min-h-[56px]"
                >
                  <Maximize2 className="w-4 h-4 text-white/90" />
                  <span className="text-[11px] font-medium">Ratio</span>
                </button>
              </div>

              {/* Bottom Slide Strip + Next CTA */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                  {slides.map((s, idx) => (
                    <div key={s.previewUrl} className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() => setActiveSlideIdx(idx)}
                        className={`w-12 h-14 rounded-xl overflow-hidden border-2 transition-all block ${
                          idx === safeIdx ? 'border-white' : 'border-white/20 opacity-65'
                        }`}
                      >
                        <img
                          src={s.previewUrl}
                          alt={`Frame ${idx + 1}`}
                          className="w-full h-full object-cover"
                          style={{ filter: computeCssFilter(editsByUrl[s.previewUrl] || createDefaultSlideEdit()) }}
                        />
                      </button>
                      {slides.length > 1 && idx === safeIdx && (
                        <button
                          type="button"
                          onClick={() => {
                            const updated = slides.filter((_, i) => i !== idx);
                            onChangeSlides(updated);
                            setActiveSlideIdx(Math.max(0, idx - 1));
                          }}
                          aria-label="Remove slide"
                          className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center shadow"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                  {slides.length < 6 && (
                    <label
                      aria-label="Add another photo"
                      className="w-12 h-14 rounded-xl border border-dashed border-white/25 bg-[#1b212c] flex items-center justify-center cursor-pointer shrink-0 hover:bg-[#222938]"
                    >
                      <input
                        type="file"
                        multiple
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        onChange={onAddSlides}
                        className="sr-only"
                      />
                      <Plus className="w-5 h-5 text-white/80" />
                    </label>
                  )}
                </div>

                <button
                  type="button"
                  disabled={baking}
                  onClick={() => void handleProceedToDetails()}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full bg-[#5b9bff] hover:bg-[#4b8cf5] text-white text-sm font-semibold shrink-0 shadow-lg disabled:opacity-60 min-h-[44px]"
                >
                  {baking && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{baking ? 'Preparing...' : 'Next'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Step 2: Nanogram "New post" Details Screen
  const clipStart = selectedSong?.clipStartSec ?? 0;
  const clipLen = selectedSong?.clipLengthSec ?? 15;
  const fmt = (sec: number) => {
    const s = Math.max(0, Math.round(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0b0d10] text-white flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-3 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setStep('edit')}
            aria-label="Back to photo studio"
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h2 className="font-display text-lg font-bold">New post</h2>
        </div>

        <button
          type="button"
          onClick={onToggleDraftsDrawer}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold"
        >
          <FileText className="w-3.5 h-3.5" />
          <span>Drafts ({totalDraftsCount})</span>
        </button>
      </div>

      {/* Scrollable Post Details Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 max-w-xl w-full mx-auto">
        {/* Framed Edited Photo Preview */}
        <div className="flex flex-col items-center gap-2">
          <div className="relative w-44 sm:w-52 aspect-[4/5] rounded-2xl overflow-hidden border border-white/15 bg-black shadow-2xl">
            <img
              src={previewStageUrl}
              alt="Edited preview"
              className={`w-full h-full ${fitMode === 'contain' ? 'object-contain' : 'object-cover'}`}
            />
            {slides.length > 1 && (
              <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/70 text-[11px] font-semibold font-mono-num">
                {slides.length} slides
              </span>
            )}
            <button
              type="button"
              onClick={() => setFitMode((m) => (m === 'contain' ? 'cover' : 'contain'))}
              className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-black/70 text-[10px] font-semibold text-white/90 hover:bg-black"
            >
              {fitMode === 'contain' ? 'Fit frame' : 'Fill frame'}
            </button>
          </div>
        </div>

        {/* Caption Box */}
        <div className="space-y-2 relative">
          <textarea
            rows={3}
            maxLength={600}
            value={caption}
            onChange={(e) => onChangeCaption(e.target.value)}
            placeholder="Add a caption... Use @username or #hashtag"
            className="w-full px-3.5 py-2.5 rounded-2xl bg-[#141820] border border-white/10 text-sm text-white placeholder:text-white/45 outline-none resize-none"
          />
          {mentionQuery !== null && (
            <MentionDropdown
              query={mentionQuery}
              onSelect={(picked) => onChangeCaption(applyMentionSelection(caption, picked.username))}
            />
          )}

          {/* Poll, Prompt, & Nano AI Pill Row */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setPollOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors shrink-0 ${
                pollOpen || pollQuestion.trim()
                  ? 'bg-[#5b9bff]/20 border-[#5b9bff] text-[#7db3ff]'
                  : 'bg-[#1a1f28] border-white/10 text-white/90'
              }`}
            >
              <BarChart2 className="w-3.5 h-3.5" />
              <span>Poll</span>
            </button>
            <button
              type="button"
              onClick={() => setPromptOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors shrink-0 ${
                promptOpen || promptText.trim()
                  ? 'bg-[#5b9bff]/20 border-[#5b9bff] text-[#7db3ff]'
                  : 'bg-[#1a1f28] border-white/10 text-white/90'
              }`}
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>Prompt</span>
            </button>
            <button
              type="button"
              disabled={aiCaptionBusy}
              onClick={onGenerateAiCaption}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#5b9bff]/15 border border-[#5b9bff]/40 text-[#7db3ff] shrink-0 disabled:opacity-50"
            >
              <Sparkles className={`w-3.5 h-3.5 ${aiCaptionBusy ? 'animate-pulse' : ''}`} />
              <span>{aiCaptionBusy ? 'Writing...' : 'Nano AI'}</span>
            </button>
            <button
              type="button"
              disabled={draftBusy || !caption.trim()}
              onClick={onSaveDraft}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#1a1f28] border border-white/10 text-white/85 shrink-0 disabled:opacity-40"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Save draft</span>
            </button>
          </div>
        </div>

        {/* Inline Poll Builder */}
        {pollOpen && (
          <div className="p-3.5 rounded-2xl bg-[#141820] border border-white/10 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white/90">Post Poll</span>
              <button
                type="button"
                onClick={() => {
                  setPollOpen(false);
                  setPollQuestion('');
                  setPollOptionA('');
                  setPollOptionB('');
                }}
                className="text-[11px] text-white/55 hover:text-white"
              >
                Remove
              </button>
            </div>
            <input
              type="text"
              maxLength={120}
              value={pollQuestion}
              onChange={(e) => setPollQuestion(e.target.value)}
              placeholder="Ask a question..."
              className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white outline-none"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                maxLength={48}
                value={pollOptionA}
                onChange={(e) => setPollOptionA(e.target.value)}
                placeholder="Option A"
                className="px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white outline-none"
              />
              <input
                type="text"
                maxLength={48}
                value={pollOptionB}
                onChange={(e) => setPollOptionB(e.target.value)}
                placeholder="Option B"
                className="px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white outline-none"
              />
            </div>
          </div>
        )}

        {/* Inline Prompt Builder */}
        {promptOpen && (
          <div className="p-3.5 rounded-2xl bg-[#141820] border border-white/10 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white/90">Nanogram Prompt Badge</span>
              <button
                type="button"
                onClick={() => {
                  setPromptOpen(false);
                  setPromptText('');
                }}
                className="text-[11px] text-white/55 hover:text-white"
              >
                Remove
              </button>
            </div>
            <input
              type="text"
              maxLength={80}
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              placeholder="e.g., Sunday morning coffee run"
              className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white outline-none"
            />
          </div>
        )}

        {/* Action List Rows: Add audio, Tag people, Add location */}
        <div className="rounded-2xl bg-[#141820] border border-white/10 divide-y divide-white/10">
          {/* Add audio row */}
          <div className="p-3.5 space-y-2.5">
            <button
              type="button"
              onClick={() => onOpenSongPicker(Boolean(selectedSong))}
              className="w-full flex items-center justify-between gap-3 text-left min-h-[36px]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <Music className="w-5 h-5 text-white/85 shrink-0" />
                <span className="text-sm font-medium">Add audio</span>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-white/60">
                <span className="truncate max-w-[140px]">
                  {selectedSong ? selectedSong.title : 'Choose track'}
                </span>
                <ChevronRight className="w-4 h-4 shrink-0" />
              </div>
            </button>

            {selectedSong ? (
              <div className="p-2.5 rounded-xl bg-[#1a202b] border border-white/10 space-y-2">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onToggleSongPreview(selectedSong)}
                    className="relative w-10 h-10 rounded-lg overflow-hidden shrink-0 bg-black/40 flex items-center justify-center"
                  >
                    {selectedSong.coverUrl ? (
                      <img src={selectedSong.coverUrl} alt={selectedSong.title} className="w-full h-full object-cover" />
                    ) : (
                      <Music className="w-4 h-4" />
                    )}
                    <span className="absolute inset-0 bg-black/45 flex items-center justify-center">
                      {playingAudio ? <Pause className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white ml-0.5" />}
                    </span>
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold truncate">{selectedSong.title}</div>
                    <div className="text-[11px] text-white/60 truncate">
                      {selectedSong.artist} · {fmt(clipStart)}–{fmt(clipStart + clipLen)} ({clipLen}s)
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenSongPicker(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 text-[11px] font-semibold shrink-0"
                  >
                    <Scissors className="w-3 h-3" /> Trim
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectSong(null)}
                    aria-label="Remove track"
                    className="p-1.5 text-white/60 hover:text-white"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {playingAudio && (
                  <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#5b9bff] transition-[width] duration-150"
                      style={{
                        width: `${Math.min(100, Math.max(4, ((audioCurrentTime - clipStart) / Math.max(1, clipLen)) * 100))}%`,
                      }}
                    />
                  </div>
                )}
              </div>
            ) : (
              suggestedTracks.length > 0 && (
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-0.5">
                  {suggestedTracks.map((track) => (
                    <button
                      key={track.id}
                      type="button"
                      onClick={() => {
                        const chosen = { ...track, clipStartSec: 0, clipLengthSec: 15 };
                        onSelectSong(chosen);
                        onToggleSongPreview(chosen);
                      }}
                      className="inline-flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-xl bg-[#1a202b] hover:bg-[#232b3a] border border-white/10 text-left shrink-0 max-w-[200px]"
                    >
                      {track.coverUrl ? (
                        <img src={track.coverUrl} alt={track.title} className="w-7 h-7 rounded-md object-cover shrink-0" />
                      ) : (
                        <Music className="w-4 h-4 text-[#5b9bff]" />
                      )}
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold truncate">{track.title}</div>
                        <div className="text-[10px] text-white/55 truncate">{track.artist}</div>
                      </div>
                    </button>
                  ))}
                </div>
              )
            )}
          </div>

          {/* Tag people row */}
          <button
            type="button"
            onClick={() => setTagModalOpen(true)}
            className="w-full p-3.5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.03] min-h-[52px]"
          >
            <div className="flex items-center gap-3">
              <UserPlus className="w-5 h-5 text-white/85 shrink-0" />
              <span className="text-sm font-medium">Tag people</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-white/60">
              <span>{tags.length > 0 ? `${tags.length} tagged · drag pins` : 'Tap photo to pin'}</span>
              <ChevronRight className="w-4 h-4" />
            </div>
          </button>

          {/* Add location row */}
          <div className="p-3.5 flex items-center gap-3 min-h-[52px]">
            <MapPin className="w-5 h-5 text-white/85 shrink-0" />
            <input
              type="text"
              maxLength={80}
              value={location}
              onChange={(e) => onChangeLocation(e.target.value)}
              placeholder="Add location (optional)"
              className="flex-1 bg-transparent text-sm text-white placeholder:text-white/45 outline-none"
            />
          </div>
        </div>

        {draftNotice && (
          <p className="text-xs px-3 py-2 rounded-xl bg-[#5b9bff]/15 text-[#7db3ff]">{draftNotice}</p>
        )}
        {error && (
          <p className="text-xs px-3 py-2 rounded-xl bg-rose-500/15 text-rose-300">{error}</p>
        )}
      </div>

      {/* Bottom Sticky Share CTA */}
      <div className="p-4 border-t border-white/10 bg-[#0b0d10] shrink-0">
        <div className="max-w-xl mx-auto">
          <button
            type="button"
            disabled={submitting || bakedFiles.length === 0}
            onClick={() => {
              const hasPoll = Boolean(pollQuestion.trim() && pollOptionA.trim() && pollOptionB.trim());
              onPublish({
                bakedFiles,
                fitMode,
                promptText: promptText.trim(),
                poll: hasPoll
                  ? {
                      question: pollQuestion.trim(),
                      optionA: pollOptionA.trim(),
                      optionB: pollOptionB.trim(),
                    }
                  : null,
              });
            }}
            className="w-full py-3.5 rounded-2xl bg-[#5b9bff] hover:bg-[#4b8cf5] text-white text-sm font-semibold shadow-lg disabled:opacity-50 min-h-[48px]"
          >
            {submitting ? 'Sharing...' : 'Share'}
          </button>
        </div>
      </div>

      {/* Interactive Tag People Modal with Smooth Draggable Pins */}
      {tagModalOpen && (
        <div className="fixed inset-0 z-[60] bg-[#0b0d10] flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
            <button
              type="button"
              onClick={() => setTagModalOpen(false)}
              className="text-sm text-white/80 font-medium"
            >
              Close
            </button>
            <div className="text-sm font-bold flex items-center gap-1.5">
              <Tag className="w-4 h-4 text-[#5b9bff]" /> Tag people
            </div>
            <button
              type="button"
              onClick={() => setTagModalOpen(false)}
              className="text-sm text-[#5b9bff] font-semibold inline-flex items-center gap-1"
            >
              <Check className="w-4 h-4" /> Done
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 max-w-lg w-full mx-auto">
            <p className="text-xs text-white/60 text-center">
              Tap anywhere on the photo to drop a pin, then pick someone. Drag any @tag anywhere so it never covers your photo.
            </p>

            <div
              ref={tagStageRef}
              onClick={(e) => {
                if (suppressTagTapRef.current || dragTagRef.current) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const x = Math.min(0.94, Math.max(0.06, (e.clientX - rect.left) / rect.width));
                const y = Math.min(0.92, Math.max(0.08, (e.clientY - rect.top) / rect.height));
                setPendingPin({ x, y });
                setTagSearch('');
              }}
              className="relative w-full aspect-[4/5] max-h-[380px] rounded-2xl overflow-hidden bg-black border border-white/15 cursor-crosshair select-none"
            >
              <img src={previewStageUrl} alt="Tag placement preview" className="w-full h-full object-contain" />

              {tags.map((tag) => {
                const isDragging = draggingTagId === tag.userId;
                return (
                  <div
                    key={tag.userId}
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      try {
                        e.currentTarget.setPointerCapture(e.pointerId);
                      } catch {
                        // ignore
                      }
                      dragTagRef.current = {
                        userId: tag.userId,
                        startX: e.clientX,
                        startY: e.clientY,
                        moved: false,
                      };
                      setDraggingTagId(tag.userId);
                    }}
                    onPointerMove={(e) => {
                      const active = dragTagRef.current;
                      const box = tagStageRef.current;
                      if (!active || active.userId !== tag.userId || !box) return;
                      if (Math.hypot(e.clientX - active.startX, e.clientY - active.startY) > 3) {
                        active.moved = true;
                      }
                      const rect = box.getBoundingClientRect();
                      if (!rect.width || !rect.height) return;
                      const nx = Math.min(0.94, Math.max(0.06, (e.clientX - rect.left) / rect.width));
                      const ny = Math.min(0.92, Math.max(0.08, (e.clientY - rect.top) / rect.height));
                      onChangeTags(
                        tags.map((item) => (item.userId === tag.userId ? { ...item, x: nx, y: ny } : item))
                      );
                    }}
                    onPointerUp={(e) => {
                      if (dragTagRef.current?.moved) {
                        suppressTagTapRef.current = true;
                        window.setTimeout(() => {
                          suppressTagTapRef.current = false;
                        }, 120);
                      }
                      dragTagRef.current = null;
                      setDraggingTagId(null);
                      try {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      } catch {
                        // ignore
                      }
                    }}
                    onPointerCancel={() => {
                      dragTagRef.current = null;
                      setDraggingTagId(null);
                    }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 pl-1.5 pr-1 py-1 rounded-lg bg-black/85 text-white text-xs font-semibold flex items-center gap-1 shadow-lg touch-none z-20 transition-transform ${
                      isDragging ? 'scale-110 ring-2 ring-[#5b9bff] cursor-grabbing' : 'cursor-grab'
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
                        onChangeTags(tags.filter((item) => item.userId !== tag.userId));
                      }}
                      aria-label={`Remove @${tag.username}`}
                      className="w-4 h-4 rounded-full bg-white/15 hover:bg-rose-500 flex items-center justify-center ml-0.5"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                );
              })}

              {pendingPin && (
                <span
                  className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 border-white bg-[#5b9bff] animate-pulse"
                  style={{ left: `${pendingPin.x * 100}%`, top: `${pendingPin.y * 100}%` }}
                />
              )}
            </div>

            <div className="p-3 rounded-2xl bg-[#141820] border border-white/10 space-y-2">
              <div className="text-xs text-white/65">
                {pendingPin ? 'Search who to tag at the pinned spot:' : 'Search member (or tap photo first):'}
              </div>
              <input
                type="search"
                value={tagSearch}
                onChange={(e) => setTagSearch(e.target.value)}
                placeholder="Search @username or name..."
                className="w-full px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs text-white outline-none"
              />
              <MentionDropdown query={tagSearch} onSelect={handleAddTagUser} />
            </div>

            {tags.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {tags.map((tag) => (
                  <span
                    key={tag.userId}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/10 text-xs font-medium"
                  >
                    @{tag.username}
                    <button
                      type="button"
                      onClick={() => onChangeTags(tags.filter((item) => item.userId !== tag.userId))}
                      className="text-white/60 hover:text-white"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
