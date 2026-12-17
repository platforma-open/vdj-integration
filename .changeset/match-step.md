---
'@platforma-open/milaboratories.vdj-integration.software': minor
---

The matching step picks among a clonotype's candidates by fewest differences, then highest abundance, then key, so ties always end the same way and a candidate without abundance no longer wins over one with it. New optional arguments: `--target-trim` and `--reference-trim` cut a number of characters from both ends of each sequence before comparing, and `--pairs` adds close pairs from a file to the identical ones; with any of them the match count files carry `editDistance` and the statistics carry `exact` and `dropped`.
