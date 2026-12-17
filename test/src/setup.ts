import type { CloneAnnotationBlockData } from "@platforma-open/milaboratories.clone-annotation.block";
import { CloneAnnotationBlockPointer } from "@platforma-open/milaboratories.clone-annotation.block";
import type { MixcrClonotyping2BlockData } from "@platforma-open/milaboratories.mixcr-clonotyping-2";
import { MixcrClonotyping2BlockPointer } from "@platforma-open/milaboratories.mixcr-clonotyping-2";
import type { SamplesAndDataBlockData } from "@platforma-open/milaboratories.samples-and-data";
import { SamplesAndDataBlockPointer } from "@platforma-open/milaboratories.samples-and-data";
import type { PColumnSpec, PlRef } from "@platforma-sdk/model";
import { deriveDataFromStorage, plRefsEqual, uniquePlId } from "@platforma-sdk/model";
import type { ML, RawHelpers } from "@platforma-sdk/test";
import { VdjIntegrationBlockPointer } from "this-block";
import {
  datasetChoices,
  isRecord,
  matchStats,
  okValue,
  optionRefs,
  waitForOutputs,
} from "./outputs";
import type { Cell } from "./pool";
import { columnRows, moleculeOf, poolColumnId, readMolecules } from "./pool";

export const MINUTE = 60_000;

export const WELLS = ["A01", "B01", "C01", "D01", "E01", "F01"];

/**
 * Twelve plate clones (wells P1-A01…F01, a heavy and a light chain each) as single-record
 * nucleotide FASTA files, and the NGS reads of the same molecules except the truncated well
 * P1-F01. The sequences are synthetic, built from germline genes of MiXCR's built-in library.
 * Each plate folder holds the same twelve file names.
 */
export const PLATE_CLONES = "./assets/plate-clones";
const NGS_R1 = "./assets/ngs_R1.fastq.gz";
const NGS_MOLECULES = "./assets/ngs-molecules.tsv";

const plateFiles = (folder: string) =>
  WELLS.flatMap((well) => ["H", "L"].map((chain) => `${folder}/P1-${well}-${chain}.fasta`));

export async function blockData<T>(project: ML.Project, blockId: string): Promise<T> {
  return deriveDataFromStorage<T>((await project.getBlockState(blockId).getValue()).blockStorage);
}

/** Samples & Data with one sample holding the NGS reads as a single-read FASTQ dataset. */
async function addNgsSample(project: ML.Project, helpers: RawHelpers) {
  const blockId = await project.addBlock("Samples & Data", SamplesAndDataBlockPointer);
  const sampleId = uniquePlId();
  const r1 = await helpers.getLocalFileHandle(NGS_R1);
  const data = await blockData<SamplesAndDataBlockData>(project, blockId);
  // No `satisfies`: the facade bundles PlId's brand under its own symbol, so this test's PlId
  // keys cannot unify with it. The value reaches the block as plain JSON either way.
  await project.mutateBlockStorage(blockId, {
    operation: "update-block-data",
    value: {
      ...data,
      sampleIds: [sampleId],
      sampleLabelColumnLabel: "Sample",
      sampleLabels: { [sampleId]: "NGS" },
      metadata: [],
      datasets: [
        {
          id: uniquePlId(),
          label: "NGS reads",
          content: {
            type: "Fastq",
            readIndices: ["R1"],
            gzipped: true,
            data: { [sampleId]: { R1: r1 } },
          },
        },
      ],
    },
  });
  await project.runBlock(blockId);
  await helpers.awaitBlockDone(blockId, 2 * MINUTE);
  return blockId;
}

/** MiXCR Clonotyping on the NGS dataset: generic amplicon preset, assembled by FR1–FR4. */
async function runClonotyping(project: ML.Project, helpers: RawHelpers) {
  const blockId = await project.addBlock("MiXCR Clonotyping", MixcrClonotyping2BlockPointer);
  const [input] = await waitForOutputs(
    project,
    blockId,
    (o) => optionRefs(okValue(o, "inputOptions")),
    2 * MINUTE,
  );
  const data = await blockData<MixcrClonotyping2BlockData>(project, blockId);
  await project.mutateBlockStorage(blockId, {
    operation: "update-block-data",
    value: {
      ...data,
      input,
      preset: { type: "name", name: "generic-amplicon" },
      isGenericPreset: true,
      species: "hsa",
      chains: ["IGHeavy", "IGLight"],
      leftAlignmentMode: "--floating-left-alignment-boundary",
      rightAlignmentMode: "--floating-right-alignment-boundary C",
      materialType: "--rna",
      assembleClonesBy: "VDJRegion",
      runMode: "full",
    } satisfies MixcrClonotyping2BlockData,
  });
  await project.runBlock(blockId);
  await helpers.awaitBlockDone(blockId, 10 * MINUTE);
  return blockId;
}

/** Clone Annotation on one plate folder: one nucleotide FASTA record per file, IMGT numbering. */
async function runCloneAnnotation(
  project: ML.Project,
  helpers: RawHelpers,
  name: string,
  folder: string,
) {
  const blockId = await project.addBlock("Clone Annotation", CloneAnnotationBlockPointer);
  const traceFiles = await Promise.all(
    plateFiles(folder).map((f) => helpers.getLocalFileHandle(f)),
  );
  const data = await blockData<CloneAnnotationBlockData>(project, blockId);
  const settings = {
    ...data,
    name,
    form: "fastaNt",
    fileShape: "perFile",
    namePattern: "{{Plate}}-{{Well}}-{{Chain}}.fasta",
    numberingScheme: "imgt",
    species: "hsa",
    traceFiles,
  } satisfies CloneAnnotationBlockData;
  await project.mutateBlockStorage(blockId, { operation: "update-block-data", value: settings });

  // Run waits for the prerun check that each file holds one record; the UI copies the key of the
  // finished check into the data, and so does the test.
  const recordChecked = await waitForOutputs(
    project,
    blockId,
    (o) => {
      const check = okValue(o, "recordCheck");
      return isRecord(check) && typeof check.key === "string" ? check.key : undefined;
    },
    5 * MINUTE,
  );
  await project.mutateBlockStorage(blockId, {
    operation: "update-block-data",
    value: { ...settings, recordChecked } satisfies CloneAnnotationBlockData,
  });
  await project.runBlock(blockId);
  await helpers.awaitBlockDone(blockId, 15 * MINUTE);
  return blockId;
}

/** The pool columns of one block that `filter` keeps, specs only. */
export async function poolSpecs(
  project: ML.Project,
  blockId: string,
  filter: (spec: PColumnSpec) => boolean,
): Promise<PColumnSpec[]> {
  const pool = await project.getPoolColumns().getValue();
  return pool.columns.filter((c) => c.producedBy === blockId && filter(c.spec)).map((c) => c.spec);
}

export const isSequence = (spec: PColumnSpec) => spec.name === "pl7.app/vdj/sequence";

/** A MiXCR chain dataset: `pl7.app/vdj/chain` in the domain of its clonotype axis. */
export type Chain = "IGHeavy" | "IGLight";

/** One plate's Clone Annotation block and the dataset VDJ Integration offers for it. */
export type Plate = { annotationId: string; targetRef: PlRef };

/**
 * Runs the blocks above VDJ Integration, a Clone Annotation block per plate folder, and adds
 * VDJ Integration. Returns each plate's dataset as VDJ Integration offers it for the target, and
 * a MiXCR dataset per chain for the reference.
 */
export async function setUpChain(
  project: ML.Project,
  helpers: RawHelpers,
  plates: { name: string; folder: string }[],
) {
  await addNgsSample(project, helpers);
  const clonotypingId = await runClonotyping(project, helpers);
  const annotationIds = new Map<string, string>();
  for (const { name, folder } of plates)
    annotationIds.set(name, await runCloneAnnotation(project, helpers, name, folder));
  const integrationId = await project.addBlock("VDJ Integration", VdjIntegrationBlockPointer);

  // Every dataset is offered: each plate's set and the two chain datasets.
  const offered = await waitForOutputs(
    project,
    integrationId,
    (o) => {
      const target = datasetChoices(okValue(o, "targetOptions"));
      return target !== undefined && target.length >= annotationIds.size + 2 ? target : undefined;
    },
    2 * MINUTE,
  );
  const datasetOf = async (producer: string, keep: (spec: PColumnSpec) => boolean) => {
    const pool = await project.getPoolColumns().getValue();
    const anchors = pool.columns.filter(
      (c) =>
        c.producedBy === producer &&
        c.spec.annotations?.["pl7.app/isAnchor"] === "true" &&
        keep(c.spec),
    );
    const choice = offered.find((o) =>
      anchors.some((a) => a.ref !== undefined && plRefsEqual(a.ref, o.ref, true)),
    );
    if (choice === undefined) throw new Error(`No dataset of block ${producer} is offered`);
    return choice.ref;
  };
  const sets = new Map<string, Plate>();
  for (const [name, annotationId] of annotationIds)
    sets.set(name, { annotationId, targetRef: await datasetOf(annotationId, () => true) });
  const plate = (name: string): Plate => {
    const found = sets.get(name);
    if (found === undefined) throw new Error(`No plate named ${name}`);
    return found;
  };
  const referenceOf = (chain: Chain) =>
    datasetOf(clonotypingId, (spec) => spec.axesSpec[1]?.domain?.["pl7.app/vdj/chain"] === chain);
  return { clonotypingId, integrationId, offered, plate, referenceOf };
}

/** Prints what a later reader needs to see from the live pool, as one JSON line per item. */
export function report(topic: string, value: unknown) {
  console.log(`[live-run] ${topic} ${JSON.stringify(value)}`);
}

/** The well a `pl7.app/vdj/wells` value names ("P1 A1", "P1 A01"), as `A01`. */
export function wellOf(value: Cell): string | undefined {
  const m = typeof value === "string" ? /([A-H])0*(\d{1,2})(?!\d)/.exec(value) : null;
  return m ? `${m[1]}${m[2].padStart(2, "0")}` : undefined;
}

/** Each well of a plate by its variantKey, from the plate's `pl7.app/vdj/wells` column. */
export async function wellsOf(project: ML.Project, ml: ML.MiddleLayer, annotationId: string) {
  const wellsId = await poolColumnId(
    project,
    annotationId,
    (s) => s.name === "pl7.app/vdj/wells" && s.axesSpec.length === 1,
  );
  return new Map(
    (await columnRows(project, ml, wellsId)).map((r) => [
      r.axes["pl7.app/variantKey"],
      wellOf(r.value),
    ]),
  );
}

/** The molecule each MiXCR clonotype of one chain was made from, found by its CDR3. */
export async function moleculesOf(
  project: ML.Project,
  ml: ML.MiddleLayer,
  clonotypingId: string,
  chain: Chain,
) {
  const molecules = await readMolecules(NGS_MOLECULES);
  const cdr3Id = await poolColumnId(
    project,
    clonotypingId,
    (s) =>
      isSequence(s) &&
      s.domain?.["pl7.app/vdj/feature"] === "CDR3" &&
      s.domain?.["pl7.app/alphabet"] === "nucleotide" &&
      s.axesSpec[0]?.domain?.["pl7.app/vdj/chain"] === chain,
  );
  return new Map(
    (await columnRows(project, ml, cdr3Id)).map((r) => [
      r.axes["pl7.app/vdj/clonotypeKey"],
      moleculeOf(molecules, r.value),
    ]),
  );
}

/**
 * What a finished run of VDJ Integration says about each well: the molecules the linker ties it
 * to, and the per-well columns the block exports on the variantKey axis. A column the run did
 * not export is left out.
 */
export async function readResult(
  project: ML.Project,
  ml: ML.MiddleLayer,
  integrationId: string,
  wellByVariant: Map<Cell, string | undefined>,
  moleculeByClonotype: Map<Cell, string | undefined>,
) {
  const stats = await waitForOutputs(
    project,
    integrationId,
    (o) => matchStats(okValue(o, "matchStats")),
    2 * MINUTE,
  );
  const linker = await poolColumnId(
    project,
    integrationId,
    (s) => s.name === "pl7.app/vdj/integration/toTarget",
  );
  const links: Record<string, string[]> = {};
  for (const r of await columnRows(project, ml, linker)) {
    const well = wellByVariant.get(r.axes["pl7.app/variantKey"]) ?? "?";
    const molecule = moleculeByClonotype.get(r.axes["pl7.app/vdj/clonotypeKey"]) ?? "?";
    links[well] = [...(links[well] ?? []), molecule].sort();
  }
  const byWell = async (name: string) => {
    const pool = await project.getPoolColumns().getValue();
    const found = pool.columns.filter(
      (c) =>
        c.producedBy === integrationId &&
        c.spec.name === name &&
        c.spec.axesSpec[0]?.name === "pl7.app/variantKey",
    );
    if (found.length === 0) return undefined;
    if (found.length > 1) throw new Error(`Expected one ${name} on the variantKey axis`);
    const values: Record<string, Cell> = {};
    for (const r of await columnRows(project, ml, found[0].columnId)) {
      const well = wellByVariant.get(r.axes["pl7.app/variantKey"]);
      if (well !== undefined) values[well] = r.value;
    }
    return values;
  };
  return {
    stats,
    links,
    matchCount: await byWell("pl7.app/vdj/integration/matchCount"),
    confidence: await byWell("pl7.app/vdj/integration/confidence"),
    editDistance: await byWell("pl7.app/vdj/integration/editDistance"),
  };
}
