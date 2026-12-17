"""The tables the search for close matches compares, as the preparation step writes them.

Sequences and gene names are synthetic.
"""

import sys
from pathlib import Path

import polars as pl

import prepare_search as ps


def table(*rows: dict) -> pl.DataFrame:
    return pl.DataFrame(list(rows))


def chain(key, seq, v="IGHV1-1*01", j="IGHJ1*01"):
    return {"clonotypeKey": key, "sequence_0": seq, "vGene_0": v, "jGene_0": j}


def test_sequences_are_cut_upper_cased_and_measured():
    rows, skipped = ps.prepare(table(chain("k1", "tgtAAAACCCtgg")), (3, 3), "nucleotide", True)
    assert rows.to_dicts() == [
        {"clonotypeKey": "k1", "sequence": "AAAACCC", "vGene": "IGHV1-1", "jGene": "IGHJ1", "len": 7}
    ]
    assert skipped == {"empty": 0, "letters": 0, "genes": 0}


def test_a_nucleotide_outside_acgt_skips_the_row():
    rows, skipped = ps.prepare(
        table(chain("k1", "ACGN"), chain("k2", "ACG-"), chain("k3", "ACGU"), chain("k4", "ACGT")),
        None,
        "nucleotide",
        True,
    )
    assert rows["clonotypeKey"].to_list() == ["k4"]
    assert skipped["letters"] == 3


def test_an_amino_acid_outside_the_twenty_skips_the_row():
    rows, skipped = ps.prepare(
        table(chain("k1", "CAR*F"), chain("k2", "CAR_F"), chain("k3", "CARXF"), chain("k4", "CARWF")),
        None,
        "aminoacid",
        True,
    )
    assert rows["clonotypeKey"].to_list() == ["k4"]
    assert skipped["letters"] == 3


def test_a_row_without_a_v_or_j_gene_is_skipped_only_when_genes_must_match():
    chains = table(chain("k1", "ACGT", v=None), chain("k2", "ACGT", j=""), chain("k3", "ACGT"))
    with_genes, skipped = ps.prepare(chains, None, "nucleotide", True)
    assert with_genes["clonotypeKey"].to_list() == ["k3"]
    assert skipped["genes"] == 2

    without_genes, skipped = ps.prepare(chains, None, "nucleotide", False)
    assert without_genes.columns == ["clonotypeKey", "sequence", "len"]
    assert without_genes["clonotypeKey"].to_list() == ["k1", "k2", "k3"]
    assert skipped["genes"] == 0


def test_empty_chains_are_counted():
    # A single-cell clonotype without its secondary chains.
    chains = pl.DataFrame(
        {
            "clonotypeKey": ["k1", "k2"],
            "sequence_0": ["ACGT", "ACGA"],
            "sequence_1": [None, ""],
        }
    )
    rows, skipped = ps.prepare(chains, None, "nucleotide", False)
    assert rows["clonotypeKey"].to_list() == ["k1", "k2"]
    assert skipped["empty"] == 2


def test_main_writes_both_tables_the_skipped_counts_and_the_lengths_searched(tmp_path: Path, monkeypatch):
    target = tmp_path / "target.tsv"
    reference = tmp_path / "reference.tsv"
    table(chain("t1", "TGTAAAACCCTGG"), chain("t2", "TGTAANACCCTGG")).write_csv(target, separator="\t")
    table(chain("r1", "TAAAACCCT", v="IGHV1-1*02")).write_csv(reference, separator="\t")
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "prepare_search.py",
            "--target", str(target),
            "--reference", str(reference),
            "--alphabet", "nucleotide",
            "--target-trim", "3,3",
            "--reference-trim", "1,1",
            "--query", str(tmp_path / "query.tsv"),
            "--db", str(tmp_path / "db.tsv"),
            "--searched", str(tmp_path / "searched.tsv"),
        ],
    )
    ps.main()
    assert (tmp_path / "query.tsv").read_text() == "clonotypeKey\tsequence\tvGene\tjGene\tlen\nt1\tAAAACCC\tIGHV1-1\tIGHJ1\t7\n"
    assert (tmp_path / "db.tsv").read_text() == "clonotypeKey\tsequence\tvGene\tjGene\tlen\nr1\tAAAACCC\tIGHV1-1\tIGHJ1\t7\n"
    # t2 is skipped for its N, so the target's lengths are t1's alone.
    assert (tmp_path / "searched.tsv").read_text() == (
        "side\tempty\tletters\tgenes\tminLen\tmaxLen\ntarget\t0\t1\t0\t7\t7\nreference\t0\t0\t0\t7\t7\n"
    )


def test_an_empty_side_gives_an_empty_table(tmp_path: Path):
    # A side whose subset keeps no clonotype: the workflow writes its header only.
    (tmp_path / "empty.tsv").write_text("clonotypeKey\tsequence_0\tvGene_0\tjGene_0\n")
    rows, skipped = ps.prepare(ps.mc.read_tsv(str(tmp_path / "empty.tsv")), (3, 3), "nucleotide", True)
    assert rows.height == 0
    assert rows.columns == ["clonotypeKey", "sequence", "vGene", "jGene", "len"]
    assert skipped == {"empty": 0, "letters": 0, "genes": 0}
