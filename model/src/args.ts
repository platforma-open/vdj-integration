import { filterIdOf } from "./datasets";
import { defaultIdentity } from "./fuzzy";
import type { BlockArgs, BlockData } from "./index";

/**
 * The workflow's args, from incomplete data too, so the platform sees what the block references
 * before it can run; `argsIssues` keeps it from running. For complete data the args are what
 * they were when this projection threw on incomplete data, so results computed then stay fresh.
 */
export function argsOf(data: BlockData): BlockArgs {
  const targetFilter = filterIdOf(data.targetFilterRef);
  const referenceFilter = filterIdOf(data.referenceFilterRef);
  return {
    targetRef: data.targetRef,
    // Absent without a filter, so unfiltered args are unchanged.
    ...(targetFilter !== undefined && { targetFilter }),
    referenceRef: data.referenceRef,
    ...(referenceFilter !== undefined && { referenceFilter }),
    sequenceType: data.sequenceType,
    feature: data.feature,
    useGeneMatching: data.useGeneMatching,
    mem: data.mem,
    cpu: data.cpu,
    // Only a search for close matches adds keys, so exact args stay the same bytes.
    ...(data.matchingMode === "fuzzy" && {
      matchingMode: "fuzzy",
      identity:
        data.identityThreshold ??
        (data.feature === undefined ? undefined : defaultIdentity(data.feature)),
    }),
  };
}
