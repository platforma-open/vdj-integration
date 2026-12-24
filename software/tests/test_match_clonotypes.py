import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import polars as pl

SRC = Path(__file__).resolve().parents[1] / "src"
sys.path.insert(0, str(SRC))
import match_clonotypes as matcher


class PairCountTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = Path(tmp.name)
        self.target = self.directory / "target.tsv"
        self.reference = self.directory / "reference.tsv"

    def test_counts_raw_join_before_deduplication(self):
        self.target.write_text(
            "clonotypeKey\tsequence_0\tvGene_0\tjGene_0\tsequence_1\tvGene_1\tjGene_1\n"
            "t1\tX\tV*01\tJ*01\tX\tV*02\tJ*02\n"
            "t2\tX\tW\tJ\t\tV\tJ\n"
            't3\tY\t\tJ\t""\tV\tJ\n'
        )
        self.reference.write_text(
            "clonotypeKey\tsequence_0\tvGene_0\tjGene_0\n"
            "r1\tX\tV*03\tJ*01\n"
            "r2\tX\tV\tJ\n"
            "r3\tY\t\tJ\n"
        )
        for genes, expected in [(True, 4), (False, 7)]:
            with self.subTest(genes=genes):
                left, right = [
                    matcher.build_match_key(matcher.melt_chains(matcher.read_tsv(path), side), genes)
                    for path, side in [(self.target, "target"), (self.reference, "reference")]
                ]
                raw = left.join(right, on="match_key")
                self.assertEqual(raw.height, expected)
                self.assertEqual(matcher.count_pairs(self.target, self.reference, genes), raw.height)

    def test_large_shared_group(self):
        rows = pl.DataFrame({"clonotypeKey": range(70000), "sequence_0": "X"})
        rows.write_csv(self.target, separator="\t")
        self.assertEqual(matcher.count_pairs(self.target, self.target, False), 4_900_000_000)
        result = subprocess.run(
            [sys.executable, SRC / "match_clonotypes.py", "--count-pairs", "--no-gene-matching",
             "--target", self.target, "--reference", self.target],
            cwd=self.directory, capture_output=True, text=True,
        )
        metric = self.directory / "pair-count.json"
        if pl.get_index_type() == pl.UInt32:
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("4,900,000,000", result.stderr)
            self.assertIn("4,294,967,295", result.stderr)
            self.assertIn("subset", result.stderr)
            self.assertFalse(metric.exists())
        else:
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(metric.read_text()), {"rawPairs": 4_900_000_000})

    def test_preflight_cli_and_missing_matching_arguments(self):
        self.target.write_text("clonotypeKey\tsequence_0\nt1\tX\n")
        self.reference.write_text("clonotypeKey\tsequence_0\nr1\tY\n")
        cmd = [sys.executable, SRC / "match_clonotypes.py", "--target", self.target,
               "--reference", self.reference, "--no-gene-matching"]
        subprocess.run(cmd + ["--count-pairs"], cwd=self.directory, check=True)
        self.assertEqual(json.loads((self.directory / "pair-count.json").read_text()), {"rawPairs": 0})
        result = subprocess.run(cmd, cwd=self.directory, capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("--target-abundance", result.stderr)
