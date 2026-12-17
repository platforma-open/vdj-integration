import { describe, expect, test } from "vitest";
import { defaultIdentity, identityIssue, substitutionBudget, typicalLength } from "../fuzzy";

describe("substitutionBudget", () => {
  // As mitool search-all counts it: floor((1 - identity) * length).
  test.each([
    [0.95, 19, 0],
    [0.95, 20, 1],
    [0.95, 39, 1],
    [0.95, 40, 2],
    [0.95, 60, 3],
    [0.99, 99, 0],
    [0.99, 100, 1],
    [0.99, 387, 3],
    [0.99, 400, 4],
    [1, 400, 0],
  ])("identity %s on %s letters allows %s", (identity, length, budget) => {
    expect(substitutionBudget(identity, length)).toBe(budget);
  });
});

describe("defaultIdentity", () => {
  test("is 0.95 on CDR3 and 0.99 on the whole domain, under either name", () => {
    expect(defaultIdentity("CDR3")).toBe(0.95);
    expect(defaultIdentity("VDJRegion")).toBe(0.99);
    expect(defaultIdentity("VDJRegionInFrame")).toBe(0.99);
  });

  test.each(["CDR3", "VDJRegion", "FR1", "CDR1", "FR2", "CDR2", "FR3", "FR4", "FR4InFrame"])(
    "lets a typical %s through with at least one substitution",
    (feature) => {
      const length = typicalLength(feature, "nucleotide");
      expect(length).toBeDefined();
      expect(substitutionBudget(defaultIdentity(feature), length ?? 0)).toBeGreaterThanOrEqual(1);
    },
  );

  test("gives a region it does not know the CDR3 value", () => {
    expect(defaultIdentity("CDR3Short")).toBe(0.95);
    expect(typicalLength("CDR3Short", "nucleotide")).toBeUndefined();
  });
});

describe("typicalLength", () => {
  test("counts codons in amino acids", () => {
    expect(typicalLength("CDR3", "aminoacid")).toBe(13);
    expect(typicalLength("VDJRegion", "aminoacid")).toBe(129);
  });
});

describe("identityIssue", () => {
  test.each([0.8, 0.95, 1])("takes %s", (identity) => {
    expect(identityIssue(identity)).toBeUndefined();
  });

  test.each([0.79, 1.01, 0, Number.NaN])("refuses %s", (identity) => {
    expect(identityIssue(identity)).toBe(
      "The identity of close matches must be between 0.8 and 1.",
    );
  });
});
