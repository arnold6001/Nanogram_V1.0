const CHAT_SOUNDS_STORAGE_KEY = 'nanogram.chatSounds';

let sharedAudioCtx: AudioContext | null = null;
let lastKeystrokeAt = 0;
let lastPeerTypingPulseAt = 0;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function isChatSoundsEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(CHAT_SOUNDS_STORAGE_KEY);
    return raw !== '0' && raw !== 'false';
  } catch {
    return true;
  }
}

export function setChatSoundsEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(CHAT_SOUNDS_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

/**
 * Crisp, subtle Nanogram bubble-tap keystroke sound synthesized via Web Audio API.
 */
export function playTypingClick(kind: 'char' | 'space' | 'backspace' = 'char'): void {
  if (!isChatSoundsEnabled()) return;
  const nowMs = Date.now();
  if (nowMs - lastKeystrokeAt < 38) return;
  lastKeystrokeAt = nowMs;

  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    const jitter = 0.94 + Math.random() * 0.12;
    const baseStart = kind === 'space' ? 430 : kind === 'backspace' ? 510 : 720 * jitter;
    const baseEnd = kind === 'space' ? 210 : kind === 'backspace' ? 250 : 340 * jitter;

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(baseStart, t);
    osc.frequency.exponentialRampToValueAtTime(baseEnd, t + 0.024);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(kind === 'backspace' ? 1400 : 2100, t);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(kind === 'space' ? 0.036 : 0.028, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.028);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(t);
    osc.stop(t + 0.032);
  } catch {
    // ignore Web Audio restriction
  }
}

/**
 * Soft Nanogram pulse when the other person starts typing in the open thread.
 */
export function playPeerTypingPulse(): void {
  if (!isChatSoundsEnabled()) return;
  const nowMs = Date.now();
  if (nowMs - lastPeerTypingPulseAt < 2600) return;
  lastPeerTypingPulseAt = nowMs;

  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const t = ctx.currentTime;
    [520, 660].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = t + idx * 0.065;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.022, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.075);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.085);
    });
  } catch {
    // ignore audio restriction
  }
}

/**
 * Tactile Nanogram pop when sending a message.
 */
export function playSendPop(): void {
  if (!isChatSoundsEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(360, t);
    osc.frequency.exponentialRampToValueAtTime(680, t + 0.065);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.042, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(t);
    osc.stop(t + 0.095);
  } catch {
    // ignore audio restriction
  }
}

/**
 * Crisp two-note Nanogram chime when a new incoming message arrives while viewing a thread.
 */
export function playIncomingMessagePop(): void {
  if (!isChatSoundsEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const t = ctx.currentTime;
    [587.33, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = t + idx * 0.055;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.036, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.13);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.14);
    });
  } catch {
    // ignore audio restriction
  }
}
