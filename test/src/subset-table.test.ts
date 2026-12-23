import { ML, awaitStableState, tplTest } from "@platforma-sdk/test";
import { deepStrictEqual } from "node:assert";
import { resolve } from "node:path";

tplTest.skipIf(!process.env.PL_ADDRESS)(
  "exports preserve sparse chains, subset membership and left-joined results",
  { timeout: 360000 },
  async ({ helper, driverKit }) => {
    const spec = (name: string, valueType: string, ...axes: string[]) => ({
      kind: "PColumn",
      name,
      valueType,
      axesSpec: axes.map((name) => ({ name, type: "String" })),
    });
    const specs = {
      first: spec("first", "String", "target"),
      second: spec("second", "String", "target"),
      refSeq: spec("refSeq", "String", "reference"),
      counts: spec("counts", "Int", "sample", "target"),
      subset: spec("subset", "Int", "target"),
      link: spec("link", "Float", "reference", "target"),
    };
    const run = await helper.renderTemplate(
      false,
      {
        type: "from-file",
        path: resolve(
          import.meta.dirname,
          "../../workflow/dist/tengo/tpl/test.subset-table.test.plj.gz",
        ),
      },
      ["plain", "filtered", "abundance", "results", "reference"],
      (tx) => {
        const column = (keyLength: number, data: Record<string, number | string>) => {
          const ref = tx.createStruct(
            { name: "PColumnData/Json", version: "1" },
            JSON.stringify({ keyLength, data }),
          );
          tx.lockInputs(ref);
          return ref;
        };
        return {
          specs: tx.createValue(ML.Pl.JsonObject, JSON.stringify(specs)),
          first: column(1, { '["a"]': "X", '["b"]': "Y" }),
          second: column(1, { '["b"]': "Z", '["c"]': "W" }),
          refSeq: column(1, { '["r1"]': "X", '["r3"]': "W" }),
          counts: column(2, { '["s1","a"]': 1, '["s1","b"]': 2, '["s2","c"]': 3 }),
          subset: column(1, { '["b"]': 1, '["c"]': 1, '["d"]': 1 }),
          link: column(2, { '["r1","b"]': 1, '["r2","c"]': 1 }),
        };
      },
    );
    const bytes = async (output: "plain" | "filtered" | "abundance" | "results" | "reference") => {
      const handle = await awaitStableState(
        run.computeOutput(output, (acc, ctx) =>
          acc ? driverKit.blobDriver.getOnDemandBlob(acc.persist(), ctx).handle : undefined,
        ),
        300000,
      );
      return driverKit.blobDriver.getContent(handle!);
    };
    const tsv = async (output: "plain" | "filtered" | "abundance") =>
      new TextDecoder()
        .decode(await bytes(output))
        .trimEnd()
        .split("\n");
    const header = "clonotypeKey\tsequence_0\tsequence_1";
    deepStrictEqual(await tsv("plain"), [header, 'a\tX\t""', "b\tY\tZ", 'c\t""\tW']);
    deepStrictEqual(await tsv("filtered"), [header, "b\tY\tZ", "c\t\tW"]);
    deepStrictEqual(await tsv("abundance"), [
      "sampleId\tclonotypeKey\tabundance",
      "s1\tb\t2",
      "s2\tc\t3",
    ]);
    deepStrictEqual(await bytes("results"), await bytes("reference"));
  },
);
