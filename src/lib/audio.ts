const ITUNES_AUDIO_HOSTS = [
  'audio-ssl.itunes.apple.com',
  'audio.itunes.apple.com',
  'itunes.apple.com',
];

/**
 * Normalizes audio URLs for reliable HTMLAudioElement playback across Chrome,
 * Safari, Firefox, and Android WebViews. Apple iTunes preview streams are served
 * as `audio/x-m4p` cross-origin, which many browsers refuse to play or seek under
 * `nosniff`; routing them through our same-origin Range proxy serves them as
 * standard `audio/mp4`.
 */
export function toPlayableAudioUrl(rawUrl: string | undefined | null): string {
  const url = (rawUrl || '').trim();
  if (!url) return '';
  if (
    url.startsWith('/uploads/') ||
    url.startsWith('/api/media/mega/') ||
    url.startsWith('/api/music/stream')
  ) {
    return url;
  }
  try {
    const parsed = new URL(url, window.location.origin);
    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol === 'https:' &&
      ITUNES_AUDIO_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))
    ) {
      return `/api/music/stream?url=${encodeURIComponent(parsed.toString())}`;
    }
    return url;
  } catch {
    return url;
  }
}
