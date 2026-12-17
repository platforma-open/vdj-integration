import type { PColumnSpec } from "@platforma-sdk/model";

export type Alphabet = "nucleotide" | "aminoacid";

/** What the region list needs from one `pl7.app/vdj/sequence` column of a dataset. */
export type SequenceColumnFacts = {
  feature: string;
  alphabet: Alphabet;
  /** The scheme that drew the region's borders (`imgt`, `kabat`, ...), when the producer
   *  numbers regions; MiXCR's columns carry none. */
  numberingSchema?: string;
  /** Filled in from the germline rather than read. */
  imputed: boolean;
};

/** One entry of the region list. */
export type FeatureOption = { label: string; value: string; imputed: boolean };

/** The facts of a sequence column, or undefined when it names no region or alphabet. */
export function sequenceColumnFacts(spec: PColumnSpec): SequenceColumnFacts | undefined {
  const feature = spec.domain?.["pl7.app/vdj/feature"];
  const alphabet = spec.domain?.["pl7.app/alphabet"];
  if (!feature || (alphabet !== "nucleotide" && alphabet !== "aminoacid")) return undefined;
  const numberingSchema =
    spec.annotations?.["pl7.app/vdj/numberingSchema"] ??
    spec.domain?.["pl7.app/vdj/numberingSchema"];
  return {
    feature,
    alphabet,
    ...(numberingSchema !== undefined && { numberingSchema }),
    imputed: spec.annotations?.["pl7.app/vdj/imputed"] === "true",
  };
}

/**
 * The regions both datasets have in one alphabet, as the region list shows them: observed
 * regions first, then by `PRIORITY`, then by name. A region imputed on either side is marked and
 * goes after the observed ones; the UI never picks it by itself.
 */
export function sharedFeatures(
  target: readonly SequenceColumnFacts[],
  reference: readonly SequenceColumnFacts[],
  alphabet: Alphabet,
): FeatureOption[] {
  const targetFeatures = featuresOf(target, alphabet);
  const referenceFeatures = featuresOf(reference, alphabet);

  const shared: FeatureOption[] = [];
  for (const [feature, targetImputed] of targetFeatures) {
    const referenceImputed = referenceFeatures.get(feature);
    if (referenceImputed === undefined) continue;
    // Region border rules go here: a numbered side and a MiXCR side cut some regions at
    // different points, so such a pair hides or trims those regions.
    const imputed = targetImputed || referenceImputed;
    shared.push({ label: imputed ? `${feature} (imputed)` : feature, value: feature, imputed });
  }

  return shared.sort(
    (a, b) =>
      Number(a.imputed) - Number(b.imputed) ||
      priorityOf(a.value) - priorityOf(b.value) ||
      a.value.localeCompare(b.value),
  );
}

// Internals

const VDJ_REGION = "VDJRegion";

const PRIORITY: Record<string, number> = { VDJRegion: 0, VDJRegionInFrame: 1, CDR3: 2 };

const priorityOf = (feature: string): number => PRIORITY[feature] ?? 100;

/**
 * A side's regions in one alphabet, each with whether it is imputed. A region with an observed
 * column counts as observed.
 *
 * A side that numbers its regions also exports sequences of named sub-regions of a reference,
 * with no scheme. Those are not regions of the domain, so on such a side only columns with a
 * scheme count, and the whole domain (`VDJRegion`), which never carries one.
 */
function featuresOf(
  columns: readonly SequenceColumnFacts[],
  alphabet: Alphabet,
): Map<string, boolean> {
  const numbered = columns.some((c) => c.numberingSchema !== undefined);
  const features = new Map<string, boolean>();
  for (const column of columns) {
    if (column.alphabet !== alphabet) continue;
    if (numbered && column.numberingSchema === undefined && column.feature !== VDJ_REGION) continue;
    const imputed = features.get(column.feature);
    features.set(column.feature, (imputed ?? true) && column.imputed);
  }
  return features;
}
