import { assertParamsObject, defineBlockKind } from "@platforma-sdk/block-kind";
import type { PlRef } from "@platforma-sdk/model";
import { isPlRef } from "@platforma-sdk/model";
import { name, version } from "../package.json" with { type: "json" };

/** The alphabet the two datasets are matched on. */
export type SequenceType = "nucleotide" | "aminoacid";

/** Whether only identical sequences match, or close ones too. */
export type MatchingMode = "exact" | "fuzzy";

/**
 * The identity a close match may go down to: the share of letters that agree, as `mitool
 * search-all` reads it. 1 lets only identical sequences match. At 0.8 a 39-nucleotide CDR3 already
 * takes 7 substitutions, and below it 8 or more, which no longer says the two are the same clone
 * read with errors.
 */
export const IDENTITY_RANGE = { min: 0.8, max: 1 };

/**
 * This block's init-params contract — everything a user sets by hand: the two
 * datasets to match (each optionally narrowed to one of its subset columns), the alphabet and feature the match runs on, whether V/J
 * genes have to agree, whether close sequences match too and how close, the subtitle they
 * type, and the resource knobs the Advanced Settings section exposes.
 *
 * Two `BlockData` fields are deliberately absent. `subtitleLabel` is the two
 * chosen datasets' labels as the source project's result pool shows them, kept
 * in sync by the UI, so only the user's own `customBlockLabel` is worth restoring. `tableState` is
 * view state — sort, column visibility and grid position of the results table.
 *
 * Every field is optional: a block may be created with no template at all, and a
 * half-configured block is ordinary state the UI reaches. Requiring one would
 * make the block export a file its own kind refuses to apply, so export and
 * apply would stop being inverses.
 */
export type BlockParams = {
  targetRef?: PlRef;
  /** Optional subset column of the target. */
  targetFilterRef?: PlRef;
  referenceRef?: PlRef;
  /** As {@link BlockParams.targetFilterRef}, for the reference. */
  referenceFilterRef?: PlRef;
  sequenceType?: SequenceType;
  feature?: string;
  useGeneMatching?: boolean;
  /** Absent means exact. */
  matchingMode?: MatchingMode;
  /** The identity of close matches; absent means the default for the region. */
  identityThreshold?: number;
  customBlockLabel?: string;
  mem?: number;
  cpu?: number;
};

/** The same contract at runtime, for params arriving from a template file rather than typed code. */
function parseInitializationParams(value: unknown): BlockParams {
  assertParamsObject(value);

  const {
    targetRef,
    targetFilterRef,
    referenceRef,
    referenceFilterRef,
    sequenceType,
    feature,
    useGeneMatching,
    matchingMode,
    identityThreshold,
    customBlockLabel,
    mem,
    cpu,
  } = value;

  return {
    targetRef: optionalPlRef(targetRef, "targetRef"),
    targetFilterRef: optionalPlRef(targetFilterRef, "targetFilterRef", "a subset column reference"),
    referenceRef: optionalPlRef(referenceRef, "referenceRef"),
    referenceFilterRef: optionalPlRef(
      referenceFilterRef,
      "referenceFilterRef",
      "a subset column reference",
    ),
    sequenceType: optionalOneOf(SEQUENCE_TYPES, sequenceType, "sequenceType"),
    feature: optionalString(feature, "feature"),
    useGeneMatching: optionalBoolean(useGeneMatching, "useGeneMatching"),
    matchingMode: optionalOneOf(MATCHING_MODES, matchingMode, "matchingMode"),
    identityThreshold: optionalNumberWithin(identityThreshold, IDENTITY_RANGE, "identityThreshold"),
    customBlockLabel: optionalString(customBlockLabel, "customBlockLabel"),
    mem: optionalIntegerWithin(mem, 1, 1012, "mem", "GiB"),
    cpu: optionalIntegerWithin(cpu, 1, 128, "cpu", "cores"),
  };
}

// Identity (`name`/`version`) comes from this package's own `package.json`, so
// the on-wire `{name}@{version}` reference can never drift from what npm
// publishes; the bundler inlines the JSON import.
export const kind = defineBlockKind<BlockParams>({ name, version, parseInitializationParams });

// Internals

const SEQUENCE_TYPES: readonly SequenceType[] = ["nucleotide", "aminoacid"];
const MATCHING_MODES: readonly MatchingMode[] = ["exact", "fuzzy"];

/** A reference to a column another block published. Checked with the SDK's own
 *  guard, so the brand and the optional enrichment flag stay in step with it. */
function optionalPlRef(
  value: unknown,
  at: string,
  what = "a dataset reference",
): PlRef | undefined {
  if (value === undefined) return undefined;
  if (!isPlRef(value)) throw new Error(`'${at}' must be ${what}, written as { block, name }.`);
  return value;
}

function optionalOneOf<T extends string>(
  values: readonly T[],
  value: unknown,
  at: string,
): T | undefined {
  if (value === undefined) return undefined;
  const found = values.find((v) => v === value);
  if (found === undefined) throw new Error(`'${at}' must be one of: ${values.join(", ")}.`);
  return found;
}

function optionalNumberWithin(
  value: unknown,
  range: { min: number; max: number },
  at: string,
): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !(value >= range.min && value <= range.max))
    throw new Error(`'${at}' must be a number between ${range.min} and ${range.max}.`);
  return value;
}

function optionalString(value: unknown, at: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`'${at}' must be a string.`);
  return value;
}

function optionalBoolean(value: unknown, at: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new Error(`'${at}' must be a boolean.`);
  return value;
}

/** The ranges the UI's number fields accept. Both values reach resource
 *  scheduling verbatim, where anything outside them fails the run. */
function optionalIntegerWithin(
  value: unknown,
  min: number,
  max: number,
  at: string,
  unit: string,
): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max)
    throw new Error(`'${at}' must be an integer between ${min} and ${max} (${unit}).`);
  return value;
}
