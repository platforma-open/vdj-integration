---
'@platforma-open/milaboratories.vdj-integration': minor
'@platforma-open/milaboratories.vdj-integration.software': minor
---

Matching ignores letter case: sequences that differ only in case, such as MiXCR's bases filled in from the germline, which it writes in lower case, now match, also in the identical-sequences mode. Before, the identical-sequences mode kept them apart, so a block run again may find more matches on a region marked "(imputed)". Both modes now compare the same letters: with an identity of 1 they find the same pairs.
