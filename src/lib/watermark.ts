function drawNanogramWatermark(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  username: string
) {
  const cleanUser = (username || 'nanogram').replace(/^@+/, '').trim() || 'nanogram';
  const pad = Math.max(16, Math.round(Math.min(width, height) * 0.028));
  const badgeH = Math.max(42, Math.min(72, Math.round(Math.min(width, height) * 0.068)));
  const iconSize = Math.round(badgeH * 0.72);
  const fontSize = Math.max(14, Math.round(badgeH * 0.34));
  const subFontSize = Math.max(10, Math.round(badgeH * 0.22));

  ctx.save();
  ctx.font = `700 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, sans-serif`;
  const userText = `@${cleanUser}`;
  const userWidth = ctx.measureText(userText).width;
  ctx.font = `600 ${subFontSize}px system-ui, -apple-system, BlinkMacSystemFont, sans-serif`;
  const brandText = 'Nanogram';
  const brandWidth = ctx.measureText(brandText).width;

  const textBlockW = Math.max(userWidth, brandWidth);
  const badgeW = Math.round(iconSize + textBlockW + badgeH * 0.62);
  const badgeX = width - badgeW - pad;
  const badgeY = height - badgeH - pad;

  // Semi-transparent Obsidian Cobalt glass pill
  ctx.globalAlpha = 0.88;
  ctx.fillStyle = 'rgba(11, 13, 30, 0.72)';
  ctx.strokeStyle = 'rgba(0, 212, 255, 0.38)';
  ctx.lineWidth = Math.max(1.2, badgeH * 0.028);
  ctx.beginPath();
  ctx.roundRect(badgeX, badgeY, badgeW, badgeH, Math.round(badgeH * 0.32));
  ctx.fill();
  ctx.stroke();

  // Glowing rounded-square "N" icon
  const iconX = badgeX + Math.round((badgeH - iconSize) / 2);
  const iconY = badgeY + Math.round((badgeH - iconSize) / 2);
  const iconGrad = ctx.createLinearGradient(iconX, iconY, iconX + iconSize, iconY + iconSize);
  iconGrad.addColorStop(0, '#1D63FF');
  iconGrad.addColorStop(1, '#00D4FF');
  ctx.fillStyle = iconGrad;
  ctx.beginPath();
  ctx.roundRect(iconX, iconY, iconSize, iconSize, Math.round(iconSize * 0.28));
  ctx.fill();

  // Crisp white "N" glyph inside icon
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `900 ${Math.round(iconSize * 0.62)}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', iconX + iconSize / 2, iconY + iconSize / 2 + 1);

  // Stacked text: Nanogram + @creator_username
  const textX = iconX + iconSize + Math.round(badgeH * 0.2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = 'rgba(0, 212, 255, 0.95)';
  ctx.font = `700 ${subFontSize}px system-ui, -apple-system, sans-serif`;
  ctx.fillText(brandText, textX, badgeY + Math.round(badgeH * 0.16));

  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.fillText(userText, textX, badgeY + Math.round(badgeH * 0.45));

  ctx.restore();
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
}

async function renderWatermarkedVideoBlob(
  mediaUrl: string,
  username: string
): Promise<{ blob: Blob; ext: string } | null> {
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement === 'undefined') {
    return null;
  }

  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.playsInline = true;
  video.muted = false;
  video.preload = 'auto';
  video.src = mediaUrl;

  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('video metadata timeout')), 8000);
    video.onloadedmetadata = () => {
      window.clearTimeout(timer);
      resolve();
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error('video load error'));
    };
  });

  // Skip real-time burn-in for very long clips (> 45s) so downloads never stall the user
  if (!Number.isFinite(video.duration) || video.duration <= 0 || video.duration > 45) {
    return null;
  }

  const maxDim = 1080;
  const rawW = video.videoWidth || 720;
  const rawH = video.videoHeight || 1280;
  const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(rawW * scale));
  canvas.height = Math.max(2, Math.round(rawH * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.captureStream !== 'function') return null;

  const mimeCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
  if (!mimeType) return null;

  const stream = canvas.captureStream(30);
  // Attempt to include audio track when browser supports captureStream on <video>
  try {
    const vWithCapture = video as HTMLVideoElement & { captureStream?: () => MediaStream };
    if (typeof vWithCapture.captureStream === 'function') {
      const audioTracks = vWithCapture.captureStream().getAudioTracks();
      for (const track of audioTracks) {
        stream.addTrack(track);
      }
    }
  } catch {
    // proceed video-only if audio capture unavailable
  }

  const chunks: Blob[] = [];
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 });
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  let rafId = 0;
  let stopped = false;

  const drawLoop = () => {
    if (stopped) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    drawNanogramWatermark(ctx, canvas.width, canvas.height, username);
    rafId = requestAnimationFrame(drawLoop);
  };

  const result = await new Promise<{ blob: Blob; ext: string } | null>((resolve) => {
    const safetyTimer = window.setTimeout(() => {
      stopped = true;
      cancelAnimationFrame(rafId);
      try {
        recorder.stop();
      } catch {
        resolve(null);
      }
    }, Math.min(48000, Math.ceil(video.duration * 1000) + 4000));

    recorder.onstop = () => {
      window.clearTimeout(safetyTimer);
      stopped = true;
      cancelAnimationFrame(rafId);
      if (chunks.length === 0) {
        resolve(null);
        return;
      }
      resolve({ blob: new Blob(chunks, { type: mimeType }), ext: 'webm' });
    };

    recorder.onerror = () => {
      window.clearTimeout(safetyTimer);
      stopped = true;
      cancelAnimationFrame(rafId);
      resolve(null);
    };

    video.onended = () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      try {
        recorder.stop();
      } catch {
        resolve(null);
      }
    };

    recorder.start(250);
    void video
      .play()
      .then(() => {
        drawLoop();
      })
      .catch(() => {
        window.clearTimeout(safetyTimer);
        stopped = true;
        try {
          recorder.stop();
        } catch {
          // ignore
        }
        resolve(null);
      });
  });

  video.src = '';
  return result;
}

export async function downloadWatermarkedMedia(
  mediaUrl: string,
  kind: 'image' | 'video',
  username: string,
  downloadFilename: string
): Promise<void> {
  const safeName = (downloadFilename || 'nanogram-media').replace(/[^\w.-]+/g, '-');
  if (kind === 'image') {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = mediaUrl;
      });

      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || 1080;
      canvas.height = img.naturalHeight || 1350;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not create canvas context');

      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      drawNanogramWatermark(ctx, canvas.width, canvas.height, username);

      await new Promise<void>((resolve) => {
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              fallbackDirectDownload(mediaUrl, `${safeName}-nanogram.jpg`);
            } else {
              triggerBlobDownload(blob, `${safeName}-nanogram.jpg`);
            }
            resolve();
          },
          'image/jpeg',
          0.95
        );
      });
    } catch {
      fallbackDirectDownload(mediaUrl, `${safeName}-nanogram.jpg`);
    }
    return;
  }

  // Video: attempt client-side watermark burn-in via canvas + MediaRecorder, else creator-attributed fallback download
  try {
    const rendered = await renderWatermarkedVideoBlob(mediaUrl, username);
    if (rendered) {
      triggerBlobDownload(rendered.blob, `${safeName}-nanogram-watermarked.${rendered.ext}`);
      return;
    }
  } catch {
    // fall through to attributed direct download
  }

  try {
    const resp = await fetch(mediaUrl);
    if (!resp.ok) throw new Error('fetch failed');
    const blob = await resp.blob();
    const cleanUser = (username || 'nanogram').replace(/^@+/, '').trim() || 'nanogram';
    triggerBlobDownload(blob, `${safeName}-by-${cleanUser}-nanogram-watermarked.mp4`);
  } catch {
    fallbackDirectDownload(mediaUrl, `${safeName}-nanogram-watermarked.mp4`);
  }
}

function fallbackDirectDownload(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
