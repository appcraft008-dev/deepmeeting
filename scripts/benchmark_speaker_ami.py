"""Offline diagnostic using an AMI headset mix and the manual annotation ZIP."""
from collections import Counter
from functools import lru_cache
from itertools import combinations
from pathlib import Path
import runpy
import sys
import xml.etree.ElementTree as ET
import zipfile


def annotated_words(archive, meeting):
    rows = []
    with zipfile.ZipFile(archive) as source:
        for name in sorted(source.namelist()):
            if not (name.startswith(f"words/{meeting}.") and name.endswith(".words.xml")):
                continue
            speaker = name.split(".")[1]
            for elem in ET.fromstring(source.read(name)):
                if elem.tag != "w":
                    continue
                if elem.get("punc"):
                    if elem.text in (".", "?", "!") and rows and rows[-1][2] == speaker:
                        rows[-1][3] = True
                    continue
                start, end = float(elem.get("starttime")), float(elem.get("endtime"))
                if end > start:
                    rows.append([start, end, speaker, False])
    return sorted(rows)


def main():
    models, wav, archive = sys.argv[1:]
    meeting = Path(wav).name.split(".")[0]
    rows = annotated_words(archive, meeting)
    labels = sorted({row[2] for row in rows})
    if len(labels) < 2:
        raise ValueError("Missing AMI word annotations for " + meeting)
    engine = runpy.run_path(str(Path(__file__).with_name("speaker-turns.py")))
    turns, extract = engine["analyze"](models, wav)
    # Reuse only within this recording. No transcript words or embeddings are exported.
    embed = lru_cache(maxsize=None)(extract)
    totals = Counter(row[2] for row in rows)
    print(meeting, totals)
    for pair in [None, *combinations(labels, 2)]:
        masked = [pair[0] if pair and speaker in pair else speaker for _, _, speaker, _ in rows]
        words = []
        for i, (start, end, _, stop) in enumerate(rows):
            boundary = (stop or i+1 == len(rows) or masked[i] != masked[i+1]
                        or rows[i+1][0] - end > 0.6)
            words.append((start, end, masked[i], boundary))
        moved = set(engine["find_split"](words, turns, embed))
        counts = Counter(rows[i][2] for i in moved)
        print(pair or "control", "changed", dict(counts), end=" ")
        if pair and moved and set(counts).issubset(pair):
            total = sum(row[2] in pair for row in rows)
            # Map anonymous labels only after predicting the split.
            correct = max(sum((i in moved) == (speaker == target)
                              for i, (_, _, speaker, _) in enumerate(rows) if speaker in pair)
                          for target in pair)
            print("matched", correct, "of", total, "gain", correct - max(totals[s] for s in pair))
        else:
            print("no split" if not moved else "unexpected split")


if __name__ == "__main__":
    main()
