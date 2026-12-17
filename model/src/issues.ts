import type { ArgsIssue, PlRef } from "@platforma-sdk/model";
import { datasetPairKey } from "./datasets";
import type { Alphabet, FeatureOption } from "./features";
import { identityIssue } from "./fuzzy";

/**
 * What the result pool says about a picked target + reference pair, as far as the Run gate needs
 * it. `argsIssues` sees only args and data, so the UI keeps a copy in data.
 */
export type PairFacts = {
  /** The pair these facts are about, as `datasetPairKey` writes it. */
  forDatasets: string;
  /** The regions both datasets have, per alphabet. */
  nucleotide: string[];
  aminoacid: string[];
  /** Whether each side has both V and J gene columns. */
  genes: { target: boolean; reference: boolean };
};

/** The settings the facts are checked against. */
export type MatchSettings = {
  sequenceType: Alphabet;
  feature?: string;
  useGeneMatching: boolean;
};

/** Why a pair cannot be matched with these settings: at most one region issue, and one issue per
 *  side whose genes are missing. */
export type PairIssues = { region?: string; genes: string[] };

/** The facts of the model's region options for a pair. */
export function pairFactsOf(options: {
  forDatasets: string;
  nucleotide: readonly FeatureOption[];
  aminoacid: readonly FeatureOption[];
  genes: { target: boolean; reference: boolean };
}): PairFacts {
  return {
    forDatasets: options.forDatasets,
    nucleotide: options.nucleotide.map((o) => o.value),
    aminoacid: options.aminoacid.map((o) => o.value),
    genes: { ...options.genes },
  };
}

/**
 * What keeps a pair from being matched with these settings. A region left unpicked is not an
 * issue here while the pair has regions to pick from.
 */
export function pairIssues(facts: PairFacts, settings: MatchSettings): PairIssues {
  const shared = facts[settings.sequenceType];
  const other = settings.sequenceType === "nucleotide" ? "aminoacid" : "nucleotide";

  let region: string | undefined;
  if (shared.length === 0 && facts[other].length === 0)
    region = `The block has no region to match the target and reference datasets on: ${WHY_NOT}.`;
  else if (shared.length === 0)
    region = `The block has no ${ALPHABET_NAME[settings.sequenceType]} region to match these datasets on: switch the sequence type to ${ALPHABET_NAME[other]}.`;
  else if (settings.feature !== undefined && !shared.includes(settings.feature))
    region = `The block does not match these datasets on ${settings.feature} ${ALPHABET_NAME[settings.sequenceType]}: either a dataset lacks it, or the datasets draw its borders differently. Pick another matching region.`;

  const genes: string[] = [];
  if (settings.useGeneMatching) {
    for (const side of SIDES)
      if (!facts.genes[side])
        genes.push(
          `The ${side} dataset has no V and J gene columns: turn off "Require matching V and J genes".`,
        );
  }

  return { ...(region !== undefined && { region }), genes };
}

/**
 * The Run gate. Without a dataset or a region the block cannot run. Facts about the pair come
 * from data and are trusted only for the pair they were taken for; with none, Run stays on and
 * the workflow's own checks stop a run that cannot match.
 */
export function argsIssuesOf({
  args,
  data,
}: {
  args: MatchSettings & {
    targetRef?: PlRef;
    referenceRef?: PlRef;
    matchingMode?: string;
    identity?: number;
  };
  data: { pairFacts?: PairFacts };
}): ArgsIssue[] {
  const issues: ArgsIssue[] = [];
  const error = (message: string) => issues.push({ severity: "error", message });

  const identity = args.matchingMode === "fuzzy" ? args.identity : undefined;
  const thresholdIssue = identity === undefined ? undefined : identityIssue(identity);
  if (thresholdIssue !== undefined) error(thresholdIssue);

  if (args.targetRef === undefined) error("Select the target dataset.");
  if (args.referenceRef === undefined) error("Select the reference dataset.");
  if (args.targetRef === undefined || args.referenceRef === undefined) {
    if (args.feature === undefined) error("Select the matching region.");
    return issues;
  }

  const facts = data.pairFacts;
  const found =
    facts !== undefined && facts.forDatasets === datasetPairKey(args.targetRef, args.referenceRef)
      ? pairIssues(facts, args)
      : { genes: [] };

  if (found.region !== undefined) error(`${found.region} ${REFRESH_HINT}`);
  else if (args.feature === undefined) error("Select the matching region.");
  for (const message of found.genes) error(`${message} ${REFRESH_HINT}`);
  return issues;
}

// Internals

const SIDES = ["target", "reference"] as const;

/** Why a region both datasets list may still not be offered: see `regionMatch`. */
const WHY_NOT = "they share none, or draw the borders of the ones they share differently";

const ALPHABET_NAME: Record<Alphabet, string> = {
  nucleotide: "nucleotide",
  aminoacid: "amino acid",
};

/** The facts are a copy the UI took; a dataset re-run since then under the same reference
 *  changes them only once the block is opened. */
const REFRESH_HINT = "If the datasets were re-run since, open the block to check again.";
