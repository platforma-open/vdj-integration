import { describe, expect, test } from "vitest";
import {
  geneNamesWarning,
  noMatchHint,
  parseMatchStats,
  sideSummary,
  skippedNotice,
} from "../stats";

const tsv = (...lines: string[]) => lines.join("\n") + "\n";

describe("parseMatchStats", () => {
  test("reads a run made before gene names were counted", () => {
    expect(parseMatchStats(tsv("side\tmatched\ttotal", "target\t2\t4", "reference\t1\t3"))).toEqual(
      {
        target: { matched: 2, total: 4, pct: "50.0" },
        reference: { matched: 1, total: 3, pct: "33.3" },
      },
    );
  });

  test("reads the shared gene names and skips columns it does not know", () => {
    const stats = parseMatchStats(
      tsv(
        "side\tmatched\ttotal\texact\tdropped\tnewColumn\tsharedVGenes\tsharedJGenes",
        "target\t0\t5\t0\t1\tx\t0\t3",
        "reference\t0\t7\t0\t0\tx\t0\t3",
      ),
    );
    expect(stats?.target).toEqual({ matched: 0, total: 5, pct: "0.0", exact: 0 });
    expect(stats?.sharedGenes).toEqual({ v: 0, j: 3 });
  });

  test("reads what a search for close matches adds", () => {
    const stats = parseMatchStats(
      tsv(
        "side\tmatched\ttotal\texact\tdropped\tminLen\tmaxLen\tskippedEmpty\tskippedLetters\tskippedGenes\tsharedVGenes\tsharedJGenes",
        "target\t4\t5\t3\t0\t36\t45\t0\t1\t2\t3\t3",
        "reference\t4\t9\t3\t1\t\t\t5\t0\t0\t3\t3",
      ),
    );
    expect(stats?.target).toEqual({
      matched: 4,
      total: 5,
      pct: "80.0",
      exact: 3,
      minLen: 36,
      maxLen: 45,
      skipped: { empty: 0, letters: 1, genes: 2 },
    });
    // A side with nothing to compare has no lengths.
    expect(stats?.reference.minLen).toBeUndefined();
    expect(stats?.reference.skipped).toEqual({ empty: 5, letters: 0, genes: 0 });
  });

  test("gives nothing for a file without its columns or sides", () => {
    expect(parseMatchStats("")).toBeUndefined();
    expect(parseMatchStats(tsv("side\tmatched", "target\t1"))).toBeUndefined();
    expect(parseMatchStats(tsv("side\tmatched\ttotal", "target\t1\t2"))).toBeUndefined();
  });
});

describe("geneNamesWarning", () => {
  const stats = (v: number, j: number) => ({
    target: { matched: 0, total: 1, pct: "0.0" },
    reference: { matched: 0, total: 1, pct: "0.0" },
    sharedGenes: { v, j },
  });

  test("warns when genes must match and no V or no J name is shared", () => {
    expect(geneNamesWarning(stats(0, 0), true)).toContain("share no V or J gene name");
    expect(geneNamesWarning(stats(0, 2), true)).toContain("share no V gene name");
    expect(geneNamesWarning(stats(2, 0), true)).toContain("share no J gene name");
  });

  test("stays quiet when names are shared, genes need not match, or the run did not count", () => {
    expect(geneNamesWarning(stats(1, 1), true)).toBeUndefined();
    expect(geneNamesWarning(stats(0, 0), false)).toBeUndefined();
    expect(geneNamesWarning(undefined, true)).toBeUndefined();
    const { sharedGenes: _, ...older } = stats(0, 0);
    expect(geneNamesWarning(older, true)).toBeUndefined();
  });
});

describe("sideSummary", () => {
  const side = { matched: 5, total: 6, pct: "83.3", exact: 4 };

  test("adds those with no differences after a search for close matches", () => {
    expect(sideSummary({ ...side, skipped: { empty: 0, letters: 0, genes: 0 } })).toBe(
      "5/6 (83.3%) matched, of them 4 with 0 differences",
    );
  });

  test("leaves them out of an exact run", () => {
    expect(sideSummary(side)).toBe("5/6 (83.3%) matched");
  });
});

describe("skippedNotice", () => {
  const side = (skipped?: { empty: number; letters: number; genes: number }) => ({
    matched: 0,
    total: 1,
    pct: "0.0",
    ...(skipped !== undefined && { skipped }),
  });

  test("names each side with chain sequences skipped for their letters", () => {
    expect(
      skippedNotice({
        target: side({ empty: 3, letters: 2, genes: 1 }),
        reference: side({ empty: 0, letters: 1, genes: 4 }),
      }),
    ).toBe(
      "Some chain sequences have a letter other than a plain base or amino acid, such as N or a stop codon, and match only where identical: 2 chain sequences in the target and 1 chain sequence in the reference.",
    );
  });

  test("says nothing about empty chains or chains without genes, nor without a search", () => {
    // Single-cell secondary chains have no genes: they match nothing with genes required, in
    // either mode, so a search skipping them is no news.
    expect(
      skippedNotice({ target: side({ empty: 3, letters: 0, genes: 5 }), reference: side() }),
    ).toBeUndefined();
    expect(skippedNotice({ target: side(), reference: side() })).toBeUndefined();
  });
});

describe("noMatchHint", () => {
  const side = (matched: number, total: number, searched = false) => ({
    matched,
    total,
    pct: "0.0",
    ...(searched && { skipped: { empty: 0, letters: 0, genes: 0 } }),
  });

  test("points to close matches after an identical-sequences run that matched nothing", () => {
    expect(noMatchHint({ target: side(0, 6), reference: side(0, 5) }, true)).toContain(
      '"Allow substitutions"',
    );
  });

  test("stays quiet after a match, after a search, on an empty side and before a run", () => {
    expect(noMatchHint({ target: side(1, 6), reference: side(1, 5) }, true)).toBeUndefined();
    expect(
      noMatchHint({ target: side(0, 6, true), reference: side(0, 5, true) }, true),
    ).toBeUndefined();
    expect(noMatchHint({ target: side(0, 0), reference: side(0, 5) }, true)).toBeUndefined();
    expect(noMatchHint(undefined, true)).toBeUndefined();
  });

  test("gives way to the gene names warning, under which close matches find nothing either", () => {
    const noSharedV = { target: side(0, 6), reference: side(0, 5), sharedGenes: { v: 0, j: 3 } };
    expect(geneNamesWarning(noSharedV, true)).toBeDefined();
    expect(noMatchHint(noSharedV, true)).toBeUndefined();
    // With genes not required the warning is gone, and so is the reason to hold the hint back.
    expect(noMatchHint(noSharedV, false)).toContain('"Allow substitutions"');
  });
});
