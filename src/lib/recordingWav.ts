export function wavHeader(channels: number, rate: number, dataSize: number) {
  const blockAlign = channels * 2;
  const bytes = new ArrayBuffer(44);
  if (dataSize > 0xffffffff - 36) throw new Error("Recording exceeds the WAV size limit");

  const header = new DataView(bytes);
  header.setUint32(0, 0x52494646); // RIFF
  header.setUint32(4, dataSize + 36, true);
  header.setUint32(8, 0x57415645); // WAVE
  header.setUint32(12, 0x666d7420); // fmt
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); // PCM
  header.setUint16(22, channels, true);
  header.setUint32(24, rate, true);
  header.setUint32(28, rate * blockAlign, true);
  header.setUint16(32, blockAlign, true);
  header.setUint16(34, 16, true);
  header.setUint32(36, 0x64617461); // data
  header.setUint32(40, dataSize, true);

  return bytes;
}

export async function toRecordingWav(file: File): Promise<File> {
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(await file.arrayBuffer());
    const channels = audio.numberOfChannels;
    const blockAlign = channels * 2;
    const dataSize = audio.length * blockAlign;
    const header = new DataView(new ArrayBuffer(dataSize));

    for (let channel = 0; channel < channels; channel++) {
      const samples = audio.getChannelData(channel);
      for (let frame = 0, offset = channel * 2; frame < samples.length; frame++, offset += blockAlign) {
        const sample = Math.max(-1, Math.min(1, samples[frame]));
        header.setInt16(offset, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
      }
    }

    return new File([wavHeader(channels, audio.sampleRate, dataSize), header], file.name.replace(/\.[^.]+$/, ".wav"), { type: "audio/wav" });
  } finally {
    await context.close();
  }
}
