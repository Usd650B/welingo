/**
 * Real-time PCM16 audio resampling, 200ms frame chunking, RMS VAD,
 * and LiveKit AudioFrame buffer conversion utilities.
 *
 * OpenAI Realtime Translation (`/v1/realtime/translations`) and
 * OpenAI Realtime 2.1 (`/v1/realtime`) both expect 24 kHz, mono,
 * 16-bit signed little-endian PCM (`audio/pcm; rate=24000`).
 */

export const OPENAI_SAMPLE_RATE = 24000;
export const TRANSLATE_FRAME_MS = 200;
export const TRANSLATE_FRAME_SAMPLES =
  (OPENAI_SAMPLE_RATE * TRANSLATE_FRAME_MS) / 1000; // 4800 samples
export const TRANSLATE_FRAME_BYTES = TRANSLATE_FRAME_SAMPLES * 2; // 9600 bytes

/** Downmixes interleaved multi-channel PCM16 to mono Int16Array. */
export function downmixToMono(
  samples: Int16Array,
  numChannels: number
): Int16Array {
  if (numChannels <= 1) return samples;
  const frameCount = Math.floor(samples.length / numChannels);
  const mono = new Int16Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    const base = i * numChannels;
    for (let ch = 0; ch < numChannels; ch++) {
      sum += samples[base + ch]!;
    }
    mono[i] = Math.max(-32768, Math.min(32767, Math.round(sum / numChannels)));
  }
  return mono;
}

/**
 * Linear-interpolation resampler converting mono PCM16 from `inputRate`
 * (e.g. 48000 Hz or 16000 Hz from WebRTC/LiveKit) to `targetRate` (24000 Hz).
 */
export function resamplePcm16Mono(
  input: Int16Array,
  inputRate: number,
  targetRate = OPENAI_SAMPLE_RATE
): Int16Array {
  if (input.length === 0 || inputRate === targetRate) {
    return input;
  }
  const ratio = inputRate / targetRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = input[Math.min(idx, input.length - 1)]!;
    const s1 = input[Math.min(idx + 1, input.length - 1)]!;
    const interpolated = s0 + (s1 - s0) * frac;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(interpolated)));
  }
  return out;
}

/** Computes normalized RMS energy [0..1] for mono PCM16 samples. */
export function pcm16Rms(samples: Int16Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const norm = samples[i]! / 32768;
    sumSq += norm * norm;
  }
  return Math.sqrt(sumSq / samples.length);
}

/** Converts Int16Array to a little-endian Buffer suitable for base64 encoding. */
export function int16ToPcmBuffer(samples: Int16Array): Buffer {
  const buf = Buffer.allocUnsafe(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    buf.writeInt16LE(samples[i]!, i * 2);
  }
  return buf;
}

/** Converts a base64 PCM16 little-endian audio delta into an Int16Array. */
export function base64PcmToInt16(base64Audio: string): Int16Array {
  const buf = Buffer.from(base64Audio, "base64");
  const sampleCount = Math.floor(buf.length / 2);
  const out = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = buf.readInt16LE(i * 2);
  }
  return out;
}

/**
 * Accumulates arbitrary incoming 24 kHz PCM16 slices and emits exact fixed-size
 * frames (default 200ms = 9600 bytes) required for optimal `gpt-realtime-translate`
 * streaming behavior.
 */
export class PcmFrameChunker {
  private readonly frameBytes: number;
  private buffer: Buffer = Buffer.alloc(0);

  constructor(frameBytes = TRANSLATE_FRAME_BYTES) {
    this.frameBytes = frameBytes;
  }

  push(chunk: Buffer): Buffer[] {
    if (chunk.length === 0) return [];
    this.buffer =
      this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    const frames: Buffer[] = [];
    while (this.buffer.length >= this.frameBytes) {
      frames.push(this.buffer.subarray(0, this.frameBytes));
      this.buffer = this.buffer.subarray(this.frameBytes);
    }
    return frames;
  }

  /** Flushes any trailing partial audio padded with silence to a full frame. */
  flushPadded(): Buffer | null {
    if (this.buffer.length === 0) return null;
    const padded = Buffer.alloc(this.frameBytes);
    this.buffer.copy(padded, 0, 0, Math.min(this.buffer.length, this.frameBytes));
    this.buffer = Buffer.alloc(0);
    return padded;
  }

  reset() {
    this.buffer = Buffer.alloc(0);
  }
}

/** Generates a silent 24 kHz PCM16 frame (used to keep continuous streams alive across short pauses). */
export function silentPcmFrame(frameBytes = TRANSLATE_FRAME_BYTES): Buffer {
  return Buffer.alloc(frameBytes);
}
