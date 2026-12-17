import type { PlRef } from "@platforma-sdk/model";
import { describe, expect, test } from "vitest";
import { datasetPairKey } from "../datasets";
import type { MatchSettings, PairFacts } from "../issues";
import { argsIssuesOf, pairFactsOf, pairIssues } from "../issues";

const ref = (blockId: string): PlRef => ({ __isRef: true, blockId, name: "anchor" });
const target = ref("target-block");
const reference = ref("reference-block");
const otherReference = ref("other-block");

const facts = (more: Partial<PairFacts> = {}): PairFacts => ({
  forDatasets: datasetPairKey(target, reference),
  nucleotide: ["CDR3", "VDJRegion"],
  aminoacid: ["CDR3"],
  genes: { target: true, reference: true },
  ...more,
});

const settings = (more: Partial<MatchSettings> = {}): MatchSettings => ({
  sequenceType: "nucleotide",
  feature: "CDR3",
  useGeneMatching: true,
  ...more,
});

const messages = (...args: Parameters<typeof argsIssuesOf>) =>
  argsIssuesOf(...args).map((issue) => {
    expect(issue.severity).toBe("error");
    return issue.message;
  });

describe("pairIssues", () => {
  test("finds nothing for a region both datasets have", () => {
    expect(pairIssues(facts(), settings())).toEqual({ genes: [] });
  });

  test("says when the pair shares no region at all", () => {
    expect(pairIssues(facts({ nucleotide: [], aminoacid: [] }), settings()).region).toBe(
      "The block has no region to match the target and reference datasets on: they share none, or draw the borders of the ones they share differently.",
    );
  });

  test("points to the other alphabet when only it has shared regions", () => {
    expect(pairIssues(facts({ nucleotide: [] }), settings({ feature: undefined })).region).toBe(
      "The block has no nucleotide region to match these datasets on: switch the sequence type to amino acid.",
    );
  });

  test("says when the picked region is not shared", () => {
    expect(
      pairIssues(facts(), settings({ sequenceType: "aminoacid", feature: "FR1" })).region,
    ).toBe(
      "The block does not match these datasets on FR1 amino acid: either a dataset lacks it, or the datasets draw its borders differently. Pick another matching region.",
    );
  });

  test("leaves an unpicked region to the caller while there are regions to pick", () => {
    expect(pairIssues(facts(), settings({ feature: undefined }))).toEqual({ genes: [] });
  });

  test("names each side without gene columns when genes must match", () => {
    const noGenes = facts({ genes: { target: false, reference: false } });
    expect(pairIssues(noGenes, settings()).genes).toEqual([
      'The target dataset has no V and J gene columns: turn off "Require matching V and J genes".',
      'The reference dataset has no V and J gene columns: turn off "Require matching V and J genes".',
    ]);
    expect(pairIssues(noGenes, settings({ useGeneMatching: false })).genes).toEqual([]);
  });
});

describe("argsIssuesOf", () => {
  const args = (
    more: Partial<MatchSettings> & {
      targetRef?: PlRef;
      referenceRef?: PlRef;
      matchingMode?: string;
      identity?: number;
    } = {},
  ) => ({
    targetRef: target,
    referenceRef: reference,
    ...settings(),
    ...more,
  });

  test("lets a complete block run", () => {
    expect(messages({ args: args(), data: { pairFacts: facts() } })).toEqual([]);
  });

  test("keeps Run off for an identity outside the range of a search for close matches", () => {
    const refused = "The identity of close matches must be between 0.8 and 1.";
    const pairFacts = facts();
    expect(
      messages({ args: args({ matchingMode: "fuzzy", identity: 0.5 }), data: { pairFacts } }),
    ).toEqual([refused]);
    expect(
      messages({ args: args({ matchingMode: "fuzzy", identity: 0.9 }), data: { pairFacts } }),
    ).toEqual([]);
  });

  test("asks for each missing dataset and the region", () => {
    expect(
      messages({
        args: args({ targetRef: undefined, referenceRef: undefined, feature: undefined }),
        data: {},
      }),
    ).toEqual([
      "Select the target dataset.",
      "Select the reference dataset.",
      "Select the matching region.",
    ]);
  });

  test("asks for the region when the pair has regions to pick from", () => {
    expect(messages({ args: args({ feature: undefined }), data: { pairFacts: facts() } })).toEqual([
      "Select the matching region.",
    ]);
  });

  test("asks for the region when nothing is known about the pair", () => {
    expect(messages({ args: args({ feature: undefined }), data: {} })).toEqual([
      "Select the matching region.",
    ]);
  });

  test("names why the pair cannot be matched instead of asking for a region", () => {
    expect(
      messages({
        args: args({ feature: undefined }),
        data: { pairFacts: facts({ nucleotide: [], aminoacid: [] }) },
      }),
    ).toEqual([
      "The block has no region to match the target and reference datasets on: they share none, or draw the borders of the ones they share differently. If the datasets were re-run since, open the block to check again.",
    ]);
  });

  test("keeps Run off for a side without gene columns", () => {
    expect(
      messages({
        args: args(),
        data: { pairFacts: facts({ genes: { target: true, reference: false } }) },
      }),
    ).toEqual([
      'The reference dataset has no V and J gene columns: turn off "Require matching V and J genes". If the datasets were re-run since, open the block to check again.',
    ]);
  });

  test("ignores facts taken for another pair", () => {
    const stale = facts({
      forDatasets: datasetPairKey(target, otherReference),
      nucleotide: [],
      aminoacid: [],
      genes: { target: false, reference: false },
    });
    expect(messages({ args: args(), data: { pairFacts: stale } })).toEqual([]);
  });
});

describe("pairFactsOf", () => {
  test("keeps the region names and the gene presence", () => {
    expect(
      pairFactsOf({
        forDatasets: "pair",
        nucleotide: [{ label: "VDJRegion (imputed)", value: "VDJRegion", imputed: true }],
        aminoacid: [],
        genes: { target: true, reference: false },
      }),
    ).toEqual({
      forDatasets: "pair",
      nucleotide: ["VDJRegion"],
      aminoacid: [],
      genes: { target: true, reference: false },
    });
  });
});
