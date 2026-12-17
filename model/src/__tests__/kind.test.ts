import { kind } from "@platforma-open/milaboratories.vdj-integration.kind";
import { describe, expect, test } from "vitest";

// The kind's runtime check of params from a template file.
const parse = (value: unknown) => kind.parseInitializationParams(value);

describe("kind params", () => {
  test("takes the matching mode and the identity threshold", () => {
    expect(parse({ matchingMode: "fuzzy", identityThreshold: 0.97 })).toMatchObject({
      matchingMode: "fuzzy",
      identityThreshold: 0.97,
    });
    expect(parse({ matchingMode: "exact" }).matchingMode).toBe("exact");
    expect(parse({ identityThreshold: 0.8 }).identityThreshold).toBe(0.8);
    expect(parse({ identityThreshold: 1 }).identityThreshold).toBe(1);
  });

  test("leaves both out of a template that has neither", () => {
    expect(parse({}).matchingMode).toBeUndefined();
    expect(parse({}).identityThreshold).toBeUndefined();
  });

  test.each([["approximate"], [1], [null]])("refuses the matching mode %s", (matchingMode) => {
    expect(() => parse({ matchingMode })).toThrow("'matchingMode' must be one of: exact, fuzzy.");
  });

  test.each([[0.5], [1.5], ["0.95"], [Number.NaN]])(
    "refuses the identity threshold %s",
    (identityThreshold) => {
      expect(() => parse({ identityThreshold })).toThrow(
        "'identityThreshold' must be a number between 0.8 and 1.",
      );
    },
  );

  test("still checks the sequence type", () => {
    expect(parse({ sequenceType: "nucleotide" }).sequenceType).toBe("nucleotide");
    expect(() => parse({ sequenceType: "rna" })).toThrow(
      "'sequenceType' must be one of: nucleotide, aminoacid.",
    );
  });
});
