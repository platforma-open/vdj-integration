import type { PColumnSpec } from "@platforma-sdk/model";
import { describe, expect, test } from "vitest";
import type { SequenceColumnFacts } from "../features";
import { sequenceColumnFacts, sharedFeatures } from "../features";

const nt = (feature: string, more: Partial<SequenceColumnFacts> = {}): SequenceColumnFacts => ({
  feature,
  alphabet: "nucleotide",
  imputed: false,
  ...more,
});

const aa = (feature: string, more: Partial<SequenceColumnFacts> = {}): SequenceColumnFacts =>
  nt(feature, { alphabet: "aminoacid", ...more });

const imgt = { numberingSchema: "imgt" };

/** A plate set: every region but the whole domain carries its scheme. */
const plate = (features: string[], more: Partial<SequenceColumnFacts> = {}) =>
  features.map((f) => nt(f, f === "VDJRegion" ? more : { ...imgt, ...more }));

const values = (options: { value: string }[]) => options.map((o) => o.value);

describe("sharedFeatures", () => {
  test("keeps only the regions both sides have, in the asked alphabet", () => {
    const target = [nt("CDR3"), nt("FR1"), aa("CDR2")];
    const reference = [nt("CDR3"), nt("CDR2"), aa("CDR2")];
    expect(values(sharedFeatures(target, reference, "nucleotide"))).toEqual(["CDR3"]);
    expect(values(sharedFeatures(target, reference, "aminoacid"))).toEqual(["CDR2"]);
  });

  test("puts the whole domain first, then CDR3, then the rest by name", () => {
    const features = ["FR2", "CDR3", "CDR1", "VDJRegion"];
    const side = features.map((f) => nt(f));
    expect(values(sharedFeatures(side, side, "nucleotide"))).toEqual([
      "VDJRegion",
      "CDR3",
      "CDR1",
      "FR2",
    ]);
  });

  test("marks a region imputed on one side and puts it after the observed ones", () => {
    const target = plate(["VDJRegion", "CDR3"]);
    const reference = [nt("CDR3"), nt("VDJRegion", { imputed: true })];
    expect(sharedFeatures(target, reference, "nucleotide")).toEqual([
      { label: "CDR3", value: "CDR3", imputed: false },
      { label: "VDJRegion (imputed)", value: "VDJRegion", imputed: true },
    ]);
  });

  test("counts a region as observed when one of its columns is observed", () => {
    const side = [nt("CDR3", { imputed: true }), nt("CDR3")];
    expect(sharedFeatures(side, side, "nucleotide")[0].imputed).toBe(false);
  });

  test("ignores a numbered side's sub-regions, which carry no scheme", () => {
    // A sub-region named like a region of the domain: only the numbered column counts.
    const target = [...plate(["VDJRegion", "CDR3"]), nt("CDR3"), nt("graft-loop")];
    const reference = [nt("VDJRegion"), nt("CDR3"), nt("graft-loop")];
    expect(values(sharedFeatures(target, reference, "nucleotide"))).toEqual(["VDJRegion", "CDR3"]);
  });

  test("keeps the whole domain of a numbered side, though it carries no scheme", () => {
    const target = plate(["VDJRegion", "CDR3"], { numberingSchema: "kabat" });
    const reference = [nt("VDJRegion")];
    expect(values(sharedFeatures(target, reference, "nucleotide"))).toEqual(["VDJRegion"]);
  });

  test("keeps sub-regions of a side that numbers nothing", () => {
    const side = [nt("graft-loop")];
    expect(values(sharedFeatures(side, side, "nucleotide"))).toEqual(["graft-loop"]);
  });

  test("is empty when the sides share no region", () => {
    expect(sharedFeatures([nt("CDR3")], [nt("FR1")], "nucleotide")).toEqual([]);
  });
});

describe("sequenceColumnFacts", () => {
  const spec = (domain: Record<string, string>, annotations: Record<string, string> = {}) =>
    ({
      kind: "PColumn",
      name: "pl7.app/vdj/sequence",
      valueType: "String",
      axesSpec: [{ name: "pl7.app/variantKey", type: "String" }],
      domain,
      annotations,
    }) satisfies PColumnSpec;

  test("reads the region, alphabet and imputation", () => {
    expect(
      sequenceColumnFacts(
        spec(
          { "pl7.app/vdj/feature": "VDJRegion", "pl7.app/alphabet": "nucleotide" },
          { "pl7.app/vdj/imputed": "true" },
        ),
      ),
    ).toEqual({ feature: "VDJRegion", alphabet: "nucleotide", imputed: true });
  });

  test("reads the scheme from the annotation, else from the domain", () => {
    const domain = { "pl7.app/vdj/feature": "CDR3", "pl7.app/alphabet": "aminoacid" };
    expect(
      sequenceColumnFacts(spec(domain, { "pl7.app/vdj/numberingSchema": "kabat" }))
        ?.numberingSchema,
    ).toBe("kabat");
    expect(
      sequenceColumnFacts(spec({ ...domain, "pl7.app/vdj/numberingSchema": "imgt" }))
        ?.numberingSchema,
    ).toBe("imgt");
  });

  test("skips a column without a region or with another alphabet", () => {
    expect(sequenceColumnFacts(spec({ "pl7.app/alphabet": "nucleotide" }))).toBeUndefined();
    expect(
      sequenceColumnFacts(spec({ "pl7.app/vdj/feature": "CDR3", "pl7.app/alphabet": "dna" })),
    ).toBeUndefined();
  });
});
