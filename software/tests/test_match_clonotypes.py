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


def run(tmp_path: Path, monkeypatch, target, reference, target_abundance, ref_abundance, extra=(), replace=None):
    """Run the script's main() on these tables; return each output as the text the workflow reads.
    `replace` gives an input file of its own by flag name, such as `target`."""
    inputs = {
        "target": lambda: write_tsv(tmp_path / "target.tsv", target),
        "reference": lambda: write_tsv(tmp_path / "reference.tsv", reference),
        "target-abundance": lambda: write_tsv(tmp_path / "target_abundance.tsv", target_abundance),
        "ref-abundance": lambda: write_tsv(tmp_path / "ref_abundance.tsv", ref_abundance),
    }
    replace = replace or {}
    argv = ["match_clonotypes.py"]
    for flag, write in inputs.items():
        argv += [f"--{flag}", replace[flag] if flag in replace else write()]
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


def test_melt_chains_reads_genes_by_the_number_of_their_chain():
    # The headers the workflow writes for a single-cell side (chains.lib.tengo, tableColumns):
    # chains 1 and 3 are secondary, without genes.
    df = pl.DataFrame(
        {
            "clonotypeKey": ["c1"],
            "sequence_0": ["A1"], "vGene_0": ["VA"], "jGene_0": ["JA"],
            "sequence_1": ["A2"],
            "sequence_2": ["B1"], "vGene_2": ["VB"], "jGene_2": ["JB"],
            "sequence_3": ["B2"],
        }
    )
    assert sorted(mc.melt_chains(df, "target").rows()) == [
        ("c1", "A1", "VA", "JA"),
        ("c1", "A2", None, None),
        ("c1", "B1", "VB", "JB"),
        ("c1", "B2", None, None),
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
        "side\tmatched\ttotal\tsharedVGenes\tsharedJGenes",
        "target\t2\t3\t1\t1",
        "reference\t3\t3\t1\t1",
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
        "side\tmatched\ttotal\tsharedVGenes\tsharedJGenes", "target\t0\t1\t0\t1", "reference\t0\t1\t0\t1"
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
    assert out["stats"] == tsv("side\tmatched\ttotal\tsharedVGenes\tsharedJGenes", "target\t0\t1\t1\t1", "reference\t0\t1\t1\t1")


def test_a_candidate_without_abundance_comes_last(tmp_path, monkeypatch):
    # r1 has no abundance row. It used to win, with an empty confidence: sorting by abundance,
    # descending, put the null first.
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAA")],
        reference=[chain("r1", "AAAA"), chain("r2", "AAAA")],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r2", 5)),
    )
    assert out["toTarget"] == tsv("targetKey\treferenceKey\tlink", "t1\tr2\t1.0")


def test_a_tie_goes_to_the_smaller_key(tmp_path, monkeypatch):
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAA")],
        reference=[chain("r2", "AAAA"), chain("r1", "AAAA")],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r2", 5), ("s1", "r1", 5)),
    )
    assert out["toTarget"] == tsv("targetKey\treferenceKey\tlink", "t1\tr1\t0.5")


# Choosing the best candidate, both modes


def candidates(*rows):
    return pl.DataFrame(
        rows,
        schema={"targetKey": pl.Utf8, "referenceKey": pl.Utf8, "editDistance": pl.Int64, "identity": pl.Float64},
        orient="row",
    )


def ref_abundance(*rows):
    return pl.DataFrame(rows, schema={"clonotypeKey": pl.Utf8, "totalAbundance": pl.Int64}, orient="row")


def test_fewer_differences_win_over_abundance():
    best = mc.choose_best(
        candidates(("t1", "rare", 0, 1.0), ("t1", "common", 1, 0.9)),
        ref_abundance(("rare", 1), ("common", 1000)),
        "targetKey",
        "referenceKey",
    )
    assert best.select("referenceKey", "editDistance", "matchCount").rows() == [("rare", 0, 2)]


def test_confidence_counts_only_candidates_as_close_as_the_best_and_scales_by_identity():
    best = mc.choose_best(
        candidates(("t1", "a", 1, 0.9), ("t1", "b", 1, 0.9), ("t1", "c", 2, 0.8)),
        ref_abundance(("a", 30), ("b", 10), ("c", 1000)),
        "targetKey",
        "referenceKey",
    )
    assert best["referenceKey"].to_list() == ["a"]
    assert best["confidence"].to_list() == [pytest.approx(30 / 40 * 0.9)]


def test_confidence_of_exact_matches_is_best_over_all_candidates():
    best = mc.choose_best(
        candidates(("t1", "a", 0, 1.0), ("t1", "b", 0, 1.0)),
        ref_abundance(("a", 3), ("b", 1)),
        "targetKey",
        "referenceKey",
    )
    assert best["confidence"].to_list() == [0.75]


def test_a_pair_found_twice_keeps_its_fewest_differences():
    merged = mc.candidate_pairs(
        candidates(("t1", "r1", 0, 1.0)),
        candidates(("t1", "r1", 2, 0.9), ("t1", "r2", 1, 0.95)),
    )
    assert merged.rows() == [("t1", "r1", 0, 1.0), ("t1", "r2", 1, 0.95)]


# Trimming


def test_trim_cuts_both_ends_and_drops_what_has_nothing_left():
    df = pl.DataFrame({"clonotypeKey": ["c1", "c2", "c3"], "sequence": ["ABCDEFG", "ABC", "AB"]})
    kept, dropped = mc.trim_sequences(df, (1, 2))
    assert kept.rows() == [("c1", "BCDE")]
    assert dropped == 2


def test_trim_argument_takes_two_numbers():
    assert mc.parse_trim("3,0") == (3, 0)
    for bad in ("3", "3,-1", "a,1", "1,2,3"):
        with pytest.raises(Exception):
            mc.parse_trim(bad)


def test_trimmed_sides_match_on_what_is_left(tmp_path, monkeypatch):
    out = run(
        tmp_path,
        monkeypatch,
        # The target carries one extra codon at each end.
        target=[chain("t1", "TGTAAAACCCTGG"), chain("t2", "TG")],
        reference=[chain("r1", "TAAAACCCT")],
        target_abundance=abundance(("s1", "t1", 1), ("s1", "t2", 1)),
        ref_abundance=abundance(("s1", "r1", 1)),
        extra=["--target-trim", "3,3", "--reference-trim", "1,1"],
    )
    assert out["toTarget"] == tsv("targetKey\treferenceKey\tlink", "t1\tr1\t1.0")
    assert out["targetMatchCount"] == tsv("clonotypeKey\tmatchCount\tconfidence\teditDistance", "t1\t1\t1.0\t0")
    assert out["stats"] == tsv(
        "side\tmatched\ttotal\texact\tdropped\tminLen\tmaxLen\tsharedVGenes\tsharedJGenes",
        # Both sides compare 7 letters: what is left of t1 and of r1.
        "target\t1\t2\t1\t1\t7\t7\t1\t1",
        "reference\t1\t1\t1\t0\t7\t7\t1\t1",
    )


# Pairs from a file


def write_pairs(path: Path, rows: list[tuple]) -> str:
    """A pairs file as mitool writes it, from (query, hit, differences, length): sequences of that
    length, and the identity rounded to four digits."""
    pl.DataFrame(
        [(q, "A" * n, h, "A" * n, d, round(1 - d / n, 4)) for q, h, d, n in rows],
        schema=["query_id", "query_seq", "hit_id", "hit_seq", "edit_distance", "identity"],
        orient="row",
    ).write_csv(path, separator="\t")
    return str(path)


def test_pairs_add_close_matches_to_the_exact_ones(tmp_path, monkeypatch):
    pairs = write_pairs(
        tmp_path / "pairs.tsv",
        [
            ("t1", "r2", 1, 10),  # t1 also matches r1 exactly: the exact one wins
            ("t2", "r2", 1, 10),
            ("t2", "r9", 0, 10),  # r9 is not in the reference: left out
        ],
    )
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAA"), chain("t2", "CCCC")],
        reference=[chain("r1", "AAAA"), chain("r2", "AATA")],
        target_abundance=abundance(("s1", "t1", 1), ("s1", "t2", 3)),
        ref_abundance=abundance(("s1", "r1", 1), ("s1", "r2", 100)),
        extra=["--pairs", pairs],
    )
    assert out["toTarget"] == tsv(
        "targetKey\treferenceKey\tlink",
        "t1\tr1\t1.0",
        "t2\tr2\t0.9",
    )
    assert out["targetMatchCount"] == tsv(
        "clonotypeKey\tmatchCount\tconfidence\teditDistance",
        "t1\t2\t1.0\t0",
        "t2\t1\t0.9\t1",
    )
    # r2 has two close targets: t2 is the more abundant.
    assert out["refMatchCount"] == tsv(
        "clonotypeKey\tmatchCount\tconfidence\teditDistance",
        "r1\t1\t1.0\t0",
        "r2\t2\t0.675\t1",
    )
    assert out["stats"] == tsv(
        "side\tmatched\ttotal\texact\tdropped\tminLen\tmaxLen\tsharedVGenes\tsharedJGenes",
        "target\t2\t2\t1\t0\t4\t4\t1\t1",
        "reference\t2\t2\t1\t0\t4\t4\t1\t1",
    )


def test_one_identical_chain_gives_a_pair_no_differences_whatever_the_other_chain(tmp_path, monkeypatch):
    """Today's rule, pinned so that a change to it shows: two clonotypes with two chains are linked
    by any one chain, and the pair keeps the fewest differences of its chains. Here the light
    chains are identical and the heavy ones differ in every letter, yet the pair has 0 differences,
    confidence 1.0 and counts as exact."""
    light = {"sequence_1": "TTTTTTTTTT", "vGene_1": "IGKV1*01", "jGene_1": "IGKJ1*01"}
    out = run(
        tmp_path,
        monkeypatch,
        target=[{**chain("t1", "AAAAAAAAAA"), **light}],
        reference=[{**chain("r1", "CCCCCCCCCC"), **light}],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r1", 1)),
        extra=["--pairs", write_pairs(tmp_path / "pairs.tsv", [])],
    )
    assert out["toTarget"] == tsv("targetKey\treferenceKey\tlink", "t1\tr1\t1.0")
    assert out["targetMatchCount"] == tsv(
        "clonotypeKey\tmatchCount\tconfidence\teditDistance",
        "t1\t1\t1.0\t0",
    )
    assert out["stats"] == tsv(
        "side\tmatched\ttotal\texact\tdropped\tminLen\tmaxLen\tsharedVGenes\tsharedJGenes",
        "target\t1\t1\t1\t0\t10\t10\t2\t2",
        "reference\t1\t1\t1\t0\t10\t10\t2\t2",
    )


def test_two_chains_as_close_keep_the_identity_of_the_longer(tmp_path, monkeypatch):
    """Both chains of a pair are found with one difference: the longer chain, of the higher
    identity, gives the confidence, whichever row the pairs file lists first."""
    pairs = write_pairs(tmp_path / "pairs.tsv", [("t1", "r1", 1, 10), ("t1", "r1", 1, 20)])
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAA")],
        reference=[chain("r1", "CCCC")],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r1", 1)),
        extra=["--pairs", pairs],
    )
    assert out["targetMatchCount"] == tsv(
        "clonotypeKey\tmatchCount\tconfidence\teditDistance",
        "t1\t1\t0.95\t1",
    )


def test_pairs_without_any_match_still_write_every_column(tmp_path, monkeypatch):
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAA")],
        reference=[chain("r1", "CCCC")],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r1", 1)),
        extra=["--pairs", write_pairs(tmp_path / "pairs.tsv", [])],
    )
    assert out["toTarget"] == tsv("targetKey\treferenceKey\tlink")
    assert out["targetMatchCount"] == tsv("clonotypeKey\tmatchCount\tconfidence\teditDistance")
    assert out["stats"] == tsv(
        "side\tmatched\ttotal\texact\tdropped\tminLen\tmaxLen\tsharedVGenes\tsharedJGenes",
        "target\t0\t1\t0\t0\t4\t4\t1\t1",
        "reference\t0\t1\t0\t0\t4\t4\t1\t1",
    )


# Gene names


def test_shared_gene_names_ignore_alleles_and_empty_names():
    target = pl.DataFrame({"vGene": ["IGHV1-2*02", "IGHV3-23*01", None], "jGene": ["IGHJ4*02", "IGHJ6*01", ""]})
    reference = pl.DataFrame({"vGene": ["IGHV1-2*04", "IGHV4-34*01"], "jGene": ["IGHJ4*01", None]})
    assert mc.shared_gene_names(target, reference, "vGene") == 1
    assert mc.shared_gene_names(target, reference, "jGene") == 1


def test_genes_named_after_a_users_reference_share_nothing(tmp_path, monkeypatch):
    # mixcr-amplicon-alignment names genes after the headers of the user's reference.
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAA")],
        reference=[chain("r1", "AAAA", v="clone1_Vgene", j="clone1_Jgene")],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r1", 1)),
    )
    assert out["stats"] == tsv(
        "side\tmatched\ttotal\tsharedVGenes\tsharedJGenes",
        "target\t0\t1\t0\t0",
        "reference\t0\t1\t0\t0",
    )


# An empty side: a subset that keeps no clonotype, or an empty dataset


MITOOL_PAIRS_HEADER = "query_id\tquery_seq\thit_id\thit_seq\tedit_distance\tn_substitutions\tn_deletions\tn_insertions\tpenalty\tidentity\n"


def empty_side_tables(tmp_path: Path, empty: str) -> dict:
    """Tables with one side of a header only, as the workflow writes them for an empty subset."""
    header = "clonotypeKey\tsequence_0\tvGene_0\tjGene_0\n"
    (tmp_path / f"{empty}_empty.tsv").write_text(header)
    (tmp_path / f"{empty}_abundance_empty.tsv").write_text("sampleId\tclonotypeKey\tabundance\n")
    return {"path": str(tmp_path / f"{empty}_empty.tsv"), "abundance": str(tmp_path / f"{empty}_abundance_empty.tsv")}


@pytest.mark.parametrize("empty", ["target", "reference"])
@pytest.mark.parametrize("mode", ["exact", "fuzzy"])
def test_an_empty_side_writes_empty_outputs_and_true_statistics(tmp_path, monkeypatch, empty, mode):
    (tmp_path / "pairs.tsv").write_text(MITOOL_PAIRS_HEADER)
    extra = ["--pairs", str(tmp_path / "pairs.tsv")] if mode == "fuzzy" else []
    files = empty_side_tables(tmp_path, empty)
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAA")],
        reference=[chain("r1", "AAAA")],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r1", 1)),
        extra=extra,
        replace={empty: files["path"], ("target-abundance" if empty == "target" else "ref-abundance"): files["abundance"]},
    )
    assert out["toReference"] == tsv("referenceKey\ttargetKey\tlink")
    assert out["toTarget"] == tsv("targetKey\treferenceKey\tlink")
    other = "reference" if empty == "target" else "target"
    totals = {empty: 0, other: 1}
    if mode == "exact":
        assert out["targetMatchCount"] == tsv("clonotypeKey\tmatchCount\tconfidence")
        assert out["stats"] == tsv(
            "side\tmatched\ttotal\tsharedVGenes\tsharedJGenes",
            f"target\t0\t{totals['target']}\t0\t0",
            f"reference\t0\t{totals['reference']}\t0\t0",
        )
    else:
        assert out["targetMatchCount"] == tsv("clonotypeKey\tmatchCount\tconfidence\teditDistance")
        lengths = {empty: "\t", other: "4\t4"}
        assert out["stats"] == tsv(
            "side\tmatched\ttotal\texact\tdropped\tminLen\tmaxLen\tsharedVGenes\tsharedJGenes",
            f"target\t0\t{totals['target']}\t0\t0\t{lengths['target']}\t0\t0",
            f"reference\t0\t{totals['reference']}\t0\t0\t{lengths['reference']}\t0\t0",
        )


# What the search compared, from the preparation step


def test_the_search_gives_the_skipped_counts_and_the_lengths_compared(tmp_path, monkeypatch):
    # The preparation step skipped t2 for its N and searched t1 alone: the lengths are t1's,
    # not those of every sequence the side has.
    (tmp_path / "searched.tsv").write_text(
        "side\tempty\tletters\tgenes\tminLen\tmaxLen\ntarget\t1\t1\t0\t4\t4\nreference\t0\t0\t2\t6\t6\n"
    )
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAA"), chain("t2", "ACGNACGTAC")],
        reference=[chain("r1", "AAAAAA")],
        target_abundance=abundance(("s1", "t1", 1), ("s1", "t2", 1)),
        ref_abundance=abundance(("s1", "r1", 1)),
        extra=[
            "--pairs", write_pairs(tmp_path / "pairs.tsv", []),
            "--searched", str(tmp_path / "searched.tsv"),
        ],
    )
    assert out["stats"] == tsv(
        "side\tmatched\ttotal\texact\tdropped\tminLen\tmaxLen\tskippedEmpty\tskippedLetters\tskippedGenes\tsharedVGenes\tsharedJGenes",
        "target\t0\t2\t0\t0\t4\t4\t1\t1\t0\t1\t1",
        "reference\t0\t1\t0\t0\t6\t6\t0\t0\t2\t1\t1",
    )


def test_exact_lengths_leave_out_what_the_join_cannot_pair(tmp_path, monkeypatch):
    # With genes required, t2 has no V gene and is compared with nothing.
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "TAAAAT"), chain("t2", "TAAAAAAAAT", v=None)],
        reference=[chain("r1", "AAAA")],
        target_abundance=abundance(("s1", "t1", 1), ("s1", "t2", 1)),
        ref_abundance=abundance(("s1", "r1", 1)),
        extra=["--target-trim", "1,1"],
    )
    assert out["stats"].splitlines()[1].split("\t")[5:7] == ["4", "4"]


def test_confidence_takes_the_identity_from_the_differences_not_the_rounded_one(tmp_path, monkeypatch):
    # One difference in 6 letters: mitool writes 0.8333.
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAAAA")],
        reference=[chain("r1", "AAAAAC")],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r1", 1)),
        extra=["--pairs", write_pairs(tmp_path / "pairs.tsv", [("t1", "r1", 1, 6)])],
    )
    assert out["toTarget"] == tsv("targetKey\treferenceKey\tlink", f"t1\tr1\t{5 / 6}")


def test_a_pair_repeated_in_the_file_is_one_candidate(tmp_path, monkeypatch):
    # Two chains of t1 can find the same reference clonotype: mitool writes a row for each.
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAA")],
        reference=[chain("r1", "AAAC"), chain("r2", "AACC")],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r1", 1), ("s1", "r2", 1)),
        extra=["--pairs", write_pairs(tmp_path / "pairs.tsv", [("t1", "r1", 2, 4), ("t1", "r1", 1, 4), ("t1", "r2", 2, 4)])],
    )
    assert out["targetMatchCount"] == tsv("clonotypeKey\tmatchCount\tconfidence\teditDistance", "t1\t2\t0.75\t1")


def test_a_tie_without_abundance_goes_to_the_smaller_key(tmp_path, monkeypatch):
    # Neither candidate has an abundance row: the smaller key wins, and confidence is unknown.
    out = run(
        tmp_path,
        monkeypatch,
        target=[chain("t1", "AAAA")],
        reference=[chain("r2", "AAAA"), chain("r1", "AAAA")],
        target_abundance=abundance(("s1", "t1", 1)),
        ref_abundance=abundance(("s1", "r9", 1)),
    )
    assert out["toTarget"] == tsv("targetKey\treferenceKey\tlink", "t1\tr1\t")


def test_dropped_counts_chain_sequences_not_clonotypes(tmp_path, monkeypatch):
    # Both chains of t1 are too short for the cut: one clonotype, two sequences dropped.
    two_short = {**chain("t1", "AA"), "sequence_1": "CC", "vGene_1": "IGKV1*01", "jGene_1": "IGKJ1*01"}
    out = run(
        tmp_path,
        monkeypatch,
        target=[two_short, chain("t2", "TAAAAT")],
        reference=[chain("r1", "AAAA")],
        target_abundance=abundance(("s1", "t1", 1), ("s1", "t2", 1)),
        ref_abundance=abundance(("s1", "r1", 1)),
        extra=["--target-trim", "1,1"],
    )
    target = dict(zip(out["stats"].splitlines()[0].split("\t"), out["stats"].splitlines()[1].split("\t")))
    assert (target["matched"], target["total"], target["dropped"]) == ("1", "2", "2")
