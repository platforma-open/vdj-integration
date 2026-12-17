---
'@platforma-open/milaboratories.vdj-integration': minor
'@platforma-open/milaboratories.vdj-integration.model': minor
'@platforma-open/milaboratories.vdj-integration.ui': minor
'@platforma-open/milaboratories.vdj-integration.workflow': minor
---

Accept clone sets keyed by `pl7.app/variantKey` (for example Clone Annotation's) as target or reference.

The matching region list now shows only the regions both picked datasets have; before, a region of any dataset in the project could appear. A region filled in from the germline is marked "(imputed)", listed after the observed ones and never picked automatically. On opening the block, a saved region that the picked pair does not share is replaced by the first shared observed region. On a dataset that numbers its regions, sequences of named reference sub-regions are not offered as matching regions.
