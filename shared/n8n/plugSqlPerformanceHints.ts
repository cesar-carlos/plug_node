import type { SqlExecuteBatchCommandItem } from "../contracts/api";
import { PlugValidationError } from "../contracts/errors";
import { stripSqlCommentsAndStrings } from "../utils/sqlText";

export const plugBulkInsertMaxRows = 50_000;
export const plugBulkInsertMaxJsonBytes = 10 * 1024 * 1024;
export const plugLargeResultTopThreshold = 1_000;
export const plugMaxParallelReadOnlyBatchItems = 8;

const mutationKeywordPattern = /(^|\s)(insert|update|delete|merge|exec|execute)\s/i;

const splitSqlStatements = (sql: string): string[] =>
  stripSqlCommentsAndStrings(sql)
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "");

const readOnlyStatement = (sql: string): string | undefined => {
  const statements = splitSqlStatements(sql);
  if (statements.length !== 1) {
    return undefined;
  }

  const normalizedStatement = statements[0].replace(/\s+/g, " ");
  if (!/^\s*select\b/i.test(normalizedStatement)) {
    return undefined;
  }

  return !mutationKeywordPattern.test(normalizedStatement) &&
    !/\binto\b/i.test(normalizedStatement)
    ? normalizedStatement
    : undefined;
};

export const isLikelyReadOnlySql = (sql: string): boolean =>
  readOnlyStatement(sql) !== undefined;

/**
 * True for a single-statement SELECT without TOP (or with an explicit empty
 * probe). Agents may still open a DB stream for large unbounded SELECTs even
 * when prefer_db_streaming is off; callers should avoid relay fastPath so
 * relay:rpc.accepted can anchor stream.pull requestIds.
 */
export const isLikelyUnboundedSelectSql = (sql: string): boolean => {
  const cleanSql = readOnlyStatement(sql);
  if (cleanSql === undefined) {
    return false;
  }

  if (/\bwhere\s+1\s*=\s*0\b/i.test(cleanSql)) {
    return false;
  }

  return !/^\s*select\s+top\s+(?:\(|\d)/i.test(cleanSql);
};

export const shouldAutoPreferDbStreaming = (sql: string): boolean => {
  const cleanSql = readOnlyStatement(sql);
  if (cleanSql === undefined) {
    return false;
  }

  if (/\bwhere\s+1\s*=\s*0\b/i.test(cleanSql)) {
    return false;
  }

  const topMatch = /^\s*select\s+top\s+(?:\((\d+)\)|(\d+))/i.exec(cleanSql);
  if (topMatch) {
    const topN = Number(topMatch[1] ?? topMatch[2]);
    return Number.isFinite(topN) && topN >= plugLargeResultTopThreshold;
  }

  // Unbounded SELECT keeps unary/`fastPath` unless the user opts into Prefer DB Streaming.
  return false;
};

export const resolveAutoMaxParallelReadOnlyBatchItems = (
  commands: readonly Pick<SqlExecuteBatchCommandItem, "sql">[],
  explicitValue: number | undefined,
  hintsEnabled: boolean,
): number | undefined => {
  if (explicitValue !== undefined && explicitValue > 0) {
    return explicitValue;
  }

  if (!hintsEnabled || commands.length === 0) {
    return undefined;
  }

  if (!commands.every((command) => isLikelyReadOnlySql(command.sql))) {
    return undefined;
  }

  return Math.min(commands.length, plugMaxParallelReadOnlyBatchItems);
};

const countBulkInsertJsonBytes = (
  table: string,
  columns: readonly { readonly name: string; readonly type: string }[],
  rows: readonly (readonly unknown[])[],
  extraFields: object,
): number => {
  let bytes = Buffer.byteLength(
    JSON.stringify({ ...extraFields, table, columns, rows: [] }),
  );
  for (let index = 0; index < rows.length; index++) {
    if (bytes > plugBulkInsertMaxJsonBytes) break;
    bytes += Buffer.byteLength(JSON.stringify(rows[index])) + (index > 0 ? 1 : 0);
  }
  return bytes;
};

export const assertBulkInsertWithinHubLimits = (
  table: string,
  columns: readonly { readonly name: string; readonly type: string }[],
  rows: readonly (readonly unknown[])[],
  extraFields: object = {},
  maxRows = plugBulkInsertMaxRows,
): void => {
  if (rows.length > maxRows) {
    throw new PlugValidationError(
      `Bulk Insert rows (${rows.length.toLocaleString()}) exceed the limit of ${maxRows.toLocaleString()}. Split into batches of at most ${maxRows.toLocaleString()} rows.`,
    );
  }

  const serializedBytes = countBulkInsertJsonBytes(table, columns, rows, extraFields);
  if (serializedBytes > plugBulkInsertMaxJsonBytes) {
    const maxMiB = Math.round(plugBulkInsertMaxJsonBytes / (1024 * 1024));
    throw new PlugValidationError(
      `Bulk Insert payload (${serializedBytes.toLocaleString()} bytes) exceeds the hub limit of ~${maxMiB} MiB. Split rows into smaller batches.`,
    );
  }
};
