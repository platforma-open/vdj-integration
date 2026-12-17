import type { PColumnSpec } from "@platforma-sdk/model";
import { asBlockId, createPlDataTableStateV2 } from "@platforma-sdk/model";
import { blockTest } from "@platforma-sdk/test";
import type { VdjIntegrationBlockData } from "this-block";
import { matchStats, okValue, outputErrors, pairOptions, waitForOutputs } from "./outputs";
import type { Chain } from "./setup";
import {
  isSequence,
  MINUTE,
  moleculesOf,
  PLATE_CLONES,
  poolSpecs,
  readResult,
  report,
  setUpChain,
  WELLS,
  wellsOf,
} from "./setup";

const PLATE = "Plate clones";

/** The region features a dataset's block exports in one alphabet. */
function featuresOf(specs: PColumnSpec[], alphabet: string): Set<string> {
  return new Set(
    specs
      .filter((s) => s.domain?.["pl7.app/alphabet"] === alphabet)
      .flatMap((s) => s.domain?.["pl7.app/vdj/feature"] ?? []),
  );
}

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

blockTest(
  "matches plate clones to NGS clonotypes on a region both sides cut alike",
  { timeout: 40 * MINUTE },
  async ({ rawPrj: project, helpers, expect }) => {
    const { clonotypingId, integrationId, offered, plate, referenceOf } = await setUpChain(
      project,
      helpers,
      [{ name: PLATE, folder: PLATE_CLONES }],
    );
    const { annotationId, targetRef } = plate(PLATE);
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
    expect(failure).toMatch(
      /The target dataset has no VDJRegionInFrame amino acid sequence: pick a matching region both datasets have\./,
    );
  },
);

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

blockTest(
  "links each plate well to its own NGS clonotype on CDR3 and the VDJ region",
  { timeout: 60 * MINUTE },
  async ({ rawPrj: project, ml, helpers, expect }) => {
    const { clonotypingId, integrationId, plate, referenceOf } = await setUpChain(
      project,
      helpers,
      [{ name: PLATE, folder: PLATE_CLONES }],
    );
    const { annotationId, targetRef } = plate(PLATE);
    const wellByVariant = await wellsOf(project, ml, annotationId);

    for (const chain of ["IGHeavy", "IGLight"] as const) {
      const referenceRef = await referenceOf(chain);
      const moleculeByClonotype = await moleculesOf(project, ml, clonotypingId, chain);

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
          const result = await readResult(
            project,
            ml,
            integrationId,
            wellByVariant,
            moleculeByClonotype,
          );
          const { stats, links } = result;
          report(`${scenario}.result`, result);
          expect.soft(links, `${scenario}: links`).toEqual(expectedLinks(chain, feature));
          expect
            .soft(stats.target.matched, `${scenario}: matched wells`)
            .toBe(Object.keys(expectedLinks(chain, feature)).length);
        }
      }
    }
  },
);
