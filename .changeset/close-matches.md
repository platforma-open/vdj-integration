---
'@platforma-open/milaboratories.vdj-integration': minor
'@platforma-open/milaboratories.vdj-integration.kind': minor
'@platforma-open/milaboratories.vdj-integration.model': minor
'@platforma-open/milaboratories.vdj-integration.ui': minor
'@platforma-open/milaboratories.vdj-integration.workflow': minor
'@platforma-open/milaboratories.vdj-integration.software': minor
---

Clonotypes can match on sequences that differ by a few substitutions, not only on identical ones: under "Sequences match when", choose "Allow substitutions" and, if needed, an identity threshold (by default 0.95 on CDR3 and 0.99 on the whole V domain). The search runs with mitool search-all, substitutions only: insertions and deletions are not searched for. Each match reports its number of differences, in the results table and as exported columns, and the summary says how many matches are identical. Blocks saved before keep matching identical sequences only, with the same results. Templates take the two new parameters, `matchingMode` and `identityThreshold`.
