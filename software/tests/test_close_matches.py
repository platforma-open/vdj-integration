"""Close matches on the rows Clone Annotation (IMGT) and MiXCR Clonotyping write (see
test_real_rows.py): one plate clone's heavy chain gets one substitution in CDR3 and three in the
whole domain in nucleotides, as a read with base-call errors would, and one in amino acids.

Exact matching loses it. The preparation step makes both sides comparable letter for letter, and
the matching step pairs it from a pairs file as `mitool search-all` writes it. The search itself
runs only when the MITOOL environment variable names a command that starts mitool, for example a
script that runs its jar: then each test runs it with the arguments the workflow passes.
"""

import csv
import os
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

import match_clonotypes as mc
import prepare_search as ps
from test_real_rows import read, rule, write

WELL = "P1 B01"
# The default thresholds of the block's model for the two regions.
DEFAULT_IDENTITY = {"CDR3": 0.95, "VDJRegion": 0.99}
# Positions to substitute, per alphabet and region: within the budget of the default threshold.
SUBSTITUTIONS = {
    "nucleotide": {"CDR3": [10], "VDJRegion": [60, 150, 240]},
    "aminoacid": {"CDR3": [3], "VDJRegion": [50]},
}
LETTERS = {"nucleotide": "ACGT", "aminoacid": "ACDEFGHIKLMNPQRSTVWY"}
COLUMNS = {"nucleotide": ("nt", "nSeq"), "aminoacid": ("aa", "aaSeq")}
CASES = [(f, a) for a in ("nucleotide", "aminoacid") for f in ("CDR3", "VDJRegion")]


def mutate(sequence: str, positions: list[int], alphabet: str) -> str:
    """The sequence with the letter at each position replaced by the next of its alphabet."""
    letters = list(sequence)
    plain = LETTERS[alphabet]
    for p in positions:
        letters[p] = plain[(plain.index(letters[p]) + 1) % len(plain)]
    return "".join(letters)


def tables(tmp_path: Path, feature: str, alphabet: str = "nucleotide") -> tuple[list[str], dict]:
    """The heavy chains of both sides as the workflow writes them, with the plate clone of WELL
    mutated, and the arguments of the cuts. Returns the input arguments and the mutated key."""
    expect = rule(feature, alphabet)
    short, prefix = COLUMNS[alphabet]
    plate = read("clone_annotation_imgt.tsv")
    mixcr = [r for r in read("mixcr_clonotyping.tsv") if r["chains"] == "IGH"]
    column = f"heavy_{short}_{expect['target']['feature']}"
    mutated = next(r["variantKey"] for r in plate if r["wells"] == WELL)
    for r in plate:
        if r["variantKey"] == mutated:
            r[column] = mutate(r[column], SUBSTITUTIONS[alphabet][feature], alphabet)

    header = ["clonotypeKey", "sequence_0", "vGene_0", "jGene_0"]
    target = write(tmp_path / "t.tsv", header, [[r["variantKey"], r[column], r["heavy_vGene"], r["heavy_jGene"]] for r in plate])
    reference = write(
        tmp_path / "r.tsv",
        header,
        [[r["cloneId"], r[prefix + expect["reference"]["feature"]], r["bestVGene"], r["bestJGene"]] for r in mixcr],
    )
    abundance = ["sampleId", "clonotypeKey", "abundance"]
    args = [
        "--target", target,
        "--reference", reference,
        "--target-abundance", write(tmp_path / "ta.tsv", abundance, [["s", r["variantKey"], 1] for r in plate]),
        "--ref-abundance", write(tmp_path / "ra.tsv", abundance, [["s", r["cloneId"], r["readCount"]] for r in mixcr]),
    ]
    trims = []
    for side in ("target", "reference"):
        start, end = expect[side]["trim"]
        if (start, end) != (0, 0):
            trims += [f"--{side}-trim", f"{start},{end}"]
    return args + trims, {"key": mutated, "trims": trims, "substitutions": len(SUBSTITUTIONS[alphabet][feature])}


OUTPUTS = {
    "toReference": "--to-reference",
    "toTarget": "--to-target",
    "targetMatchCount": "--target-match-count",
    "refMatchCount": "--ref-match-count",
    "stats": "--stats",
}


def match(tmp_path: Path, monkeypatch, inputs: list[str], extra: tuple[str, ...] = ()) -> dict:
    """Run the matching step; returns the targets matched, each with its distance."""
    argv = ["match_clonotypes.py", *inputs]
    for name, flag in OUTPUTS.items():
        argv += [flag, str(tmp_path / f"{name}.tsv")]
    monkeypatch.setattr(sys, "argv", argv + list(extra))
    mc.main()
    with open(tmp_path / "targetMatchCount.tsv", newline="") as f:
        return {r["clonotypeKey"]: int(r.get("editDistance") or 0) for r in csv.DictReader(f, delimiter="\t")}


def prepare(tmp_path: Path, monkeypatch, inputs: list[str], options: list[str], alphabet: str = "nucleotide") -> None:
    target, reference = inputs[1], inputs[3]
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "prepare_search.py",
            "--target", target,
            "--reference", reference,
            "--alphabet", alphabet,
            *options,
            "--query", str(tmp_path / "query.tsv"),
            "--db", str(tmp_path / "db.tsv"),
            "--searched", str(tmp_path / "searched.tsv"),
        ],
    )
    ps.main()


def rows(path: Path) -> list[dict]:
    with open(path, newline="") as f:
        return list(csv.DictReader(f, delimiter="\t"))


@pytest.mark.parametrize("feature,alphabet", CASES)
def test_exact_matching_loses_the_mutated_clone(tmp_path, monkeypatch, feature, alphabet):
    inputs, mutated = tables(tmp_path, feature, alphabet)
    matched = match(tmp_path, monkeypatch, inputs)
    assert mutated["key"] not in matched
    # The full chains of the other wells still match.
    assert len(matched) == (5 if feature == "CDR3" else 4)


@pytest.mark.parametrize("feature,alphabet", CASES)
def test_the_mutated_clone_is_within_the_default_threshold_of_its_clonotype(tmp_path, monkeypatch, feature, alphabet):
    inputs, mutated = tables(tmp_path, feature, alphabet)
    prepare(tmp_path, monkeypatch, inputs, mutated["trims"], alphabet)
    query = next(r for r in rows(tmp_path / "query.tsv") if r["clonotypeKey"] == mutated["key"])
    hits = [
        r
        for r in rows(tmp_path / "db.tsv")
        if (r["vGene"], r["jGene"], r["len"]) == (query["vGene"], query["jGene"], query["len"])
    ]
    differences = [sum(a != b for a, b in zip(query["sequence"], r["sequence"])) for r in hits]
    assert min(differences) == mutated["substitutions"]
    # mitool's budget: floor((1 - T) * query length) substitutions.
    budget = int((1 - DEFAULT_IDENTITY[feature]) * int(query["len"]) + 1e-9)
    assert min(differences) <= budget


@pytest.mark.skipif("MITOOL" not in os.environ, reason="MITOOL names no mitool command")
@pytest.mark.parametrize("use_genes", [True, False])
@pytest.mark.parametrize("feature,alphabet", CASES)
def test_search_all_finds_the_mutated_clone(tmp_path, monkeypatch, feature, alphabet, use_genes):
    inputs, mutated = tables(tmp_path, feature, alphabet)
    genes = [] if use_genes else ["--no-gene-matching"]
    prepare(tmp_path, monkeypatch, inputs, mutated["trims"] + genes, alphabet)
    # As the workflow runs it (workflow/src/main.tpl.tengo, search.lib.tengo).
    command = shlex.split(os.environ["MITOOL"]) + [
        "search-all", str(tmp_path / "query.tsv"), str(tmp_path / "pairs.tsv"),
        "-a", COLUMNS[alphabet][0],
        "-d", str(tmp_path / "db.tsv"),
        "-c", "sequence",
        "--query-id-column", "clonotypeKey",
        "--db-id-column", "clonotypeKey",
        "--identity", str(DEFAULT_IDENTITY[feature]),
        "--hits-only",
        "--bucket-by", "vGene,jGene,len" if use_genes else "len",
        "--threads", "2",
    ]
    search = subprocess.run(command, capture_output=True, text=True, check=True)
    print(search.stderr.strip().splitlines()[-1])
    print((tmp_path / "pairs.tsv").read_text())

    matched = match(tmp_path, monkeypatch, inputs, ("--pairs", str(tmp_path / "pairs.tsv"), *genes))
    assert matched[mutated["key"]] == mutated["substitutions"]
    assert len(matched) == (6 if feature == "CDR3" else 5)
