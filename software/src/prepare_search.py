"""Write the two tables `mitool search-all` compares: the target's sequences as the query, the
reference's as the database.

Each side's chains are melted into rows and cut where the border rules say, as the matching step
does, so the search compares the same strings the matching step joins on. Then each row is kept or
skipped. Per side, the step counts the skipped ones and measures the kept ones:

- empty: a chain without a sequence;
- letters: a sequence with a letter outside the alphabet's plain letters (A, C, G and T, or the
  20 amino acids). `search-all` stops the whole run on some letters, and takes others, such as N,
  as letters of their own, so that two reads with an N in one place would look identical;
- genes: with genes required to match, a row without a V or a J gene, which in the matching step
  matches nothing.

The lengths, the shortest and the longest sequence searched, are what the identity threshold is
applied to. A skipped row still matches where it is identical on both sides: the matching step joins
identical sequences on its own. Sequences are upper-cased and gene names lose the allele, as in
the matching step. The `len` column lets the search compare only sequences of one length, which is all
it can pair without indels, and keeps the search tree small.
"""

import argparse

import polars as pl

import match_clonotypes as mc

LETTERS = {
    "nucleotide": "ACGT",
    "aminoacid": "ACDEFGHIKLMNPQRSTVWY",
}

# The allele suffix of a gene name, as the matching step strips it (strip_allele).
ALLELE = r"\*\d+$"


def empty_sequences(df: pl.DataFrame) -> int:
    """Chains without a sequence: an empty or missing cell of a `sequence_i` column."""
    columns = [c for c in df.columns if c.startswith("sequence_")]
    return sum(df.select((pl.col(c).is_null() | (pl.col(c) == "")).sum()).item() for c in columns)


def prepare(
    df: pl.DataFrame,
    trim: tuple[int, int] | None,
    alphabet: str,
    use_genes: bool,
) -> tuple[pl.DataFrame, dict]:
    """One side's rows to search, and how many chains were skipped for each reason."""
    skipped = {"empty": empty_sequences(df)}
    rows, _ = mc.trim_sequences(mc.melt_chains(df, ""), trim)

    plain = rows.filter(pl.col("sequence").str.contains(f"^[{LETTERS[alphabet]}]+$"))
    skipped["letters"] = rows.height - plain.height
    rows = plain

    columns = ["clonotypeKey", "sequence"]
    if use_genes:
        rows = rows.with_columns(pl.col(g).cast(pl.Utf8).str.replace(ALLELE, "") for g in ("vGene", "jGene"))
        with_genes = rows.filter(
            pl.col("vGene").is_not_null() & (pl.col("vGene") != "") & pl.col("jGene").is_not_null() & (pl.col("jGene") != "")
        )
        skipped["genes"] = rows.height - with_genes.height
        rows = with_genes
        columns += ["vGene", "jGene"]
    else:
        skipped["genes"] = 0

    rows = rows.with_columns(pl.col("sequence").str.len_chars().alias("len"))
    return rows.select(columns + ["len"]), skipped


def lengths(rows: pl.DataFrame) -> dict:
    """The shortest and the longest sequence of a side's rows to search; empty for no rows."""
    return {"minLen": rows["len"].min(), "maxLen": rows["len"].max()}


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument("--target", required=True, help="Target chains TSV, as for the matching step")
    parser.add_argument("--reference", required=True, help="Reference chains TSV, as for the matching step")
    parser.add_argument("--alphabet", required=True, choices=sorted(LETTERS))
    parser.add_argument("--no-gene-matching", action="store_true", help="Keep rows without V or J genes")
    parser.add_argument("--target-trim", type=mc.parse_trim, help="S,E: as for the matching step")
    parser.add_argument("--reference-trim", type=mc.parse_trim, help="S,E: as for the matching step")
    parser.add_argument("--query", required=True, help="Output: the target's rows to search")
    parser.add_argument("--db", required=True, help="Output: the reference's rows to search in")
    parser.add_argument(
        "--searched", required=True, help="Output: per side, rows skipped for each reason and the lengths searched"
    )
    return parser.parse_args()


def main():
    args = parse_args()
    use_genes = not args.no_gene_matching
    query, target_skipped = prepare(mc.read_tsv(args.target), args.target_trim, args.alphabet, use_genes)
    db, reference_skipped = prepare(mc.read_tsv(args.reference), args.reference_trim, args.alphabet, use_genes)
    query.write_csv(args.query, separator="\t")
    db.write_csv(args.db, separator="\t")
    sides = [target_skipped | lengths(query), reference_skipped | lengths(db)]
    pl.DataFrame(
        {"side": ["target", "reference"], **{c: [side[c] for side in sides] for c in mc.SEARCHED_COLUMNS}},
        schema_overrides={c: pl.Int64 for c in mc.SEARCHED_COLUMNS},
    ).write_csv(args.searched, separator="\t")


if __name__ == "__main__":
    main()
