"""One recording per process. Return only anonymous time intervals."""
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
import sherpa_onnx as sherpa

root, recording = sys.argv[1:]
models = Path(root)
config = sherpa.OfflineSpeakerDiarizationConfig(
    segmentation=sherpa.OfflineSpeakerSegmentationModelConfig(
        pyannote=sherpa.OfflineSpeakerSegmentationPyannoteModelConfig(
            model=str(models / "sherpa-onnx-pyannote-segmentation-3-0/model.onnx")
        ),
        num_threads=2,
    ),
    embedding=sherpa.SpeakerEmbeddingExtractorConfig(
        model=str(models / "nemo_en_titanet_small.onnx"), num_threads=2
    ),
    clustering=sherpa.FastClusteringConfig(threshold=0.5),
)
if not config.validate():
    raise ValueError("Invalid diarization configuration")
diarizer = sherpa.OfflineSpeakerDiarization(config)
audio = subprocess.check_output([
    "ffmpeg", "-nostdin", "-v", "error", "-i", recording, "-t", "3601", "-ar", "16000",
    "-ac", "1", "-f", "f32le", "-",
])
turns = diarizer.process(np.frombuffer(audio, dtype=np.float32)).sort_by_start_time()
json.dump([dict(start=t.start, end=t.end, speaker=t.speaker) for t in turns], sys.stdout)
