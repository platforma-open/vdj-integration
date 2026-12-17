import type { BlockOutputsBase, PlRef } from "@platforma-sdk/model";
import { isPlRef } from "@platforma-sdk/model";
import type { ML } from "@platforma-sdk/test";

/** Narrows an output value read from a block state, whose outputs the test sees untyped. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

/** The value of an output that rendered without error; undefined otherwise. */
export function okValue(outputs: BlockOutputsBase | undefined, name: string): unknown {
  const output = outputs?.[name];
  return output?.ok ? output.value : undefined;
}

/** The error messages of an output that failed to render. */
export function outputErrors(outputs: BlockOutputsBase | undefined, name: string): string[] {
  const output = outputs?.[name];
  if (output === undefined || output.ok) return [];
  return output.errors.map((e) => (typeof e === "string" ? e : JSON.stringify(e)));
}

/**
 * Waits until `pick` finds what it looks for in the block's outputs and returns it. A block's
 * state settles more than once (args, then prerun, then the run), so a single stable state is
 * not enough to wait on.
 */
export async function waitForOutputs<T>(
  project: ML.Project,
  blockId: string,
  pick: (outputs: BlockOutputsBase | undefined) => T | undefined,
  timeoutMs: number,
): Promise<T> {
  const signal = AbortSignal.timeout(timeoutMs);
  const state = project.getBlockState(blockId);
  while (true) {
    const found = pick((await state.getValue()).outputs);
    if (found !== undefined) return found;
    await state.awaitChange(signal);
  }
}

export type DatasetChoice = { label: string; ref: PlRef };

/** The datasets a `targetOptions` / `referenceOptions` output offers. */
export function datasetChoices(value: unknown): DatasetChoice[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const choices: DatasetChoice[] = [];
  for (const option of value) {
    if (!isRecord(option) || !isRecord(option.primary)) return undefined;
    const { label, ref } = option.primary;
    if (typeof label !== "string" || !isPlRef(ref)) return undefined;
    choices.push({ label, ref });
  }
  return choices;
}

/** The ref of each `{ ref, label }` option, as `inputOptions` of MiXCR Clonotyping holds them. */
export function optionRefs(value: unknown): PlRef[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const refs = value.map((o) => (isRecord(o) && isPlRef(o.ref) ? o.ref : undefined));
  return refs.every((r) => r !== undefined) ? refs.filter((r) => r !== undefined) : undefined;
}

export type PairOptions = {
  forDatasets: string;
  nucleotide: string[];
  aminoacid: string[];
  genes: { target: boolean; reference: boolean };
};

/** The `featureOptionsByType` output, region values only. */
export function pairOptions(value: unknown): PairOptions | undefined {
  if (!isRecord(value) || typeof value.forDatasets !== "string" || !isRecord(value.genes))
    return undefined;
  const values = (list: unknown) =>
    Array.isArray(list)
      ? list.map((o) => (isRecord(o) && typeof o.value === "string" ? o.value : undefined))
      : undefined;
  const nucleotide = values(value.nucleotide);
  const aminoacid = values(value.aminoacid);
  const { target, reference } = value.genes;
  if (
    !isStringArray(nucleotide) ||
    !isStringArray(aminoacid) ||
    typeof target !== "boolean" ||
    typeof reference !== "boolean"
  )
    return undefined;
  return { forDatasets: value.forDatasets, nucleotide, aminoacid, genes: { target, reference } };
}

export type SideStats = {
  matched: number;
  total: number;
  /** Of the matched, those whose best match is identical: present after a search for close
   *  matches. */
  exact?: number;
  minLen?: number;
  maxLen?: number;
  skipped?: unknown;
};
export type MatchStats = { target: SideStats; reference: SideStats; sharedGenes?: unknown };

const optionalNumber = (value: unknown) => (typeof value === "number" ? value : undefined);

function sideStats(value: unknown): SideStats | undefined {
  if (!isRecord(value)) return undefined;
  const { matched, total } = value;
  if (typeof matched !== "number" || typeof total !== "number") return undefined;
  return {
    matched,
    total,
    exact: optionalNumber(value.exact),
    minLen: optionalNumber(value.minLen),
    maxLen: optionalNumber(value.maxLen),
    skipped: value.skipped,
  };
}

/** The `matchStats` output: matched and total clonotypes per side, and what else it carries. */
export function matchStats(value: unknown): MatchStats | undefined {
  if (!isRecord(value)) return undefined;
  const target = sideStats(value.target);
  const reference = sideStats(value.reference);
  if (target === undefined || reference === undefined) return undefined;
  return { target, reference, sharedGenes: value.sharedGenes };
}
