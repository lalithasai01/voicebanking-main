const TARGET_SAMPLE_RATE = 16000;

function encodePcmWav(samples: Float32Array, sourceSampleRate: number) {
  const ratio = sourceSampleRate / TARGET_SAMPLE_RATE;
  const targetLength = Math.floor(samples.length / ratio);
  const buffer = new ArrayBuffer(44 + targetLength * 2);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + targetLength * 2, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, targetLength * 2, true);
  for (let index = 0; index < targetLength; index += 1) {
    const start = Math.floor(index * ratio);
    const end = Math.min(Math.floor((index + 1) * ratio), samples.length);
    let total = 0;
    for (let sampleIndex = start; sampleIndex < end; sampleIndex += 1) total += samples[sampleIndex];
    const sample = Math.max(-1, Math.min(1, total / Math.max(1, end - start)));
    view.setInt16(44 + index * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export async function recordSpeechWav(signal: AbortSignal, onPermissionGranted: () => void): Promise<Blob> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone capture is not available in this browser.");
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  if (signal.aborted) {
    stream.getTracks().forEach((track) => track.stop());
    throw new DOMException("Recording cancelled", "AbortError");
  }
  onPermissionGranted();

  let context: AudioContext;
  try {
    context = new AudioContext();
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    throw error;
  }
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(4096, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0;
  const chunks: Float32Array[] = [];
  let speechStarted = false;
  let lastSpeechAt = 0;

  return new Promise<Blob>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      window.clearTimeout(maxDurationTimer);
      processor.onaudioprocess = null;
      signal.removeEventListener("abort", abort);
      try { source.disconnect(); } catch { /* Already disconnected. */ }
      try { processor.disconnect(); } catch { /* Already disconnected. */ }
      try { mute.disconnect(); } catch { /* Already disconnected. */ }
      stream.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => undefined);
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) {
        reject(error);
        return;
      }
      if (!speechStarted) {
        reject(new Error("No speech detected before the recording timed out."));
        return;
      }
      const totalLength = chunks.reduce((total, chunk) => total + chunk.length, 0);
      const samples = new Float32Array(totalLength);
      let offset = 0;
      chunks.forEach((chunk) => { samples.set(chunk, offset); offset += chunk.length; });
      resolve(encodePcmWav(samples, context.sampleRate));
    };
    const abort = () => finish(new DOMException("Recording cancelled", "AbortError"));
    const maxDurationTimer = window.setTimeout(() => finish(), 25000);
    signal.addEventListener("abort", abort, { once: true });
    processor.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input);
      chunks.push(copy);
      let energy = 0;
      for (let index = 0; index < input.length; index += 1) energy += input[index] * input[index];
      const rms = Math.sqrt(energy / Math.max(1, input.length));
      if (rms > 0.018) {
        speechStarted = true;
        lastSpeechAt = Date.now();
      } else if (speechStarted && Date.now() - lastSpeechAt > 1400) {
        finish();
      } else if (!speechStarted && Date.now() - startedAt > 10000) {
        finish(new Error("No speech detected before the recording timed out."));
      }
    };
    const startedAt = Date.now();
    source.connect(processor);
    processor.connect(mute);
    mute.connect(context.destination);
  });
}
