/** One side's line of the matching step's statistics. */
export type SideStats = {
  /** Clonotypes matched and in total. */
  matched: number;
  total: number;
  pct: string;
  /** Of the matched clonotypes, those whose best match has no differences: with two chains, on
   *  one chain, the other may differ. Absent from exact runs that cut no sequence. */
  exact?: number;
  /** The shortest and the longest sequence compared, after the cut; with a search for close
   *  matches, of the sequences it searched. Absent as `exact` is, and when the side had nothing to
   *  compare. */
  minLen?: number;
  maxLen?: number;
  /** Chain sequences, not clonotypes, the search for close matches skipped, by reason: a
   *  clonotype with two chains counts twice. Absent without a search. */
  skipped?: { empty: number; letters: number; genes: number };
};

/** The matching step's statistics, as the Settings summary shows them. */
export type MatchStats = {
  target: SideStats;
  reference: SideStats;
  /** How many V and J gene names, without the allele, the two datasets share. Absent from runs
   *  made before the step counted them. */
  sharedGenes?: { v: number; j: number };
  /** The region and alphabet the run compared, from its args. Absent when the block does not
   *  know the args of the run that wrote the statistics. */
  ranOn?: { feature?: string; sequenceType: "nucleotide" | "aminoacid" };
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
    // A count the file has for this side, or undefined when it has none.
    const count = (columnName: string): number | undefined => {
      const at = column(columnName);
      const value = at < 0 ? NaN : parseInt(cells[at], 10);
      return Number.isNaN(value) ? undefined : value;
    };
    const m = parseInt(cells[matched], 10);
    const t = parseInt(cells[total], 10);
    const exact = count("exact");
    const minLen = count("minLen");
    const maxLen = count("maxLen");
    const empty = count("skippedEmpty");
    const letters = count("skippedLetters");
    const genes = count("skippedGenes");
    return {
      matched: m,
      total: t,
      pct: t > 0 ? ((m / t) * 100).toFixed(1) : "0.0",
      ...(exact !== undefined && { exact }),
      ...(minLen !== undefined && { minLen }),
      ...(maxLen !== undefined && { maxLen }),
      ...(empty !== undefined &&
        letters !== undefined &&
        genes !== undefined && { skipped: { empty, letters, genes } }),
    };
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

/** One side's line of the summary: matched of all and, after a search for close matches, how
 *  many of the matched have no differences. Not "identical": a clonotype with two chains has
 *  none when one chain is identical, whatever the other. */
export function sideSummary(side: SideStats): string {
  const line = `${side.matched}/${side.total} (${side.pct}%) matched`;
  return side.skipped !== undefined && side.exact !== undefined
    ? `${line}, of them ${side.exact} with 0 differences`
    : line;
}

/** The chain sequences a search for close matches skipped for their letters, per side: they
 *  match only where identical. Undefined when it skipped none, or there was no search. Chains
 *  without a sequence, such as a missing secondary chain, are not worth a word; nor are chains
 *  without a V or a J gene, such as single-cell secondary chains: with genes required they match
 *  nothing in either mode. */
export function skippedNotice(stats: MatchStats | undefined): string | undefined {
  const sides = SIDE_NAMES.flatMap((name) => {
    const letters = stats?.[name].skipped?.letters ?? 0;
    return letters === 0 ? [] : [`${plural(letters, "chain sequence")} in the ${name}`];
  });
  if (sides.length === 0) return undefined;
  return `Some chain sequences have a letter other than a plain base or amino acid, such as N or a stop codon, and match only where identical: ${sides.join(" and ")}.`;
}

/** After an identical-sequences run that matched nothing: where to look next. A run that
 *  searched for close matches carries its skipped counts; one without them did not search. Not
 *  while the gene names warning stands: then close matches would find nothing either. */
export function noMatchHint(
  stats: MatchStats | undefined,
  useGeneMatching: boolean,
): string | undefined {
  if (stats === undefined || stats.target.skipped !== undefined) return undefined;
  if (geneNamesWarning(stats, useGeneMatching) !== undefined) return undefined;
  if (stats.target.total === 0 || stats.reference.total === 0 || stats.target.matched > 0)
    return undefined;
  return 'No clonotype has an identical sequence on the other side. To match sequences that differ in a few letters, such as a read with a base-call error, choose "Allow substitutions" under "Sequences match when" in Settings.';
}

// Internals

const SIDE_NAMES: readonly ("target" | "reference")[] = ["target", "reference"];

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
