// Lightweight, zero-dependency 16kHz mono 16-bit PCM WAV recorder.
// Produces universally playable audio/wav files with exact duration metadata
// on every browser, iOS Safari, Android Chrome, and Median/WebView APK.

export interface WavRecorderHandle {
  stop: () => Promise<Blob>;
  cancel: () => void;
}

function writeAscii(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function encodeWavFromChunks(chunks: Float32Array[], inputSampleRate: number, targetSampleRate = 16000): Blob {
  let totalLen = 0;
  for (const chunk of chunks) totalLen += chunk.length;
  const merged = new Float32Array(totalLen);
  let pos = 0;
  for (const chunk of chunks) {
    merged.set(chunk, pos);
    pos += chunk.length;
  }

  // Downsample cleanly to 16kHz mono for small files (~32KB/sec) and crisp speech
  let samples: Float32Array;
  let sampleRate = inputSampleRate;
  if (inputSampleRate > targetSampleRate) {
    const ratio = inputSampleRate / targetSampleRate;
    const outLen = Math.max(1, Math.floor(merged.length / ratio));
    samples = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(merged.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        sum += merged[j];
        count += 1;
      }
      samples[i] = count > 0 ? sum / count : merged[start] || 0;
    }
    sampleRate = targetSampleRate;
  } else {
    samples = merged;
  }

  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(view, 36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export function startWavRecorder(stream: MediaStream): WavRecorderHandle | null {
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;
  if (!AudioCtx) return null;

  const ctx = new AudioCtx();
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const gain = ctx.createGain();
  gain.gain.value = 0; // silent monitor so user hears no feedback echo

  const chunks: Float32Array[] = [];
  let finished = false;

  processor.onaudioprocess = (event) => {
    if (finished) return;
    const channel = event.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(channel));
  };

  source.connect(processor);
  processor.connect(gain);
  gain.connect(ctx.destination);

  const cleanup = () => {
    if (finished) return;
    finished = true;
    try {
      processor.disconnect();
      source.disconnect();
      gain.disconnect();
    } catch {
      // ignore disconnect errors
    }
    void ctx.close().catch(() => {});
  };

  return {
    stop: async () => {
      const rate = ctx.sampleRate || 44100;
      cleanup();
      return encodeWavFromChunks(chunks, rate, 16000);
    },
    cancel: () => {
      chunks.length = 0;
      cleanup();
    },
  };
}
