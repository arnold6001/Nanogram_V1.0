import { useCallback, useEffect, useState } from 'react';

const SOUND_EVENT = 'ng:media-sound-changed';
let globalSoundEnabled = false;

export function getGlobalSoundEnabled(): boolean {
  return globalSoundEnabled;
}

export function setGlobalSoundEnabled(enabled: boolean): void {
  if (globalSoundEnabled === enabled) return;
  globalSoundEnabled = enabled;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SOUND_EVENT, { detail: enabled }));
  }
}

export function useGlobalSound(): [boolean, (enabled: boolean) => void] {
  const [enabled, setEnabled] = useState<boolean>(() => globalSoundEnabled);

  useEffect(() => {
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<boolean>).detail;
      setEnabled(typeof detail === 'boolean' ? detail : globalSoundEnabled);
    };
    window.addEventListener(SOUND_EVENT, onChange);
    return () => window.removeEventListener(SOUND_EVENT, onChange);
  }, []);

  const update = useCallback((next: boolean) => {
    setGlobalSoundEnabled(next);
  }, []);

  return [enabled, update];
}
