/**
 * Platform-neutral audio session contract designed so the Web/PWA prototype
 * can later be backed by native iOS (AVAudioSession .playAndRecord +
 * .allowBluetooth) and Android (AudioManager MODE_IN_COMMUNICATION +
 * Foreground Service) bridges without rewriting room UI logic.
 */

export type AudioRouteCapability = {
  canSelectInput: boolean;
  canSelectOutput: boolean;
  supportsBackgroundCapture: boolean;
  platform: "web" | "ios-native" | "android-native";
};

export interface AudioSessionController {
  readonly capabilities: AudioRouteCapability;
  activatePlaybackGesture(): Promise<boolean>;
  requestMicrophone(deviceId?: string): Promise<MediaStream>;
  listDevices(): Promise<{ inputs: MediaDeviceInfo[]; outputs: MediaDeviceInfo[] }>;
  releaseStream(stream: MediaStream | null): void;
}

export class WebAudioSessionController implements AudioSessionController {
  get capabilities(): AudioRouteCapability {
    const canSelectOutput =
      typeof window !== "undefined" &&
      typeof AudioContext !== "undefined" &&
      "setSinkId" in AudioContext.prototype;

    const canSelectInput =
      typeof navigator !== "undefined" &&
      Boolean(navigator.mediaDevices?.enumerateDevices);

    return {
      canSelectInput,
      canSelectOutput,
      // PWAs cannot guarantee locked-screen microphone capture across iOS/Android
      supportsBackgroundCapture: false,
      platform: "web",
    };
  }

  async activatePlaybackGesture(): Promise<boolean> {
    if (typeof window === "undefined" || typeof AudioContext === "undefined") {
      return false;
    }
    try {
      const ctx = new AudioContext();
      await ctx.resume();
      const ready = ctx.state === "running";
      if (ctx.state !== "closed") {
        await ctx.close().catch(() => {});
      }
      return ready;
    } catch {
      return false;
    }
  }

  async requestMicrophone(deviceId?: string): Promise<MediaStream> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        "Microphone access requires a modern browser over HTTPS or localhost."
      );
    }
    return navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
  }

  async listDevices(): Promise<{
    inputs: MediaDeviceInfo[];
    outputs: MediaDeviceInfo[];
  }> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
      return { inputs: [], outputs: [] };
    }
    const all = await navigator.mediaDevices.enumerateDevices();
    return {
      inputs: all.filter((d) => d.kind === "audioinput" && Boolean(d.deviceId)),
      outputs: all.filter((d) => d.kind === "audiooutput" && Boolean(d.deviceId)),
    };
  }

  releaseStream(stream: MediaStream | null): void {
    if (!stream) return;
    stream.getTracks().forEach((track) => track.stop());
  }
}

export function createAudioSessionController(): AudioSessionController {
  return new WebAudioSessionController();
}
