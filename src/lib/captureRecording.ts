import { sampleRate, saveRecording, silenceDetector, type Recording } from "./localRecording";

export async function captureRecording(draft: Recording, onLevel: (frames: number, peak: number, silent: boolean) => void,
  onInterrupted: (disconnected: boolean) => void, deviceId?: string, preferred?: string | null) {
  const context = new AudioContext({ sampleRate });
  let stream: MediaStream | undefined;
  let unlock: (() => void) | undefined;
  let wakeLock: WakeLockSentinel | undefined;
  let closed = false;
  let paused = false;
  let frames = draft.frames;
  const silence = silenceDetector();
  let pending: Int16Array[] = [];
  let writing = Promise.resolve();
  const unsaved: Int16Array<ArrayBuffer>[] = [];

  function checkpoint() {
    if (!pending.length) return;
    const pcm = new Int16Array(frames - draft.frames);
    let offset = 0;
    for (const part of pending) {
      pcm.set(part, offset);
      offset += part.length;
    }
    pending = [];
    draft.frames = frames;
    draft.savedAt = Date.now();
    const snapshot = structuredClone(draft);
    writing = writing.then(async () => {
      if (unsaved.length) { unsaved.push(pcm); return; }
      try {
        await saveRecording(snapshot, pcm);
      } catch {
        unsaved.push(pcm);
        onInterrupted(false);
      }
    });
  }

  async function keepAwake() {
    if (document.hidden || closed || paused || !navigator.wakeLock || (wakeLock && !wakeLock.released)) return;
    const lock = await navigator.wakeLock.request("screen").catch(() => undefined);
    if (closed || paused) await lock?.release();
    else wakeLock = lock;
  }

  function release() {
    if (closed) return;
    closed = true;
    unlock?.();
    stream?.getTracks().forEach(track => track.stop());
    document.removeEventListener("visibilitychange", keepAwake);
    window.removeEventListener("pagehide", leave);
    void wakeLock?.release();
    void context.close();
  }

  function leave() {
    checkpoint();
    release();
  }

  try {
    if (navigator.locks) {
      await new Promise<void>((resolve, reject) => {
        navigator.locks.request("deepmeeting-microphone", { ifAvailable: true }, lock => {
          if (!lock) return reject(new Error("Recording already active"));
          return new Promise<void>(releaseLock => {
            unlock = releaseLock;
            resolve();
          });
        }).catch(reject);
      });
    }
    await context.audioWorklet.addModule("/recording-processor.js");
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, ...(deviceId ? { deviceId: { exact: deviceId } } : preferred ? { deviceId: { ideal: preferred } } : {}) },
    });
    const track = stream.getAudioTracks()[0];
    const node = new AudioWorkletNode(context, "recording-processor", { numberOfOutputs: 0 });
    let accepting = true;
    let flushed: (() => void) | undefined;
    node.port.onmessage = ({ data }) => {
      if (closed) return;
      if (data === "flush") {
        accepting = false;
        flushed?.();
        return;
      }
      if (!accepting) return;
      const samples: Int16Array = data;
      pending.push(samples);
      frames += samples.length;
      let peak = 0;
      for (const value of samples) peak = Math.max(peak, Math.abs(value));
      onLevel(frames, peak / 32768, silence(peak / 32768, samples.length));
      if (frames - draft.frames >= 5 * sampleRate) checkpoint();
    };
    context.createMediaStreamSource(stream).connect(node);
    await context.resume();
    if (draft.frames) draft.gaps.push({ at: draft.frames / sampleRate, from: draft.savedAt, to: Date.now() });
    track.onended = () => { if (!closed) onInterrupted(!paused); };
    node.onprocessorerror = () => onInterrupted(false);
    track.onmute = () => { if (!paused && !closed) onInterrupted(false); };
    document.addEventListener("visibilitychange", keepAwake);
    window.addEventListener("pagehide", leave);
    void keepAwake();

    async function flush() {
      if (track.readyState === "live" && context.state === "running") {
        await new Promise<void>(resolve => {
          flushed = resolve;
          node.port.postMessage("flush");
          window.setTimeout(resolve, 500);
        });
      }
      checkpoint();
      await writing;
    }

    return {
      draft,
      device: track.getSettings().deviceId,
      label: track.label,
      leave,
      get interrupted() { return track.readyState === "ended" || unsaved.length > 0; },
      async pause(value: boolean) {
        paused = value;
        track.enabled = !paused;
        if (paused) {
          await flush();
          await context.suspend();
          await wakeLock?.release();
        } else {
          silence(null, 0);
          accepting = true;
          await context.resume();
          void keepAwake();
        }
      },
      async stop() {
        await flush();
        release();
        return unsaved;
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}
