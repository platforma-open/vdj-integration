/** One side's line of the matching step's statistics. */
export type SideStats = { matched: number; total: number; pct: string };

/** The matching step's statistics, as the Settings summary shows them. */
export type MatchStats = {
  target: SideStats;
  reference: SideStats;
  /** How many V and J gene names, without the allele, the two datasets share. Absent from runs
   *  made before the step counted them. */
  sharedGenes?: { v: number; j: number };
};

/** Read `stats.tsv`: a header and one line per side. Columns are found by name, so columns a
 *  newer step adds do not get in the way, and ones an older run lacks are left out. */
export function parseMatchStats(raw: string): MatchStats | undefined {
  const lines = raw.trim().split("\n");
  if (lines.length < 2) return undefined;
  const header = lines[0].split("\t");
  const column = (name: string) => header.indexOf(name);
  const side = column("side");
  const matched = column("matched");
  const total = column("total");
  if (side < 0 || matched < 0 || total < 0) return undefined;

  const rows = new Map(
    lines.slice(1).map((line): [string, string[]] => {
      const cells = line.split("\t");
      return [cells[side], cells];
    }),
  );
  const sideStats = (name: string): SideStats | undefined => {
    const cells = rows.get(name);
    if (cells === undefined) return undefined;
    const m = parseInt(cells[matched], 10);
    const t = parseInt(cells[total], 10);
    return { matched: m, total: t, pct: t > 0 ? ((m / t) * 100).toFixed(1) : "0.0" };
  };
  const target = sideStats("target");
  const reference = sideStats("reference");
  if (target === undefined || reference === undefined) return undefined;

  const sharedV = column("sharedVGenes");
  const sharedJ = column("sharedJGenes");
  const cells = rows.get("target");
  const sharedGenes =
    sharedV >= 0 && sharedJ >= 0 && cells !== undefined
      ? { v: parseInt(cells[sharedV], 10), j: parseInt(cells[sharedJ], 10) }
      : undefined;
  return { target, reference, ...(sharedGenes !== undefined && { sharedGenes }) };
}

/** The warning to show when genes must match but the datasets share no V or no J gene name:
 *  then no pair can match, as when one dataset names genes after a user's own reference. */
export function geneNamesWarning(
  stats: MatchStats | undefined,
  useGeneMatching: boolean,
): string | undefined {
  const shared = stats?.sharedGenes;
  if (!useGeneMatching || shared === undefined || (shared.v > 0 && shared.j > 0)) return undefined;
  const none = shared.v === 0 && shared.j === 0 ? "V or J" : shared.v === 0 ? "V" : "J";
  return `The datasets share no ${none} gene name, so no clonotype can match with "Require matching V and J genes" on. One of them may name genes after its own reference library: turn the option off to match by sequence alone.`;
}
