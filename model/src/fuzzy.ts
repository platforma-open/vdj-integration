import { IDENTITY_RANGE } from "@platforma-open/milaboratories.vdj-integration.kind";
import type { Alphabet } from "./features";
import type { MatchStats } from "./stats";

/**
 * The identity a close match needs by default on a region. On the region's typical nucleotide
 * length it lets one substitution through (three on the whole domain), as 0.95 does on a 13-codon
 * CDR3: enough for a base-call error, not enough to tie two clones of one family. An amino-acid
 * sequence is a third as long, so the same identity may let none through (0 on a 13-residue CDR3,
 * 1 on a 129-residue domain).
 */
export function defaultIdentity(feature: string): number {
  return REGIONS[feature]?.identity ?? FALLBACK_IDENTITY;
}

/** The typical length of a region, in letters of the alphabet, for showing what a threshold
 *  means before a run has measured the sequences. */
export function typicalLength(feature: string, alphabet: Alphabet): number | undefined {
  const nt = REGIONS[feature]?.length;
  if (nt === undefined) return undefined;
  return alphabet === "nucleotide" ? nt : Math.round(nt / 3);
}

/**
 * How many substitutions a close match may have at this identity on a sequence of this
 * length, as `mitool search-all` counts them: identity = 1 − substitutions / length, and the
 * search allows floor((1 − identity) × length). The small term keeps a product such as
 * 0.05 × 40, which floats to just under 2, at 2.
 */
export function substitutionBudget(identity: number, length: number): number {
  return Math.floor((1 - identity) * length + 1e-9);
}

/** Why the block cannot search with this identity, if it cannot. */
export function identityIssue(identity: number): string | undefined {
  if (identity >= IDENTITY_RANGE.min && identity <= IDENTITY_RANGE.max) return undefined;
  return `The identity of close matches must be between ${IDENTITY_RANGE.min} and ${IDENTITY_RANGE.max}.`;
}

/**
 * What an identity allows, said for the settings: on a typical sequence of the region and, once
 * a run has compared the target's sequences, on the shortest and the longest of them.
 */
export function budgetText(
  identity: number,
  feature: string,
  alphabet: Alphabet,
  compared?: { minLen?: number; maxLen?: number },
): string {
  const unit = alphabet === "nucleotide" ? "nt" : "aa";
  const parts: string[] = [];
  const typical = typicalLength(feature, alphabet);
  if (typical !== undefined) {
    const n = substitutionBudget(identity, typical);
    parts.push(
      n === 0
        ? `No substitution on a typical ${feature} of ${typical} ${unit}: only identical sequences match.`
        : `Up to ${plural(n, "substitution")} on a typical ${feature} of ${typical} ${unit}.`,
    );
  }
  if (compared?.minLen !== undefined && compared.maxLen !== undefined) {
    const low = substitutionBudget(identity, compared.minLen);
    const high = substitutionBudget(identity, compared.maxLen);
    const lengths =
      compared.minLen === compared.maxLen
        ? `${compared.minLen} ${unit}`
        : `${compared.minLen}-${compared.maxLen} ${unit}`;
    const budget = low === high ? plural(low, "substitution") : `${low}-${high} substitutions`;
    parts.push(`The last run compared target sequences of ${lengths}: up to ${budget}.`);
  }
  return parts.join(" ");
}

/**
 * The target lengths the last run compared, for `budgetText`: only when that run compared the
 * region and the alphabet set now. Lengths of another region or alphabet say nothing about the
 * substitutions this identity allows.
 */
export function comparedLengths(
  stats: MatchStats | undefined,
  feature: string,
  alphabet: Alphabet,
): { minLen?: number; maxLen?: number } | undefined {
  const ranOn = stats?.ranOn;
  if (ranOn === undefined || ranOn.feature !== feature || ranOn.sequenceType !== alphabet)
    return undefined;
  return stats?.target;
}

// Internals

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** A region of unknown length gets the CDR3 value. */
const FALLBACK_IDENTITY = 0.95;

/**
 * Typical nucleotide lengths of human heavy-chain regions under IMGT numbering, and the default
 * identity, which lets one substitution through on that length (three on the whole domain); on
 * amino acids see `defaultIdentity`.
 * MiXCR's names of the same regions share their row.
 */
const CDR3 = { length: 39, identity: 0.95 }; // 13 codons: 1 substitution
const DOMAIN = { length: 387, identity: 0.99 }; // 129 codons: 3 substitutions
const FR4 = { length: 33, identity: 0.96 }; // 11 codons: 1 (0.97 would allow none)
const REGIONS: Record<string, { length: number; identity: number }> = {
  CDR3,
  VDJRegion: DOMAIN,
  VDJRegionInFrame: DOMAIN,
  FR1: { length: 75, identity: 0.98 }, // 25 codons: 1
  CDR1: { length: 24, identity: 0.95 }, // 8 codons: 1
  FR2: { length: 51, identity: 0.97 }, // 17 codons: 1
  CDR2: { length: 24, identity: 0.95 }, // 8 codons: 1; 7 codons too
  FR3: { length: 114, identity: 0.99 }, // 38 codons: 1
  FR4,
  FR4InFrame: FR4,
};
