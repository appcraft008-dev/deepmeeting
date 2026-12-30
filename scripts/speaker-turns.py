"""Find one merged voice. Only numerical timing metadata crosses the process boundary."""
import fcntl
import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

import numpy as np
import sherpa_onnx as sherpa


def unit(vector):
    return vector / max(np.linalg.norm(vector), 1e-8)


def separation(vectors):
    centered = vectors - vectors.mean(axis=0)
    axis = np.linalg.svd(centered, full_matrices=False)[2][0]
    result = partition(vectors, centered @ axis > 0)
    if result is not None:
        return result
    # A rare voice may contribute less variance than the dominant speaker.
    center = unit(vectors.mean(axis=0))
    seed = vectors[np.argmin(vectors @ center)]
    return partition(vectors, vectors @ (seed - center) > 0)


def partition(vectors, group):
    for _ in range(12):
        if min(group.sum(), (~group).sum()) < 3:
            return None
        delta = unit(vectors[group].mean(axis=0)) - unit(vectors[~group].mean(axis=0))
        scores = vectors @ delta
        if np.array_equal(group, scores > 0):
            margin = np.quantile(np.abs(scores), 0.2)
            if margin < 0.2:
                return None
            # Weak separation needs repeated evidence from both voices.
            required = 10 if margin < 0.3 else 3
            # Each training sample must be scored without its own contribution.
            for side in (group, ~group):
                subset = vectors[side]
                others = subset.sum(axis=0) - subset
                own = others / np.maximum(np.linalg.norm(others, axis=1, keepdims=True), 1e-8)
                opposite = unit(vectors[~side].mean(axis=0))
                evidence = (subset * (own - opposite)).sum(axis=1)
                if (evidence >= 0.2).sum() < required:
                    return None
            return margin, delta
        group = scores > 0
    return None


def find_split(words, turns, embedding):
    # Mark intersections, including nested interruptions. Never train on or move these spans.
    overlaps = []
    end = 0
    for turn in turns:
        if turn.start < end:
            overlaps.append((turn.start, min(end, turn.end)))
        end = max(end, turn.end)

    # Cut at the affected words, not at the edges of an entire sentence.
    units = []
    spans = []
    regions = []
    cursor = 0
    start = None
    for i, (a, b, label, boundary) in enumerate(words):
        while cursor < len(overlaps) and overlaps[cursor][1] <= a:
            start = None
            cursor += 1
        if cursor < len(overlaps) and b > overlaps[cursor][0]:
            start = None
            continue
        # Interleaved word times can hide a speaker change inside one ASR label.
        if start is None or a < units[-1][1]:
            start = i
            regions.append(cursor)
            units.append([a, b, label])
            spans.append(range(i, i + 1))
        else:
            units[-1][1] = b
            spans[-1] = range(start, i + 1)
        if boundary:
            start = None

    candidates = []
    for label in {speaker for _, _, speaker in units}:
        clean = [i for i, (a, b, speaker) in enumerate(units) if speaker == label and b-a >= 0.5]
        training = [i for i in clean if units[i][1] - units[i][0] >= 2]
        if len(training) < 6:
            continue
        vectors = {i: embedding(*units[i][:2]) for i in clean}
        strong = [vectors[i] for i in training if vectors[i] is not None]
        if len(strong) < 6:
            continue
        result = separation(np.stack(strong))
        if result is None:
            continue
        margin, delta = result
        scores = {i: float(v @ delta) for i, v in vectors.items() if v is not None}
        # Keep the first voice unless the other has over twice the strong evidence.
        first = next(value for value in scores.values() if abs(value) >= 0.2)
        support = [scores[i] for i in training if abs(scores.get(i, 0)) >= 0.2]
        if sum(value * first > 0 for value in support) * 3 < len(support):
            first = -first
        moved = [i for i, value in scores.items() if abs(value) >= 0.1 and value * first < 0]
        # Extend only across a punctuation break inside one uninterrupted turn.
        anchors = {i for i in moved if abs(scores[i]) >= 0.2 and units[i][1]-units[i][0] >= 2}
        for i, (a, b, speaker) in enumerate(units):
            if speaker != label or b-a >= 0.5:
                continue
            neighbors = [
                j for j in (i-1, i+1)
                if 0 <= j < len(units) and units[j][2] == label
                and regions[i] == regions[j]
                and 0 <= max(a, units[j][0]) - min(b, units[j][1]) <= 0.04
            ]
            if neighbors and all(j in anchors and any(
                t.start <= min(a, units[j][0]) and t.end >= max(b, units[j][1]) for t in turns
            ) for j in neighbors):
                moved.append(i)
        candidates.append((margin, sorted(moved)))
    candidates.sort(reverse=True)
    if not candidates or (len(candidates) > 1 and candidates[0][0] - candidates[1][0] < 0.05):
        return []
    return [word for i in candidates[0][1] for word in spans[i]]


def windowed_turns(diarizer, audio):
    # Local labels are discarded. Keep only the intervals in each window's core.
    rate = 16000
    step, context = 300 * rate, 5 * rate
    turns = []
    for pos in range(0, len(audio), step):
        left = max(0, pos-context)
        right = min(pos+step, len(audio))
        part = audio[left:right+context]
        for turn in diarizer.process(part).sort_by_start_time():
            start = max(pos/rate, turn.start + left/rate)
            end = min(right/rate, turn.end + left/rate)
            if end > start:
                turns.append(SimpleNamespace(start=start, end=end))
    return turns


def analyze(root, recording):
    models = Path(root)
    config = sherpa.OfflineSpeakerDiarizationConfig(
        segmentation=sherpa.OfflineSpeakerSegmentationModelConfig(
            pyannote=sherpa.OfflineSpeakerSegmentationPyannoteModelConfig(
                model=str(models / "sherpa-onnx-pyannote-segmentation-3-0/model.onnx")
            ), num_threads=2,
        ),
        embedding=sherpa.SpeakerEmbeddingExtractorConfig(
            model=str(models / "nemo_en_titanet_small.onnx"), num_threads=2
        ),
        clustering=sherpa.FastClusteringConfig(threshold=0.5),
    )
    if not config.validate():
        raise ValueError("Invalid diarization configuration")
    audio = np.frombuffer(subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-i", recording, "-t", "3601", "-ar", "16000",
        "-ac", "1", "-f", "f32le", "-",
    ]), dtype=np.float32)
    turns = windowed_turns(sherpa.OfflineSpeakerDiarization(config), audio)
    extractor = sherpa.SpeakerEmbeddingExtractor(config.embedding)

    def embedding(start, end):
        stream = extractor.create_stream()
        stream.accept_waveform(16000, audio[int(start*16000):int(min(end, start+10)*16000)])
        stream.input_finished()
        if extractor.is_ready(stream):
            return unit(np.array(extractor.compute(stream)))
        return None

    return turns, embedding


def acquire_model(root):
    # The kernel releases this read-only lock even if the worker kills the process.
    handle = (Path(root) / "nemo_en_titanet_small.onnx").open("rb")
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        handle.close()
        return None
    return handle


def has_headroom(group, available):
    # Leave room for decoding an hour of audio and the model's peak working set.
    required = 1024**3
    if available < required:
        return False
    limit = group / "memory.max"
    if not limit.exists() or (maximum := limit.read_text().strip()) == "max":
        return True
    current = int((group / "memory.current").read_text())
    stats = dict(line.split() for line in (group / "memory.stat").read_text().splitlines())
    return int(maximum) - current + int(stats.get("inactive_file", 0)) >= required


def review(root, recording, words):
    lock = acquire_model(root)
    if lock is None:
        return []
    with lock:
        if sys.platform == "linux":
            mem = Path("/proc/meminfo").read_text().splitlines()
            available = next(int(line.split()[1])*1024 for line in mem if line.startswith("MemAvailable:"))
            if not has_headroom(Path("/sys/fs/cgroup"), available):
                return []
        turns, embedding = analyze(root, recording)
        return find_split(words, turns, embedding)


if __name__ == "__main__":
    json.dump(review(*sys.argv[1:], json.load(sys.stdin)), sys.stdout)
