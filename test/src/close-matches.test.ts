import { createPlDataTableStateV2 } from "@platforma-sdk/model";
import type { ML } from "@platforma-sdk/test";
import { blockTest } from "@platforma-sdk/test";
import type { VdjIntegrationBlockData } from "this-block";
import type { PairOptions } from "./outputs";
import { isRecord, okValue, pairOptions, waitForOutputs } from "./outputs";
import type { Cell } from "./pool";
import { columnRows, isTableHandle, poolColumnId, tableRows } from "./pool";
import type { Plate } from "./setup";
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

/**
 * Three copies of the plate: as it is, with one substitution in each chain's CDR3, and with three
 * outside CDR3 (one each in CDR1, FR2 and FR3). Every substitution changes the first base of a
 * codon and its amino acid; assets/plate-clones-substitutions.tsv lists each one.
 */
const PLATES = [
  { name: "Plate clones", folder: PLATE_CLONES, substitutions: { CDR3: 0, VDJRegion: 0 } },
  {
    name: "Plate clones, 1 substitution in CDR3",
    folder: "./assets/plate-clones-cdr3-1",
    substitutions: { CDR3: 1, VDJRegion: 1 },
  },
  {
    name: "Plate clones, 3 substitutions outside CDR3",
    folder: "./assets/plate-clones-vdj-3",
    substitutions: { CDR3: 0, VDJRegion: 3 },
  },
] as const;
type PlateName = (typeof PLATES)[number]["name"];
type Feature = "CDR3" | "VDJRegion";
type Alphabet = "nucleotide" | "aminoacid";

/** The identity the block searches with when the user sets none, per its README. */
const DEFAULT_IDENTITY: Record<Feature, number> = { CDR3: 0.95, VDJRegion: 0.99 };

/** Substitutions a close match may have, as `mitool search-all` allows them. */
const budget = (identity: number, length: number) => Math.floor((1 - identity) * length + 1e-9);

type Scenario = {
  plate: PlateName;
  feature: Feature;
  alphabet: Alphabet;
  mode: "exact" | "fuzzy";
  genes?: boolean;
};

const plateOf = (name: PlateName) => {
  const found = PLATES.find((p) => p.name === name);
  if (found === undefined) throw new Error(`No plate ${name}`);
  return found;
};

/**
 * What the block should link on the heavy chain: a well to its own molecule (the truncated
 * P1-F01 to P1-A01, whose chains it copies), when the region is there and its substitutions are
 * none, or within the identity's budget on the well's own region length. P1-F01's heavy chain
 * lacks the start of FR1 and has no whole VDJ region. Each linked well's number of differences is
 * the plate's substitutions in the region.
 */
function expected(scenario: Scenario, lengths: Record<string, number>) {
  const substitutions = plateOf(scenario.plate).substitutions[scenario.feature];
  const links: Record<string, string[]> = {};
  const differences: Record<string, number> = {};
  const budgets: Record<string, number> = {};
  for (const well of WELLS) {
    const length = lengths[well];
    if (length === undefined) continue;
    if (well === "F01" && scenario.feature === "VDJRegion") continue;
    budgets[well] = budget(DEFAULT_IDENTITY[scenario.feature], length);
    const passes =
      substitutions === 0 || (scenario.mode === "fuzzy" && substitutions <= budgets[well]);
    if (!passes) continue;
    links[well] = [`P1-${well === "F01" ? "A01" : well}-H`];
    differences[well] = substitutions;
  }
  return { links, differences, budgets };
}

const name = (s: Scenario) =>
  `${plateOf(s.plate).substitutions[s.feature]} substitutions, ${s.feature} ${s.alphabet} ` +
  `${s.mode}${s.genes === false ? " without genes" : ""}`;

/**
 * Region lengths of a plate's wells, as Clone Annotation cuts them, on one chain: A is the heavy
 * chain of an IG pair, B the light one.
 */
async function regionLengths(
  project: ML.Project,
  ml: ML.MiddleLayer,
  annotationId: string,
  wellByVariant: Map<Cell, string | undefined>,
  feature: Feature,
  alphabet: Alphabet,
  chain: "A" | "B" = "A",
) {
  const id = await poolColumnId(
    project,
    annotationId,
    (s) =>
      isSequence(s) &&
      s.domain?.["pl7.app/vdj/feature"] === feature &&
      s.domain?.["pl7.app/alphabet"] === alphabet &&
      s.domain?.["pl7.app/vdj/scClonotypeChain"] === chain &&
      s.domain?.["pl7.app/vdj/scClonotypeChain/index"] === "primary",
  );
  const lengths: Record<string, number> = {};
  for (const r of await columnRows(project, ml, id)) {
    const well = wellByVariant.get(r.axes["pl7.app/variantKey"]);
    if (well !== undefined && typeof r.value === "string" && r.value !== "")
      lengths[well] = r.value.length;
  }
  return lengths;
}

blockTest(
  "links each plate well to its own clonotype when its region differs by substitutions",
  { timeout: 90 * MINUTE },
  async ({ rawPrj: project, ml, helpers, expect }) => {
    const { clonotypingId, integrationId, plate, referenceOf } = await setUpChain(
      project,
      helpers,
      PLATES.map(({ name, folder }) => ({ name, folder })),
    );
    const referenceRef = await referenceOf("IGHeavy");
    const moleculeByClonotype = await moleculesOf(project, ml, clonotypingId, "IGHeavy");

    // Each plate's wells and the region options of its pair with the heavy chain.
    const plates = new Map<PlateName, Plate & { wells: Map<Cell, string | undefined> }>();
    const facts = new Map<PlateName, PairOptions>();
    const base = (p: Plate) =>
      ({
        customBlockLabel: "",
        targetRef: p.targetRef,
        referenceRef,
        sequenceType: "nucleotide",
        useGeneMatching: true,
        tableState: createPlDataTableStateV2(),
      }) satisfies VdjIntegrationBlockData;
    const waitPairOptions = (p: Plate) =>
      waitForOutputs(
        project,
        integrationId,
        (o) => {
          const found = pairOptions(okValue(o, "featureOptionsByType"));
          return found?.forDatasets.includes(p.annotationId) &&
            found.forDatasets.includes(referenceRef.name)
            ? found
            : undefined;
        },
        2 * MINUTE,
      );
    for (const { name: plateName } of PLATES) {
      const p = plate(plateName);
      plates.set(plateName, { ...p, wells: await wellsOf(project, ml, p.annotationId) });
      await project.mutateBlockStorage(integrationId, {
        operation: "update-block-data",
        value: base(p),
      });
      facts.set(plateName, await waitPairOptions(p));
    }

    const run = async (scenario: Scenario) => {
      const label = name(scenario);
      const p = plates.get(scenario.plate);
      const options = facts.get(scenario.plate);
      if (p === undefined || options === undefined) throw new Error(`No plate ${scenario.plate}`);
      expect.soft(options[scenario.alphabet], `${label}: offered`).toContain(scenario.feature);
      const lengths = await regionLengths(
        project,
        ml,
        p.annotationId,
        p.wells,
        scenario.feature,
        scenario.alphabet,
      );
      const want = expected(scenario, lengths);
      report(`${label}.expected`, { lengths, ...want });

      await project.mutateBlockStorage(integrationId, {
        operation: "update-block-data",
        value: {
          ...base(p),
          sequenceType: scenario.alphabet,
          feature: scenario.feature,
          useGeneMatching: scenario.genes ?? true,
          matchingMode: scenario.mode,
          pairFacts: options,
        } satisfies VdjIntegrationBlockData,
      });
      await project.runBlock(integrationId);
      const failure = await helpers
        .awaitBlockDone(integrationId, 20 * MINUTE)
        .then(() => undefined)
        .catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
      if (failure !== undefined) {
        report(`${label}.failure`, failure);
        expect.soft(failure, `${label}: runs`).toBeUndefined();
        return undefined;
      }
      const read = await readResult(project, ml, integrationId, p.wells, moleculeByClonotype).then(
        (r) => ({ result: r, error: undefined }),
        (e: unknown) => ({ result: undefined, error: e instanceof Error ? e.message : String(e) }),
      );
      if (read.result === undefined) {
        report(`${label}.readFailure`, read.error);
        expect.soft(read.error, `${label}: results read`).toBeUndefined();
        return undefined;
      }
      const result = read.result;
      const state = await project.getBlockState(integrationId).getValue();
      report(`${label}.result`, {
        ...result,
        matchStatsOutput: okValue(state.outputs, "matchStats"),
      });

      expect.soft(result.links, `${label}: links`).toEqual(want.links);
      expect
        .soft(result.stats.target.matched, `${label}: matched wells`)
        .toBe(Object.keys(want.links).length);
      if (scenario.mode === "fuzzy") {
        expect.soft(result.editDistance, `${label}: differences`).toEqual(want.differences);
        expect
          .soft(result.stats.target.exact, `${label}: exact`)
          .toBe(Object.values(want.differences).filter((d) => d === 0).length);
      } else {
        expect.soft(result.editDistance, `${label}: no differences column`).toBeUndefined();
      }
      return result;
    };

    // The search on the unchanged plate pairs what the exact match pairs, with no differences.
    for (const feature of ["CDR3", "VDJRegion"] as const)
      await run({ plate: "Plate clones", feature, alphabet: "nucleotide", mode: "fuzzy" });

    // One substitution in CDR3: the exact match finds none, the search finds every well.
    const none = await run({
      plate: "Plate clones, 1 substitution in CDR3",
      feature: "CDR3",
      alphabet: "nucleotide",
      mode: "exact",
    });
    if (none !== undefined) {
      const state = await project.getBlockState(integrationId).getValue();
      const table = await blockTable(project, ml, integrationId);
      report("no exact matches.outputs", {
        matchStats: okValue(state.outputs, "matchStats"),
        resultsTable: table,
        exports: (await poolSpecs(project, integrationId, () => true)).map((s) => ({
          name: s.name,
          axes: s.axesSpec.map((a) => a.name),
        })),
      });
      // The run succeeds with an empty table, and an exact run adds no differences column.
      expect.soft(table.rows, "no exact matches: table rows").toEqual([]);
      expect
        .soft(
          table.columns.map((c) => c.name),
          "no exact matches: table columns",
        )
        .not.toContain("pl7.app/vdj/integration/editDistance");
    }
    const closeCdr3 = await run({
      plate: "Plate clones, 1 substitution in CDR3",
      feature: "CDR3",
      alphabet: "nucleotide",
      mode: "fuzzy",
    });
    const firstExports = await exportNames(project, integrationId);

    // The lengths the settings show after the run: those of the target sequences the search was
    // given. The target's chains are not told apart, so the range covers the light chain as well
    // as the heavy one the reference holds.
    const substituted = plates.get("Plate clones, 1 substitution in CDR3");
    if (substituted === undefined) throw new Error("No plate with one substitution in CDR3");
    const lengthsOf = async (chain: "A" | "B") =>
      Object.values(
        await regionLengths(
          project,
          ml,
          substituted.annotationId,
          substituted.wells,
          "CDR3",
          "nucleotide",
          chain,
        ),
      );
    const heavy = await lengthsOf("A");
    const both = [...heavy, ...(await lengthsOf("B"))];
    report("compared lengths", {
      stats: { minLen: closeCdr3?.stats.target.minLen, maxLen: closeCdr3?.stats.target.maxLen },
      heavy: [Math.min(...heavy), Math.max(...heavy)],
      bothChains: [Math.min(...both), Math.max(...both)],
    });
    expect(closeCdr3?.stats.target.minLen).toBe(Math.min(...both));
    expect(closeCdr3?.stats.target.maxLen).toBe(Math.max(...both));

    // What the search exports and shows: the differences on both sides and in the table.
    const exported = await poolSpecs(
      project,
      integrationId,
      (s) => s.name === "pl7.app/vdj/integration/editDistance",
    );
    report(
      "editDistance.specs",
      exported.map((s) => ({
        name: s.name,
        valueType: s.valueType,
        axes: s.axesSpec.map((a) => ({ name: a.name, domain: a.domain })),
        domain: s.domain,
        annotations: s.annotations,
      })),
    );
    expect(exported.map((s) => s.axesSpec[0]?.name).sort()).toEqual([
      "pl7.app/variantKey",
      "pl7.app/vdj/clonotypeKey",
    ]);
    for (const spec of exported) {
      expect(spec.valueType).toBe("Int");
      expect(spec.domain?.["pl7.app/vdj/feature"]).toBe("CDR3");
      expect(spec.domain?.["pl7.app/alphabet"]).toBe("nucleotide");
    }
    const referenceSide = await poolColumnId(
      project,
      integrationId,
      (s) =>
        s.name === "pl7.app/vdj/integration/editDistance" &&
        s.axesSpec[0]?.name === "pl7.app/vdj/clonotypeKey",
    );
    const referenceDifferences: Record<string, Cell> = {};
    for (const r of await columnRows(project, ml, referenceSide))
      referenceDifferences[moleculeByClonotype.get(r.axes["pl7.app/vdj/clonotypeKey"]) ?? "?"] =
        r.value;
    report("editDistance.reference", referenceDifferences);
    expect(referenceDifferences).toEqual(
      Object.fromEntries(["A01", "B01", "C01", "D01", "E01"].map((w) => [`P1-${w}-H`, 1])),
    );
    const table = await blockTable(project, ml, integrationId);
    report("resultsTable", table);
    const differences = table.columns.filter(
      (c) => c.name === "pl7.app/vdj/integration/editDistance",
    );
    expect(differences.map((c) => c.label)).toEqual(["Differences in CDR3 nt"]);
    const at = table.columns.indexOf(differences[0]);
    expect(table.rows.map((row) => row[at])).toEqual([1, 1, 1, 1, 1, 1]);

    // Genes not required: the same pairs. The run right after the previous one exports its
    // columns under the same names.
    await run({
      plate: "Plate clones, 1 substitution in CDR3",
      feature: "CDR3",
      alphabet: "nucleotide",
      mode: "fuzzy",
      genes: false,
    });
    const secondExports = await exportNames(project, integrationId);
    report("exportNames", { first: firstExports, second: secondExports });
    expect(secondExports).toEqual(firstExports);
    // The pool names an export after its frame, `pf`, and the column's name within it.
    expect(firstExports).toEqual({
      "pl7.app/vdj/integration/toTarget [pl7.app/vdj/clonotypeKey, pl7.app/variantKey]": "pf.link0",
      "pl7.app/vdj/integration/confidence [pl7.app/variantKey]": "pf.confidence1",
      "pl7.app/vdj/integration/matchCount [pl7.app/variantKey]": "pf.matchCount2",
      "pl7.app/vdj/integration/confidence [pl7.app/vdj/clonotypeKey]": "pf.confidence3",
      "pl7.app/vdj/integration/matchCount [pl7.app/vdj/clonotypeKey]": "pf.matchCount4",
      "pl7.app/vdj/integration/editDistance [pl7.app/variantKey]": "pf.targetEditDistance",
      "pl7.app/vdj/integration/editDistance [pl7.app/vdj/clonotypeKey]": "pf.referenceEditDistance",
    });

    // Three substitutions outside CDR3: within the domain's budget wherever the region is long
    // enough; CDR3 itself is unchanged, so the exact match keeps every pair.
    await run({
      plate: "Plate clones, 3 substitutions outside CDR3",
      feature: "VDJRegion",
      alphabet: "nucleotide",
      mode: "fuzzy",
    });
    await run({
      plate: "Plate clones, 3 substitutions outside CDR3",
      feature: "CDR3",
      alphabet: "nucleotide",
      mode: "exact",
    });

    // Amino acids: every substitution changes one residue, and the budget is counted in residues.
    for (const plateName of [
      "Plate clones, 1 substitution in CDR3",
      "Plate clones, 3 substitutions outside CDR3",
    ] as const)
      for (const feature of ["CDR3", "VDJRegion"] as const) {
        await run({ plate: plateName, feature, alphabet: "aminoacid", mode: "fuzzy" });
        const state = await project.getBlockState(integrationId).getValue();
        report(
          `${plateName} ${feature} aminoacid.matchStats`,
          okValue(state.outputs, "matchStats"),
        );
      }
  },
);

/** The block's results table as the UI gets it: its columns and rows. */
async function blockTable(project: ML.Project, ml: ML.MiddleLayer, integrationId: string) {
  const model = await waitForOutputs(
    project,
    integrationId,
    (o) => {
      const value = okValue(o, "resultsTable");
      return isRecord(value) && isTableHandle(value.fullTableHandle)
        ? value.fullTableHandle
        : undefined;
    },
    2 * MINUTE,
  );
  return tableRows(ml, model);
}

/** The export name of each column the block exports, keyed by the column's name and axes. */
async function exportNames(project: ML.Project, integrationId: string) {
  const pool = await project.getPoolColumns().getValue();
  const names: Record<string, string> = {};
  for (const c of pool.columns.filter((c) => c.producedBy === integrationId))
    names[`${c.spec.name} [${c.spec.axesSpec.map((a) => a.name).join(", ")}]`] = c.exportName;
  return names;
}
