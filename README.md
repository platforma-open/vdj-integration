# VDJ Integration

Bring paired-chain and reference data onto a bulk repertoire. This Platforma block matches clonotypes between two V(D)J datasets — typically a deep bulk dataset and a smaller single-cell reference — so any property from the reference becomes available on the matched bulk clonotypes.

Open-source analysis block for Platforma, the biologics discovery platform by MiLaboratories. For the full no-code workflow, see [platforma.bio](https://platforma.bio/).

## What it does

Bulk and single-cell sequencing trade off against each other. Bulk gives depth — hundreds of thousands of clonotypes — but no chain pairing. Single-cell gives pairing but at a fraction of the scale. Antibody discovery usually wants both: the depth to find rare candidates and the pairing to express them.

This block bridges the two. It finds clonotypes present in both datasets and carries the reference's information onto the target. Matching runs on the widest sequence region the two datasets share — the full VDJ region when both have it, CDR3 otherwise — in nucleotide or amino acid alphabet, with optional V and J gene matching at gene level to tighten the criteria.

By default sequences match only when identical on the region. The block can also match sequences that differ in a few letters, such as a clone read on plates with a base-call error and its clonotype in a repertoire. The number of differences is reported for every match.

Ambiguity is handled explicitly rather than silently. When a target clonotype matches several reference candidates, the block picks the closest, then the most abundant, and reports a **confidence score**: 1.0 for a unique identical match (with two chains, identical on one of them), lower when the match was ambiguous or not identical. That means an uncertain match is visible in the data instead of indistinguishable from a certain one.

Once matched, *any* column from the reference becomes accessible on the matched target clonotypes — paired chains, liabilities, cluster labels, abundance — and usable in [Lead Selection](https://github.com/platforma-open/antibody-tcr-lead-selection), [Graph Maker](https://github.com/platforma-open/graph-maker), [MiXCR SHM Trees](https://github.com/platforma-open/mixcr-shm-trees), and the rest. A match summary reports how many clonotypes from each side were matched, so you can see the join's coverage before relying on it.

## Inputs & outputs

* **Input:** two V(D)J datasets — a **target** repertoire (typically bulk: deep, unpaired) and a **reference** repertoire (typically single-cell: paired, smaller). Both from any Platforma clonotyping or import block.
* **Output:** the match linking target clonotypes to reference clonotypes with a per-match confidence score, making every reference column available on matched target clonotypes downstream, plus a match summary.

## Specifications

| | |
|---|---|
| Block title in app | VDJ Integration |
| Matching | On the widest sequence region shared by both datasets (e.g. VDJRegion or CDR3): identical sequences, or also sequences that differ by substitutions up to an identity threshold |
| Close matches | Substitutions only; insertions and deletions are not searched for. Default identity 0.95 on CDR3 and 0.99 on the whole V domain: one and three substitutions on a typical length |
| Alphabet | Nucleotide or amino acid |
| Optional criteria | V and J gene matching at gene level |
| Ambiguity handling | Closest, then most abundant candidate selected; confidence score of 1.0 for unique identical matches (with two chains, identical on one of them), lower when ambiguous or not identical |
| Result | Any reference column becomes accessible on matched target clonotypes |
| Reporting | Match summary showing how many clonotypes matched from each side and, with close matches, how many of them have no differences; the number of differences of every match |

## Use cases

* **Add chain pairing to bulk data:** recover heavy–light pairing for bulk clonotypes that appear in a single-cell reference.
* **Depth plus pairing:** search deeply in bulk, then express only the candidates whose pairing is known.
* **Carry annotations across datasets:** bring liabilities, cluster labels, or scores computed on the reference onto the bulk repertoire.
* **Cross-timepoint tracking:** match a repertoire against a reference from another timepoint to follow specific clonotypes.
* **Validate a bulk hit:** confirm that a candidate found in bulk also appears in an independently sequenced reference.
* **Enable paired-chain downstream analysis:** make bulk clonotypes usable in blocks that need both chains.

## FAQ

### What is the difference between the target and reference dataset?

The target is the dataset you want to enrich — usually the deep bulk repertoire where your candidates live. The reference is the dataset carrying the extra information you want — usually a single-cell run with paired chains, or a dataset already annotated with properties you want to reuse.

### What does it match on?

The widest sequence region both datasets share, so the full VDJ region when both have it and CDR3 when that is all there is. You choose nucleotide or amino acid, and can optionally require V and J gene agreement as well.

Against a clone set numbered by a scheme, such as Clone Annotation's, the block offers only the regions whose borders it can even out with MiXCR's, and cuts MiXCR's sequences to match (for CDR3, one codon at each end). These rules hold for MiXCR's built-in gene library. With a library of the user's own — MiXCR Amplicon Alignment building one from the user's sequences, for instance — the borders may sit elsewhere, and a region can match nothing without the block being able to tell.

### What happens when a clonotype matches more than one candidate?

The candidate with the fewest differences is selected, and among equally close ones the most abundant. The confidence score is the selected candidate's abundance over that of all equally close candidates, times the identity of the match: 1 minus the differences over the length of the region compared. Two clonotypes with two chains, heavy and light, match when either chain matches; the other chain is not required to. When a pair is found on more than one chain, the chain with the fewest differences gives the identity and, among chains with as few, the one with the higher identity, which is the longer one. So the score drops below 1.0 when the match was ambiguous or not identical. Filtering on confidence lets you keep only unambiguous matches when that matters.

### What should I do with the confidence score?

Treat 1.0 as a unique, identical match. Lower values mean several reference clonotypes were plausible, or the match is close rather than identical. For anything where the wrong pairing would be expensive — expression, for instance — filter to unique matches. After a run that allows substitutions, filter on **Differences = 0** to keep only matches identical on the region; a run of identical sequences has no other matches.

With two chains, "identical" means one chain: the number of differences and the confidence are those of the closer chain, and the other chain may differ in any number of letters. A shared light chain, common among antibodies, is enough for 0 differences and a confidence of 1.0. Neither the filter on **Differences = 0** nor the confidence tells such a pair from one where both chains agree.

### Can it match sequences that are not identical?

Yes: under **Sequences match when**, choose **Allow substitutions** and, if needed, an identity. Identity is the share of the region's letters that agree; the settings show how many substitutions it allows on a typical length of the region. Insertions and deletions are not searched for, so a read with a missing or extra base still does not match. Sequences with letters other than plain bases or amino acids (such as N) are matched only where identical.

### What does a close match mean?

That the two sequences of the region differ in a few letters. It can be a read with base-call errors, and it can as well be a somatic mutant of the clone: a different member of its family, with its own binding. A match, close or identical, says nothing about the molecule outside the region compared.

### Which reference columns become available?

All of them. After matching, any column on the reference dataset — paired chain sequences, liabilities, cluster assignments, abundances, scores — is accessible on the matched target clonotypes in downstream blocks.

### How do I know if the join worked?

The match summary reports how many clonotypes matched from each side. Low coverage usually means the matching region or alphabet is too strict for the two datasets, or that they genuinely share little.

### Can I match amino acid instead of nucleotide?

Yes. Amino acid matching is more permissive, since it merges synonymous nucleotide variants — often what you want when the two datasets were produced by different pipelines.

## Part of the Platforma ecosystem

This block is part of [Platforma](https://platforma.bio/) by [MiLaboratories](https://github.com/milaboratory). Explore the other open-source blocks at [github.com/platforma-open](https://github.com/platforma-open) and the docs for antibody discovery at [docs.platforma.bio/biology-guides/antibody-discovery](https://docs.platforma.bio/biology-guides/antibody-discovery/).
