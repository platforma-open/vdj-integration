---
'@platforma-open/milaboratories.vdj-integration': patch
'@platforma-open/milaboratories.vdj-integration.workflow': patch
---

Exported columns keep their names from run to run. The match count and confidence columns are now always `confidence1`, `matchCount2` (target) and `confidence3`, `matchCount4` (reference). Before, each run numbered the two columns of a side in either order, so a name saved by a block below or a project template, such as `matchCount1`, could be gone after the next run, leaving the reference to it dangling; `link0` never changed.

Once, on updating: a block below that saved `matchCount1`, `confidence2`, `matchCount3` or `confidence4` loses that input and needs the column picked again. The columns of the results table are now named by their own headers, so their names no longer shift with the mode, the number of chains or the gene columns; the saved state of the results table (hidden, sorted and filtered columns) is reset once.
