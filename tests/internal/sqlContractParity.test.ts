import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import executeSchema from "../fixtures/sql-contracts/rpc.params.sql-operation-execute.schema.json";
import { sqlOperationExecuteParamsSchema } from "../../packages/n8n-nodes-plug-database/generated/shared/contracts/sqlOperation/params";

const directory = resolve("tests/fixtures/sql-contracts");

// dc1b8e19 published the same plan inline, before protected batches existed.
// Remove this projection when agents with the inline contract are retired.
function inlineExecuteSchema() {
  const { $schema, $id, description, definitions } = executeSchema;
  const { protectedOperation: _marker, ...properties } = definitions.plan.properties;
  return { $schema, $id, description, ...definitions.plan, properties };
}

function expectedSchema(name: string, source: unknown): unknown {
  if (
    name === executeSchema.$id &&
    typeof source === "object" &&
    source !== null &&
    !("definitions" in source)
  ) {
    return inlineExecuteSchema();
  }
  return JSON.parse(readFileSync(resolve(directory, name), "utf8"));
}

describe("canonical SQL schemas", () => {
  it("detects source contract drift in the explicitly required agent checkout", () => {
    const root = process.env.PLUG_AGENT_ROOT ?? resolve("../plug_agente");
    for (const name of readdirSync(directory)) {
      const source = resolve(root, "docs/communication/schemas", name);
      if (!existsSync(source)) {
        if (process.env.REQUIRE_PLUG_AGENT_CONTRACT === "1")
          throw new Error(`Missing required agent schema: ${name}`);
        continue;
      }
      const actual: unknown = JSON.parse(readFileSync(source, "utf8"));
      expect(actual, name).toEqual(expectedSchema(name, actual));
    }
  });
  const ajv = new Ajv({ strict: false });
  addFormats(ajv);
  const validate = ajv.compile(executeSchema);
  const legacyAjv = new Ajv({ strict: false });
  addFormats(legacyAjv);
  const validateInline = legacyAjv.compile(inlineExecuteSchema());
  const plan = {
    contractVersion: 1,
    operationId: "018f87c0-1111-7111-8111-123456789abc",
    fingerprint: "a".repeat(64),
    sourcePhysicalId: "b".repeat(64),
    database: "fixture",
    maxAffectedRows: 1,
    timeoutMs: 300000,
    steps: [
      {
        id: "step",
        effect: "update",
        sql: "UPDATE fixture SET x = :x",
        params: {
          x: {
            kind: "value",
            scalar: { type: "decimal", value: "12345678901234567890.123456789" },
          },
        },
        outputs: {},
        affectedRows: { min: 0, max: 1 },
      },
    ],
  };
  it("agrees with the canonical schema on plan fields and limits", () => {
    for (const payload of [
      plan,
      { ...plan, timeoutMs: 300001 },
      { ...plan, operationId: "not-a-uuid" },
      { ...plan, contractVersion: 2 },
      { ...plan, maxAffectedRows: 100001 },
      { ...plan, unknown: true },
    ]) {
      const accepted = validate(payload);
      expect(validateInline(payload)).toBe(accepted);
      expect(sqlOperationExecuteParamsSchema.safeParse(payload).success).toBe(accepted);
    }
    expect(validate(plan)).toBe(true);
  });

  it("should allow protectedOperation in the shared plan and reject it on sql.operation.execute", () => {
    const validatePlan = ajv.compile({ $ref: `${executeSchema.$id}#/definitions/plan` });
    const guarded = {
      ...plan,
      expectedSource: { version: 1, dialect: "mssql", identityHash: "c".repeat(64) },
    };
    const protectedPlan = { ...guarded, protectedOperation: 1 };
    expect(validatePlan(protectedPlan)).toBe(true);
    expect(validatePlan({ ...guarded, protectedOperation: 2 })).toBe(false);
    expect(validate(guarded)).toBe(true);
    expect(validateInline(guarded)).toBe(true);
    expect(sqlOperationExecuteParamsSchema.safeParse(guarded).success).toBe(true);
    expect(validate(protectedPlan)).toBe(false);
    expect(validateInline(protectedPlan)).toBe(false);
    expect(sqlOperationExecuteParamsSchema.safeParse(protectedPlan).success).toBe(false);
  });

  it("should detect drift in both the inline plan and the protected batch guard", () => {
    const inline = inlineExecuteSchema();
    const relaxed = { ...inline, additionalProperties: true };
    const missingGuard = { ...executeSchema, allOf: [executeSchema.allOf[0]] };
    for (const schema of [inline, executeSchema]) {
      expect(expectedSchema(schema.$id, schema)).toEqual(schema);
    }
    for (const changed of [relaxed, missingGuard]) {
      expect(expectedSchema(changed.$id, changed)).not.toEqual(changed);
    }
  });
});
