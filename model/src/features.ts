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
  /** The chain the column describes, as the workflow pairs columns by it: its chain and chain
   *  index domains, both empty for a column with neither (a bulk dataset has one chain per row). */
  chain: string;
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
    chain: `${spec.domain?.["pl7.app/vdj/scClonotypeChain"] ?? ""}/${spec.domain?.["pl7.app/vdj/scClonotypeChain/index"] ?? ""}`,
  };
}

/** What the border rules need to know about one side. */
export type SideBorders = {
  /** The scheme that numbered the side's regions; undefined for a side that numbers none
   *  (a MiXCR side). */
  numberingSchema?: string;
  /**
   * The side has an amino-acid `VDJRegionInFrame` column. Of the MiXCR producers only
   * mixcr-clonotyping exports one, always alongside its `VDJRegion`, and its regions end where the
   * germline J ends. mixcr-amplicon-alignment ends them where the user's reference ends.
   */
  inFrame: boolean;
};

/** The region one side is matched on: its column's feature and how many characters to cut from
 *  the start and from the end of each sequence. */
export type SideRegion = { feature: string; trim: readonly [number, number] };

export type RegionMatch = { target: SideRegion; reference: SideRegion };

/** The border facts of a side, from its sequence columns. */
export function sideBorders(columns: readonly SequenceColumnFacts[]): SideBorders {
  const numberingSchema = columns.find((c) => c.numberingSchema !== undefined)?.numberingSchema;
  return {
    ...(numberingSchema !== undefined && { numberingSchema }),
    inFrame: columns.some((c) => c.alphabet === "aminoacid" && c.feature === VDJ_REGION_IN_FRAME),
  };
}

/**
 * How the two sides are matched on a region of the list, or undefined when their borders of it
 * differ in a way the block cannot even out. The workflow holds a copy of these rules
 * (`workflow/src/borders.lib.tengo`); both are tested on the cases of
 * `workflow/src/borders.test.tengo`.
 *
 * Sides that number nothing match by name, as they always did. Two numbered sides match by name
 * under one scheme, and on the whole domain alone under two. A numbered side against a MiXCR side
 * follows `NUMBERED_VS_MIXCR`.
 */
export function regionMatch(
  target: SideBorders,
  reference: SideBorders,
  feature: string,
  alphabet: Alphabet,
): RegionMatch | undefined {
  const asIs: SideRegion = { feature, trim: NO_TRIM };
  const targetSchema = target.numberingSchema;
  const referenceSchema = reference.numberingSchema;

  if (targetSchema === undefined && referenceSchema === undefined)
    return { target: asIs, reference: asIs };
  if (targetSchema !== undefined && referenceSchema !== undefined)
    return targetSchema === referenceSchema || feature === VDJ_REGION
      ? { target: asIs, reference: asIs }
      : undefined;

  const schema = targetSchema ?? referenceSchema;
  const mixcr = targetSchema === undefined ? target : reference;
  const rule = NUMBERED_VS_MIXCR[feature]?.[alphabet];
  if (rule === undefined || schema === undefined) return undefined;
  if (!(SCHEMES_OF[feature] ?? ["imgt"]).includes(schema)) return undefined;
  if (rule.germlineJEnd && !mixcr.inFrame) return undefined;

  const numberedSide: SideRegion = { feature, trim: rule.numberedTrim ?? NO_TRIM };
  const mixcrSide: SideRegion = {
    feature: rule.mixcrFeature ?? feature,
    trim: rule.mixcrTrim ?? NO_TRIM,
  };
  return targetSchema === undefined
    ? { target: mixcrSide, reference: numberedSide }
    : { target: numberedSide, reference: mixcrSide };
}

/**
 * The regions the two datasets can be matched on in one alphabet, as the region list shows them:
 * observed regions first, then by `PRIORITY`, then by name. A region is listed under the name it
 * has on a numbered side; `regionMatch` says which column each side then gives. A region imputed
 * on either side is marked and goes after the observed ones; the UI never picks it by itself.
 */
export function sharedFeatures(
  target: readonly SequenceColumnFacts[],
  reference: readonly SequenceColumnFacts[],
  alphabet: Alphabet,
): FeatureOption[] {
  const targetFeatures = featuresOf(target, alphabet);
  const referenceFeatures = featuresOf(reference, alphabet);
  const targetBorders = sideBorders(target);
  const referenceBorders = sideBorders(reference);

  const shared: FeatureOption[] = [];
  for (const feature of new Set([...targetFeatures.keys(), ...referenceFeatures.keys()])) {
    const match = regionMatch(targetBorders, referenceBorders, feature, alphabet);
    if (match === undefined) continue;
    const targetImputed = targetFeatures.get(match.target.feature);
    const referenceImputed = referenceFeatures.get(match.reference.feature);
    if (targetImputed === undefined || referenceImputed === undefined) continue;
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
const VDJ_REGION_IN_FRAME = "VDJRegionInFrame";

const NO_TRIM: readonly [number, number] = [0, 0];

/** How a region of a numbered side meets the same region of a MiXCR side. Trims are characters
 *  cut from the start and from the end of each sequence of that side. */
type BorderRule = {
  numberedTrim?: readonly [number, number];
  mixcrTrim?: readonly [number, number];
  /** The MiXCR side's name of the region, when it differs. */
  mixcrFeature?: string;
  /** The rule holds only where the MiXCR side's region ends at the germline J end (`inFrame`). */
  germlineJEnd?: boolean;
};

const AS_IS = { nucleotide: {}, aminoacid: {} };

/**
 * A numbered side (IMGT) against a MiXCR side, checked on synthetic plate clones against both
 * MiXCR producers. A region missing here is not offered. MiXCR's CDR3 runs from the conserved
 * Cys to the Trp/Phe inclusive, one codon wider on each end than IMGT's; its nucleotide whole
 * domain takes one more base at the 3' end, the first of the split codon.
 *
 * FR3 and FR4 even out by a fixed cut against mixcr-clonotyping too, but stay hidden: matching
 * on them tells little. To offer them, add these rows:
 *   FR3: { nucleotide: { numberedTrim: [0, 3] }, aminoacid: { numberedTrim: [0, 1] } },
 *   FR4: {
 *     nucleotide: { numberedTrim: [3, 0], mixcrTrim: [0, 1], germlineJEnd: true },
 *     aminoacid: { numberedTrim: [1, 0], mixcrFeature: "FR4InFrame", germlineJEnd: true },
 *   },
 */
const NUMBERED_VS_MIXCR: Record<string, Partial<Record<Alphabet, BorderRule>>> = {
  CDR3: { nucleotide: { mixcrTrim: [3, 3] }, aminoacid: { mixcrTrim: [1, 1] } },
  FR1: AS_IS,
  CDR1: AS_IS,
  FR2: AS_IS,
  CDR2: AS_IS,
  VDJRegion: {
    nucleotide: { mixcrTrim: [0, 1], germlineJEnd: true },
    aminoacid: { mixcrFeature: VDJ_REGION_IN_FRAME, germlineJEnd: true },
  },
};

/**
 * The schemes a row of `NUMBERED_VS_MIXCR` holds under; IMGT alone when not listed. Kabat and
 * Chothia move every border inside the domain, but not the domain itself: it is every numbered
 * position, which is 1-113 (heavy) and 1-107 (light) under both.
 */
const SCHEMES_OF: Record<string, readonly string[]> = {
  VDJRegion: ["imgt", "kabat", "chothia"],
};

const PRIORITY: Record<string, number> = { VDJRegion: 0, VDJRegionInFrame: 1, CDR3: 2 };

const priorityOf = (feature: string): number => PRIORITY[feature] ?? 100;

/**
 * A side's regions in one alphabet, each with whether it is imputed. A region with an observed
 * column counts as observed. A region with two columns for one chain is left out: which of them
 * to match on cannot be told, and the workflow stops on it.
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
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const column of columns) {
    if (column.alphabet !== alphabet) continue;
    if (numbered && column.numberingSchema === undefined && column.feature !== VDJ_REGION) continue;
    const key = `${column.feature}|${column.chain}`;
    if (seen.has(key)) twice.add(column.feature);
    seen.add(key);
    const imputed = features.get(column.feature);
    features.set(column.feature, (imputed ?? true) && column.imputed);
  }
  for (const feature of twice) features.delete(feature);
  return features;
}
