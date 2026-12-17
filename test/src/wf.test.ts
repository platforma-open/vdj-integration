import type { CloneAnnotationBlockData } from "@platforma-open/milaboratories.clone-annotation.block";
import { CloneAnnotationBlockPointer } from "@platforma-open/milaboratories.clone-annotation.block";
import type { MixcrClonotyping2BlockData } from "@platforma-open/milaboratories.mixcr-clonotyping-2";
import { MixcrClonotyping2BlockPointer } from "@platforma-open/milaboratories.mixcr-clonotyping-2";
import type { SamplesAndDataBlockData } from "@platforma-open/milaboratories.samples-and-data";
import { SamplesAndDataBlockPointer } from "@platforma-open/milaboratories.samples-and-data";
import type { PColumnSpec } from "@platforma-sdk/model";
import {
  asBlockId,
  createPlDataTableStateV2,
  deriveDataFromStorage,
  plRefsEqual,
  uniquePlId,
} from "@platforma-sdk/model";
import type { ML, RawHelpers } from "@platforma-sdk/test";
import { blockTest } from "@platforma-sdk/test";
import type { VdjIntegrationBlockData } from "this-block";
import { VdjIntegrationBlockPointer } from "this-block";
import {
  datasetChoices,
  isRecord,
  matchStats,
  okValue,
  optionRefs,
  outputErrors,
  pairOptions,
  waitForOutputs,
} from "./outputs";
import type { Cell } from "./pool";
import { columnRows, moleculeOf, poolColumnId, readMolecules } from "./pool";

/**
 * Twelve plate clones (wells P1-A01…F01, a heavy and a light chain each) as single-record
 * nucleotide FASTA files, and the NGS reads of the same molecules except the truncated well
 * P1-F01. The sequences are synthetic, built from germline genes of MiXCR's built-in library.
 */
const PLATE_CLONE_FILES = ["A01", "B01", "C01", "D01", "E01", "F01"].flatMap((well) =>
  ["H", "L"].map((chain) => `./assets/plate-clones/P1-${well}-${chain}.fasta`),
);
const NGS_R1 = "./assets/ngs_R1.fastq.gz";

const MINUTE = 60_000;

async function blockData<T>(project: ML.Project, blockId: string): Promise<T> {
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

/** Clone Annotation on the plate clones: one nucleotide FASTA record per file, IMGT numbering. */
async function runCloneAnnotation(project: ML.Project, helpers: RawHelpers) {
  const blockId = await project.addBlock("Clone Annotation", CloneAnnotationBlockPointer);
  const traceFiles = await Promise.all(PLATE_CLONE_FILES.map((f) => helpers.getLocalFileHandle(f)));
  const data = await blockData<CloneAnnotationBlockData>(project, blockId);
  const settings = {
    ...data,
    name: "Plate clones",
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
async function poolSpecs(
  project: ML.Project,
  blockId: string,
  filter: (spec: PColumnSpec) => boolean,
): Promise<PColumnSpec[]> {
  const pool = await project.getPoolColumns().getValue();
  return pool.columns.filter((c) => c.producedBy === blockId && filter(c.spec)).map((c) => c.spec);
}

/** The region features a dataset's block exports in one alphabet. */
function featuresOf(specs: PColumnSpec[], alphabet: string): Set<string> {
  return new Set(
    specs
      .filter((s) => s.domain?.["pl7.app/alphabet"] === alphabet)
      .flatMap((s) => s.domain?.["pl7.app/vdj/feature"] ?? []),
  );
}

const isSequence = (spec: PColumnSpec) => spec.name === "pl7.app/vdj/sequence";
const isGene = (spec: PColumnSpec) =>
  spec.name === "pl7.app/vdj/geneHit" || spec.name === "pl7.app/vdj/geneHitWithAllele";

/** What a spec says about matching: name, domain and the annotations the block reads. */
function specFacts(spec: PColumnSpec) {
  return {
    name: spec.name,
    axes: spec.axesSpec.map((a) => a.name),
    domain: spec.domain,
    numberingSchema: spec.annotations?.["pl7.app/vdj/numberingSchema"],
    imputed: spec.annotations?.["pl7.app/vdj/imputed"],
  };
}

/** A MiXCR chain dataset: `pl7.app/vdj/chain` in the domain of its clonotype axis. */
type Chain = "IGHeavy" | "IGLight";

/**
 * Runs the blocks above VDJ Integration and adds it. Returns the datasets VDJ Integration offers:
 * the Clone Annotation set as target, and a MiXCR dataset per chain as reference.
 */
async function setUpChain(project: ML.Project, helpers: RawHelpers) {
  await addNgsSample(project, helpers);
  const clonotypingId = await runClonotyping(project, helpers);
  const annotationId = await runCloneAnnotation(project, helpers);
  const integrationId = await project.addBlock("VDJ Integration", VdjIntegrationBlockPointer);

  // Every dataset is offered: the set and the two chain datasets.
  const offered = await waitForOutputs(
    project,
    integrationId,
    (o) => {
      const target = datasetChoices(okValue(o, "targetOptions"));
      return target !== undefined && target.length >= 3 ? target : undefined;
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
  const targetRef = await datasetOf(annotationId, () => true);
  const referenceOf = (chain: Chain) =>
    datasetOf(clonotypingId, (spec) => spec.axesSpec[1]?.domain?.["pl7.app/vdj/chain"] === chain);
  return { clonotypingId, annotationId, integrationId, offered, targetRef, referenceOf };
}

/** Prints what a later reader needs to see from the live pool, as one JSON line per item. */
function report(topic: string, value: unknown) {
  console.log(`[live-run] ${topic} ${JSON.stringify(value)}`);
}

blockTest(
  "matches plate clones to NGS clonotypes on a region both sides cut alike",
  { timeout: 40 * MINUTE },
  async ({ rawPrj: project, helpers, expect }) => {
    const { clonotypingId, annotationId, integrationId, offered, targetRef, referenceOf } =
      await setUpChain(project, helpers);
    report("targetOptions", offered);
    const referenceRef = await referenceOf("IGHeavy");

    // The sequence and gene columns of both sides, as the pool holds them.
    const targetSequences = await poolSpecs(project, annotationId, isSequence);
    const referenceSequences = await poolSpecs(project, clonotypingId, isSequence);
    report("target.sequences", targetSequences.map(specFacts));
    report("reference.sequences", referenceSequences.map(specFacts));
    report("target.genes", (await poolSpecs(project, annotationId, isGene)).map(specFacts));
    report("reference.genes", (await poolSpecs(project, clonotypingId, isGene)).map(specFacts));
    report(
      "reference.anchor",
      (
        await poolSpecs(
          project,
          clonotypingId,
          (s) => s.annotations?.["pl7.app/isAnchor"] === "true",
        )
      )
        .filter((s) => s.name === "pl7.app/vdj/readCount")
        .map((s) => ({ name: s.name, axes: s.axesSpec })),
    );
    report(
      "target.anchorAxes",
      (
        await poolSpecs(
          project,
          annotationId,
          (s) => s.annotations?.["pl7.app/isAnchor"] === "true",
        )
      ).map((s) => s.axesSpec),
    );
    report(
      "target.anchor",
      (
        await poolSpecs(
          project,
          annotationId,
          (s) => s.annotations?.["pl7.app/isAnchor"] === "true",
        )
      ).map(specFacts),
    );

    const settings = {
      customBlockLabel: "",
      targetRef,
      referenceRef,
      sequenceType: "nucleotide",
      useGeneMatching: true,
      tableState: createPlDataTableStateV2(),
    } satisfies VdjIntegrationBlockData;
    await project.mutateBlockStorage(integrationId, {
      operation: "update-block-data",
      value: settings,
    });

    // The region list holds only regions both datasets export, and finds the Clone Annotation
    // columns through the dataset's key axis.
    const options = await waitForOutputs(
      project,
      integrationId,
      (o) => pairOptions(okValue(o, "featureOptionsByType")),
      2 * MINUTE,
    );
    report("featureOptionsByType", options);
    // An option is named as the target, the numbered side, names it; MiXCR exports amino-acid
    // FR4 and VDJRegion under their in-frame names.
    const referenceNames = (feature: string) => [feature, `${feature}InFrame`];
    for (const alphabet of ["nucleotide", "aminoacid"] as const) {
      const target = featuresOf(targetSequences, alphabet);
      const reference = featuresOf(referenceSequences, alphabet);
      for (const feature of options[alphabet]) {
        expect(target.has(feature), `${feature} (${alphabet}) is a target region`).toBe(true);
        expect(
          referenceNames(feature).some((f) => reference.has(f)),
          `${feature} (${alphabet}) is a reference region`,
        ).toBe(true);
      }
    }
    expect(options.nucleotide).toContain("CDR1");
    expect(options.genes).toEqual({ target: true, reference: true });

    // Scenario 1: CDR1 in nucleotides, equal on both sides without trimming, genes required.
    const scenario1 = {
      ...settings,
      feature: "CDR1",
      pairFacts: options,
    } satisfies VdjIntegrationBlockData;
    await project.mutateBlockStorage(integrationId, {
      operation: "update-block-data",
      value: scenario1,
    });
    const readiness = await project.getBlockReadiness(asBlockId(integrationId)).getValue();
    report("readiness", readiness);
    expect(readiness?.args).toMatchObject({ type: "runnable", issues: [] });

    await project.runBlock(integrationId);
    await helpers.awaitBlockDone(integrationId, 15 * MINUTE);
    const stats = await waitForOutputs(
      project,
      integrationId,
      (o) => matchStats(okValue(o, "matchStats")),
      2 * MINUTE,
    );
    report("matchStats", stats);
    expect(stats.target.matched).toBeGreaterThan(0);
    expect(stats.reference.matched).toBeGreaterThan(0);

    // What the block exports, and what the clone rows reach through its linker.
    const exported = await poolSpecs(project, integrationId, () => true);
    report("exports", exported.map(specFacts));
    expect(exported.map((s) => s.name)).toContain("pl7.app/vdj/integration/toTarget");
    const reachable = await project
      .getPoolColumns({ anchors: { main: targetRef }, maxHops: 2 })
      .getValue();
    report(
      "reachableFromTarget",
      reachable.columns
        .filter((c) => c.path !== undefined && c.path.length > 0)
        .map((c) => ({
          producedBy: c.producedBy === clonotypingId ? "mixcr-clonotyping" : c.producedBy,
          name: c.spec.name,
          annotations: {
            isAbundance: c.spec.annotations?.["pl7.app/isAbundance"],
            label: c.spec.annotations?.["pl7.app/label"],
          },
          hops: c.path?.length,
        })),
    );
    const related = await project
      .getPoolColumns({ anchors: { main: targetRef }, mode: "related", maxHops: 2 })
      .getValue();
    report(
      "reachableFromTarget.related.abundance",
      related.columns
        .filter((c) => c.producedBy === clonotypingId && c.path !== undefined && c.path.length > 0)
        .filter((c) => c.spec.annotations?.["pl7.app/isAbundance"] === "true")
        .map((c) => ({
          name: c.spec.name,
          axes: c.spec.axesSpec.map((a) => a.name),
          label: c.spec.annotations?.["pl7.app/label"],
          hops: c.path?.length,
        })),
    );

    // A region the reference lacks: the model holds Run back with the reason, and a block set up
    // without its UI (no pair facts) stops in the workflow with the same reason.
    const missing = {
      ...settings,
      sequenceType: "aminoacid",
      feature: "VDJRegionInFrame",
      pairFacts: options,
    } satisfies VdjIntegrationBlockData;
    await project.mutateBlockStorage(integrationId, {
      operation: "update-block-data",
      value: missing,
    });
    const blocked = await project.getBlockReadiness(asBlockId(integrationId)).getValue();
    report("missingRegion.readiness", blocked);
    expect(blocked?.args.type).toBe("blocked");

    const { pairFacts: _dropped, ...withoutFacts } = missing;
    await project.mutateBlockStorage(integrationId, {
      operation: "update-block-data",
      value: withoutFacts satisfies VdjIntegrationBlockData,
    });
    await project.runBlock(integrationId);
    const failure = await helpers
      .awaitBlockDone(integrationId, 10 * MINUTE)
      .then(() => undefined)
      .catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
    const state = await project.getBlockState(integrationId).getValue();
    report("missingRegion.run", {
      failure,
      matchStats: okValue(state.outputs, "matchStats"),
      resultsTableErrors: outputErrors(state.outputs, "resultsTable"),
    });
    expect(failure).toMatch(/VDJRegionInFrame amino acid/);
  },
);

const WELLS = ["A01", "B01", "C01", "D01", "E01", "F01"];

/**
 * The molecule each well's chain is linked to when the block matches what it should: a well to
 * its own molecule, and the truncated P1-F01 to P1-A01, whose chains it copies. P1-F01's heavy
 * chain lacks the start of FR1, so it has no VDJ region to match.
 */
function expectedLinks(chain: Chain, feature: string): Record<string, string[]> {
  const letter = chain === "IGHeavy" ? "H" : "L";
  const links: Record<string, string[]> = {};
  for (const well of WELLS) {
    if (well === "F01" && chain === "IGHeavy" && feature === "VDJRegion") continue;
    links[well] = [`P1-${well === "F01" ? "A01" : well}-${letter}`];
  }
  return links;
}

/** The well a `pl7.app/vdj/wells` value names ("P1 A1", "P1 A01"), as `A01`. */
function wellOf(value: Cell): string | undefined {
  const m = typeof value === "string" ? /([A-H])0*(\d{1,2})(?!\d)/.exec(value) : null;
  return m ? `${m[1]}${m[2].padStart(2, "0")}` : undefined;
}

blockTest(
  "links each plate well to its own NGS clonotype on CDR3 and the VDJ region",
  { timeout: 60 * MINUTE },
  async ({ rawPrj: project, ml, helpers, expect }) => {
    const { clonotypingId, annotationId, integrationId, targetRef, referenceOf } = await setUpChain(
      project,
      helpers,
    );
    const molecules = await readMolecules("./assets/ngs-molecules.tsv");

    const wellsId = await poolColumnId(
      project,
      annotationId,
      (s) => s.name === "pl7.app/vdj/wells" && s.axesSpec.length === 1,
    );
    const wellByVariant = new Map(
      (await columnRows(project, ml, wellsId)).map((r) => [
        r.axes["pl7.app/variantKey"],
        wellOf(r.value),
      ]),
    );
    const variantColumn = (name: string) =>
      poolColumnId(
        project,
        integrationId,
        (s) => s.name === name && s.axesSpec[0]?.name === "pl7.app/variantKey",
      );
    const byWell = async (name: string) => {
      const values: Record<string, Cell> = {};
      for (const r of await columnRows(project, ml, await variantColumn(name))) {
        const well = wellByVariant.get(r.axes["pl7.app/variantKey"]);
        if (well !== undefined) values[well] = r.value;
      }
      return values;
    };

    for (const chain of ["IGHeavy", "IGLight"] as const) {
      const referenceRef = await referenceOf(chain);
      const cdr3Id = await poolColumnId(
        project,
        clonotypingId,
        (s) =>
          isSequence(s) &&
          s.domain?.["pl7.app/vdj/feature"] === "CDR3" &&
          s.domain?.["pl7.app/alphabet"] === "nucleotide" &&
          s.axesSpec[0]?.domain?.["pl7.app/vdj/chain"] === chain,
      );
      const moleculeByClonotype = new Map(
        (await columnRows(project, ml, cdr3Id)).map((r) => [
          r.axes["pl7.app/vdj/clonotypeKey"],
          moleculeOf(molecules, r.value),
        ]),
      );

      const pair = {
        customBlockLabel: "",
        targetRef,
        referenceRef,
        sequenceType: "nucleotide",
        useGeneMatching: true,
        tableState: createPlDataTableStateV2(),
      } satisfies VdjIntegrationBlockData;
      await project.mutateBlockStorage(integrationId, {
        operation: "update-block-data",
        value: pair,
      });
      const options = await waitForOutputs(
        project,
        integrationId,
        (o) => {
          const found = pairOptions(okValue(o, "featureOptionsByType"));
          return found?.forDatasets.includes(referenceRef.name) ? found : undefined;
        },
        2 * MINUTE,
      );
      report(`${chain}.featureOptionsByType`, options);

      for (const feature of ["CDR3", "VDJRegion"]) {
        for (const alphabet of ["nucleotide", "aminoacid"] as const) {
          const scenario = `${chain} ${feature} ${alphabet}`;
          expect.soft(options[alphabet], `${scenario}: offered`).toContain(feature);
          await project.mutateBlockStorage(integrationId, {
            operation: "update-block-data",
            value: {
              ...pair,
              sequenceType: alphabet,
              feature,
              pairFacts: options,
            } satisfies VdjIntegrationBlockData,
          });
          await project.runBlock(integrationId);
          const failure = await helpers
            .awaitBlockDone(integrationId, 15 * MINUTE)
            .then(() => undefined)
            .catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
          if (failure !== undefined) {
            report(`${scenario}.failure`, failure);
            expect.soft(failure, `${scenario}: runs`).toBeUndefined();
            continue;
          }
          const stats = await waitForOutputs(
            project,
            integrationId,
            (o) => matchStats(okValue(o, "matchStats")),
            2 * MINUTE,
          );

          // The linker's own rows: which clonotype each well is linked to.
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
          report(`${scenario}.result`, {
            stats,
            links,
            matchCount: await byWell("pl7.app/vdj/integration/matchCount"),
            confidence: await byWell("pl7.app/vdj/integration/confidence"),
          });
          expect.soft(links, `${scenario}: links`).toEqual(expectedLinks(chain, feature));
          expect
            .soft(stats.target.matched, `${scenario}: matched wells`)
            .toBe(Object.keys(expectedLinks(chain, feature)).length);
        }
      }
    }
  },
);
