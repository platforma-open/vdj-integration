"""Behaviour of the matching step as the workflow runs it: exact matching, no optional arguments.

Sequences and gene names are synthetic.
"""

import sys
from pathlib import Path

import polars as pl
import pytest

import match_clonotypes as mc

# Each output file and the flag that names it.
OUTPUTS = {
    "toReference": "--to-reference",
    "toTarget": "--to-target",
    "targetMatchCount": "--target-match-count",
    "refMatchCount": "--ref-match-count",
    "stats": "--stats",
}


def write_tsv(path: Path, rows: list[dict]) -> str:
    pl.DataFrame(rows).write_csv(path, separator="\t")
    return str(path)


def run(tmp_path: Path, monkeypatch, target, reference, target_abundance, ref_abundance, extra=()):
    """Run the script's main() on these tables; return each output as the text the workflow reads."""
    argv = [
        "match_clonotypes.py",
        "--target", write_tsv(tmp_path / "target.tsv", target),
        "--reference", write_tsv(tmp_path / "reference.tsv", reference),
        "--target-abundance", write_tsv(tmp_path / "target_abundance.tsv", target_abundance),
        "--ref-abundance", write_tsv(tmp_path / "ref_abundance.tsv", ref_abundance),
    ]
    for name, flag in OUTPUTS.items():
        argv += [flag, str(tmp_path / f"{name}.tsv")]
    argv += list(extra)
    monkeypatch.setattr(sys, "argv", argv)
    mc.main()
    return {name: (tmp_path / f"{name}.tsv").read_text() for name in OUTPUTS}


def tsv(*lines: str) -> str:
    return "".join(line + "\n" for line in lines)


def chain(key, seq, v="IGHV1-1*01", j="IGHJ1*01"):
    return {"clonotypeKey": key, "sequence_0": seq, "vGene_0": v, "jGene_0": j}


def abundance(*rows):
    return [{"sampleId": s, "clonotypeKey": k, "abundance": a} for s, k, a in rows]


# melt_chains


def test_melt_chains_puts_each_chain_on_its_own_row():
    df = pl.DataFrame(
        {
            "clonotypeKey": ["c1", "c2"],
            "sequence_0": ["AAA", "CCC"],
            "vGene_0": ["V1", "V2"],
            "jGene_0": ["J1", "J2"],
            "sequence_1": ["GGG", None],
        }
    )
    melted = mc.melt_chains(df, "target")
    assert melted.rows() == [
        ("c1", "AAA", "V1", "J1"),
        ("c2", "CCC", "V2", "J2"),
        ("c1", "GGG", None, None),
    ]


def test_melt_chains_drops_empty_sequences():
    df = pl.DataFrame({"clonotypeKey": ["c1", "c2"], "sequence_0": ["", "AAA"]})
    assert mc.melt_chains(df, "target")["clonotypeKey"].to_list() == ["c2"]


# build_match_key


def test_match_key_ignores_alleles():
    df = pl.DataFrame({"sequence": ["AAA"], "vGene": ["IGHV1-2*02"], "jGene": ["IGHJ4*01"]})
    assert mc.build_match_key(df, True)["match_key"].to_list() == ["AAA|IGHV1-2|IGHJ4"]


def test_match_key_without_genes_is_the_sequence():
    df = pl.DataFrame({"sequence": ["AAA"], "vGene": [None], "jGene": ["IGHJ4*01"]})
    assert mc.build_match_key(df, False)["match_key"].to_list() == ["AAA"]


def test_match_key_with_a_missing_gene_is_null_so_the_row_never_matches():
    df = pl.DataFrame({"sequence": ["AAA"], "vGene": [None], "jGene": ["IGHJ4*01"]}).cast(pl.Utf8)
    assert mc.build_match_key(df, True)["match_key"].to_list() == [None]


# The whole step


def test_picks_the_most_abundant_candidate_and_writes_five_files(tmp_path, monkeypatch):
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAA"), chain("t2", "CCCC"), chain("t3", "GGGG")],
        reference=[chain("r1", "AAAA"), chain("r2", "AAAA", v="IGHV1-1*02"), chain("r3", "CCCC")],
        # Abundance is summed over samples: r2 has 10 + 20.
        target_abundance=abundance(("s1", "t1", 5), ("s1", "t2", 1), ("s1", "t3", 1)),
        ref_abundance=abundance(("s1", "r1", 10), ("s1", "r2", 10), ("s2", "r2", 20), ("s1", "r3", 4)),
    )
    assert out["toTarget"] == tsv(
        "targetKey\treferenceKey\tlink",
        "t1\tr2\t0.75",
        "t2\tr3\t1.0",
    )
    assert out["toReference"] == tsv(
        "referenceKey\ttargetKey\tlink",
        "r1\tt1\t1.0",
        "r2\tt1\t1.0",
        "r3\tt2\t1.0",
    )
    assert out["targetMatchCount"] == tsv(
        "clonotypeKey\tmatchCount\tconfidence",
        "t1\t2\t0.75",
        "t2\t1\t1.0",
    )
    assert out["refMatchCount"] == tsv(
        "clonotypeKey\tmatchCount\tconfidence",
        "r1\t1\t1.0",
        "r2\t1\t1.0",
        "r3\t1\t1.0",
    )
    assert out["stats"] == tsv(
        "side\tmatched\ttotal",
        "target\t2\t3",
        "reference\t3\t3",
    )


def test_one_shared_chain_links_two_chain_clonotypes(tmp_path, monkeypatch):
    heavy_light = {**chain("t1", "AAAA"), "sequence_1": "TTTT", "vGene_1": "IGKV1*01", "jGene_1": "IGKJ1*01"}
    other_light = {**chain("r1", "AAAA"), "sequence_1": "GGGG", "vGene_1": "IGKV1*01", "jGene_1": "IGKJ1*01"}
    out = run(
        tmp_path,
        monkeypatch,
        target=[heavy_light],
        reference=[other_light],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r1", 1)),
    )
    assert out["toTarget"] == tsv("targetKey\treferenceKey\tlink", "t1\tr1\t1.0")


def test_genes_must_match_unless_turned_off(tmp_path, monkeypatch):
    tables = dict(
        target=[chain("t1", "AAAA", v="IGHV1-1*01")],
        reference=[chain("r1", "AAAA", v="IGHV3-3*01")],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r1", 1)),
    )
    assert run(tmp_path, monkeypatch, **tables)["stats"] == tsv(
        "side\tmatched\ttotal", "target\t0\t1", "reference\t0\t1"
    )
    assert run(tmp_path, monkeypatch, **tables, extra=["--no-gene-matching"])["toTarget"] == tsv(
        "targetKey\treferenceKey\tlink", "t1\tr1\t1.0"
    )


def test_no_match_writes_headers_only(tmp_path, monkeypatch):
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAA")],
        reference=[chain("r1", "CCCC")],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r1", 1)),
    )
    assert out["toReference"] == tsv("referenceKey\ttargetKey\tlink")
    assert out["toTarget"] == tsv("targetKey\treferenceKey\tlink")
    assert out["targetMatchCount"] == tsv("clonotypeKey\tmatchCount\tconfidence")
    assert out["refMatchCount"] == tsv("clonotypeKey\tmatchCount\tconfidence")
    assert out["stats"] == tsv("side\tmatched\ttotal", "target\t0\t1", "reference\t0\t1")


def test_a_candidate_without_abundance_wins_and_gets_no_confidence(tmp_path, monkeypatch):
    # r1 has no abundance row. Sorting by abundance, descending, puts the null first.
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAA")],
        reference=[chain("r1", "AAAA"), chain("r2", "AAAA")],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r2", 5)),
    )
    assert out["toTarget"] == tsv("targetKey\treferenceKey\tlink", "t1\tr1\t")
