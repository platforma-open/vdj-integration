import { describe, expect, test } from "vitest";
import {
  budgetText,
  comparedLengths,
  defaultIdentity,
  identityIssue,
  substitutionBudget,
  typicalLength,
} from "../fuzzy";
import type { MatchStats } from "../stats";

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

describe("budgetText", () => {
  test("says what the identity allows on a typical sequence of the region", () => {
    expect(budgetText(0.95, "CDR3", "nucleotide")).toBe(
      "Up to 1 substitution on a typical CDR3 of 39 nt.",
    );
    expect(budgetText(0.99, "VDJRegion", "nucleotide")).toBe(
      "Up to 3 substitutions on a typical VDJRegion of 387 nt.",
    );
  });

  test("warns when the identity allows nothing on the typical length", () => {
    expect(budgetText(0.95, "CDR3", "aminoacid")).toBe(
      "No substitution on a typical CDR3 of 13 aa: only identical sequences match.",
    );
  });

  test("adds the lengths the last run compared", () => {
    expect(budgetText(0.95, "CDR3", "nucleotide", { minLen: 36, maxLen: 72 })).toBe(
      "Up to 1 substitution on a typical CDR3 of 39 nt. The last run compared target sequences of 36-72 nt: up to 1-3 substitutions.",
    );
    expect(budgetText(0.95, "CDR3Short", "nucleotide", { minLen: 40, maxLen: 40 })).toBe(
      "The last run compared target sequences of 40 nt: up to 2 substitutions.",
    );
  });

  test("puts one substitution in the singular in both parts", () => {
    expect(budgetText(0.99, "VDJRegion", "aminoacid", { minLen: 107, maxLen: 131 })).toBe(
      "Up to 1 substitution on a typical VDJRegion of 129 aa. The last run compared target sequences of 107-131 aa: up to 1 substitution.",
    );
  });
});

describe("comparedLengths", () => {
  const side = { matched: 1, total: 2, pct: "50.0", exact: 1, minLen: 39, maxLen: 45 };
  const ranOnCdr3Nt: MatchStats = {
    target: side,
    reference: side,
    ranOn: { feature: "CDR3", sequenceType: "nucleotide" },
  };

  test("gives the last run's lengths for the region and alphabet it compared", () => {
    expect(comparedLengths(ranOnCdr3Nt, "CDR3", "nucleotide")).toEqual(side);
  });

  test("gives none once the alphabet has changed", () => {
    const compared = comparedLengths(ranOnCdr3Nt, "CDR3", "aminoacid");
    expect(compared).toBeUndefined();
    expect(budgetText(0.95, "CDR3", "aminoacid", compared)).toBe(
      "No substitution on a typical CDR3 of 13 aa: only identical sequences match.",
    );
  });

  test("gives none once the region has changed", () => {
    const compared = comparedLengths(ranOnCdr3Nt, "VDJRegion", "nucleotide");
    expect(compared).toBeUndefined();
    expect(budgetText(0.99, "VDJRegion", "nucleotide", compared)).toBe(
      "Up to 3 substitutions on a typical VDJRegion of 387 nt.",
    );
  });

  test("gives none when the run's args are not known, or there was no run", () => {
    expect(
      comparedLengths({ target: side, reference: side }, "CDR3", "nucleotide"),
    ).toBeUndefined();
    expect(comparedLengths(undefined, "CDR3", "nucleotide")).toBeUndefined();
  });
});
