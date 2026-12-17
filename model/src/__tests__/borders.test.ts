import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { Alphabet, RegionMatch, SideBorders, SideRegion } from "../features";
import { regionMatch } from "../features";

// The cases the workflow's copy of the rules is tested on: the JSON of `CASES` in
// workflow/src/borders.test.tengo. One list, so the two copies cannot drift apart unnoticed.
type Case = {
  name: string;
  target: SideBorders;
  reference: SideBorders;
  feature: string;
  alphabet: Alphabet;
  expect: RegionMatch | undefined;
};

const source = readFileSync(
  new URL("../../../workflow/src/borders.test.tengo", import.meta.url),
  "utf8",
);
const OPEN = "CASES := json.decode(`";
const listed = source.slice(
  source.indexOf(OPEN) + OPEN.length,
  source.indexOf("`)", source.indexOf(OPEN)),
);
const cases: Case[] = parseCases(JSON.parse(listed));

describe("regionMatch", () => {
  test("reads the workflow's case list", () => {
    expect(cases.length).toBeGreaterThan(30);
  });

  test.each(cases.map((c): [string, Case] => [c.name, c]))("%s", (_name, c) => {
    expect(regionMatch(c.target, c.reference, c.feature, c.alphabet)).toEqual(c.expect);
  });
});

// Internals: the list is JSON, checked field by field rather than cast.

function parseCases(value: unknown): Case[] {
  if (!Array.isArray(value)) throw new Error("the case list is not an array");
  return value.map(parseCase);
}

function parseCase(value: unknown): Case {
  if (!isRecord(value)) throw new Error("a case is not an object");
  const { name, target, reference, feature, alphabet } = value;
  if (typeof name !== "string" || typeof feature !== "string")
    throw new Error("a case has no name or feature");
  if (alphabet !== "nucleotide" && alphabet !== "aminoacid")
    throw new Error(`${name}: unknown alphabet`);
  return {
    name,
    target: parseSide(target, name),
    reference: parseSide(reference, name),
    feature,
    alphabet,
    expect: value.expect === null ? undefined : parseMatch(value.expect, name),
  };
}

function parseSide(value: unknown, name: string): SideBorders {
  if (!isRecord(value) || typeof value.inFrame !== "boolean")
    throw new Error(`${name}: a side has no inFrame`);
  const schema = value.numberingSchema;
  if (schema === undefined) return { inFrame: value.inFrame };
  if (typeof schema !== "string") throw new Error(`${name}: numberingSchema is not a string`);
  return { numberingSchema: schema, inFrame: value.inFrame };
}

function parseMatch(value: unknown, name: string): RegionMatch {
  if (!isRecord(value)) throw new Error(`${name}: expect is not an object`);
  return {
    target: parseRegion(value.target, name),
    reference: parseRegion(value.reference, name),
  };
}

function parseRegion(value: unknown, name: string): SideRegion {
  if (!isRecord(value) || typeof value.feature !== "string" || !Array.isArray(value.trim))
    throw new Error(`${name}: a side of expect has no feature or trim`);
  const [start, end] = value.trim;
  if (typeof start !== "number" || typeof end !== "number" || value.trim.length !== 2)
    throw new Error(`${name}: trim is not two numbers`);
  return { feature: value.feature, trim: [start, end] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
