import type { PlRef } from "@platforma-sdk/model";
import { createPlDataTableStateV2 } from "@platforma-sdk/model";
import { describe, expect, test } from "vitest";
import { argsOf } from "../args";
import { filterIdOf } from "../datasets";
import type { BlockData } from "../index";

const ref = (blockId: string, name: string): PlRef => ({ __isRef: true, blockId, name });

const data = (more: Partial<BlockData> = {}): BlockData => ({
  customBlockLabel: "",
  sequenceType: "nucleotide",
  useGeneMatching: true,
  tableState: createPlDataTableStateV2(),
  ...more,
});

/** The projection as it was before it stopped throwing, word for word. The platform compares
 *  args as bytes to tell whether results are stale, so key order and absent keys matter. */
function previousArgs(data: BlockData) {
  if (data.targetRef === undefined) throw new Error("No target ref");
  if (data.referenceRef === undefined) throw new Error("No reference ref");
  if (data.feature === undefined) throw new Error("No feature");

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
}

const complete = {
  targetRef: ref("target-block", "anchor"),
  referenceRef: ref("reference-block", "anchor"),
  feature: "CDR3",
};

describe("argsOf", () => {
  test.each([
    ["plain", data(complete)],
    ["with resources", data({ ...complete, mem: 16, cpu: 4 })],
    [
      "with both filters",
      data({
        ...complete,
        targetFilterRef: ref("filter-block", "subset"),
        referenceFilterRef: ref("filter-block", "other-subset"),
      }),
    ],
    [
      "amino acid, genes off",
      data({ ...complete, sequenceType: "aminoacid", useGeneMatching: false }),
    ],
    ["exact mode set", data({ ...complete, matchingMode: "exact", identityThreshold: 0.9 })],
    [
      "with the UI's own fields",
      data({ ...complete, subtitleLabel: "a ↔ b", customBlockLabel: "mine", pairFacts: undefined }),
    ],
  ])("gives complete data the args it always had: %s", (_name, d) => {
    expect(JSON.stringify(argsOf(d))).toBe(JSON.stringify(previousArgs(d)));
  });

  test("builds args from incomplete data instead of throwing", () => {
    expect(argsOf(data())).toEqual({
      targetRef: undefined,
      referenceRef: undefined,
      sequenceType: "nucleotide",
      feature: undefined,
      useGeneMatching: true,
      mem: undefined,
      cpu: undefined,
    });
    expect(() => previousArgs(data())).toThrow("No target ref");
  });

  test("leaves the snapshot of the pair out of the args", () => {
    const facts = {
      forDatasets: "x|y",
      nucleotide: ["CDR3"],
      aminoacid: [],
      genes: { target: true, reference: true },
    };
    expect(JSON.stringify(argsOf(data({ ...complete, pairFacts: facts })))).toBe(
      JSON.stringify(argsOf(data(complete))),
    );
  });

  test("adds the mode and the identity only when close matches are searched for", () => {
    expect(argsOf(data({ ...complete, matchingMode: "fuzzy" }))).toMatchObject({
      matchingMode: "fuzzy",
      identity: 0.95,
    });
    expect(
      argsOf(data({ ...complete, feature: "VDJRegion", matchingMode: "fuzzy" })).identity,
    ).toBe(0.99);
    expect(
      argsOf(data({ ...complete, matchingMode: "fuzzy", identityThreshold: 0.9 })).identity,
    ).toBe(0.9);
    // No region yet: no default either; the Run gate asks for the region.
    expect(argsOf(data({ matchingMode: "fuzzy" })).identity).toBeUndefined();
  });
});
