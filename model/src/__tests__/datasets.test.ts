import type { AxisSpec, PColumnSpec } from "@platforma-sdk/model";
import { describe, expect, test } from "vitest";
import { isDataset, isDatasetSubset } from "../datasets";

const axis = (name: string): AxisSpec => ({ name, type: "String" });

const column = (axes: string[], annotations: Record<string, string> = {}): PColumnSpec => ({
  kind: "PColumn",
  name: "pl7.app/vdj/uniqueMoleculeCount",
  valueType: "Long",
  axesSpec: axes.map(axis),
  annotations,
});

const anchor = { "pl7.app/isAnchor": "true" };

describe("isDataset", () => {
  test.each(["pl7.app/vdj/clonotypeKey", "pl7.app/vdj/scClonotypeKey", "pl7.app/variantKey"])(
    "accepts an anchor keyed by sample and %s",
    (key) => {
      expect(isDataset(column(["pl7.app/sampleId", key], anchor))).toBe(true);
    },
  );

  test("rejects a column that is not an anchor", () => {
    expect(isDataset(column(["pl7.app/sampleId", "pl7.app/variantKey"]))).toBe(false);
  });

  test("rejects an anchor on the key axis alone", () => {
    expect(isDataset(column(["pl7.app/variantKey"], anchor))).toBe(false);
  });

  test("rejects an anchor on another key axis", () => {
    expect(isDataset(column(["pl7.app/sampleId", "pl7.app/peptideKey"], anchor))).toBe(false);
  });
});

describe("isDatasetSubset", () => {
  test("accepts a column on a key axis alone", () => {
    expect(isDatasetSubset(column(["pl7.app/variantKey"]))).toBe(true);
  });

  test("rejects a column keyed by sample too", () => {
    expect(isDatasetSubset(column(["pl7.app/sampleId", "pl7.app/variantKey"]))).toBe(false);
  });
});
