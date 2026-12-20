import { wavHeader } from "./recordingWav";

export const sampleRate = 16000;

export type Recording = {
  owner: string;
  id: string;
  started: number;
  savedAt: number;
  frames: number;
  state: "interrupted" | "local" | "waiting" | "failed";
  details: Record<string, string>;
  notes: string;
  marks: number[];
  gaps: { at: number; from: number; to: number }[];
  meetingId?: string;
};

export function recordingFile(draft: Recording, chunks: Int16Array<ArrayBuffer>[]) {
  if (!draft.frames || chunks.reduce((n, chunk) => n + chunk.length, 0) !== draft.frames) {
    throw new Error("Missing recording data");
  }
  return new File([wavHeader(1, sampleRate, draft.frames * 2), ...chunks],
    `meeting-recording-${draft.started}.wav`, { type: "audio/wav" });
}

function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("deepmeeting-recordings", 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("recordings", { keyPath: ["owner", "id"] }).createIndex("owner", "owner");
      db.createObjectStore("audio");
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function audioRange(draft: Recording) {
  return IDBKeyRange.bound([draft.owner, draft.id, 0], [draft.owner, draft.id, Number.MAX_SAFE_INTEGER]);
}

async function read<T>(store: string, query: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = query(db.transaction(store).objectStore(store));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export function listRecordings(owner: string): Promise<Recording[]> {
  return read("recordings", store => store.index("owner").getAll(owner));
}

export async function loadRecording(draft: Recording, tail: Int16Array<ArrayBuffer>[] = []) {
  const recoveredFrames = tail.reduce((n, part) => n + part.length, 0);
  const chunks = recoveredFrames === draft.frames ? [] : await read("audio", store => store.getAll(audioRange(draft)));
  return recordingFile(draft, [...chunks, ...tail]);
}

// Commit the sample offset and PCM together. A stale tab must never overwrite a later segment.
export async function saveRecording(draft: Recording, samples?: Int16Array, discard = false) {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["recordings", "audio"], "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("Recording changed"));
      const store = tx.objectStore("recordings");
      const audio = tx.objectStore("audio");
      const key = [draft.owner, draft.id];
      const current = store.get(key);
      current.onsuccess = () => {
        const offset = draft.frames - (samples?.length ?? 0);
        if ((current.result?.frames ?? 0) !== offset || current.result?.meetingId) {
          tx.abort();
          return;
        }
        if (samples?.length) audio.add(samples, [...key, offset]);
        if (discard || draft.meetingId) audio.delete(audioRange(draft));
        if (discard || (draft.meetingId && !draft.notes && !draft.marks.length && !draft.gaps.length)) store.delete(key);
        else store.put(draft);
      };
    });
  } finally {
    db.close();
  }
}

// A pause resets the quiet interval but retains whether this meeting has had sound.
export function silenceDetector() {
  let heard = false;
  let quiet = 0;
  return (peak: number | null, samples: number) => {
    if (peak !== null && peak >= 0.003) heard = true;
    quiet = peak === null || peak >= 0.003 ? 0 : quiet + samples;
    return quiet >= sampleRate * (heard ? 60 : 10);
  };
}
