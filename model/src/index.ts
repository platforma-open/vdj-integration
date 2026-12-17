import { kind } from "@platforma-open/milaboratories.vdj-integration.kind";
import type {
  DatasetOption,
  InferOutputsType,
  PlDataTableStateV2,
  PlRef,
  RenderCtxBase,
} from "@platforma-sdk/model";
import {
  BlockModelV3,
  buildDatasetOptions,
  createPlDataTableStateV2,
  createPlDataTableV2,
  DataModelBuilder,
  plRefsEqual,
} from "@platforma-sdk/model";
import { datasetPairKey, filterIdOf, isDataset, isDatasetSubset } from "./datasets";
import type { SequenceColumnFacts } from "./features";
import { sequenceColumnFacts, sharedFeatures } from "./features";
import type { PairFacts } from "./issues";
import { argsIssuesOf } from "./issues";

export { datasetPairKey } from "./datasets";
export type { PairFacts, PairIssues } from "./issues";
export { pairFactsOf, pairIssues } from "./issues";

export type BlockData = {
  customBlockLabel: string;
  /**
   * The picked target and reference as the result pool shows them, joined by " ↔ ". Kept in
   * sync by the UI; feeds the subtitle only, never the workflow.
   */
  subtitleLabel?: string;
  targetRef?: PlRef;
  // Optional `pl7.app/isSubset` column picked alongside the target.
  targetFilterRef?: PlRef;
  referenceRef?: PlRef;
  // As targetFilterRef, for the reference.
  referenceFilterRef?: PlRef;
  sequenceType: "nucleotide" | "aminoacid";
  feature?: string;
  useGeneMatching: boolean;
  mem?: number;
  cpu?: number;
  tableState: PlDataTableStateV2;
  /**
   * What the result pool says about the picked pair, for `argsIssues`, which cannot read the
   * pool. Kept in sync by the UI; never reaches the workflow. Undefined until the UI first sees
   * the pair's options, and then Run is not held back on it.
   */
  pairFacts?: PairFacts;
};

/** Data as stored before `subtitleLabel` replaced the UI-computed `defaultBlockLabel`. */
export type BlockDataV1 = Omit<BlockData, "subtitleLabel"> & {
  defaultBlockLabel: string;
};

/** A field the Run gate requires may be absent: `argsIssues` then keeps the block from running. */
export type BlockArgs = {
  targetRef?: PlRef;
  /** `targetFilterRef` as its column id: the workflow stamps this string as the target-side
   *  outputs' `pl7.app/inputSubset`. Absent without a filter. */
  targetFilter?: string;
  referenceRef?: PlRef;
  /** As targetFilter, for the reference. */
  referenceFilter?: string;
  sequenceType: "nucleotide" | "aminoacid";
  feature?: string;
  useGeneMatching: boolean;
  mem?: number;
  cpu?: number;
};

const datasetOptionConfig = {
  label: {
    forceTraceElements: ["milaboratories.samples-and-data/dataset"],
    addLabelAsSuffix: true,
  },
};

/**
 * The datasets one side can pick, each with its subset columns (`pl7.app/isSubset`, e.g.
 * repertoire-labeling labels or Lead Selection picks) as filters. The dataset picked on the other
 * side is left out.
 */
function datasetOptionsExcept(
  ctx: RenderCtxBase<unknown, BlockData>,
  otherRef: PlRef | undefined,
): DatasetOption[] | undefined {
  // Labels as before: buildDatasetOptions takes no label options for the datasets.
  const labeled = ctx.resultPool.getOptions(isDataset, datasetOptionConfig);
  const options =
    buildDatasetOptions(ctx, {
      primary: isDataset,
      filter: isDatasetSubset,
      requireEnrichments: false,
    }) ?? [];
  return options
    .filter((o) => !otherRef || !plRefsEqual(o.primary.ref, otherRef, true))
    .map((option) => {
      const label = labeled.find((l) => plRefsEqual(l.ref, option.primary.ref, true))?.label;
      return label === undefined ? option : { ...option, primary: { ...option.primary, label } };
    });
}

/**
 * The region sequence columns of one dataset, in both alphabets. Scoped to the dataset's key
 * axis: a selector without `axes` carries no anchor reference and is matched against the whole
 * result pool, so another dataset's regions would show up as this one's. Of a single-cell
 * dataset only the primary chains count.
 */
function sequenceColumnsOf(
  ctx: RenderCtxBase<unknown, BlockData>,
  ref: PlRef,
): SequenceColumnFacts[] | undefined {
  const isSingleCell =
    ctx.resultPool.getPColumnSpecByRef(ref)?.axesSpec[1]?.name === "pl7.app/vdj/scClonotypeKey";
  const columns = ctx.resultPool.getAnchoredPColumns({ main: ref }, [
    {
      axes: [{ anchor: "main", idx: 1 }],
      name: "pl7.app/vdj/sequence",
      ...(isSingleCell && { domain: { "pl7.app/vdj/scClonotypeChain/index": "primary" } }),
    },
  ]);
  return columns?.flatMap((c) => sequenceColumnFacts(c.spec) ?? []);
}

/** Whether a dataset has both V and J gene columns on its key axis, as the workflow asks for them;
 *  undefined while the pool is resolving. */
function hasGenes(ctx: RenderCtxBase<unknown, BlockData>, ref: PlRef): boolean | undefined {
  const hits = (gene: "VGene" | "JGene") =>
    ctx.resultPool.getAnchoredPColumns({ main: ref }, [
      {
        axes: [{ anchor: "main", idx: 1 }],
        name: "pl7.app/vdj/geneHit",
        domain: { "pl7.app/vdj/reference": gene },
      },
    ]);
  const v = hits("VGene");
  const j = hits("JGene");
  if (v === undefined || j === undefined) return undefined;
  return v.length > 0 && j.length > 0;
}

const SELECT_DATASETS_HINT = "Select datasets";

/** Subtitle shown when the user has not set a custom block label. */
export function defaultSubtitle(
  data: Pick<BlockData, "targetRef" | "referenceRef" | "subtitleLabel">,
): string {
  if (data.targetRef === undefined || data.referenceRef === undefined) return SELECT_DATASETS_HINT;
  return data.subtitleLabel ?? "";
}

export const blockDataModel = new DataModelBuilder({ kind })
  .from<BlockDataV1>("Ver_2026_03_27")
  // The old label was the two picked datasets' result-pool labels alone, or a fixed hint until
  // both were resolved; the labels carry over, the hint is recomputed from data.
  .migrate<BlockData>("Ver_2026_11_06", ({ defaultBlockLabel, ...rest }) => ({
    ...rest,
    subtitleLabel: defaultBlockLabel === SELECT_DATASETS_HINT ? "" : defaultBlockLabel,
  }))
  .init(({ params }) => ({
    customBlockLabel: params?.customBlockLabel ?? "",
    // The datasets' labels come from the result pool, which `init` cannot reach; the UI keeps
    // them in sync.
    subtitleLabel: "",
    targetRef: params?.targetRef,
    targetFilterRef: params?.targetFilterRef,
    referenceRef: params?.referenceRef,
    referenceFilterRef: params?.referenceFilterRef,
    sequenceType: params?.sequenceType ?? "aminoacid",
    feature: params?.feature,
    useGeneMatching: params?.useGeneMatching ?? true,
    mem: params?.mem,
    cpu: params?.cpu,
    tableState: createPlDataTableStateV2(),
  }));

export const platforma = BlockModelV3.create({ dataModel: blockDataModel, kind })

  .templateParams((data) => ({
    targetRef: data.targetRef,
    targetFilterRef: data.targetFilterRef,
    referenceRef: data.referenceRef,
    referenceFilterRef: data.referenceFilterRef,
    sequenceType: data.sequenceType,
    feature: data.feature,
    useGeneMatching: data.useGeneMatching,
    customBlockLabel: data.customBlockLabel,
    mem: data.mem,
    cpu: data.cpu,
  }))

  // Built from incomplete data too, so the platform sees what the block references before it can
  // run. For complete data the args are what they were when this lambda threw instead.
  .args<BlockArgs>((data) => {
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
    };
  })

  // Run stays off while the pair cannot be matched; Settings shows the same reasons.
  .argsIssues(argsIssuesOf)

  .output("targetOptions", (ctx) => datasetOptionsExcept(ctx, ctx.data.referenceRef))

  .output("referenceOptions", (ctx) => datasetOptionsExcept(ctx, ctx.data.targetRef))

  .output("featureOptionsByType", (ctx) => {
    const targetRef = ctx.data.targetRef;
    const referenceRef = ctx.data.referenceRef;
    if (targetRef === undefined || referenceRef === undefined) return undefined;

    const target = sequenceColumnsOf(ctx, targetRef);
    const reference = sequenceColumnsOf(ctx, referenceRef);
    const targetGenes = hasGenes(ctx, targetRef);
    const referenceGenes = hasGenes(ctx, referenceRef);
    if (
      target === undefined ||
      reference === undefined ||
      targetGenes === undefined ||
      referenceGenes === undefined
    )
      return undefined;

    return {
      forDatasets: datasetPairKey(targetRef, referenceRef),
      nucleotide: sharedFeatures(target, reference, "nucleotide"),
      aminoacid: sharedFeatures(target, reference, "aminoacid"),
      genes: { target: targetGenes, reference: referenceGenes },
    };
  })

  .outputWithStatus("resultsTable", (ctx) => {
    const cols = ctx.outputs?.resolve("resultsPf")?.getPColumns();
    if (cols === undefined) return undefined;
    return createPlDataTableV2(ctx, cols, ctx.data.tableState);
  })

  .output("matchStats", (ctx) => {
    const raw = ctx.outputs?.resolve("stats")?.getDataAsString?.();
    if (!raw) return undefined;
    const lines = raw.trim().split("\n");
    if (lines.length < 2) return undefined;
    const header = lines[0].split("\t");
    const sideIdx = header.indexOf("side");
    const matchedIdx = header.indexOf("matched");
    const totalIdx = header.indexOf("total");
    if (sideIdx < 0 || matchedIdx < 0 || totalIdx < 0) return undefined;
    const result: Record<string, { matched: number; total: number; pct: string }> = {};
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split("\t");
      const matched = parseInt(cols[matchedIdx], 10);
      const total = parseInt(cols[totalIdx], 10);
      result[cols[sideIdx]] = {
        matched,
        total,
        pct: total > 0 ? ((matched / total) * 100).toFixed(1) : "0.0",
      };
    }
    return result;
  })

  .output("isRunning", (ctx) => ctx.outputs?.getIsReadyOrError() === false)

  .title(() => "VDJ Integration")

  .subtitle((ctx) => ctx.data.customBlockLabel || defaultSubtitle(ctx.data))

  .sections((_ctx) => [{ type: "link", href: "/", label: "Main" }])

  .done();

export type BlockOutputs = InferOutputsType<typeof platforma>;
