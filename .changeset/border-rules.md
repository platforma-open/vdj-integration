---
'@platforma-open/milaboratories.vdj-integration': minor
'@platforma-open/milaboratories.vdj-integration.model': minor
'@platforma-open/milaboratories.vdj-integration.ui': minor
'@platforma-open/milaboratories.vdj-integration.workflow': minor
'@platforma-open/milaboratories.vdj-integration.software': minor
---

A clone set numbered by a scheme (Clone Annotation) now matches MiXCR repertoires on the regions whose borders the block can even out, and the region list offers only those. Under IMGT, CDR3 drops MiXCR's extra codon at each end; FR1, CDR1, FR2 and CDR2 match as they are; the whole domain matches against MiXCR Clonotyping, without its last base in nucleotides and on its in-frame amino-acid sequence. Under Kabat or Chothia only the whole domain is offered. FR3, FR4 and the whole domain against MiXCR Amplicon Alignment, whose domain ends where the user's reference ends, are not offered. These rules hold for MiXCR's built-in gene library: with a library of the user's own, such as one MiXCR Amplicon Alignment builds from the user's sequences, the borders may sit elsewhere and a region match nothing, and the block cannot see it. Settings warns after a run when genes must match but the datasets share no V or no J gene name.
