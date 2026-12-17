import { readFile } from "node:fs/promises";
import type { PColumnSpec, PTableHandle } from "@platforma-sdk/model";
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
    const { columns, rows } = await tableRows(ml, table.handle);
    return rows.map((cells) => {
      const axes: Record<string, Cell> = {};
      let value: Cell;
      columns.forEach((column, i) => {
        if (column.type === "axis") axes[column.name] = cells[i];
        else value = cells[i];
      });
      return { axes, value };
    });
  } finally {
    computable.resetState();
  }
}

/** A column of a p-table as a reader needs it: an axis or a column, its name and label. */
export type TableColumn = {
  type: "axis" | "column";
  name: string;
  label?: string;
  domain?: Record<string, string>;
};

/** A p-table's columns and every row of it, cell by cell in column order. */
export async function tableRows(
  ml: ML.MiddleLayer,
  handle: PTableHandle,
): Promise<{ columns: TableColumn[]; rows: Cell[][] }> {
  const driver = ml.driverKit.pFrameDriver;
  const specs = await driver.getSpec(handle);
  const data = await driver.getData(
    handle,
    specs.map((_, i) => i),
  );
  const count = (await driver.getShape(handle)).rows;
  const cell = (column: number, row: number): Cell => {
    const value = pTableValue(data[column], row, { na: undefined });
    return typeof value === "string" || typeof value === "number" ? value : undefined;
  };
  const columns = specs.map((s): TableColumn => ({
    type: s.type,
    name: s.type === "axis" ? s.id.name : s.spec.name,
    label: s.spec.annotations?.["pl7.app/label"],
    domain: s.spec.domain,
  }));
  const rows = Array.from({ length: count }, (_, row) =>
    specs.map((_, column) => cell(column, row)),
  );
  return { columns, rows };
}

/** A table handle read from an output, which the test sees untyped. */
export function isTableHandle(value: unknown): value is PTableHandle {
  return typeof value === "string" && value.length > 0;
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
