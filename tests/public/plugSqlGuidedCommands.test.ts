import { describe, expect, it } from "vitest";

import type { PlugResolvedExecutionContext } from "../../packages/n8n-nodes-plug-database/generated/shared/contracts/api";
import { PlugValidationError } from "../../packages/n8n-nodes-plug-database/generated/shared/contracts/errors";
import {
  buildGuidedBatchCommand,
  buildGuidedBulkInsertCommand,
  buildGuidedCancelCommand,
  buildGuidedSqlCommand,
  listNamedSqlParameters,
  assertSqlIsReadOnly,
  validateGuidedSql,
} from "../../packages/n8n-nodes-plug-database/generated/shared/n8n/plugSqlGuidedCommands";
import { finalizeBuiltCommandRequest } from "../../packages/n8n-nodes-plug-database/generated/shared/n8n/plugCommandRequestBuilder";
import { plugBulkInsertMaxRows } from "../../packages/n8n-nodes-plug-database/generated/shared/n8n/plugSqlPerformanceHints";
import { createMockExecuteContext } from "../helpers/mockExecuteFunctions";

const executionContext: PlugResolvedExecutionContext = {
  user: "client@example.com",
  password: "secret",
  baseUrl: "https://plug-server.example.com/api/v1",
  resolvedAgentId: "agent-1",
  resolvedClientToken: "client-token",
};

describe("plugSqlGuidedCommands", () => {
  it("should report a missing binding before an unsafe mutation without treating quoted WHERE as a guard", () => {
    const sql =
      "UPDATE inventory SET name = ' WHERE :ignored ', qty = :qty /* WHERE id = :id */";
    const options = { fieldLabel: "SQL", requireWhereForUpdateDelete: true };
    expect(() => validateGuidedSql(sql, {}, options)).toThrow(/:qty/);
    expect(() => validateGuidedSql(sql, { qty: 2 }, options)).toThrow(/without WHERE/);
    expect(() =>
      validateGuidedSql(sql + " WHERE id = :id", { qty: 2, id: 1 }, options),
    ).not.toThrow();
  });
  it.each([
    "SELECT 1 -- '\nWHERE id = :id -- '",
    "SELECT 1 /* ' */ WHERE id = :id /* ' */",
    "SELECT 1 /* -- comment */ WHERE id = :id",
  ])("finds required parameters outside comments: %s", (sql) => {
    expect(listNamedSqlParameters(sql)).toEqual(["id"]);
    expect(() =>
      validateGuidedSql(
        sql,
        {},
        { fieldLabel: "SQL", requireWhereForUpdateDelete: true },
      ),
    ).toThrow(/:id/);
  });
  it("rejects a mutation hidden by quotes inside line comments", () => {
    const sql = "SELECT 1 -- '\n; DELETE FROM Inventory -- '";
    expect(() => assertSqlIsReadOnly(sql, "SQL")).toThrow(/read-only/);
    expect(() =>
      validateGuidedSql(
        sql,
        {},
        { fieldLabel: "SQL", requireWhereForUpdateDelete: true },
      ),
    ).toThrow(/without WHERE/);
  });
  it("ignores nested block comments and quoted comment markers without merging SQL tokens", () => {
    const sql =
      "SELECT/* outer /* inner */ ':ignored' */ :id, 'it''s -- :hidden', \"a\"\"/*:hidden*/\" FROM t";
    expect(listNamedSqlParameters(sql)).toEqual(["id"]);
    expect(() =>
      validateGuidedSql(
        "DELETE/* comment */FROM t",
        {},
        { fieldLabel: "SQL", requireWhereForUpdateDelete: true },
      ),
    ).toThrow(/without WHERE/);
    expect(() =>
      validateGuidedSql(
        "DELETE FROM t /* -- */ WHERE id = :id",
        { id: 1 },
        { fieldLabel: "SQL", requireWhereForUpdateDelete: true },
      ),
    ).not.toThrow();
  });
  it("builds sql.execute with execution_mode preserve", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        agentId: "agent-1",
        clientToken: "client-token",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        sql: "SELECT TOP 1 * FROM Cliente",
        namedParamsJson: "",
        sqlOptions: {
          executionMode: "preserve",
        },
      },
      responses: [],
    });

    const built = buildGuidedSqlCommand(context, 0, executionContext);

    expect(built.command).toMatchObject({
      method: "sql.execute",
      params: {
        client_token: "client-token",
        sql: "SELECT TOP 1 * FROM Cliente",
        options: {
          execution_mode: "preserve",
        },
      },
    });
  });

  it("builds sql.execute with page and page_size", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        sql: "SELECT * FROM Cliente",
        namedParamsJson: "",
        sqlOptions: {
          page: 1,
          pageSize: 10,
        },
      },
      responses: [],
    });

    const built = buildGuidedSqlCommand(context, 0, executionContext);

    expect(built.command.params?.options).toMatchObject({
      page: 1,
      page_size: 10,
    });
  });

  it("rejects preserve combined with pagination", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        sql: "SELECT * FROM Cliente",
        namedParamsJson: "",
        sqlOptions: {
          executionMode: "preserve",
          page: 1,
          pageSize: 10,
        },
      },
      responses: [],
    });

    expect(() => buildGuidedSqlCommand(context, 0, executionContext)).toThrow(
      PlugValidationError,
    );
  });

  it("rejects multi_result with named params", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        sql: "SELECT TOP 10 * FROM Cliente WHERE CodCliente = :codCliente",
        namedParamsJson: '{"codCliente":1}',
        sqlOptions: {
          multiResult: true,
        },
      },
      responses: [],
    });

    expect(() => buildGuidedSqlCommand(context, 0, executionContext)).toThrow(
      "Multi Result cannot be combined with Named Params JSON",
    );
  });

  it("builds sql.execute with prefer_db_streaming", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        sql: "SELECT TOP 1 * FROM Cliente",
        namedParamsJson: "",
        sqlOptions: {
          preferDbStreaming: true,
        },
      },
      responses: [],
    });

    const built = buildGuidedSqlCommand(context, 0, executionContext);

    expect(built.command.params?.options).toMatchObject({
      prefer_db_streaming: true,
    });
  });

  it("builds sql.executeBatch with max_parallel_read_only_batch_items", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        batchCommandsJson:
          '[{"sql":"SELECT TOP 1 * FROM Cliente"},{"sql":"SELECT TOP 1 * FROM Vendedor"}]',
        batchOptions: {
          maxParallelReadOnlyBatchItems: 2,
        },
      },
      responses: [],
    });

    const built = buildGuidedBatchCommand(context, 0, executionContext);

    expect(built.command).toMatchObject({
      method: "sql.executeBatch",
      params: {
        client_token: "client-token",
        commands: [
          { sql: "SELECT TOP 1 * FROM Cliente" },
          { sql: "SELECT TOP 1 * FROM Vendedor" },
        ],
        options: {
          max_parallel_read_only_batch_items: 2,
        },
      },
    });
  });

  it("rejects batch commands with unsafe DELETE", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        batchCommandsJson: '[{"sql":"DELETE FROM Cliente"}]',
        batchOptions: {},
      },
      responses: [],
    });

    expect(() => buildGuidedBatchCommand(context, 0, executionContext)).toThrow(
      "Batch command at index 0 contains UPDATE/DELETE without WHERE",
    );
  });

  it("builds sql.bulkInsert with table, columns, and rows", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        bulkInsertTable: "dbo.Example",
        bulkInsertColumnsJson: '[{"name":"id","type":"i64"}]',
        bulkInsertRowsJson: "[[1]]",
        bulkInsertOptions: {},
      },
      responses: [],
    });

    const built = buildGuidedBulkInsertCommand(context, 0, executionContext);

    expect(built.command).toMatchObject({
      method: "sql.bulkInsert",
      params: {
        table: "dbo.Example",
        columns: [{ name: "id", type: "i64" }],
        rows: [[1]],
        client_token: "client-token",
      },
    });
  });

  it("rejects bulk insert rows with mismatched column count", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        bulkInsertTable: "dbo.Example",
        bulkInsertColumnsJson: '[{"name":"id","type":"i64"}]',
        bulkInsertRowsJson: "[[1,2]]",
        bulkInsertOptions: {},
      },
      responses: [],
    });

    expect(() => buildGuidedBulkInsertCommand(context, 0, executionContext)).toThrow(
      "Row at index 0 must have 1 value(s) to match Columns JSON",
    );
  });

  it("applies auto max_parallel_read_only_batch_items for read-only batches when hints are enabled", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        batchCommandsJson:
          '[{"sql":"SELECT TOP 1 * FROM Cliente"},{"sql":"SELECT TOP 1 * FROM Vendedor"}]',
        batchOptions: {
          autoPerformanceHints: true,
        },
      },
      responses: [],
    });

    const built = buildGuidedBatchCommand(context, 0, executionContext);

    expect(built.command.params?.options).toMatchObject({
      max_parallel_read_only_batch_items: 2,
    });
  });

  it("does not apply auto batch parallelism when the batch contains mutations", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        batchCommandsJson:
          '[{"sql":"SELECT TOP 1 * FROM Cliente"},{"sql":"UPDATE Cliente SET Nome = \'x\' WHERE CodCliente = 1"}]',
        batchOptions: {
          autoPerformanceHints: true,
        },
      },
      responses: [],
    });

    const built = buildGuidedBatchCommand(context, 0, executionContext);

    expect(
      built.command.params?.options?.max_parallel_read_only_batch_items,
    ).toBeUndefined();
  });

  it("applies auto prefer_db_streaming on socket for large TOP when hints are enabled", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        channel: "socket",
        sql: "SELECT TOP 1000 * FROM Cliente",
        namedParamsJson: "",
        sqlOptions: {
          autoPerformanceHints: true,
        },
      },
      responses: [],
      nodeTypeVersion: 2,
    });

    const built = finalizeBuiltCommandRequest(
      buildGuidedSqlCommand(context, 0, executionContext),
      context,
      0,
      { supportsSocket: true },
      "executeSql",
    );

    expect(built.command.params?.options).toMatchObject({
      prefer_db_streaming: true,
    });
    expect(built.channel).toBe("socket");
    expect(built.fastPath).toBeUndefined();
  });

  it("does not auto-enable prefer_db_streaming for unbounded SELECT without TOP", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        channel: "socket",
        sql: "SELECT * FROM Cliente",
        namedParamsJson: "",
        sqlOptions: {
          autoPerformanceHints: true,
        },
      },
      responses: [],
      nodeTypeVersion: 2,
    });

    const built = finalizeBuiltCommandRequest(
      buildGuidedSqlCommand(context, 0, executionContext),
      context,
      0,
      { supportsSocket: true },
      "executeSql",
    );

    expect(built.command.params?.options?.prefer_db_streaming).toBeUndefined();
    // sql.execute never uses fastPath: agents may stream large/wide results.
    expect(built.fastPath).toBeUndefined();
  });

  it("omits relay fastPath for sql.execute even with TOP N", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        channel: "socket",
        sql: "SELECT TOP 1 * FROM Cliente",
        namedParamsJson: "",
        sqlOptions: {
          autoPerformanceHints: false,
        },
      },
      responses: [],
      nodeTypeVersion: 2,
    });

    const built = finalizeBuiltCommandRequest(
      buildGuidedSqlCommand(context, 0, executionContext),
      context,
      0,
      { supportsSocket: true },
      "executeSql",
    );

    expect(built.fastPath).toBeUndefined();
  });

  it("respects explicit preferDbStreaming false even when auto hints are enabled", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        channel: "socket",
        sql: "SELECT * FROM Cliente",
        namedParamsJson: "",
        sqlOptions: {
          autoPerformanceHints: true,
          preferDbStreaming: false,
        },
      },
      responses: [],
      nodeTypeVersion: 2,
    });

    const built = finalizeBuiltCommandRequest(
      buildGuidedSqlCommand(context, 0, executionContext),
      context,
      0,
      { supportsSocket: true },
      "executeSql",
    );

    expect(built.command.params?.options).toMatchObject({
      prefer_db_streaming: false,
    });
  });

  it("does not apply auto prefer_db_streaming when multi_result is enabled", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        channel: "socket",
        sql: "SELECT * FROM Cliente",
        namedParamsJson: "",
        sqlOptions: {
          autoPerformanceHints: true,
          multiResult: true,
        },
      },
      responses: [],
      nodeTypeVersion: 2,
    });

    const built = finalizeBuiltCommandRequest(
      buildGuidedSqlCommand(context, 0, executionContext),
      context,
      0,
      { supportsSocket: true },
      "executeSql",
    );

    expect(built.command.params?.options?.prefer_db_streaming).toBeUndefined();
  });

  it("omits relay fastPath when prefer_db_streaming is enabled on typeVersion 1", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        channel: "socket",
        sql: "SELECT * FROM Cliente",
        namedParamsJson: "",
        sqlOptions: {
          preferDbStreaming: true,
        },
        socketOptions: {
          fastPath: true,
        },
      },
      responses: [],
      nodeTypeVersion: 1,
    });

    const built = finalizeBuiltCommandRequest(
      buildGuidedSqlCommand(context, 0, executionContext),
      context,
      0,
      { supportsSocket: true },
      "executeSql",
    );

    expect(built.command.params?.options).toMatchObject({
      prefer_db_streaming: true,
    });
    expect(built.fastPath).toBeUndefined();
  });

  it("omits relay fastPath on typeVersion 1 for sql.execute", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        channel: "socket",
        sql: "SELECT TOP 1 * FROM Cliente",
        namedParamsJson: "",
        sqlOptions: {
          autoPerformanceHints: false,
        },
      },
      responses: [],
      nodeTypeVersion: 1,
    });

    const built = finalizeBuiltCommandRequest(
      buildGuidedSqlCommand(context, 0, executionContext),
      context,
      0,
      { supportsSocket: true },
      "executeSql",
    );

    expect(built.fastPath).toBeUndefined();
  });

  it("omits relay fastPath when multi_result is enabled even if Socket Options request it", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        channel: "socket",
        sql: "SELECT * FROM Cliente",
        namedParamsJson: "",
        sqlOptions: {
          multiResult: true,
          autoPerformanceHints: false,
        },
        socketOptions: {
          fastPath: true,
        },
      },
      responses: [],
      nodeTypeVersion: 1,
    });

    const built = finalizeBuiltCommandRequest(
      buildGuidedSqlCommand(context, 0, executionContext),
      context,
      0,
      { supportsSocket: true },
      "executeSql",
    );

    expect(built.fastPath).toBeUndefined();
  });

  it("rejects bulk insert above hub row limits", () => {
    const rows = Array.from({ length: plugBulkInsertMaxRows + 1 }, (_, index) => [index]);
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        bulkInsertTable: "dbo.Example",
        bulkInsertColumnsJson: '[{"name":"id","type":"i64"}]',
        bulkInsertRowsJson: JSON.stringify(rows),
        bulkInsertOptions: {},
      },
      responses: [],
    });

    expect(() => buildGuidedBulkInsertCommand(context, 0, executionContext)).toThrow(
      PlugValidationError,
    );
  });

  it("builds sql.cancel with execution_id and request_id", () => {
    const context = createMockExecuteContext({
      credentials: {
        user: "client@example.com",
        password: "secret",
        baseUrl: "https://plug-server.example.com/api/v1",
      },
      parameters: {
        cancelExecutionId: "exec-1",
        cancelRequestId: "req-1",
        cancelOptions: {},
      },
      responses: [],
    });

    const built = buildGuidedCancelCommand(context, 0, executionContext);

    expect(built.command).toMatchObject({
      method: "sql.cancel",
      params: {
        execution_id: "exec-1",
        request_id: "req-1",
      },
    });
  });
});
