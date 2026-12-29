export type RetroFilterId =
  | 'original'
  | 'disposable90s'
  | 'y2k_glow'
  | 'vhs_grain'
  | 'bw_noir'
  | 'warm'
  | 'cool'
  | 'vintage'
  | 'vivid'
  | 'golden';

export interface FilterPreset {
  id: RetroFilterId;
  name: string;
  shortName: string;
  css: string;
  isRetro?: boolean;
  grain?: number;
  scanlines?: boolean;
  glowTint?: string;
  vignette?: number;
}

export const RETRO_FILTER_PRESETS: FilterPreset[] = [
  { id: 'original', name: 'Original', shortName: 'Original', css: 'none' },
  {
    id: 'disposable90s',
    name: '90s Disposable',
    shortName: '90s Cam',
    css: 'contrast(1.14) saturate(1.18) sepia(0.24) brightness(1.03)',
    isRetro: true,
    grain: 0.14,
    glowTint: 'rgba(255, 166, 77, 0.12)',
    vignette: 0.28,
  },
  {
    id: 'y2k_glow',
    name: 'Y2K Glow',
    shortName: 'Y2K Glow',
    css: 'brightness(1.12) contrast(1.06) saturate(1.38) hue-rotate(-8deg)',
    isRetro: true,
    glowTint: 'rgba(236, 72, 153, 0.14)',
    vignette: 0.12,
  },
  {
    id: 'vhs_grain',
    name: 'VHS Grain',
    shortName: 'VHS',
    css: 'contrast(1.22) saturate(0.88) sepia(0.18) brightness(0.96)',
    isRetro: true,
    grain: 0.24,
    scanlines: true,
    vignette: 0.34,
  },
  {
    id: 'bw_noir',
    name: 'B&W Noir',
    shortName: 'B&W Noir',
    css: 'grayscale(1) contrast(1.42) brightness(0.94)',
    isRetro: true,
    grain: 0.16,
    vignette: 0.36,
  },
  { id: 'warm', name: 'Warm Film', shortName: 'Warm', css: 'sepia(0.22) saturate(1.22) brightness(1.04)' },
  { id: 'cool', name: 'Cool Mist', shortName: 'Cool', css: 'saturate(0.92) hue-rotate(12deg) brightness(1.02)' },
  { id: 'vintage', name: 'Vintage', shortName: 'Vintage', css: 'sepia(0.45) contrast(1.1) brightness(0.96) saturate(0.82)' },
  { id: 'vivid', name: 'Vivid Pop', shortName: 'Vivid', css: 'saturate(1.45) contrast(1.12)' },
  { id: 'golden', name: 'Golden Hour', shortName: 'Golden', css: 'sepia(0.28) saturate(1.35) contrast(1.05) brightness(1.06)' },
];

export function getRetroDateStampText(ts = Date.now()): string {
  const d = new Date(ts);
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `'${yy} ${mm} ${dd}`;
}

export function findFilterPreset(idOrCss?: string): FilterPreset {
  return (
    RETRO_FILTER_PRESETS.find((p) => p.id === idOrCss || p.css === idOrCss || p.name === idOrCss) ||
    RETRO_FILTER_PRESETS[0]
  );
}

/**
 * Bakes selected CSS/Retro filter, optional film grain / VHS scanlines, and optional retro orange date stamp
 * into a crisp JPEG File ready for upload.
 */
export async function renderFilteredImageFile(
  sourceUrl: string,
  presetId: RetroFilterId,
  options: {
    extraFilterCss?: string;
    dateStamp?: boolean;
    fileNamePrefix?: string;
    maxWidth?: number;
  } = {}
): Promise<File> {
  const preset = findFilterPreset(presetId);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Failed to load image for filter processing.'));
    img.src = sourceUrl;
  });

  const maxW = options.maxWidth ?? 1440;
  const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context unavailable.');

  const combinedFilter = [
    preset.css !== 'none' ? preset.css : '',
    options.extraFilterCss && options.extraFilterCss !== 'none' ? options.extraFilterCss : '',
  ]
    .filter(Boolean)
    .join(' ');

  ctx.filter = combinedFilter || 'none';
  ctx.drawImage(img, 0, 0, width, height);
  ctx.filter = 'none';

  // Soft warm/Y2K glow tint
  if (preset.glowTint) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = preset.glowTint;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // VHS horizontal scanlines
  if (preset.scanlines) {
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
    for (let y = 0; y < height; y += 4) {
      ctx.fillRect(0, y, width, 1.5);
    }
    ctx.restore();
  }

  // Subtle organic film grain
  if (preset.grain && preset.grain > 0) {
    const grainCanvas = document.createElement('canvas');
    grainCanvas.width = 160;
    grainCanvas.height = 160;
    const gCtx = grainCanvas.getContext('2d');
    if (gCtx) {
      const imgData = gCtx.createImageData(160, 160);
      const data = imgData.data;
      const alpha = Math.round(preset.grain * 255);
      for (let i = 0; i < data.length; i += 4) {
        const v = Math.floor(Math.random() * 255);
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
        data[i + 3] = alpha;
      }
      gCtx.putImageData(imgData, 0, 0);
      const pattern = ctx.createPattern(grainCanvas, 'repeat');
      if (pattern) {
        ctx.save();
        ctx.globalCompositeOperation = 'overlay';
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
    }
  }

  // Subtle edge vignette
  if (preset.vignette && preset.vignette > 0) {
    const grad = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.3,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.72
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${preset.vignette})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  // Classic quartz retro orange date stamp
  if (options.dateStamp) {
    const stamp = getRetroDateStampText();
    const fontSize = Math.max(18, Math.round(width * 0.038));
    ctx.save();
    ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.shadowColor = 'rgba(255, 94, 0, 0.85)';
    ctx.shadowBlur = Math.max(6, Math.round(fontSize * 0.35));
    ctx.fillStyle = '#ff8c24';
    ctx.fillText(stamp, width - Math.round(width * 0.045), height - Math.round(height * 0.045));
    ctx.restore();
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!blob) throw new Error('Could not export filtered photo.');
  return new File([blob], `${options.fileNamePrefix || 'nanogram-filtered'}-${Date.now()}.jpg`, {
    type: 'image/jpeg',
  });
}
