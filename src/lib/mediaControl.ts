// Central media registry so detached new Audio() players AND DOM <audio>/<video>
// elements stop immediately whenever the user hits Home / switches apps / minimizes.

const activeAudios = new Set<HTMLAudioElement>();
const stopCallbacks = new Set<() => void>();

export function registerManagedAudio(audio: HTMLAudioElement): () => void {
  activeAudios.add(audio);
  return () => {
    activeAudios.delete(audio);
  };
}

export function registerMediaStopCallback(cb: () => void): () => void {
  stopCallbacks.add(cb);
  return () => {
    stopCallbacks.delete(cb);
  };
}

export function stopAllAppMedia(): void {
  // Pause every managed JS Audio() object (Notes, Chronicles, Profile music, Create studio)
  for (const audio of activeAudios) {
    try {
      if (!audio.paused) {
        audio.pause();
      }
    } catch {
      // ignore
    }
  }

  // Pause every <audio> and <video> element in the DOM (feed videos, insights, comments)
  if (typeof document !== 'undefined') {
    document.querySelectorAll('audio, video').forEach((node) => {
      const el = node as HTMLMediaElement;
      try {
        if (!el.paused) {
          el.pause();
        }
      } catch {
        // ignore
      }
    });
  }

  // Run custom stop hooks (clears UI playing states & timers)
  for (const cb of stopCallbacks) {
    try {
      cb();
    } catch {
      // ignore
    }
  }

  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      navigator.mediaSession.playbackState = 'paused';
    } catch {
      // ignore
    }
  }
}

export function installBackgroundMediaStopper(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  const onVisibility = () => {
    if (document.hidden || document.visibilityState === 'hidden') {
      stopAllAppMedia();
    }
  };
  const onLeave = () => {
    stopAllAppMedia();
  };

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onLeave);
  window.addEventListener('freeze', onLeave);
  window.addEventListener('beforeunload', onLeave);

  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onLeave);
    window.removeEventListener('freeze', onLeave);
    window.removeEventListener('beforeunload', onLeave);
  };
}
