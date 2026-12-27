import { z } from "zod4";
import { expectedSourceSchema } from "../contracts/sqlOperation/source";
import { expectedStructureSchema } from "../contracts/sqlOperation/schema";
import { readOnlyParamsIssue } from "../contracts/sqlOperation/readOnly";

const nonEmptyString = z.string().trim().min(1);
// Keep integer failures continuable so SQL option refinements still run.
const integerNumber = z
  .number()
  .refine(Number.isInteger, {
    message: "Expected integer, received float",
  })
  .max(Number.MAX_SAFE_INTEGER);
// The Hub caps legacy requests before the agent applies negotiated limits.
export const legacySqlHubLimits = {
  timeoutMs: 300_000,
  maxRows: 1_000_000,
  pageSize: 50_000,
  batchCommands: 32,
  sqlBytes: 1024 * 1024,
  namedParamsBytes: 2 * 1024 * 1024,
  // Operator-configurable below this maximum. Guided flows keep the existing 50k guard.
  bulkRowsCeiling: 1_000_000,
} as const;

export const legacySqlOptionNumbers = {
  timeout_ms: integerNumber.positive().max(legacySqlHubLimits.timeoutMs),
  max_rows: integerNumber.positive().max(legacySqlHubLimits.maxRows),
  page: integerNumber.positive(),
  page_size: integerNumber.positive().max(legacySqlHubLimits.pageSize),
  max_parallel_read_only_batch_items: integerNumber.positive(),
};
const jsonObjectSchema = z.record(z.string(), z.unknown());
const sqlTextSchema = z
  .string()
  .refine((value) => Buffer.byteLength(value) <= legacySqlHubLimits.sqlBytes, {
    message: "SQL exceeds 1048576 UTF-8 bytes",
  })
  .trim()
  .min(1);
const namedParamsSchema = jsonObjectSchema.refine(
  (params) =>
    Buffer.byteLength(JSON.stringify(params)) <= legacySqlHubLimits.namedParamsBytes,
  { message: "Named params exceed 2097152 UTF-8 bytes" },
);
// Mirror the agent's TraceContextValidator, including its vendor key grammar.
const traceStateKey = /^[a-z0-9][_a-z0-9*/-]{0,240}(?:@[a-z0-9][_a-z0-9*/-]{0,13})?$/;
const validTraceState = (value: string): boolean => {
  if (value.length > 512) return false;
  const members = value.split(",");
  return (
    members.length <= 32 &&
    members.every((member) => {
      const entry = member.trim();
      const separator = entry.indexOf("=");
      return (
        separator > 0 &&
        traceStateKey.test(entry.slice(0, separator)) &&
        /^[\x20-\x7e]{1,256}$/.test(entry.slice(separator + 1))
      );
    })
  );
};
export const rpcMetaSchema = z.looseObject({
  trace_id: nonEmptyString.optional(),
  request_id: nonEmptyString.optional(),
  agent_id: nonEmptyString.optional(),
  traceparent: z
    .string()
    .trim()
    .regex(/^[\da-f]{2}-[\da-f]{32}-[\da-f]{16}-[\da-f]{2}$/i)
    .optional(),
  tracestate: z
    .string()
    .trim()
    .refine(validTraceState, { message: "Invalid W3C tracestate" })
    .optional(),
  timestamp: z.iso.datetime({ offset: true }).optional(),
  outbound_compression: z.enum(["auto", "gzip", "none"]).optional(),
});

const rpcCommandEnvelopeSchema = z.object({
  jsonrpc: z.literal("2.0").optional(),
  id: z
    .union([z.string().refine((value) => value.trim().length > 0), z.number(), z.null()])
    .optional(),
  api_version: nonEmptyString.optional(),
  meta: rpcMetaSchema.optional(),
});

const clientTokenCarrierFields = {
  client_token: nonEmptyString.optional(),
  clientToken: nonEmptyString.optional(),
  auth: nonEmptyString.optional(),
} as const;

export const clientTokenCarrierParamsSchema = z.object(clientTokenCarrierFields).strict();

const sqlExecuteOptionsSchema = z
  .object({
    timeout_ms: legacySqlOptionNumbers.timeout_ms.optional(),
    max_rows: legacySqlOptionNumbers.max_rows.optional(),
    page: legacySqlOptionNumbers.page.optional(),
    page_size: legacySqlOptionNumbers.page_size.optional(),
    cursor: nonEmptyString.optional(),
    execution_mode: z.enum(["managed", "preserve"]).optional(),
    preserve_sql: z.boolean().optional(),
    multi_result: z.boolean().optional(),
    read_only: z.literal(true).optional(),
    prefer_db_streaming: z.boolean().optional(),
  })
  .strict();

const validateSqlExecuteOptions = (
  options: z.infer<typeof sqlExecuteOptionsSchema> | undefined,
  ctx: z.RefinementCtx,
  pathPrefix: (string | number)[],
): void => {
  if (!options) {
    return;
  }

  const hasPage = options.page !== undefined;
  const hasPageSize = options.page_size !== undefined;
  if (options.multi_result && (hasPage || hasPageSize || options.cursor)) {
    ctx.addIssue({
      code: "custom",
      message: "multi_result cannot be combined with pagination",
      path: [...pathPrefix, "multi_result"],
    });
  }
  if (hasPage !== hasPageSize) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "page and page_size must be used together",
      path: [...pathPrefix, hasPage ? "page_size" : "page"],
    });
  }

  if (options.cursor && (hasPage || hasPageSize)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "cursor cannot be combined with page or page_size",
      path: [...pathPrefix, "cursor"],
    });
  }

  if (
    (options.execution_mode === "preserve" || options.preserve_sql === true) &&
    (hasPage || hasPageSize || options.cursor)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        "execution_mode preserve cannot be combined with page, page_size, or cursor",
      path: [...pathPrefix, "execution_mode"],
    });
  }
  if (options.execution_mode === "managed" && options.preserve_sql === true)
    ctx.addIssue({
      code: "custom",
      message: "managed execution cannot preserve SQL",
      path: [...pathPrefix, "execution_mode"],
    });
};

export const sqlExecuteParamsSchema = z
  .object({
    expectedSource: expectedSourceSchema.optional(),
    expectedStructure: expectedStructureSchema.optional(),
    sql: sqlTextSchema,
    params: namedParamsSchema.optional(),
    ...clientTokenCarrierFields,
    idempotency_key: nonEmptyString.optional(),
    database: nonEmptyString.optional(),
    options: sqlExecuteOptionsSchema.optional(),
  })
  .strict()
  .superRefine((params, ctx) => {
    if (params.options?.read_only) {
      const issue = readOnlyParamsIssue(params);
      if (issue)
        ctx.addIssue({ code: "custom", message: issue, path: ["options", "read_only"] });
    }
    if (params.expectedStructure && !params.expectedSource)
      ctx.addIssue({
        code: "custom",
        message: "Structure verification requires expectedSource",
        path: ["expectedStructure"],
      });
    if (params.options?.multi_result === true && params.params !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "multi_result cannot be combined with params",
        path: ["options", "multi_result"],
      });
    }

    validateSqlExecuteOptions(params.options, ctx, ["options"]);
  });

export const sqlExecuteBatchCommandItemSchema = z
  .object({
    sql: sqlTextSchema,
    params: namedParamsSchema.optional(),
    execution_order: integerNumber.nonnegative().optional(),
  })
  .strict();

const sqlExecuteBatchOptionsSchema = z
  .object({
    timeout_ms: legacySqlOptionNumbers.timeout_ms.optional(),
    max_rows: legacySqlOptionNumbers.max_rows.optional(),
    transaction: z.boolean().optional(),
    max_parallel_read_only_batch_items:
      legacySqlOptionNumbers.max_parallel_read_only_batch_items.optional(),
  })
  .strict();

export const sqlExecuteBatchParamsSchema = z
  .object({
    commands: z
      .array(sqlExecuteBatchCommandItemSchema)
      .min(1)
      .max(legacySqlHubLimits.batchCommands),
    ...clientTokenCarrierFields,
    idempotency_key: nonEmptyString.optional(),
    database: nonEmptyString.optional(),
    options: sqlExecuteBatchOptionsSchema.optional(),
  })
  .strict();

export const sqlBulkInsertColumnSchema = z
  .object({
    name: nonEmptyString,
    type: z.enum(["i32", "i64", "text", "decimal", "binary", "timestamp"], {
      error: "Expected i32, i64, text, decimal, binary, or timestamp",
    }),
    nullable: z.boolean().optional(),
    max_len: integerNumber.nonnegative().optional(),
  })
  .strict();

const sqlBulkInsertOptionsSchema = z
  .object({
    timeout_ms: legacySqlOptionNumbers.timeout_ms.optional(),
  })
  .strict();

export const sqlBulkInsertParamsSchema = z
  .object({
    table: nonEmptyString,
    columns: z.array(sqlBulkInsertColumnSchema).min(1),
    rows: z.array(z.array(z.unknown())).min(1).max(legacySqlHubLimits.bulkRowsCeiling),
    ...clientTokenCarrierFields,
    idempotency_key: nonEmptyString.optional(),
    database: nonEmptyString.optional(),
    options: sqlBulkInsertOptionsSchema.optional(),
  })
  .strict()
  .superRefine((params, ctx) => {
    const columnCount = params.columns.length;
    params.rows.forEach((row, index) => {
      if (row.length !== columnCount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `row at index ${index} must have ${columnCount} value(s) to match columns`,
          path: ["rows", index],
        });
      }
    });
  });

export const sqlCancelParamsSchema = z
  .object({
    ...clientTokenCarrierFields,
    execution_id: nonEmptyString.optional(),
    request_id: nonEmptyString.optional(),
  })
  .strict()
  .refine(
    (params) => params.execution_id !== undefined || params.request_id !== undefined,
    {
      message: "params must include execution_id and/or request_id",
    },
  );

export const rpcDiscoverParamsSchema = jsonObjectSchema;

export const advancedJsonRpcCommandSchema = z.discriminatedUnion("method", [
  rpcCommandEnvelopeSchema
    .extend({
      method: z.literal("sql.execute"),
      params: sqlExecuteParamsSchema,
    })
    .strict()
    .refine((command) => !command.params.options?.read_only || command.id != null, {
      path: ["id"],
      message: "read_only requires an explicit JSON-RPC id",
    }),
  rpcCommandEnvelopeSchema
    .extend({
      method: z.literal("sql.executeBatch"),
      params: sqlExecuteBatchParamsSchema,
    })
    .strict(),
  rpcCommandEnvelopeSchema
    .extend({
      method: z.literal("sql.bulkInsert"),
      params: sqlBulkInsertParamsSchema,
    })
    .strict(),
  rpcCommandEnvelopeSchema
    .extend({
      method: z.literal("sql.cancel"),
      params: sqlCancelParamsSchema,
    })
    .strict(),
  rpcCommandEnvelopeSchema
    .extend({
      method: z.literal("rpc.discover"),
      params: rpcDiscoverParamsSchema.optional(),
    })
    .strict(),
  rpcCommandEnvelopeSchema
    .extend({
      method: z.literal("agent.getProfile"),
      params: clientTokenCarrierParamsSchema
        .extend({ include_diagnostics: z.boolean().optional() })
        .optional(),
    })
    .strict(),
  rpcCommandEnvelopeSchema
    .extend({
      method: z.literal("client_token.getPolicy"),
      params: clientTokenCarrierParamsSchema.optional(),
    })
    .strict(),
]);
