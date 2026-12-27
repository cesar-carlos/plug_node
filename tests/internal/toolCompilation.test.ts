import { afterEach, describe, expect, it, vi } from "vitest";
import Ajv from "ajv";
import jsonata from "jsonata";

import { executePlugToolsUtilityNode } from "../../packages/n8n-nodes-plug-database/generated/shared/n8n/plugToolsUtilityExecution";
import { createMockExecuteContext } from "../helpers/mockExecuteFunctions";

vi.mock("jsonata", async (importOriginal) => {
  const actual = await importOriginal<{ default: typeof jsonata }>();
  return { default: vi.fn(actual.default) };
});

const run = async (
  operation: "transformJson" | "validateJsonSchema",
  values: unknown[],
) => {
  const context = createMockExecuteContext({
    credentials: {
      user: "fixture",
      password: "fixture",
      baseUrl: "https://fixture.invalid",
    },
    responses: [],
    parameters: {
      [operation === "transformJson" ? "jsonataExpression" : "jsonSchema"]: values,
      json: Array.from({ length: values.length }, (_, index) =>
        JSON.stringify({ n: index }),
      ),
    },
    inputData: Array.from({ length: values.length }, (_, n) => ({ json: { n } })),
    continueOnFail: true,
  });
  const [items] = await executePlugToolsUtilityNode(
    context,
    { nodeDisplayName: "Plug" },
    operation,
  );
  expect(items.map((item) => item.pairedItem)).toEqual(
    Array.from({ length: values.length }, (_, item) => ({ item })),
  );
  return items.map(({ json }) => json);
};

describe("per-execution data tools", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("should compile a repeated schema once per execution and keep validation errors separate", async () => {
    const compile = vi.spyOn(Ajv.prototype, "compile");
    const schema = '{"properties":{"n":{"minimum":2}}}';
    const results = await Promise.all([
      run("validateJsonSchema", [schema, schema, schema]),
      run("validateJsonSchema", [schema, schema, schema]),
    ]);
    for (const [a, b, c] of results) {
      expect(a.result).toMatchObject({ valid: false, errors: [{ keyword: "minimum" }] });
      expect(b.result).toEqual(a.result);
      expect(b.result).not.toBe(a.result);
      expect(c.result).toEqual({ valid: true, errors: [] });
    }
    expect(compile).toHaveBeenCalledTimes(2);
  });

  it("should not expose shared schema fragments in errors from different items", async () => {
    const schema = '{"properties":{"n":{"enum":[3,4]}}}';
    const [first, second] = await run("validateJsonSchema", [schema, schema]);
    const allowed = (result: unknown) =>
      (result as { errors: { params: { allowedValues: number[] } }[] }).errors[0].params
        .allowedValues;
    allowed(first.result).push(99);
    expect(allowed(second.result)).toEqual([3, 4]);
  });

  it("should replace schemas with the same id and recover from bad JSON and invalid schemas", async () => {
    const schema = { $id: "urn:fixture:example", type: "object" };
    const values = [
      JSON.stringify(schema),
      JSON.stringify({ ...schema, required: ["other"] }),
      "{",
      '{"type":"bad"}',
      false,
      true,
      schema,
    ];
    const rows = await run("validateJsonSchema", values);
    expect(rows.map((row) => row.result)).toMatchObject([
      { valid: true },
      { valid: false },
      undefined,
      undefined,
      { valid: false },
      { valid: true },
      { valid: true },
    ]);
    expect(rows[2].error).toBeDefined();
    expect(rows[3].error).toBeDefined();
  });

  it("should see edits to an object schema reused by a workflow expression", async () => {
    const schema = { properties: { n: { minimum: 0 } } };
    const values = [schema, schema];
    Object.defineProperty(values, 1, {
      get() {
        schema.properties.n.minimum = 2;
        return schema;
      },
    });
    const rows = await run("validateJsonSchema", values);
    expect(rows[0].result).toEqual({ valid: true, errors: [] });
    expect(rows[1].result).toMatchObject({ valid: false });
  });

  it("should evaluate the next item after a JSONata runtime error", async () => {
    const expression = 'n = 1 ? $error("fixture") : n';
    const rows = await run("transformJson", [expression, expression, expression]);
    expect(rows.map((row) => row.result)).toEqual([0, undefined, 2]);
    expect(rows[1].error).toBeDefined();
    expect(jsonata).toHaveBeenCalledTimes(1);
  });

  it("should reuse only the last JSONata expression and evaluate the current input after errors", async () => {
    const expression = "($v := n + 1; $v)";
    const rows = await run("transformJson", [
      expression,
      expression,
      "n * 2",
      "n[",
      expression,
      expression,
    ]);
    expect(rows.map((row) => row.result)).toEqual([1, 2, 4, undefined, 5, 6]);
    expect(rows[3].error).toBeDefined();
    await run("transformJson", [expression]);
    expect(vi.mocked(jsonata).mock.calls.map(([text]) => text)).toEqual([
      expression,
      "n * 2",
      "n[",
      expression,
      expression,
    ]);
  });
});
