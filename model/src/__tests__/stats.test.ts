import { describe, expect, test } from "vitest";
import { geneNamesWarning, parseMatchStats } from "../stats";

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
