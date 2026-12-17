"""At identity 1 a search for close matches pairs only identical sequences, so the fuzzy mode must
give the pairs the exact mode gives, on rows each step handles on its own: letters in lower case,
letters the search skips, chains without genes, a clonotype with two chains, repeated sequences and
cut ends.

The search runs as mitool when the MITOOL environment variable names a command that starts it (see
test_close_matches.py); otherwise a stand-in pairs the rows of one bucket whose sequences are equal,
which is what `search-all --identity 1` does. Sequences and gene names are synthetic.
"""

import os
import shlex
import subprocess
import sys
from pathlib import Path

import polars as pl
import pytest

import match_clonotypes as mc
import prepare_search as ps

OUTPUTS = {
    "toReference": "--to-reference",
    "toTarget": "--to-target",
    "targetMatchCount": "--target-match-count",
    "refMatchCount": "--ref-match-count",
    "stats": "--stats",
}

V, J = "IGHV1-1*01", "IGHJ1*01"


def chains(key, *chain_list):
    """A clonotype's row: each chain is (sequence, V, J)."""
    row = {"clonotypeKey": key}
    for i, (seq, v, j) in enumerate(chain_list):
        row |= {f"sequence_{i}": seq, f"vGene_{i}": v, f"jGene_{i}": j}
    return row


# One extra letter at each end of every target sequence: the target is cut by 1,1.
TARGET = [
    chains("t1", ("TacgtacgtA", V, J)),  # lower case, as MiXCR writes imputed bases
    chains("t2", ("TACGNACGTA", V, J)),  # an N: the search skips it, the join pairs it
    chains("t3", ("TCCCCGGGGA", None, J)),  # no V gene: matches nothing when genes must match
    chains("t4", ("TGGGGAAAAA", V, J), ("TTTTTCCCCA", "IGKV1-1*01", "IGKJ1*01")),  # two chains
    chains("t5", ("TAACCGGTTA", V, J)),  # three identical reference candidates
    chains("t6", ("TCAGTCAGTA", V, J)),  # matches nothing
]
REFERENCE = [
    chains("r1", ("ACGTACGT", V, J)),
    chains("r2", ("ACGNACGT", V, J)),
    chains("r3", ("CCCCGGGG", V, J)),
    chains("r4", ("ttttcccc", "IGKV1-1*02", "IGKJ1*01")),  # the light chain of t4, in lower case
    chains("r5", ("AACCGGTT", V, J)),
    chains("r6", ("AACCGGTT", V, J)),
    chains("r7", ("aaccggtt", "IGHV1-1*02", J)),
]
TARGET_ABUNDANCE = [("t1", 1), ("t2", 1), ("t3", 1), ("t4", 2), ("t5", 1), ("t6", 1)]
REF_ABUNDANCE = [("r1", 5), ("r2", 1), ("r3", 1), ("r4", 1), ("r5", 3), ("r6", 3), ("r7", 2)]


def write_inputs(tmp_path: Path) -> list[str]:
    def table(name, rows):
        pl.DataFrame(rows).write_csv(tmp_path / name, separator="\t")
        return str(tmp_path / name)

    def abundance(name, rows):
        return table(name, [{"sampleId": "s", "clonotypeKey": k, "abundance": a} for k, a in rows])

    return [
        "--target", table("target.tsv", TARGET),
        "--reference", table("reference.tsv", REFERENCE),
        "--target-abundance", abundance("ta.tsv", TARGET_ABUNDANCE),
        "--ref-abundance", abundance("ra.tsv", REF_ABUNDANCE),
    ]


def match(tmp_path: Path, monkeypatch, inputs: list[str], extra: list[str]) -> dict:
    out = tmp_path / ("fuzzy" if "--pairs" in extra else "exact")
    out.mkdir()
    argv = ["match_clonotypes.py", *inputs]
    for name, flag in OUTPUTS.items():
        argv += [flag, str(out / f"{name}.tsv")]
    monkeypatch.setattr(sys, "argv", argv + extra)
    mc.main()
    return {name: pl.read_csv(out / f"{name}.tsv", separator="\t") for name in OUTPUTS}


def prepare(tmp_path: Path, monkeypatch, inputs: list[str], options: list[str], alphabet: str = "nucleotide") -> None:
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "prepare_search.py",
            "--target", inputs[1],
            "--reference", inputs[3],
            "--alphabet", alphabet,
            *options,
            "--query", str(tmp_path / "query.tsv"),
            "--db", str(tmp_path / "db.tsv"),
            "--searched", str(tmp_path / "searched.tsv"),
        ],
    )
    ps.main()


def search_identical(tmp_path: Path, use_genes: bool) -> None:
    """What `search-all --identity 1 --hits-only` writes: every pair of equal sequences of one bucket."""
    bucket = ["vGene", "jGene", "len"] if use_genes else ["len"]
    query = pl.read_csv(tmp_path / "query.tsv", separator="\t", infer_schema=False)
    db = pl.read_csv(tmp_path / "db.tsv", separator="\t", infer_schema=False)
    query.join(db, on=["sequence", *bucket], suffix="_db").select(
        pl.col("clonotypeKey").alias("query_id"),
        pl.col("sequence").alias("query_seq"),
        pl.col("clonotypeKey_db").alias("hit_id"),
        pl.col("sequence").alias("hit_seq"),
        pl.lit(0).alias("edit_distance"),
        pl.lit(1.0).alias("identity"),
    ).write_csv(tmp_path / "pairs.tsv", separator="\t")


def search_with_mitool(tmp_path: Path, use_genes: bool) -> None:
    subprocess.run(
        shlex.split(os.environ["MITOOL"])
        + [
            "search-all", str(tmp_path / "query.tsv"), str(tmp_path / "pairs.tsv"),
            "-a", "nt",
            "-d", str(tmp_path / "db.tsv"),
            "-c", "sequence",
            "--query-id-column", "clonotypeKey",
            "--db-id-column", "clonotypeKey",
            "--identity", "1",
            "--hits-only",
            "--bucket-by", "vGene,jGene,len" if use_genes else "len",
            "--threads", "2",
        ],
        capture_output=True,
        check=True,
    )


def both_modes(tmp_path: Path, monkeypatch, use_genes: bool, search) -> tuple[dict, dict]:
    inputs = write_inputs(tmp_path)
    options = ["--target-trim", "1,1"] + ([] if use_genes else ["--no-gene-matching"])
    exact = match(tmp_path, monkeypatch, inputs, options)
    prepare(tmp_path, monkeypatch, inputs, options)
    search(tmp_path, use_genes)
    fuzzy = match(
        tmp_path,
        monkeypatch,
        inputs,
        options + ["--pairs", str(tmp_path / "pairs.tsv"), "--searched", str(tmp_path / "searched.tsv")],
    )
    return exact, fuzzy


def assert_same_pairs(exact: dict, fuzzy: dict) -> None:
    for name in ("toTarget", "toReference"):
        assert fuzzy[name].equals(exact[name]), name
    for name in ("targetMatchCount", "refMatchCount"):
        assert fuzzy[name].select(exact[name].columns).equals(exact[name]), name
    # The lengths differ by design: a search measures only the sequences it searched.
    for column in ("matched", "total"):
        assert fuzzy["stats"][column].equals(exact["stats"][column]), column
    assert fuzzy["stats"]["exact"].equals(fuzzy["stats"]["matched"])


@pytest.mark.parametrize("use_genes", [True, False])
def test_identity_1_gives_the_exact_pairs(tmp_path, monkeypatch, use_genes):
    exact, fuzzy = both_modes(tmp_path, monkeypatch, use_genes, search_identical)
    assert_same_pairs(exact, fuzzy)
    # The rows above do what they are there for.
    matched = dict(exact["toTarget"].select("targetKey", "referenceKey").iter_rows())
    expected = {"t1": "r1", "t2": "r2", "t4": "r4", "t5": "r5"} | ({} if use_genes else {"t3": "r3"})
    assert matched == expected


@pytest.mark.skipif("MITOOL" not in os.environ, reason="MITOOL names no mitool command")
@pytest.mark.parametrize("use_genes", [True, False])
def test_identity_1_with_mitool_gives_the_exact_pairs(tmp_path, monkeypatch, use_genes):
    exact, fuzzy = both_modes(tmp_path, monkeypatch, use_genes, search_with_mitool)
    assert_same_pairs(exact, fuzzy)


def test_letter_case_does_not_keep_identical_sequences_apart():
    target = pl.DataFrame([chains("t1", ("acgtACGT", V, J))])
    reference = pl.DataFrame([chains("r1", ("ACGTacgt", V, J))])
    keyed = [mc.build_match_key(mc.melt_chains(df, ""), True) for df in (target, reference)]
    assert mc.exact_pairs(*keyed)[["targetKey", "referenceKey"]].rows() == [("t1", "r1")]


def test_a_stop_codon_the_search_skips_still_matches_where_identical(tmp_path, monkeypatch):
    # The search takes the 20 amino acids only; the join pairs the rest where identical.
    def table(name, rows):
        pl.DataFrame(rows).write_csv(tmp_path / name, separator="\t")
        return str(tmp_path / name)

    inputs = [
        "--target", table("target.tsv", [chains("t1", ("CAR*WF", V, J)), chains("t2", ("CARGWF", V, J))]),
        "--reference", table("reference.tsv", [chains("r1", ("CAR*WF", V, J)), chains("r2", ("CARAWF", V, J))]),
        "--target-abundance", table("ta.tsv", [{"sampleId": "s", "clonotypeKey": k, "abundance": 1} for k in ("t1", "t2")]),
        "--ref-abundance", table("ra.tsv", [{"sampleId": "s", "clonotypeKey": k, "abundance": 1} for k in ("r1", "r2")]),
    ]
    prepare(tmp_path, monkeypatch, inputs, [], "aminoacid")
    assert pl.read_csv(tmp_path / "query.tsv", separator="\t")["clonotypeKey"].to_list() == ["t2"]
    # t2 and r2 differ in one letter: the close pair the search would find.
    pl.DataFrame(
        [("t2", "CARGWF", "r2", "CARAWF", 1, 0.8333)],
        schema=["query_id", "query_seq", "hit_id", "hit_seq", "edit_distance", "identity"],
        orient="row",
    ).write_csv(tmp_path / "pairs.tsv", separator="\t")
    out = match(tmp_path, monkeypatch, inputs, ["--pairs", str(tmp_path / "pairs.tsv"), "--searched", str(tmp_path / "searched.tsv")])
    assert out["targetMatchCount"].select("clonotypeKey", "editDistance").rows() == [("t1", 0), ("t2", 1)]
