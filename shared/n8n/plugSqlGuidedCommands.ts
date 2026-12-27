import type { IExecuteFunctions } from "n8n-workflow";
import { randomUUID } from "node:crypto";

import { DEFAULT_API_VERSION } from "../contracts/api";
import type {
  BuiltCommandRequest,
  JsonObject,
  PlugResolvedExecutionContext,
  SqlBulkInsertColumn,
  SqlExecuteBatchCommandItem,
} from "../contracts/api";
import { PlugValidationError } from "../contracts/errors";
import { isRecord, parseOptionalJsonArray, parseOptionalJsonObject } from "../utils/json";
import { stripSqlCommentsAndStrings } from "../utils/sqlText";
import {
  legacySqlHubLimits,
  legacySqlOptionNumbers,
  sqlExecuteBatchCommandItemSchema,
  sqlBulkInsertColumnSchema,
} from "./plugAdvancedJsonRpcMethodSchemas";
import { applyCommandDefaults } from "./plugCommandDefaults";
import {
  toCollection,
  toOptionalBoolean,
  toOptionalPositiveNumber,
  toOptionalString,
} from "./plugExecutionParameters";
import {
  plugBulkInsertMaxRows,
  resolveAutoMaxParallelReadOnlyBatchItems,
} from "./plugSqlPerformanceHints";

const readSqlNumber = (
  field: keyof typeof legacySqlOptionNumbers,
  value: unknown,
): number | undefined => {
  if (value === undefined) return undefined;
  // Guided row, pagination and parallelism controls default to zero (omit).
  if (value === 0 && field !== "timeout_ms") return undefined;
  const parsed = legacySqlOptionNumbers[field].safeParse(value);
  if (!parsed.success) {
    throw new PlugValidationError(`${field}: ${parsed.error.issues[0].message}`);
  }
  return parsed.data;
};

const sqlTemplateMarkers = [
  "{{substitua_pela_tabela}}",
  "example_table",
  "sua_tabela",
  "TODO",
  "CHANGE_ME",
] as const;

const sqlNamedParameterPattern = /(?<!:):([A-Za-z_][A-Za-z0-9_]*)/g;

const findTemplateMarker = (sql: string): string | undefined => {
  const normalizedSql = sql.toLowerCase();

  return sqlTemplateMarkers.find((marker) =>
    normalizedSql.includes(marker.toLowerCase()),
  );
};

/**
 * Named SQL bindings (`:param`) after stripping comments and string literals.
 * Shared by guided SQL validation and MCP capability definition cross-checks.
 */
export const listNamedSqlParameters = (sql: string): string[] =>
  findNamedSqlParameters(stripSqlCommentsAndStrings(sql));

const findNamedSqlParameters = (cleanSql: string): string[] => {
  const parameters = new Set<string>();

  for (const match of cleanSql.matchAll(sqlNamedParameterPattern)) {
    const name = match[1];
    if (name !== undefined) {
      parameters.add(name);
    }
  }

  return [...parameters];
};

const validateNamedSqlParameters = (
  cleanSql: string,
  params: JsonObject | undefined,
  fieldLabel: string,
): void => {
  const parameterNames = findNamedSqlParameters(cleanSql);
  if (parameterNames.length === 0) {
    return;
  }

  const missingParameter = parameterNames.find(
    (parameterName) => !params || !(parameterName in params),
  );
  if (!missingParameter) {
    return;
  }

  throw new PlugValidationError(
    `${fieldLabel} uses :${missingParameter}, but Named Params JSON does not contain the key "${missingParameter}".`,
  );
};

const validateSafeMutationSql = (cleanSql: string, fieldLabel: string): void => {
  const cleanStatements = cleanSql
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");

  const unsafeStatement = cleanStatements.find((statement) => {
    const normalizedStatement = statement.replace(/\s+/g, " ").toLowerCase();
    return (
      /(^|\s)(update|delete)\s/.test(normalizedStatement) &&
      !/(^|\s)where\s/.test(normalizedStatement)
    );
  });

  if (!unsafeStatement) {
    return;
  }

  throw new PlugValidationError(
    `${fieldLabel} contains UPDATE/DELETE without WHERE. Add a WHERE clause or turn off Require WHERE for UPDATE/DELETE in Additional Options.`,
  );
};

const mutatingSqlLeadPattern =
  /^(insert|update|delete|merge|drop|alter|create|truncate|exec|execute|grant|revoke)\b/;

/**
 * MCP capability SQL must be read-only. Rejects any statement that is not a
 * leading SELECT / WITH ... SELECT after comments and string literals are stripped.
 */
export const assertSqlIsReadOnly = (sql: string, fieldLabel: string): void => {
  const cleanStatements = stripSqlCommentsAndStrings(sql)
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");

  if (cleanStatements.length === 0) {
    throw new PlugValidationError(`${fieldLabel} must contain a SELECT statement.`);
  }

  for (const statement of cleanStatements) {
    const normalized = statement.replace(/\s+/g, " ").trim().toLowerCase();
    if (mutatingSqlLeadPattern.test(normalized)) {
      throw new PlugValidationError(
        `${fieldLabel} must be read-only SELECT. Mutating or DDL statements are not allowed for MCP capabilities.`,
      );
    }

    const isSelect = normalized.startsWith("select");
    const isCteSelect = normalized.startsWith("with ") && /\bselect\b/.test(normalized);
    if (!isSelect && !isCteSelect) {
      throw new PlugValidationError(
        `${fieldLabel} must be a SELECT (or WITH ... SELECT) statement.`,
      );
    }
  }
};

export const validateGuidedSql = (
  sql: string,
  params: JsonObject | undefined,
  options: {
    readonly fieldLabel: string;
    readonly requireWhereForUpdateDelete: boolean;
  },
): void => {
  const marker = findTemplateMarker(sql);
  if (marker) {
    throw new PlugValidationError(
      `${options.fieldLabel} still contains ${marker}; replace it before running the node.`,
    );
  }

  const cleanSql = stripSqlCommentsAndStrings(sql);
  validateNamedSqlParameters(cleanSql, params, options.fieldLabel);

  if (options.requireWhereForUpdateDelete) {
    validateSafeMutationSql(cleanSql, options.fieldLabel);
  }
};

export const parseBulkInsertColumns = (value: unknown): SqlBulkInsertColumn[] => {
  if (!Array.isArray(value) || value.length === 0) {
    throw new PlugValidationError("Columns JSON must be a non-empty array");
  }

  return value.map((column, index) => {
    if (!isRecord(column)) {
      throw new PlugValidationError(`Column at index ${index} must be an object`);
    }

    const parsed = sqlBulkInsertColumnSchema.safeParse({
      ...column,
      type: typeof column.type === "string" ? column.type.trim() : column.type,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new PlugValidationError(
        `Column at index ${index} ${issue.path.join(".")}: ${issue.message}`,
      );
    }
    return parsed.data;
  });
};

export const parseBulkInsertRows = (
  value: unknown,
  columnCount: number,
): readonly (readonly unknown[])[] => {
  if (!Array.isArray(value) || value.length === 0) {
    throw new PlugValidationError("Rows JSON must be a non-empty array");
  }

  return value.map((row, index) => {
    if (!Array.isArray(row)) {
      throw new PlugValidationError(`Row at index ${index} must be an array`);
    }

    if (row.length !== columnCount) {
      throw new PlugValidationError(
        `Row at index ${index} must have ${columnCount} value(s) to match Columns JSON`,
      );
    }

    return row;
  });
};

export const buildGuidedSqlCommand = (
  context: IExecuteFunctions,
  itemIndex: number,
  executionContext: PlugResolvedExecutionContext,
): BuiltCommandRequest => {
  const sql = context.getNodeParameter("sql", itemIndex) as string;
  const namedParamsJson = context.getNodeParameter(
    "namedParamsJson",
    itemIndex,
    "",
  ) as string;
  const options = toCollection(context, "sqlOptions", itemIndex);
  const params = parseOptionalJsonObject(namedParamsJson, "Named Params JSON");
  if (Buffer.byteLength(sql) > legacySqlHubLimits.sqlBytes)
    throw new PlugValidationError("SQL exceeds 1048576 UTF-8 bytes");
  if (
    params &&
    Buffer.byteLength(JSON.stringify(params)) > legacySqlHubLimits.namedParamsBytes
  )
    throw new PlugValidationError("Named params exceed 2097152 UTF-8 bytes");
  const timeoutMs = readSqlNumber("timeout_ms", options.timeoutMs);
  const maxRows = readSqlNumber("max_rows", options.maxRows);
  const executionMode =
    options.executionMode === "managed" || options.executionMode === "preserve"
      ? options.executionMode
      : undefined;
  const multiResult = toOptionalBoolean(options.multiResult);
  if (
    "read_only" in options ||
    (options.readOnly !== undefined && typeof options.readOnly !== "boolean")
  )
    throw new PlugValidationError("Read Only must be a boolean.");
  const readOnly = options.readOnly === true;
  const preferDbStreaming = toOptionalBoolean(options.preferDbStreaming);
  const page = readSqlNumber("page", options.page);
  const pageSize = readSqlNumber("page_size", options.pageSize);
  const cursor = toOptionalString(options.cursor);
  const database = toOptionalString(options.database);
  const idempotencyKey = toOptionalString(options.idempotencyKey);
  const apiVersion = toOptionalString(options.apiVersion) ?? DEFAULT_API_VERSION;
  const meta = parseOptionalJsonObject(String(options.metaJson ?? ""), "RPC Meta JSON");
  const requireWhereForUpdateDelete =
    toOptionalBoolean(options.requireWhereForUpdateDelete) ?? true;

  if (
    (page !== undefined && pageSize === undefined) ||
    (page === undefined && pageSize !== undefined)
  ) {
    throw new PlugValidationError("Page and Page Size must be used together");
  }

  if (cursor && (page !== undefined || pageSize !== undefined)) {
    throw new PlugValidationError("Cursor cannot be combined with Page or Page Size");
  }

  if (
    executionMode === "preserve" &&
    (page !== undefined || pageSize !== undefined || cursor)
  ) {
    throw new PlugValidationError(
      "Execution Mode Preserve cannot be combined with Page, Page Size, or Cursor",
    );
  }

  if (multiResult && (page !== undefined || pageSize !== undefined || cursor)) {
    throw new PlugValidationError(
      "Multi Result cannot be combined with Page, Page Size, or Cursor",
    );
  }
  if (multiResult === true && params !== undefined) {
    throw new PlugValidationError(
      "Multi Result cannot be combined with Named Params JSON",
    );
  }

  validateGuidedSql(sql, params, {
    fieldLabel: "SQL",
    requireWhereForUpdateDelete,
  });

  const command = applyCommandDefaults(
    {
      method: "sql.execute",
      ...(readOnly ? { id: randomUUID() } : {}),
      params: {
        sql,
        ...(params ? { params } : {}),
        ...(database ? { database } : {}),
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
        options: {
          ...(readOnly ? { read_only: true } : {}),
          ...(timeoutMs ? { timeout_ms: timeoutMs } : {}),
          ...(maxRows ? { max_rows: maxRows } : {}),
          ...(executionMode ? { execution_mode: executionMode } : {}),
          ...(multiResult !== undefined ? { multi_result: multiResult } : {}),
          ...(preferDbStreaming !== undefined
            ? { prefer_db_streaming: preferDbStreaming }
            : {}),
          ...(page ? { page } : {}),
          ...(pageSize ? { page_size: pageSize } : {}),
          ...(cursor ? { cursor } : {}),
        },
      },
    },
    executionContext,
    apiVersion,
    meta,
  );

  return {
    operation: "executeSql",
    agentId: executionContext.resolvedAgentId,
    channel: "rest",
    responseMode: "aggregatedJson",
    command,
    timeoutMs,
  };
};

const mapGuidedBatchCommandItems = (
  commands: unknown[],
  requireWhereForUpdateDelete: boolean,
): SqlExecuteBatchCommandItem[] =>
  commands.map((item, index) => {
    if (!isRecord(item)) {
      throw new PlugValidationError(`Batch command at index ${index} must be an object`);
    }
    if (typeof item.sql !== "string" || item.sql.trim() === "") {
      throw new PlugValidationError(`Batch command at index ${index} must include sql`);
    }

    const parsed = sqlExecuteBatchCommandItemSchema.safeParse(item);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new PlugValidationError(
        `Batch command at index ${index} ${issue.path.join(".")}: ${issue.message}`,
      );
    }
    validateGuidedSql(item.sql, parsed.data.params, {
      fieldLabel: `Batch command at index ${index}`,
      requireWhereForUpdateDelete,
    });

    return { ...parsed.data, sql: item.sql };
  });

export const buildGuidedBatchCommand = (
  context: IExecuteFunctions,
  itemIndex: number,
  executionContext: PlugResolvedExecutionContext,
  commandsOverride?: unknown[],
): BuiltCommandRequest => {
  const options = toCollection(context, "batchOptions", itemIndex);
  const requireWhereForUpdateDelete =
    toOptionalBoolean(options.requireWhereForUpdateDelete) ?? true;

  const commands =
    commandsOverride ??
    parseOptionalJsonArray(
      context.getNodeParameter("batchCommandsJson", itemIndex) as string,
      "Batch Commands JSON",
    );
  if (!commands || commands.length === 0) {
    throw new PlugValidationError(
      "Batch Commands JSON must contain at least one command",
    );
  }

  if (commands.length > legacySqlHubLimits.batchCommands) {
    throw new PlugValidationError(
      `Batch Commands JSON cannot exceed ${legacySqlHubLimits.batchCommands} commands`,
    );
  }
  const batchItems = mapGuidedBatchCommandItems(commands, requireWhereForUpdateDelete);
  const timeoutMs = readSqlNumber("timeout_ms", options.timeoutMs);
  const maxRows = readSqlNumber("max_rows", options.maxRows);
  const transaction = toOptionalBoolean(options.transaction);
  const maxParallelReadOnlyBatchItems = readSqlNumber(
    "max_parallel_read_only_batch_items",
    options.maxParallelReadOnlyBatchItems,
  );
  const maxParallelExplicit = "maxParallelReadOnlyBatchItems" in options;
  const autoPerformanceHints = toOptionalBoolean(options.autoPerformanceHints) ?? true;
  const resolvedMaxParallelReadOnlyBatchItems = maxParallelExplicit
    ? maxParallelReadOnlyBatchItems
    : resolveAutoMaxParallelReadOnlyBatchItems(
        batchItems,
        maxParallelReadOnlyBatchItems,
        autoPerformanceHints,
      );
  const database = toOptionalString(options.database);
  const idempotencyKey = toOptionalString(options.idempotencyKey);
  const apiVersion = toOptionalString(options.apiVersion) ?? DEFAULT_API_VERSION;
  const meta = parseOptionalJsonObject(String(options.metaJson ?? ""), "RPC Meta JSON");

  const command = applyCommandDefaults(
    {
      method: "sql.executeBatch",
      params: {
        commands: batchItems,
        ...(database ? { database } : {}),
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
        options: {
          ...(timeoutMs ? { timeout_ms: timeoutMs } : {}),
          ...(maxRows ? { max_rows: maxRows } : {}),
          ...(transaction !== undefined ? { transaction } : {}),
          ...(resolvedMaxParallelReadOnlyBatchItems
            ? {
                max_parallel_read_only_batch_items: resolvedMaxParallelReadOnlyBatchItems,
              }
            : {}),
        },
      },
    },
    executionContext,
    apiVersion,
    meta,
  );

  return {
    operation: "executeBatch",
    agentId: executionContext.resolvedAgentId,
    channel: "rest",
    responseMode: "aggregatedJson",
    command,
    timeoutMs,
  };
};

export const buildGuidedBulkInsertCommand = (
  context: IExecuteFunctions,
  itemIndex: number,
  executionContext: PlugResolvedExecutionContext,
): BuiltCommandRequest => {
  const table = context.getNodeParameter("bulkInsertTable", itemIndex) as string;
  const columnsJson = context.getNodeParameter(
    "bulkInsertColumnsJson",
    itemIndex,
  ) as string;
  const rowsJson = context.getNodeParameter("bulkInsertRowsJson", itemIndex) as string;
  const options = toCollection(context, "bulkInsertOptions", itemIndex);
  const parsedColumns = parseOptionalJsonArray(columnsJson, "Columns JSON");
  if (!parsedColumns) {
    throw new PlugValidationError("Columns JSON is required");
  }
  const parsedRows = parseOptionalJsonArray(rowsJson, "Rows JSON");
  if (!parsedRows) {
    throw new PlugValidationError("Rows JSON is required");
  }
  const columns = parseBulkInsertColumns(parsedColumns);
  const rows = parseBulkInsertRows(parsedRows, columns.length);
  const timeoutMs = readSqlNumber("timeout_ms", options.timeoutMs);
  const database = toOptionalString(options.database);
  const idempotencyKey = toOptionalString(options.idempotencyKey);
  const apiVersion = toOptionalString(options.apiVersion) ?? DEFAULT_API_VERSION;
  const meta = parseOptionalJsonObject(String(options.metaJson ?? ""), "RPC Meta JSON");

  if (table.trim() === "") {
    throw new PlugValidationError("Table is required for Bulk Insert SQL");
  }

  const command = applyCommandDefaults(
    {
      method: "sql.bulkInsert",
      params: {
        table: table.trim(),
        columns,
        rows,
        ...(database ? { database } : {}),
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
        options: {
          ...(timeoutMs ? { timeout_ms: timeoutMs } : {}),
        },
      },
    },
    executionContext,
    apiVersion,
    meta,
    plugBulkInsertMaxRows,
  );

  return {
    operation: "bulkInsertSql",
    agentId: executionContext.resolvedAgentId,
    channel: "rest",
    responseMode: "aggregatedJson",
    command,
    timeoutMs,
  };
};

export const buildGuidedCancelCommand = (
  context: IExecuteFunctions,
  itemIndex: number,
  executionContext: PlugResolvedExecutionContext,
): BuiltCommandRequest => {
  const executionId = toOptionalString(
    context.getNodeParameter("cancelExecutionId", itemIndex, ""),
  );
  const requestId = toOptionalString(
    context.getNodeParameter("cancelRequestId", itemIndex, ""),
  );
  if (!executionId && !requestId) {
    throw new PlugValidationError(
      "Execution ID or Request ID must be provided for Cancel SQL",
    );
  }

  const options = toCollection(context, "cancelOptions", itemIndex);
  const timeoutMs = toOptionalPositiveNumber(options.timeoutMs);
  const apiVersion = toOptionalString(options.apiVersion) ?? DEFAULT_API_VERSION;
  const meta = parseOptionalJsonObject(String(options.metaJson ?? ""), "RPC Meta JSON");

  return {
    operation: "cancelSql",
    channel: "rest",
    responseMode: "aggregatedJson",
    command: applyCommandDefaults(
      {
        method: "sql.cancel",
        params: {
          ...(executionId ? { execution_id: executionId } : {}),
          ...(requestId ? { request_id: requestId } : {}),
        },
      },
      executionContext,
      apiVersion,
      meta,
    ),
    agentId: executionContext.resolvedAgentId,
    timeoutMs,
  };
};
