"""Run in the offline speaker environment with python scripts/test_speaker_turns.py."""
from pathlib import Path
import runpy
from types import SimpleNamespace
import unittest

import numpy as np

find_split = runpy.run_path(str(Path(__file__).with_name("speaker-turns.py")))["find_split"]


class SplitTests(unittest.TestCase):
    def setUp(self):
        self.units = [(i*4, i*4+3, 0) for i in range(8)]

    def test_nested_interruption_is_neither_a_sample_nor_a_new_label(self):
        turns = [SimpleNamespace(start=0, end=32), SimpleNamespace(start=4.5, end=5),
                 SimpleNamespace(start=8, end=9)]

        def embed(start, end):
            self.assertNotIn(start, (4, 8))
            return np.eye(2)[start // 4 % 2]

        self.assertEqual(find_split(self.units, turns, embed), [3, 5, 7])

    def test_do_not_split_a_single_voice_or_tied_candidates(self):
        self.assertEqual(find_split(self.units, [], lambda a, b: np.array([1., 0.])), [])
        units = self.units + [(a+32, b+32, 1) for a, b, _ in self.units]
        self.assertEqual(find_split(units, [], lambda a, b: np.eye(2)[a // 4 % 2]), [])

    def test_short_reply_is_not_used_for_training(self):
        units = self.units[:5] + [(20, 20.8, 0)]
        self.assertEqual(find_split(units, [], lambda a, b: self.fail("too few samples")), [])


if __name__ == "__main__":
    unittest.main()
