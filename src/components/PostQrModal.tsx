import { useMemo, useState } from 'react';
import { Check, Copy, Download, QrCode, X } from 'lucide-react';
import { buildPublicUrl } from '../lib/appUrl';
import type { PostItem } from '../types';

// Minimal, zero-dependency ISO/IEC 18004 Byte-mode QR Matrix generator (Versions 1-6, Error Correction Level L)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsEncode(data: number[], ecLen: number): number[] {
  let gen = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(gen.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= gfMul(gen[j], factor);
    }
    gen = next;
  }
  const msg = [...data, ...new Array(ecLen).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const coef = msg[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        msg[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return msg.slice(data.length);
}

const VERSION_SPECS_L: Array<{
  ver: number;
  size: number;
  blocks: Array<{ dataCount: number; ecCount: number }>;
  align: number[];
}> = [
  { ver: 1, size: 21, blocks: [{ dataCount: 19, ecCount: 7 }], align: [] },
  { ver: 2, size: 25, blocks: [{ dataCount: 34, ecCount: 10 }], align: [6, 18] },
  { ver: 3, size: 29, blocks: [{ dataCount: 55, ecCount: 15 }], align: [6, 22] },
  { ver: 4, size: 33, blocks: [{ dataCount: 80, ecCount: 20 }], align: [6, 26] },
  { ver: 5, size: 37, blocks: [{ dataCount: 108, ecCount: 26 }], align: [6, 30] },
  {
    ver: 6,
    size: 41,
    blocks: [
      { dataCount: 68, ecCount: 18 },
      { dataCount: 68, ecCount: 18 },
    ],
    align: [6, 34],
  },
];

function computeFormatBits(mask: number): number {
  const data = (0b01 << 3) | mask; // EC Level L = 01
  let d = data << 10;
  const poly = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((d >> i) & 1) d ^= poly << (i - 10);
  }
  return ((data << 10) | d) ^ 0b101010000010010;
}

export function generateQrMatrix(text: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(text));
  const spec =
    VERSION_SPECS_L.find((s) => {
      const cap = s.blocks.reduce((sum, b) => sum + b.dataCount, 0);
      return bytes.length + 2 <= cap;
    }) || VERSION_SPECS_L[VERSION_SPECS_L.length - 1];

  const totalData = spec.blocks.reduce((sum, b) => sum + b.dataCount, 0);
  const clampedBytes = bytes.slice(0, Math.max(1, totalData - 2));

  // Build bit stream (Byte mode 0100 + 8-bit length + bytes + terminator)
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(clampedBytes.length, 8);
  clampedBytes.forEach((b) => pushBits(b, 8));
  pushBits(0, Math.min(4, totalData * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    codewords.push(byte);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (codewords.length < totalData) {
    codewords.push(padBytes[padIdx % 2]);
    padIdx++;
  }

  // Split blocks & compute Reed-Solomon EC
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (const blk of spec.blocks) {
    const slice = codewords.slice(offset, offset + blk.dataCount);
    offset += blk.dataCount;
    dataBlocks.push(slice);
    ecBlocks.push(rsEncode(slice, blk.ecCount));
  }

  const interleaved: number[] = [];
  const maxData = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxData; i++) {
    for (const blk of dataBlocks) if (i < blk.length) interleaved.push(blk[i]);
  }
  const maxEc = Math.max(...ecBlocks.map((b) => b.length));
  for (let i = 0; i < maxEc; i++) {
    for (const blk of ecBlocks) if (i < blk.length) interleaved.push(blk[i]);
  }

  const finalBits: number[] = [];
  interleaved.forEach((cw) => {
    for (let i = 7; i >= 0; i--) finalBits.push((cw >> i) & 1);
  });

  const n = spec.size;
  const grid: Array<Array<boolean | null>> = Array.from({ length: n }, () =>
    Array<boolean | null>(n).fill(null)
  );
  const reserved: boolean[][] = Array.from({ length: n }, () => Array<boolean>(n).fill(false));

  const setFixed = (r: number, c: number, val: boolean) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    grid[r][c] = val;
    reserved[r][c] = true;
  };

  const placeFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const rr = top + dr;
        const cc = left + dc;
        if (rr < 0 || cc < 0 || rr >= n || cc >= n) continue;
        const isBorder = dr === -1 || dr === 7 || dc === -1 || dc === 7;
        const isRing = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const isCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFixed(rr, cc, !isBorder && (isRing || isCenter));
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setFixed(6, i, i % 2 === 0);
    setFixed(i, 6, i % 2 === 0);
  }

  // Alignment patterns (Version >= 2)
  if (spec.align.length >= 2) {
    for (const r of spec.align) {
      for (const c of spec.align) {
        if ((r === 6 && c === 6) || (r === 6 && c === n - 7) || (r === n - 7 && c === 6)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const on = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setFixed(r + dr, c + dc, on);
          }
        }
      }
    }
  }

  // Dark module & format placeholders
  setFixed(n - 8, 8, true);
  for (let i = 0; i <= 8; i++) {
    if (!reserved[8][i]) reserved[8][i] = true;
    if (!reserved[i][8]) reserved[i][8] = true;
  }
  for (let i = n - 8; i < n; i++) {
    if (!reserved[8][i]) reserved[8][i] = true;
    if (!reserved[i][8]) reserved[i][8] = true;
  }

  // Zigzag placement
  let bitIdx = 0;
  let up = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < n; step++) {
      const row = up ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const cc = col - dx;
        if (!reserved[row][cc]) {
          const bit = bitIdx < finalBits.length ? finalBits[bitIdx++] === 1 : false;
          // Mask 0: (row + col) % 2 === 0
          const masked = (row + cc) % 2 === 0 ? !bit : bit;
          grid[row][cc] = masked;
        }
      }
    }
    up = !up;
  }

  // Write format info bits (EC=L, Mask=0)
  const fmt = computeFormatBits(0);
  const fbit = (i: number) => ((fmt >> i) & 1) === 1;
  const coordsA: Array<[number, number]> = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  const coordsB: Array<[number, number]> = [
    [n - 1, 8], [n - 2, 8], [n - 3, 8], [n - 4, 8], [n - 5, 8], [n - 6, 8], [n - 7, 8],
    [8, n - 8], [8, n - 7], [8, n - 6], [8, n - 5], [8, n - 4], [8, n - 3], [8, n - 2], [8, n - 1],
  ];
  for (let i = 0; i < 15; i++) {
    const val = fbit(14 - i);
    grid[coordsA[i][0]][coordsA[i][1]] = val;
    grid[coordsB[i][0]][coordsB[i][1]] = val;
  }

  return grid.map((row) => row.map((cell) => Boolean(cell)));
}

interface PostQrModalProps {
  post: PostItem;
  onClose: () => void;
}

export function PostQrModal({ post, onClose }: PostQrModalProps) {
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const shareUrl = buildPublicUrl(`/post/${post.id}`);
  const matrix = useMemo(() => generateQrMatrix(shareUrl), [shareUrl]);

  const handleCopy = () => {
    void navigator.clipboard
      ?.writeText(shareUrl)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {});
  };

  const handleDownloadPng = () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const size = 640;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = 760;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Dark obsidian Nanogram card background
      ctx.fillStyle = '#0b0d10';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Card surface
      ctx.fillStyle = '#141922';
      ctx.beginPath();
      ctx.roundRect(40, 40, size - 80, canvas.height - 80, 36);
      ctx.fill();

      // White QR container
      const qrBox = 400;
      const qrLeft = (size - qrBox) / 2;
      const qrTop = 140;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(qrLeft - 24, qrTop - 24, qrBox + 48, qrBox + 48, 28);
      ctx.fill();

      const modSize = qrBox / matrix.length;
      ctx.fillStyle = '#0b0d10';
      matrix.forEach((row, r) => {
        row.forEach((cell, c) => {
          if (cell) {
            ctx.fillRect(
              qrLeft + c * modSize,
              qrTop + r * modSize,
              Math.ceil(modSize),
              Math.ceil(modSize)
            );
          }
        });
      });

      ctx.fillStyle = '#5b9bff';
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('NANOGRAM', size / 2, 92);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 28px system-ui, sans-serif';
      ctx.fillText(`@${post.author.username}`, size / 2, 628);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '18px system-ui, sans-serif';
      ctx.fillText(`Scan to open post #${post.id}`, size / 2, 666);

      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `nanogram-${post.author.username}-post-${post.id}.png`;
      a.click();
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-[#12161d] text-white border border-white/10 rounded-3xl p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-[#5b9bff]" />
            <h2 className="font-display text-base font-bold">Nanogram QR Code</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR card"
            className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-2xl bg-[#1a202b] border border-white/10 p-5 flex flex-col items-center gap-3.5">
          <div className="p-3.5 rounded-2xl bg-white shadow-xl">
            <svg
              viewBox={`0 0 ${matrix.length} ${matrix.length}`}
              className="w-48 h-48 block"
              shapeRendering="crispEdges"
              role="img"
              aria-label={`QR code for post by @${post.author.username}`}
            >
              <rect width={matrix.length} height={matrix.length} fill="#ffffff" />
              {matrix.map((row, r) =>
                row.map((cell, c) =>
                  cell ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#0b0d10" /> : null
                )
              )}
            </svg>
          </div>
          <div className="text-center space-y-0.5">
            <div className="text-sm font-bold">@{post.author.username}</div>
            <div className="text-[11px] text-white/55 truncate max-w-[240px]">
              {post.caption || `Nanogram post #${post.id}`}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center justify-center gap-1.5 py-3 rounded-2xl bg-white/10 hover:bg-white/15 text-xs font-semibold min-h-[44px]"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? 'Link copied' : 'Copy link'}</span>
          </button>
          <button
            type="button"
            disabled={downloading}
            onClick={handleDownloadPng}
            className="inline-flex items-center justify-center gap-1.5 py-3 rounded-2xl bg-[#5b9bff] hover:bg-[#4b8cf5] text-white text-xs font-semibold min-h-[44px]"
          >
            <Download className="w-4 h-4" />
            <span>Save QR image</span>
          </button>
        </div>
      </div>
    </div>
  );
}
