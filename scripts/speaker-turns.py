"""Find one merged voice. Only numerical timing metadata crosses the process boundary."""
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
import sherpa_onnx as sherpa


def unit(vector):
    return vector / max(np.linalg.norm(vector), 1e-8)


def separation(vectors):
    # Deterministic two-way cosine clustering within ONE existing label.
    centered = vectors - vectors.mean(axis=0)
    axis = np.linalg.svd(centered, full_matrices=False)[2][0]
    group = centered @ axis > 0
    for _ in range(12):
        if min(group.sum(), (~group).sum()) < 3:
            return None
        delta = unit(vectors[group].mean(axis=0)) - unit(vectors[~group].mean(axis=0))
        scores = vectors @ delta
        if np.array_equal(group, scores > 0):
            margin = np.quantile(np.abs(scores), 0.2)
            return (margin, delta) if margin >= 0.2 else None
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
    cursor = 0
    start = None
    for i, (a, b, label, boundary) in enumerate(words):
        while cursor < len(overlaps) and overlaps[cursor][1] <= a:
            start = None
            cursor += 1
        if cursor < len(overlaps) and b > overlaps[cursor][0]:
            start = None
            continue
        if start is None:
            start = i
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
        # Retain the original number for the first confident voice.
        first = next(value for value in scores.values() if abs(value) >= 0.2)
        moved = [i for i, value in scores.items() if abs(value) >= 0.1 and value * first < 0]
        candidates.append((margin, moved))
    candidates.sort(reverse=True)
    if not candidates or (len(candidates) > 1 and candidates[0][0] - candidates[1][0] < 0.05):
        return []
    return [word for i in candidates[0][1] for word in spans[i]]


def main():
    root, recording = sys.argv[1:]
    words = json.load(sys.stdin)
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
    turns = sherpa.OfflineSpeakerDiarization(config).process(audio).sort_by_start_time()
    extractor = sherpa.SpeakerEmbeddingExtractor(config.embedding)

    def embedding(start, end):
        stream = extractor.create_stream()
        stream.accept_waveform(16000, audio[int(start*16000):int(min(end, start+10)*16000)])
        stream.input_finished()
        if extractor.is_ready(stream):
            return unit(np.array(extractor.compute(stream)))
        return None

    json.dump(find_split(words, turns, embedding), sys.stdout)


if __name__ == "__main__":
    main()
