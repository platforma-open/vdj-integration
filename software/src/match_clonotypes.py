import argparse
import re
import polars as pl


# The allele suffix of a gene name (*NN).
ALLELE = r"\*\d+$"


def strip_allele(gene: str | None) -> str:
    """Remove allele suffix (*NN) from gene name."""
    if gene is None:
        return ""
    return re.sub(ALLELE, "", gene)


def read_tsv(path: str) -> pl.DataFrame:
    return pl.read_csv(path, separator="\t")


def melt_chains(df: pl.DataFrame, prefix: str) -> pl.DataFrame:
    """Melt per-chain columns into rows.

    Input columns: clonotypeKey, sequence_0, vGene_0, jGene_0, sequence_1, vGene_1, jGene_1, ...
    Output columns: clonotypeKey, sequence, vGene, jGene

    Sequences are upper-cased, so that both modes compare letters alike: MiXCR writes bases filled
    in from the germline in lower case.
    """
    seq_cols = sorted([c for c in df.columns if c.startswith("sequence_")])
    if not seq_cols:
        return df.select("clonotypeKey").with_columns(
            pl.lit(None).alias("sequence"),
            pl.lit(None).alias("vGene"),
            pl.lit(None).alias("jGene"),
        )

    frames = []
    for seq_col in seq_cols:
        idx = seq_col.split("_")[-1]
        v_col = f"vGene_{idx}"
        j_col = f"jGene_{idx}"

        cols = ["clonotypeKey", seq_col]
        renames = {seq_col: "sequence"}
        if v_col in df.columns:
            cols.append(v_col)
            renames[v_col] = "vGene"
        if j_col in df.columns:
            cols.append(j_col)
            renames[j_col] = "jGene"

        chunk = df.select(cols).rename(renames)
        if "vGene" not in chunk.columns:
            chunk = chunk.with_columns(pl.lit(None).cast(pl.Utf8).alias("vGene"))
        if "jGene" not in chunk.columns:
            chunk = chunk.with_columns(pl.lit(None).cast(pl.Utf8).alias("jGene"))

        frames.append(chunk)

    melted = pl.concat(frames)
    # Drop rows where sequence is null
    melted = melted.filter(pl.col("sequence").is_not_null() & (pl.col("sequence") != ""))
    return melted.with_columns(pl.col("sequence").cast(pl.Utf8).str.to_uppercase())


def build_match_key(df: pl.DataFrame, use_gene_matching: bool = True) -> pl.DataFrame:
    """Add match_key column. When use_gene_matching is True, includes stripped V/J genes."""
    if use_gene_matching:
        df = df.with_columns(
            pl.col("vGene").map_elements(strip_allele, return_dtype=pl.Utf8).alias("vGene_stripped"),
            pl.col("jGene").map_elements(strip_allele, return_dtype=pl.Utf8).alias("jGene_stripped"),
        )
        df = df.with_columns(
            (pl.col("sequence") + "|" + pl.col("vGene_stripped") + "|" + pl.col("jGene_stripped")).alias("match_key")
        )
    else:
        df = df.with_columns(
            pl.col("sequence").alias("match_key")
        )
    return df


def shared_gene_names(target: pl.DataFrame, reference: pl.DataFrame, column: str) -> int:
    """How many gene names, without the allele, both sides have in `column`. Zero means that
    matching by genes cannot pair anything, as when one side names genes after a user's own
    reference library."""
    def names(df: pl.DataFrame) -> set[str]:
        return {strip_allele(g) for g in df[column].drop_nulls().to_list()} - {""}
    return len(names(target) & names(reference))


def aggregate_abundance(path: str) -> pl.DataFrame:
    """Read per-sample abundance TSV and sum across samples per clonotype. Abundance is read as a
    number even from a file with no rows, which would otherwise give it as text."""
    df = pl.read_csv(path, separator="\t", schema_overrides={"abundance": pl.Float64})
    return df.group_by("clonotypeKey").agg(
        pl.col("abundance").sum().alias("totalAbundance")
    )


def parse_trim(text: str) -> tuple[int, int]:
    """`S,E`: how many characters to cut from the start and from the end of a sequence."""
    parts = text.split(",")
    if len(parts) != 2 or not all(p.strip().isdigit() for p in parts):
        raise argparse.ArgumentTypeError(f"expected two non-negative integers S,E, got {text!r}")
    return int(parts[0]), int(parts[1])


def trim_sequences(df: pl.DataFrame, trim: tuple[int, int] | None) -> tuple[pl.DataFrame, int]:
    """Cut `trim` characters off both ends of each sequence before comparing.

    A sequence with nothing left after the cut is dropped: as an empty string it would equal every
    other emptied one. Returns the rows kept and the number dropped.
    """
    if trim is None:
        return df, 0
    start, end = trim
    length = pl.col("sequence").str.len_chars()
    kept = df.filter(length > start + end).with_columns(
        pl.col("sequence").str.slice(start, length - start - end)
    )
    return kept, df.height - kept.height


def exact_pairs(target_keyed: pl.DataFrame, ref_keyed: pl.DataFrame) -> pl.DataFrame:
    """Clonotype pairs sharing a match key: any one chain in common links them."""
    return target_keyed.select(["clonotypeKey", "match_key"]).join(
        ref_keyed.select(["clonotypeKey", "match_key"]),
        on="match_key",
        suffix="_ref"
    ).select([
        pl.col("clonotypeKey").alias("targetKey"),
        pl.col("clonotypeKey_ref").alias("referenceKey"),
        pl.lit(0, dtype=pl.Int64).alias("editDistance"),
        pl.lit(1.0, dtype=pl.Float64).alias("identity"),
    ]).unique()


# The pairs file: one row per pair of close sequences, as `mitool search-all` writes it, the query
# from the target and the hit from the reference. Its column names, and what they become here.
PAIRS_COLUMNS = {
    "query_id": "targetKey",
    "query_seq": "querySequence",
    "hit_id": "referenceKey",
    "hit_seq": "hitSequence",
    "edit_distance": "editDistance",
}


def read_pairs(path: str, target_keys: pl.Series, reference_keys: pl.Series) -> pl.DataFrame:
    """Pairs from the file, keyed as the datasets are, for clonotypes both datasets have.

    The identity of a pair is 1 − differences / the longer sequence's length, as mitool counts it.
    It is computed here: the file rounds it to four digits. The file is read in batches, so that
    only the lengths of its sequences, not the sequences, are held for every pair; the keys are
    checked by joins, which keep it in batches where `is_in` would not.
    """
    pairs = (
        pl.scan_csv(
            path,
            separator="\t",
            schema_overrides={column: pl.Utf8 for column in PAIRS_COLUMNS} | {"edit_distance": pl.Int64},
        )
        .select(list(PAIRS_COLUMNS))
        .rename(PAIRS_COLUMNS)
    )
    longer = pl.max_horizontal(pl.col("querySequence").str.len_chars(), pl.col("hitSequence").str.len_chars())
    return (
        pairs.select(
            pl.col("targetKey").cast(target_keys.dtype),
            pl.col("referenceKey").cast(reference_keys.dtype),
            pl.col("editDistance"),
            (1 - pl.col("editDistance") / longer).alias("identity"),
        )
        .join(target_keys.to_frame("targetKey").lazy(), on="targetKey", how="semi")
        .join(reference_keys.to_frame("referenceKey").lazy(), on="referenceKey", how="semi")
        .collect(engine="streaming")
    )


def candidate_pairs(*sources: pl.DataFrame) -> pl.DataFrame:
    """One row per (targetKey, referenceKey): the fewest differences any source found for it and,
    among rows with as few, the highest identity. Two chains of a pair can each be found with one
    difference; the longer chain has the higher identity, and its row is kept."""
    return pl.concat(sources).sort(
        ["targetKey", "referenceKey", "editDistance", "identity"],
        descending=[False, False, False, True],
    ).group_by(["targetKey", "referenceKey"], maintain_order=True).first()


def rank_candidates(candidates: pl.DataFrame, own: str, other: str) -> pl.DataFrame:
    """Each `own` clonotype's candidates, best first: fewest differences, then the most abundant,
    then by key, so that a tie always ends the same way. A candidate without abundance comes last."""
    return candidates.sort(
        [own, "editDistance", "abundance", other],
        descending=[False, False, True, False],
        nulls_last=True,
    )


def confidence(ranked: pl.DataFrame, own: str) -> pl.DataFrame:
    """How far the best candidate stands out, per `own` clonotype.

    The best candidate's abundance over the abundance of every candidate as close as it is, times
    the best pair's identity. With exact matches alone every candidate is at distance 0 with
    identity 1, so this is the best abundance over all candidates' abundance; a close match stays
    under 1.0, which is kept for an exact and unique one.
    """
    closest = ranked.filter(pl.col("editDistance") == pl.col("editDistance").min().over(own))
    return closest.group_by(own, maintain_order=True).agg(
        (pl.col("abundance").first() / pl.col("abundance").sum() * pl.col("identity").first()).alias("confidence")
    )


def choose_best(candidates: pl.DataFrame, abundance: pl.DataFrame, own: str, other: str) -> pl.DataFrame:
    """The best candidate of each `own` clonotype, ranked by the abundance of the `other` side:
    `own`, `other`, `editDistance`, `matchCount` (all its candidates), `confidence`."""
    ranked = rank_candidates(
        candidates.join(
            abundance.rename({"clonotypeKey": other, "totalAbundance": "abundance"}), on=other, how="left"
        ),
        own,
        other,
    )
    best = ranked.group_by(own, maintain_order=True).agg(
        pl.col(other).first(),
        pl.col("editDistance").first(),
        pl.col(other).count().alias("matchCount"),
    )
    return best.join(confidence(ranked, own), on=own)


def write_links(best: pl.DataFrame, own: str, other: str, path: str):
    """A linker file: one row per clonotype, its best candidate and the confidence as link."""
    best.select([
        pl.col(own),
        pl.col(other),
        pl.col("confidence").alias("link")
    ]).sort(own, other).write_csv(path, separator="\t")


def write_match_count(best: pl.DataFrame, own: str, path: str, extended: bool):
    """Per matched clonotype: the number of candidates, the confidence and, in the extended output,
    the differences from the best candidate."""
    columns = ["clonotypeKey", "matchCount", "confidence"] + (["editDistance"] if extended else [])
    best.rename({own: "clonotypeKey"}).select(columns).sort("clonotypeKey").write_csv(path, separator="\t")


def write_stats(path: str, sides: list[dict], extended: bool, searched: bool):
    """Per side: clonotypes matched and in total. In the extended output also the clonotypes whose
    best match is exact (with two chains, on one of them), the chain sequences dropped by trimming (`dropped`), and the shortest and
    the longest sequence compared (`minLen`, `maxLen`). With a search, the lengths are those of the
    sequences it searched, which its identity threshold is applied to, and the chain sequences it
    skipped are counted by reason (`skipped*`, see prepare_search.py). `matched`, `total` and
    `exact` count clonotypes; `dropped` and `skipped*` count chain sequences, so a clonotype with two
    chains counts twice there. Then the number of V and J gene names the sides share, the same on
    both rows."""
    columns = (
        ["side", "matched", "total"]
        + (["exact", "dropped", "minLen", "maxLen"] if extended else [])
        + ([f"skipped{reason.capitalize()}" for reason in SKIPPED_REASONS] if searched else [])
        + ["sharedVGenes", "sharedJGenes"]
    )
    pl.DataFrame({column: [side[column] for side in sides] for column in columns}).write_csv(path, separator="\t")


# The reasons the preparation step skips a chain sequence for, and the columns of its
# `--searched` file after `side`: a count per reason, then the lengths of the sequences searched.
SKIPPED_REASONS = ["empty", "letters", "genes"]
SEARCHED_COLUMNS = SKIPPED_REASONS + ["minLen", "maxLen"]


def read_searched(path: str) -> dict[str, dict]:
    """What the search compared, per side: the chain sequences skipped for each reason, as the
    statistics name them, and the shortest and the longest sequence searched."""
    rows = pl.read_csv(path, separator="\t", schema_overrides={c: pl.Int64 for c in SEARCHED_COLUMNS}).to_dicts()
    return {
        row["side"]: {
            **{f"skipped{reason.capitalize()}": row[reason] for reason in SKIPPED_REASONS},
            "minLen": row["minLen"],
            "maxLen": row["maxLen"],
        }
        for row in rows
    }


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument("--target", required=True, help="Path to target TSV")
    parser.add_argument("--reference", required=True, help="Path to reference TSV")
    parser.add_argument("--target-abundance", required=True, help="Path to target abundance TSV")
    parser.add_argument("--ref-abundance", required=True, help="Path to reference abundance TSV")
    parser.add_argument("--to-reference", required=True, help="Output path for toReference linker")
    parser.add_argument("--to-target", required=True, help="Output path for toTarget linker")
    parser.add_argument("--target-match-count", required=True, help="Output path for target match counts")
    parser.add_argument("--ref-match-count", required=True, help="Output path for reference match counts")
    parser.add_argument("--stats", required=True, help="Output path for match statistics")
    parser.add_argument("--no-gene-matching", action="store_true", help="Match by sequence only, ignoring V/J genes")
    parser.add_argument("--pairs", help="TSV of close pairs to match on besides the identical sequences")
    parser.add_argument("--target-trim", type=parse_trim, help="S,E: cut S characters from the start and E from the end of target sequences")
    parser.add_argument("--reference-trim", type=parse_trim, help="S,E: as --target-trim, for the reference")
    parser.add_argument("--searched", help="TSV of what the search for close matches compared, per side (prepare_search.py)")
    return parser.parse_args()


def main():
    args = parse_args()
    # Columns beyond those the block has always read appear only with the arguments that give them meaning.
    extended = args.pairs is not None or args.target_trim is not None or args.reference_trim is not None

    target_df = read_tsv(args.target)
    ref_df = read_tsv(args.reference)

    # Read and aggregate abundance per clonotype (sum across samples)
    target_abundance = aggregate_abundance(args.target_abundance)
    ref_abundance = aggregate_abundance(args.ref_abundance)

    # Melt per-chain columns into rows, then trim them
    target_melted, target_dropped = trim_sequences(melt_chains(target_df, "target"), args.target_trim)
    ref_melted, ref_dropped = trim_sequences(melt_chains(ref_df, "reference"), args.reference_trim)

    # Build match keys
    use_genes = not args.no_gene_matching
    target_keyed = build_match_key(target_melted, use_genes)
    ref_keyed = build_match_key(ref_melted, use_genes)

    # Identical sequences always match; the pairs file adds close ones
    sources = [exact_pairs(target_keyed, ref_keyed)]
    if args.pairs is not None:
        sources.append(read_pairs(args.pairs, target_df["clonotypeKey"], ref_df["clonotypeKey"]))
    candidates = candidate_pairs(*sources)

    # Target -> reference ranks by reference abundance, and the other way round
    target_best = choose_best(candidates, ref_abundance, "targetKey", "referenceKey")
    ref_best = choose_best(candidates, target_abundance, "referenceKey", "targetKey")

    write_links(ref_best, "referenceKey", "targetKey", args.to_reference)
    write_links(target_best, "targetKey", "referenceKey", args.to_target)
    write_match_count(target_best, "targetKey", args.target_match_count, extended)
    write_match_count(ref_best, "referenceKey", args.ref_match_count, extended)

    shared_genes = {
        "sharedVGenes": shared_gene_names(target_melted, ref_melted, "vGene"),
        "sharedJGenes": shared_gene_names(target_melted, ref_melted, "jGene"),
    }

    searched = read_searched(args.searched) if args.searched is not None else {}

    def side(name, df, keyed, best, dropped):
        # The sequences compared: those the join can pair, unless a search says what it compared.
        lengths = keyed.filter(pl.col("match_key").is_not_null())["sequence"].str.len_chars()
        return {
            "side": name,
            "matched": best.height,
            "total": df["clonotypeKey"].n_unique(),
            "exact": best.filter(pl.col("editDistance") == 0).height,
            "dropped": dropped,
            "minLen": lengths.min(),
            "maxLen": lengths.max(),
            **searched.get(name, {}),
            **shared_genes,
        }

    write_stats(
        args.stats,
        [
            side("target", target_df, target_keyed, target_best, target_dropped),
            side("reference", ref_df, ref_keyed, ref_best, ref_dropped),
        ],
        extended,
        args.searched is not None,
    )


if __name__ == "__main__":
    main()
