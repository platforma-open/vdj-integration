import type { PlRef, PObjectSpec } from "@platforma-sdk/model";
import { createGlobalPObjectId, isPColumnSpec } from "@platforma-sdk/model";

/**
 * Key axes of the datasets this block matches: bulk and single-cell clonotypes, and variants
 * (clone sets keyed by `pl7.app/variantKey`, such as Clone Annotation's). A variant set whose
 * columns the block cannot read is still offered: the block then says why it cannot run.
 */
export const DATASET_KEY_AXES: ReadonlySet<string> = new Set([
  "pl7.app/vdj/clonotypeKey",
  "pl7.app/vdj/scClonotypeKey",
  "pl7.app/variantKey",
]);

/** An anchor keyed by sample and one of the key axes above. */
export const isDataset = (spec: PObjectSpec): boolean =>
  isPColumnSpec(spec) &&
  spec.annotations?.["pl7.app/isAnchor"] === "true" &&
  spec.axesSpec.length === 2 &&
  spec.axesSpec[0].name === "pl7.app/sampleId" &&
  DATASET_KEY_AXES.has(spec.axesSpec[1].name);

/** A subset column keyed by one of the key axes alone: matching is per clonotype. */
export const isDatasetSubset = (spec: PObjectSpec): boolean =>
  isPColumnSpec(spec) && spec.axesSpec.length === 1 && DATASET_KEY_AXES.has(spec.axesSpec[0].name);

/** Column id of a subset filter: the form the workflow stamps as `pl7.app/inputSubset`. */
export const filterIdOf = (ref: PlRef | undefined): string | undefined =>
  ref && createGlobalPObjectId(ref.blockId, ref.name);

/** The target + reference pair, by column id: tags outputs with the datasets they were computed
 *  for, so the UI can tell them from ones left over from a previous pick. */
export function datasetPairKey(targetRef: PlRef, referenceRef: PlRef): string {
  return `${filterIdOf(targetRef)}|${filterIdOf(referenceRef)}`;
}
