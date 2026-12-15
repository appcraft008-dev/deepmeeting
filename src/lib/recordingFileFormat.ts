export async function detectRecordingFileFormat(file: Blob) {
  const bytes = new Uint8Array(await file.slice(0, 128).arrayBuffer());
  const header = String.fromCharCode(...bytes);
  if (/^(RIFF|RF64|RIFX)/.test(header) && header.slice(8, 12) === "WAVE") {
    return { extension: "wav", mime: "audio/wav" };
  }
  if (header.startsWith("\x1a\x45\xdf\xa3") && header.includes("\x42\x82\x84webm")) {
    return { extension: "webm", mime: "audio/webm" };
  }
  if (header.slice(4, 8) === "ftyp" && /^(M4A |isom|mp4[12])/.test(header.slice(8, 12))) {
    return { extension: "m4a", mime: "audio/mp4" };
  }
  if (header.startsWith("OggS") && /OpusHead|\x01vorbis|Speex   |\x7fFLAC/.test(header)) {
    return { extension: "ogg", mime: "audio/ogg" };
  }
  if (header.startsWith("fLaC")) return { extension: "flac", mime: "audio/flac" };
  const hasMpegFrame = bytes.length >= 4 && bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2
    && (bytes[1] & 0x18) !== 0x08 && (bytes[2] & 0xf0) !== 0xf0 && (bytes[2] & 0x0c) !== 0x0c;
  if (header.startsWith("ID3") || hasMpegFrame) return { extension: "mp3", mime: "audio/mpeg" };
  return null;
}
