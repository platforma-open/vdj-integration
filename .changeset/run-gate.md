---
'@platforma-open/milaboratories.vdj-integration': minor
'@platforma-open/milaboratories.vdj-integration.model': minor
'@platforma-open/milaboratories.vdj-integration.ui': minor
'@platforma-open/milaboratories.vdj-integration.workflow': minor
---

Run stays off, and Settings says why, when the picked datasets cannot be matched: they share no matching region, share none in the chosen sequence type, the picked region is not one both have, or V and J genes must match and a dataset has no gene columns. When only amino-acid regions are shared, picking the datasets switches the sequence type to amino acid. Requires a Platforma Desktop version that supports block args issues.

A block set up without its UI, for example from a template, now stops before matching with the same reasons instead of finishing with no matches. Sequence and gene columns are paired by the chain they describe, not by the order the datasets list them in.

Results of single-cell pairs may change when the block runs again. Before, a single-cell dataset's sequence and gene columns were numbered each in the order the platform listed them, so a chain could be compared with the genes of another chain, or with none: with "Require matching V and J genes" on, such a chain matched nothing. Each chain is now compared with its own genes, so a run may find matches the previous one missed, or lose ones it made on the wrong genes. Bulk datasets, with one chain per clonotype, match as before.
