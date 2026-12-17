"""The region border rules on rows the producers really write.

tests/data holds synthetic antibody chains built from human germline genes of the MiXCR built-in
library: six plate clones as Clone Annotation (IMGT) exports them, and the same chains as
MiXCR Clonotyping exports them from reads. Well P1 F01 repeats A01 with the heavy chain cut 45 nt
into FR1. The cuts come from the case list the model and the workflow test their rules on.
"""

import csv
import json
import sys
from pathlib import Path

import pytest

import match_clonotypes as mc

DATA = Path(__file__).parent / "data"
CASES = Path(__file__).parents[2] / "workflow" / "src" / "borders.test.tengo"

ALPHABETS = {"nucleotide": ("nt", "nSeq"), "aminoacid": ("aa", "aaSeq")}
CHAINS = {"heavy": "IGH", "light": "IGKL"}


def read(name: str) -> list[dict]:
    with open(DATA / name, newline="") as f:
        return list(csv.DictReader(f, delimiter="\t"))


PLATE_SIDE = {"numberingSchema": "imgt", "inFrame": False}
MIXCR_SIDE = {"inFrame": True}


def rule(feature: str, alphabet: str, plate_as: str = "target") -> dict:
    """The case for an IMGT plate set against a mixcr-clonotyping set, the plate set being the
    target or the reference."""
    text = CASES.read_text()
    start = text.index("CASES := json.decode(`") + len("CASES := json.decode(`")
    cases = json.loads(text[start : text.index("`)", start)])
    sides = (PLATE_SIDE, MIXCR_SIDE) if plate_as == "target" else (MIXCR_SIDE, PLATE_SIDE)
    for case in cases:
        if (
            (case["target"], case["reference"]) == sides
            and case["feature"] == feature
            and case["alphabet"] == alphabet
        ):
            return case["expect"]
    raise LookupError(f"no case for {feature} {alphabet} with the plate set as {plate_as}")


def write(path: Path, header: list[str], rows: list[list]) -> str:
    with open(path, "w", newline="") as f:
        w = csv.writer(f, delimiter="\t", lineterminator="\n")
        w.writerow(header)
        w.writerows(rows)
    return str(path)


def match(tmp_path: Path, monkeypatch, chain: str, feature: str, alphabet: str, trims: bool = True) -> dict:
    """Match one chain of the plate clones against MiXCR's clonotypes of that chain; returns
    each matched well with the V gene of its match."""
    expect = rule(feature, alphabet)
    short, prefix = ALPHABETS[alphabet]
    plate = read("clone_annotation_imgt.tsv")
    mixcr = [r for r in read("mixcr_clonotyping.tsv") if r["chains"] == CHAINS[chain]]
    plate_column = f"{chain}_{short}_{expect['target']['feature']}"
    mixcr_column = prefix + expect["reference"]["feature"]

    header = ["clonotypeKey", "sequence_0", "vGene_0", "jGene_0"]
    argv = [
        "match_clonotypes.py",
        "--target",
        write(tmp_path / "t.tsv", header, [[r["variantKey"], r[plate_column], r[f"{chain}_vGene"], r[f"{chain}_jGene"]] for r in plate]),
        "--reference",
        write(tmp_path / "r.tsv", header, [[r["cloneId"], r[mixcr_column], r["bestVGene"], r["bestJGene"]] for r in mixcr]),
        "--target-abundance",
        write(tmp_path / "ta.tsv", ["sampleId", "clonotypeKey", "abundance"], [["s", r["variantKey"], 1] for r in plate]),
        "--ref-abundance",
        write(tmp_path / "ra.tsv", ["sampleId", "clonotypeKey", "abundance"], [["s", r["cloneId"], r["readCount"]] for r in mixcr]),
    ]
    for name, flag in (
        ("toReference", "--to-reference"),
        ("toTarget", "--to-target"),
        ("targetMatchCount", "--target-match-count"),
        ("refMatchCount", "--ref-match-count"),
        ("stats", "--stats"),
    ):
        argv += [flag, str(tmp_path / f"{name}.tsv")]
    for side in ("target", "reference"):
        start, end = expect[side]["trim"]
        if trims and (start, end) != (0, 0):
            argv += [f"--{side}-trim", f"{start},{end}"]
    monkeypatch.setattr(sys, "argv", argv)
    mc.main()

    well = {r["variantKey"]: r["wells"] for r in plate}
    v_gene = {r["cloneId"]: r["bestVGene"] for r in mixcr}
    with open(tmp_path / "toTarget.tsv", newline="") as f:
        return {well[r["targetKey"]]: v_gene[r["referenceKey"]] for r in csv.DictReader(f, delimiter="\t")}


ALL_WELLS = {"P1 A01", "P1 B01", "P1 C01", "P1 D01", "P1 E01", "P1 F01"}


def v_genes_agree(matched: dict, chain: str) -> bool:
    plate = {r["wells"]: r[f"{chain}_vGene"] for r in read("clone_annotation_imgt.tsv")}
    return all(plate[w] == v for w, v in matched.items())


@pytest.mark.parametrize("chain", ["heavy", "light"])
@pytest.mark.parametrize("alphabet", ["nucleotide", "aminoacid"])
def test_cdr3_pairs_every_chain(tmp_path, monkeypatch, chain, alphabet):
    matched = match(tmp_path, monkeypatch, chain, "CDR3", alphabet)
    assert set(matched) == ALL_WELLS
    assert v_genes_agree(matched, chain)


@pytest.mark.parametrize("chain", ["heavy", "light"])
@pytest.mark.parametrize("alphabet", ["nucleotide", "aminoacid"])
def test_cdr3_without_the_cut_pairs_nothing(tmp_path, monkeypatch, chain, alphabet):
    assert match(tmp_path, monkeypatch, chain, "CDR3", alphabet, trims=False) == {}


@pytest.mark.parametrize("alphabet", ["nucleotide", "aminoacid"])
def test_whole_domain_pairs_every_full_chain_and_not_the_cut_one(tmp_path, monkeypatch, alphabet):
    heavy = match(tmp_path, monkeypatch, "heavy", "VDJRegion", alphabet)
    assert set(heavy) == ALL_WELLS - {"P1 F01"}
    assert v_genes_agree(heavy, "heavy")

    light = match(tmp_path, monkeypatch, "light", "VDJRegion", alphabet)
    assert set(light) == ALL_WELLS
    assert v_genes_agree(light, "light")


# On amino acids the whole domain needs no cut: MiXCR's in-frame domain is compared instead.
@pytest.mark.parametrize("chain", ["heavy", "light"])
def test_whole_domain_without_the_cut_pairs_nothing(tmp_path, monkeypatch, chain):
    assert match(tmp_path, monkeypatch, chain, "VDJRegion", "nucleotide", trims=False) == {}


def match_mixcr_as_target(tmp_path: Path, monkeypatch, chain: str, feature: str, alphabet: str) -> dict:
    """As `match`, with MiXCR's clonotypes as the target and the plate clones as the reference: the
    cut goes with the target. Returns the wells matched."""
    expect = rule(feature, alphabet, plate_as="reference")
    short, prefix = ALPHABETS[alphabet]
    plate = read("clone_annotation_imgt.tsv")
    mixcr = [r for r in read("mixcr_clonotyping.tsv") if r["chains"] == CHAINS[chain]]
    plate_column = f"{chain}_{short}_{expect['reference']['feature']}"
    mixcr_column = prefix + expect["target"]["feature"]
    header = ["clonotypeKey", "sequence_0", "vGene_0", "jGene_0"]
    argv = [
        "match_clonotypes.py",
        "--target",
        write(tmp_path / "t.tsv", header, [[r["cloneId"], r[mixcr_column], r["bestVGene"], r["bestJGene"]] for r in mixcr]),
        "--reference",
        write(tmp_path / "r.tsv", header, [[r["variantKey"], r[plate_column], r[f"{chain}_vGene"], r[f"{chain}_jGene"]] for r in plate]),
        "--target-abundance",
        write(tmp_path / "ta.tsv", ["sampleId", "clonotypeKey", "abundance"], [["s", r["cloneId"], r["readCount"]] for r in mixcr]),
        "--ref-abundance",
        write(tmp_path / "ra.tsv", ["sampleId", "clonotypeKey", "abundance"], [["s", r["variantKey"], 1] for r in plate]),
    ]
    for name, flag in (
        ("toReference", "--to-reference"),
        ("toTarget", "--to-target"),
        ("targetMatchCount", "--target-match-count"),
        ("refMatchCount", "--ref-match-count"),
        ("stats", "--stats"),
    ):
        argv += [flag, str(tmp_path / f"{name}.tsv")]
    assert expect["reference"]["trim"] == [0, 0]
    start, end = expect["target"]["trim"]
    if (start, end) != (0, 0):
        argv += ["--target-trim", f"{start},{end}"]
    monkeypatch.setattr(sys, "argv", argv)
    mc.main()

    well = {r["variantKey"]: r["wells"] for r in plate}
    with open(tmp_path / "toReference.tsv", newline="") as f:
        return {well[r["referenceKey"]] for r in csv.DictReader(f, delimiter="\t")}


@pytest.mark.parametrize("alphabet", ["nucleotide", "aminoacid"])
def test_mixcr_as_target_is_cut_on_its_own_side(tmp_path, monkeypatch, alphabet):
    assert match_mixcr_as_target(tmp_path, monkeypatch, "heavy", "CDR3", alphabet) == ALL_WELLS
    assert match_mixcr_as_target(tmp_path, monkeypatch, "heavy", "VDJRegion", alphabet) == ALL_WELLS - {"P1 F01"}
    assert match_mixcr_as_target(tmp_path, monkeypatch, "light", "VDJRegion", alphabet) == ALL_WELLS
