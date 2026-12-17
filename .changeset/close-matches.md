---
'@platforma-open/milaboratories.vdj-integration': minor
'@platforma-open/milaboratories.vdj-integration.kind': minor
'@platforma-open/milaboratories.vdj-integration.model': minor
'@platforma-open/milaboratories.vdj-integration.ui': minor
'@platforma-open/milaboratories.vdj-integration.workflow': minor
'@platforma-open/milaboratories.vdj-integration.software': minor
---

Clonotypes can match on sequences that differ by a few substitutions, not only on identical ones: under "Sequences match when", choose "Allow substitutions" and, if needed, an identity threshold (by default 0.95 on CDR3 and 0.99 on the whole V domain). The search runs with mitool search-all, substitutions only: insertions and deletions are not searched for. Each match reports its number of differences, in the results table and as exported columns, and the summary says how many matches have none. Clonotypes with two chains match on either chain, as before, and report the closer chain's differences: 0 means one chain is identical, while the other may differ in any number of letters. Blocks saved before keep matching identical sequences only, but a run may give other results than before in three cases: a candidate without abundance no longer wins over one with it; among candidates none of which has abundance, the one with the smaller key wins, where before the pick was arbitrary; and single-cell pairs compare each chain with its own genes (see the Run-gate change). Sequences that differ only in letter case now match as well (see the letter-case change). After an identical-sequences run that matched nothing, Settings points to "Allow substitutions". Templates take the two new parameters, `matchingMode` and `identityThreshold`.
