import type { PColumnSpec } from "@platforma-sdk/model";
import { describe, expect, test } from "vitest";
import type { SequenceColumnFacts } from "../features";
import { sequenceColumnFacts, sharedFeatures } from "../features";

const nt = (feature: string, more: Partial<SequenceColumnFacts> = {}): SequenceColumnFacts => ({
  feature,
  alphabet: "nucleotide",
  imputed: false,
  chain: "/",
  ...more,
});

const aa = (feature: string, more: Partial<SequenceColumnFacts> = {}): SequenceColumnFacts =>
  nt(feature, { alphabet: "aminoacid", ...more });

const imgt = { numberingSchema: "imgt" };

/** A plate set: every region but the whole domain carries its scheme. */
const plate = (features: string[], more: Partial<SequenceColumnFacts> = {}) =>
  features.map((f) => nt(f, f === "VDJRegion" ? more : { ...imgt, ...more }));

const values = (options: { value: string }[]) => options.map((o) => o.value);

/** A mixcr-clonotyping set assembled by VDJRegion: its amino-acid whole domain is in frame. */
const CLONOTYPING_FEATURES = ["FR1", "CDR1", "FR2", "CDR2", "FR3", "CDR3", "FR4", "VDJRegion"];
const clonotyping = (more: Partial<SequenceColumnFacts> = {}) => [
  ...CLONOTYPING_FEATURES.map((f) => nt(f, more)),
  ...CLONOTYPING_FEATURES.map((f) =>
    aa(f === "FR4" ? "FR4InFrame" : f === "VDJRegion" ? "VDJRegionInFrame" : f, more),
  ),
];

/** A mixcr-amplicon-alignment set: the same regions, none of them in frame. */
const amplicon = () => [
  ...CLONOTYPING_FEATURES.map((f) => nt(f)),
  ...CLONOTYPING_FEATURES.map((f) => aa(f)),
];

/** A plate set numbered by `schema`, in both alphabets. */
const plateBoth = (schema: string) => [
  ...plate(CLONOTYPING_FEATURES, { numberingSchema: schema }),
  ...plate(CLONOTYPING_FEATURES, { numberingSchema: schema }).map((c): SequenceColumnFacts => ({
    ...c,
    alphabet: "aminoacid",
  })),
];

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
    const reference = [
      nt("CDR3"),
      nt("VDJRegion", { imputed: true }),
      aa("VDJRegionInFrame", { imputed: true }),
    ];
    expect(sharedFeatures(target, reference, "nucleotide")).toEqual([
      { label: "CDR3", value: "CDR3", imputed: false },
      { label: "VDJRegion (imputed)", value: "VDJRegion", imputed: true },
    ]);
  });

  test("counts a region as observed when one of its columns is observed", () => {
    const side = [
      nt("CDR3", { imputed: true, chain: "A/primary" }),
      nt("CDR3", { chain: "B/primary" }),
    ];
    expect(sharedFeatures(side, side, "nucleotide")[0].imputed).toBe(false);
  });

  test("leaves out a region a numbered side has twice for one chain", () => {
    // A sub-region named after the whole domain: neither column carries a scheme, and the
    // workflow could not tell which to match on.
    const a = { chain: "A/primary" };
    const target = [
      ...plate(["VDJRegion", "CDR3"], a),
      nt("VDJRegion", a),
      aa("VDJRegionInFrame", a),
    ].filter((c) => c.alphabet === "nucleotide");
    const reference = clonotyping();
    expect(values(sharedFeatures(target, reference, "nucleotide"))).toEqual(["CDR3"]);
  });

  test("keeps a region a side has once for each of its chains", () => {
    const target = [
      ...plate(["VDJRegion", "CDR3"], { chain: "A/primary" }),
      ...plate(["VDJRegion", "CDR3"], { chain: "B/primary" }),
    ];
    expect(values(sharedFeatures(target, clonotyping(), "nucleotide"))).toEqual([
      "VDJRegion",
      "CDR3",
    ]);
  });

  test("ignores a numbered side's sub-regions, which carry no scheme", () => {
    // A sub-region named like a region of the domain: only the numbered column counts.
    const target = [...plate(["VDJRegion", "CDR3"]), nt("CDR3"), nt("graft-loop")];
    const reference = [nt("VDJRegion"), aa("VDJRegionInFrame"), nt("CDR3"), nt("graft-loop")];
    expect(values(sharedFeatures(target, reference, "nucleotide"))).toEqual(["VDJRegion", "CDR3"]);
  });

  test("keeps the whole domain of a numbered side, though it carries no scheme", () => {
    const target = plate(["VDJRegion", "CDR3"], { numberingSchema: "kabat" });
    const reference = [nt("VDJRegion"), aa("VDJRegionInFrame")];
    expect(values(sharedFeatures(target, reference, "nucleotide"))).toEqual(["VDJRegion"]);
  });

  test("keeps sub-regions of a side that numbers nothing", () => {
    const side = [nt("graft-loop")];
    expect(values(sharedFeatures(side, side, "nucleotide"))).toEqual(["graft-loop"]);
  });

  test("is empty when the sides share no region", () => {
    expect(sharedFeatures([nt("CDR3")], [nt("FR1")], "nucleotide")).toEqual([]);
  });

  test("offers an IMGT plate set against mixcr-clonotyping what the border rules can match", () => {
    const target = plateBoth("imgt");
    const reference = clonotyping();
    const expected = ["VDJRegion", "CDR3", "CDR1", "CDR2", "FR1", "FR2"];
    expect(values(sharedFeatures(target, reference, "nucleotide"))).toEqual(expected);
    // The amino-acid whole domain is offered under the plate set's name.
    expect(values(sharedFeatures(target, reference, "aminoacid"))).toEqual(expected);
    expect(values(sharedFeatures(reference, target, "aminoacid"))).toEqual(expected);
  });

  test("offers no whole domain against mixcr-amplicon-alignment", () => {
    const expected = ["CDR3", "CDR1", "CDR2", "FR1", "FR2"];
    expect(values(sharedFeatures(plateBoth("imgt"), amplicon(), "nucleotide"))).toEqual(expected);
    expect(values(sharedFeatures(plateBoth("imgt"), amplicon(), "aminoacid"))).toEqual(expected);
  });

  test("offers a Kabat or Chothia plate set the whole domain alone", () => {
    for (const schema of ["kabat", "chothia"]) {
      expect(values(sharedFeatures(plateBoth(schema), clonotyping(), "nucleotide"))).toEqual([
        "VDJRegion",
      ]);
      expect(values(sharedFeatures(plateBoth(schema), amplicon(), "aminoacid"))).toEqual([]);
    }
  });

  test("offers two plate sets everything under one scheme, the whole domain under two", () => {
    expect(values(sharedFeatures(plateBoth("imgt"), plateBoth("imgt"), "nucleotide"))).toEqual([
      "VDJRegion",
      "CDR3",
      "CDR1",
      "CDR2",
      "FR1",
      "FR2",
      "FR3",
      "FR4",
    ]);
    expect(values(sharedFeatures(plateBoth("imgt"), plateBoth("kabat"), "aminoacid"))).toEqual([
      "VDJRegion",
    ]);
  });

  test("leaves two MiXCR sets as they were", () => {
    expect(values(sharedFeatures(clonotyping(), clonotyping(), "aminoacid"))).toEqual([
      "VDJRegionInFrame",
      "CDR3",
      "CDR1",
      "CDR2",
      "FR1",
      "FR2",
      "FR3",
      "FR4InFrame",
    ]);
  });

  test("marks the whole domain imputed when the MiXCR side imputes it", () => {
    const reference = [
      ...clonotyping().filter((c) => c.feature === "CDR3"),
      nt("VDJRegion", { imputed: true }),
      aa("VDJRegionInFrame", { imputed: true }),
    ];
    expect(sharedFeatures(plateBoth("imgt"), reference, "aminoacid")).toEqual([
      { label: "CDR3", value: "CDR3", imputed: false },
      { label: "VDJRegion (imputed)", value: "VDJRegion", imputed: true },
    ]);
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
    ).toEqual({ feature: "VDJRegion", alphabet: "nucleotide", imputed: true, chain: "/" });
  });

  test("reads the chain from the chain domains", () => {
    const facts = sequenceColumnFacts(
      spec({
        "pl7.app/vdj/feature": "CDR3",
        "pl7.app/alphabet": "aminoacid",
        "pl7.app/vdj/scClonotypeChain": "B",
        "pl7.app/vdj/scClonotypeChain/index": "secondary",
      }),
    );
    expect(facts?.chain).toBe("B/secondary");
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
