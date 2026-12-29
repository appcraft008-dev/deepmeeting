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


def reference_subsets(rows):
    # Used only for scoring, never as input to the acoustic model.
    overlap, short = set(), set()
    start = 0
    for i, (_, end, speaker, stop) in enumerate(rows):
        for j in range(i+1, len(rows)):
            if rows[j][0] >= end:
                break
            if rows[j][2] != speaker:
                overlap.update((i, j))
        if (stop or i+1 == len(rows) or rows[i+1][2] != speaker or rows[i+1][0] - end > 0.6):
            if end - rows[start][0] < 0.5:
                short.update(range(start, i+1))
            start = i+1
    return overlap, short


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
    overlap, short = reference_subsets(rows)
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
            indices = {i for i, row in enumerate(rows) if row[2] in pair}
            # Use one mapping for the entire pair, including both subsets.
            errors = min(({i for i in indices if (i in moved) != (rows[i][2] == target)}
                          for target in pair), key=len)
            correct = len(indices) - len(errors)
            print("matched", correct, "of", len(indices), "gain", correct - max(totals[s] for s in pair),
                  "overlap errors", len(errors & overlap), "of", len(indices & overlap),
                  "short errors", len(errors & short), "of", len(indices & short))
        else:
            print("no split" if not moved else "unexpected split")


if __name__ == "__main__":
    main()
