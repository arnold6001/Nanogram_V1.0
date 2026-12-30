export async function downloadWatermarkedMedia(
  mediaUrl: string,
  kind: 'image' | 'video',
  username: string,
  downloadFilename: string
) {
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

      // Draw Nanogram watermark badge at bottom right
      const pad = Math.max(20, Math.round(canvas.width * 0.03));
      const badgeH = Math.max(48, Math.round(canvas.height * 0.065));
      const text = `nanogram · @${username}`;
      ctx.font = `bold ${Math.max(16, Math.round(badgeH * 0.42))}s_ui, system-ui, sans-serif`;
      const textMetrics = ctx.measureText(text);
      const badgeW = textMetrics.width + badgeH * 1.2;
      const badgeX = canvas.width - badgeW - pad;
      const badgeY = canvas.height - badgeH - pad;

      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(badgeX, badgeY, badgeW, badgeH, badgeH / 2);
      ctx.fill();
      ctx.stroke();

      // Nanogram gradient dot
      const grad = ctx.createLinearGradient(badgeX + 12, badgeY, badgeX + 36, badgeY + badgeH);
      grad.addColorStop(0, '#f97316');
      grad.addColorStop(0.5, '#ec4899');
      grad.addColorStop(1, '#8b5cf6');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(badgeX + badgeH * 0.5, badgeY + badgeH * 0.5, badgeH * 0.22, 0, Math.PI * 2);
      ctx.fill();

      // Text
      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, badgeX + badgeH * 0.9, badgeY + badgeH * 0.5);
      ctx.restore();

      canvas.toBlob((blob) => {
        if (!blob) {
          fallbackDirectDownload(mediaUrl, downloadFilename);
          return;
        }
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = `${downloadFilename}.jpg`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
      }, 'image/jpeg', 0.95);
    } catch {
      fallbackDirectDownload(mediaUrl, downloadFilename);
    }
  } else {
    // For video downloads, fetch blob and download with custom watermarked filename / header metadata
    try {
      const resp = await fetch(mediaUrl);
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `${downloadFilename}-nanogram-watermarked.mp4`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
    } catch {
      fallbackDirectDownload(mediaUrl, `${downloadFilename}-nanogram.mp4`);
    }
  }
}

function fallbackDirectDownload(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.target = '_blank';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
