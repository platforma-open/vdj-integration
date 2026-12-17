import { readFile } from "node:fs/promises";
import type { PColumnSpec } from "@platforma-sdk/model";
import { pTableValue } from "@platforma-sdk/model";
import type { ML } from "@platforma-sdk/test";

export type Cell = string | number | undefined;

/** One row of a column: its axis values by axis name, and its value. */
export type ColumnRow = { axes: Record<string, Cell>; value: Cell };

/** The pool column of `blockId` that `filter` picks: exactly one, or the test fails. */
export async function poolColumnId(
  project: ML.Project,
  blockId: string,
  filter: (spec: PColumnSpec) => boolean,
) {
  const pool = await project.getPoolColumns().getValue();
  const found = pool.columns.filter((c) => c.producedBy === blockId && filter(c.spec));
  if (found.length !== 1)
    throw new Error(`Expected one pool column of block ${blockId}, found ${found.length}`);
  return found[0].columnId;
}

/** Every row of one pool column, read through a pool table of that column alone. */
export async function columnRows(
  project: ML.Project,
  ml: ML.MiddleLayer,
  columnId: Awaited<ReturnType<typeof poolColumnId>>,
): Promise<ColumnRow[]> {
  const computable = project.createPoolTable({ query: { type: "column", column: columnId } });
  try {
    const table = await computable.getValue();
    if (table.type !== "ok")
      throw new Error(`Pool table refused: ${JSON.stringify(table.refused)}`);
    const driver = ml.driverKit.pFrameDriver;
    const specs = await driver.getSpec(table.handle);
    const data = await driver.getData(
      table.handle,
      specs.map((_, i) => i),
    );
    const rows = (await driver.getShape(table.handle)).rows;
    const cell = (column: number, row: number): Cell => {
      const value = pTableValue(data[column], row, { na: undefined });
      return typeof value === "string" || typeof value === "number" ? value : undefined;
    };
    return Array.from({ length: rows }, (_, row) => {
      const axes: Record<string, Cell> = {};
      let value: Cell;
      specs.forEach((spec, column) => {
        if (spec.type === "axis") axes[spec.id.name] = cell(column, row);
        else value = cell(column, row);
      });
      return { axes, value };
    });
  } finally {
    computable.resetState();
  }
}

/** A molecule the NGS reads were made from: its id (`P1-A01-H`), chain and V(D)J domain. */
export type Molecule = { id: string; chain: string; domain: string };

export async function readMolecules(path: string): Promise<Molecule[]> {
  const [, ...lines] = (await readFile(path, "utf8")).trim().split("\n");
  return lines.map((line) => {
    const [id, chain, domain] = line.split("\t");
    return { id, chain, domain };
  });
}

/** The one molecule whose domain holds `cdr3`, or undefined when none or several do. */
export function moleculeOf(molecules: Molecule[], cdr3: Cell): string | undefined {
  if (typeof cdr3 !== "string" || cdr3 === "") return undefined;
  const found = molecules.filter((m) => m.domain.includes(cdr3));
  return found.length === 1 ? found[0].id : undefined;
}
