"""Run in the offline speaker environment with python scripts/test_speaker_turns.py."""
from pathlib import Path
import runpy
from types import SimpleNamespace
import unittest
from tempfile import TemporaryDirectory

import numpy as np

engine = runpy.run_path(str(Path(__file__).with_name("speaker-turns.py")))
find_split = engine["find_split"]


class AdmissionTests(unittest.TestCase):
    def test_only_one_review_per_shared_model_and_release_after_close(self):
        with TemporaryDirectory() as root:
            model = Path(root) / "nemo_en_titanet_small.onnx"
            model.touch()
            acquire = engine["acquire_model"]
            with acquire(root):
                self.assertIsNone(acquire(root))
            with acquire(root) as lock:
                self.assertFalse(lock.closed)

    def test_memory_limit_and_host_pressure(self):
        with TemporaryDirectory() as root:
            group = Path(root)
            mib = 1024**2
            available = engine["has_headroom"]
            (group / "memory.max").write_text(str(1536*mib))
            (group / "memory.current").write_text(str(640*mib))
            (group / "memory.stat").write_text("inactive_file 0")
            self.assertFalse(available(group, 4096*mib))
            (group / "memory.stat").write_text(f"inactive_file {256*mib}")
            self.assertTrue(available(group, 4096*mib))
            (group / "memory.max").write_text("max")
            self.assertFalse(available(group, 512*mib))
            self.assertTrue(available(group, 4096*mib))


class SplitTests(unittest.TestCase):
    def setUp(self):
        self.units = [(i*4, i*4+3, 0, True) for i in range(8)]

    def test_nested_interruption_is_neither_a_sample_nor_a_new_label(self):
        turns = [SimpleNamespace(start=0, end=32), SimpleNamespace(start=4.5, end=5),
                 SimpleNamespace(start=8, end=9)]

        def embed(start, end):
            self.assertNotIn(start, (4, 8))
            return np.eye(2)[start // 4 % 2]

        self.assertEqual(find_split(self.units, turns, embed), [3, 5, 7])

    def test_do_not_split_a_single_voice_or_tied_candidates(self):
        self.assertEqual(find_split(self.units, [], lambda a, b: np.array([1., 0.])), [])
        units = self.units + [(a+32, b+32, 1, True) for a, b, _, _ in self.units]
        self.assertEqual(find_split(units, [], lambda a, b: np.eye(2)[a // 4 % 2]), [])

    def test_dominant_voice_keeps_protected_words_when_it_speaks_second(self):
        words = [(i*4, i*4+3, 0, True) for i in range(11)]
        turns = [SimpleNamespace(start=40, end=43), SimpleNamespace(start=41, end=42)]
        moved = find_split(words, turns, lambda a, b: np.eye(2)[int(a >= 12)])
        self.assertEqual(moved, [0, 1, 2])

    def test_rare_voice_needs_three_samples_despite_dominant_variation(self):
        vectors = [np.array([np.cos(0.3), sign*np.sin(0.3), 0.])
                   for sign in [1, -1]*32] + [np.array([0., 0., 1.])]*3
        words = [(i*4, i*4+3, 0, True) for i in range(len(vectors))]
        def embed(a, b):
            return vectors[a // 4]

        self.assertEqual(find_split(words, [], embed), [64, 65, 66])
        self.assertEqual(find_split(words[:-1], [], embed), [])
        self.assertEqual(find_split(words[:-3], [], embed), [])

    def test_two_clear_samples_and_a_borderline_one_are_not_enough(self):
        def embed(a, b):
            if a == 8:
                return np.array([0.71, 0.70])
            return np.eye(2)[int(a > 8)]

        self.assertEqual(find_split(self.units, [], embed), [])

    def test_nested_word_does_not_shorten_the_anchor_or_inherit_it(self):
        words = self.units[:-1] + [(28, 31, 0, False), (30, 30.3, 0, True)]
        turns = [SimpleNamespace(start=28, end=31)]
        self.assertEqual(find_split(words, turns, lambda a, b: np.eye(2)[a // 4 % 2]),
                         [1, 3, 5, 7])

    def test_weak_separation_is_insufficient_even_for_repeated_samples(self):
        voices = [np.array([1., 0.]), np.array([0.75, np.sqrt(1 - 0.75**2)])]
        self.assertEqual(find_split(self.units, [], lambda a, b: voices[a // 4 % 2]), [])

    def test_borderline_separation_needs_repeated_support_on_both_sides(self):
        voices = [np.array([1., 0.]), np.array([0.75, np.sqrt(1 - 0.75**2)])]
        words = [(i*4, i*4+3, 0, True) for i in range(20)]
        def embed(a, b):
            return voices[a // 4 % 2]

        self.assertEqual(find_split(words[:-1], [], embed), [])
        self.assertEqual(find_split(words, [], embed), list(range(1, 20, 2)))

    def test_unrelated_outliers_cannot_confirm_their_own_cluster(self):
        basis = np.eye(4)
        self.assertEqual(find_split(self.units, [], lambda a, b: basis[min(a // 4, 3)]), [])

    def test_overlap_protects_only_the_interrupted_word(self):
        words = self.units + [(36, 39, 0, False), (39, 40, 0, False), (40, 43, 0, True)]
        turns = [SimpleNamespace(start=36, end=43), SimpleNamespace(start=39.1, end=39.7)]

        def embed(start, end):
            self.assertFalse(start < 40 and end > 39)
            return np.eye(2)[1 if start >= 36 else start // 4 % 2]

        self.assertEqual(find_split(words, turns, embed), [1, 3, 5, 7, 8, 10])

    def test_interruption_in_a_word_gap_still_splits_the_sample(self):
        words = self.units + [(36, 39, 0, False), (39.5, 42, 0, True)]
        turns = [SimpleNamespace(start=36, end=42), SimpleNamespace(start=39.1, end=39.4)]

        def embed(start, end):
            self.assertFalse(start < 39.4 and end > 39.1)
            return np.eye(2)[int(start // 4) % 2]

        find_split(words, turns, embed)

    def test_short_continuation_needs_a_matching_acoustic_turn(self):
        def embed(start, end):
            self.assertGreaterEqual(end - start, 2)
            return np.eye(2)[start // 4 % 2]

        short = self.units + [(31, 31.3, 0, True)]
        same = [SimpleNamespace(start=28, end=31.3)]
        separate = [SimpleNamespace(start=28, end=31), SimpleNamespace(start=31, end=31.3)]
        self.assertIn(8, find_split(short, same, embed))
        self.assertNotIn(8, find_split(short, separate, embed))
        self.assertNotIn(8, find_split(short, [], embed))
        other = self.units + [(31, 31.3, 1, True)]
        self.assertNotIn(8, find_split(other, same, embed))

    def test_short_continuation_does_not_cross_a_word_gap_interruption(self):
        words = self.units + [(31.03, 31.3, 0, True)]
        turns = [SimpleNamespace(start=28, end=31.3), SimpleNamespace(start=31.01, end=31.02)]
        self.assertNotIn(8, find_split(words, turns, lambda a, b: np.eye(2)[a // 4 % 2]))

    def test_window_context_is_clipped_and_overlap_survives_the_join(self):
        sizes = []

        def process(audio):
            sizes.append(len(audio) / 16000)
            offset = 0 if len(sizes) == 1 else 295
            turns = [SimpleNamespace(start=a-offset, end=b-offset)
                     for a, b in [(297, 304), (299, 301)]]
            return SimpleNamespace(sort_by_start_time=lambda: turns)

        audio = np.zeros(302 * 16000, dtype=np.float32)
        turns = engine["windowed_turns"](SimpleNamespace(process=process), audio)
        self.assertEqual(sizes, [302, 7])
        self.assertEqual([(t.start, t.end) for t in turns],
                         [(297, 300), (299, 300), (300, 302), (300, 301)])

    def test_short_reply_is_not_used_for_training(self):
        units = self.units[:5] + [(20, 20.8, 0, True)]
        self.assertEqual(find_split(units, [], lambda a, b: self.fail("too few samples")), [])


if __name__ == "__main__":
    unittest.main()
