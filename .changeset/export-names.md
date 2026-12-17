---
'@platforma-open/milaboratories.vdj-integration': patch
'@platforma-open/milaboratories.vdj-integration.workflow': patch
---

Exported columns keep their names from run to run. The match count and confidence columns are now always `confidence1`, `matchCount2` (target) and `confidence3`, `matchCount4` (reference); before, each run could swap the numbers within a pair, so a block below or a project template that saved a name could get the other column. The columns of the results table are named the same way.
