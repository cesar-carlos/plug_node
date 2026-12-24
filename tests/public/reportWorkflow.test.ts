import { describe, expect, it } from "vitest";
import { buildReportWorkflowFixes } from "../../scripts/build-report-workflow-fixes.mjs";
import {
  initializeReport,
  selectReportAction,
  prepareReportRead,
  checkReportPage,
  normalizeReport,
  aggregateReports,
  reportFailure,
} from "../../scripts/report-workflow-runtime.mjs";

const origin = () => ({
  REQUEST: JSON.stringify({ id: "request.1" }),
  REQUEST_ID: "request.1.agent",
  TIMEOUT: 10000,
  DEADLINE_MS: 11000,
  AGENTS: "agent",
  IDEMPOTENCY_KEY: "key",
});
const context = () => ({
  ...initializeReport(origin(), 1000),
  execution_id: "execution",
  ACTION_ID: "action",
  TRIGGER_ID: "trigger",
});
const success = () => ({
  execution_id: "execution",
  status: "succeeded",
  process: { exit_code: 0 },
});
const payload = () => ({
  id: "request.1",
  status: "success",
  data: [
    {
      provider: "test",
      files: [{ name: "report", type: "pdf", chave: "test=1", value: "JVBERi0=" }],
    },
  ],
});
function pageFor(text: string, failure = false) {
  const bytes = Buffer.from(text);
  return {
    execution_id: "execution",
    next_sequence: 2,
    next_offsets: { stdout: bytes.length, stderr: 0 },
    terminal: true,
    events: [
      {
        sequence: 1,
        type: "output",
        stream: "stdout",
        offset: 0,
        data_base64: bytes.toString("base64"),
      },
      {
        sequence: 2,
        type: "completed",
        output_complete: true,
        ...(failure ? { failure: { code: "ACTION_EXIT_CODE_REJECTED" } } : {}),
      },
    ],
  };
}
const reportText = (value: unknown = payload()) =>
  "PLUG_REMOTE_RESPONSE=" +
  Buffer.from(JSON.stringify(value)).toString("base64") +
  "\n--- FIM DO COMPILADOR";

describe("report workflow compatibility and recovery guards", () => {
  it.each([{ status: ["success"] }, { data: [42] }, { data: [[]] }])(
    "rejects invalid generator data %j",
    (fields) => {
      const page = pageFor(reportText({ ...payload(), ...fields }));
      const result = normalizeReport(success(), checkReportPage(page, context(), 1000), [
        page,
      ]);
      expect(result.payload).toBeNull();
      expect(result.error.message).toMatch(/inválid/);
    },
  );
  it("refuses to read or cancel an unrelated execution returned by Run", () => {
    const run = {
      execution_id: "other",
      action_id: "unrelated",
      idempotency_key: "other-key",
    };
    const checked = prepareReportRead(run, context(), 1000);
    expect(checked.execution_id).toBeUndefined();
    expect(checked._report.error).toMatch(/início/);
  });
  it("rejects an ineligible action before dispatch", () => {
    const page = {
      actions: [
        {
          name: "GeradorRelatorioBotN8N",
          action_id: "a",
          trigger_ids: ["t"],
          io_eligible: false,
        },
      ],
    };
    expect(selectReportAction(page, context(), 1000)._report.error).toMatch(/I\/O/);
  });
  it("retains the original key when a run response is lost", () => {
    const result = prepareReportRead({ error: "timeout" }, context(), 1000);
    expect(reportFailure(result).error.idempotency_key).toBe("key");
  });
  it("rejects a failed Run even when Continue On Fail forwards input context", () => {
    const result = prepareReportRead({ ...context(), error: "timeout" }, context(), 1000);
    expect(result._report.error).toMatch(/início/);
    expect(result.execution_id).toBeUndefined();
  });
  it("rolls back the whole page when its final checkpoint is inconsistent", () => {
    const page = pageFor("abc");
    page.next_offsets.stdout++;
    const checked = checkReportPage(page, context(), 1000);
    expect(checked._report.error).toMatch(/Checkpoint/);
    expect(reportFailure(checked, { error: "timeout" }).error.checkpoint).toEqual({
      next_sequence: 0,
      next_offsets: { stdout: 0, stderr: 0 },
    });
  });
  it("does not accept a partial or unrelated history with an otherwise valid payload", () => {
    const page = pageFor(reportText());
    const checked = checkReportPage(page, context(), 1000);
    for (const history of [
      [{ ...page, execution_id: "another" }],
      [{ ...page, events: page.events.slice(0, 1) }],
      [page, page],
    ]) {
      const result = normalizeReport(success(), checked, history);
      expect(result.payload).toBeNull();
      expect(result.error.message).toMatch(/histórico/i);
    }
  });
  it("rejects a failed state lookup with a forwarded success object", () => {
    const page = pageFor(reportText());
    const checked = checkReportPage(page, context(), 1000);
    expect(
      normalizeReport({ ...success(), error: "timeout" }, checked, [page]).payload,
    ).toBeNull();
  });
  it("redacts quoted credentials before returning generator errors", () => {
    const page = pageFor(
      reportText({
        ...payload(),
        status: "error",
        message: '{"password":"two words","client_token":"credential"}',
      }),
    );
    const result = normalizeReport(success(), checkReportPage(page, context(), 1000), [
      page,
    ]);
    expect(result.error.message).not.toMatch(/two words|credential/);
  });
  it("rejects malformed file collections without throwing or returning raw data", () => {
    const p = pageFor(reportText({ ...payload(), data: [{ files: "invalid" }] }));
    const result = normalizeReport(success(), checkReportPage(p, context(), 1000), [p]);
    expect(result.error.message).toMatch(/Estrutura/);
    expect(result.payload).toBeNull();
    expect(result).not.toHaveProperty("debug");
  });
  it("keeps an earlier failure when another agent succeeds, in either order", () => {
    const good = { json: { agent_id: "agent", payload: payload() } };
    const bad = { json: { error: { message: "failed" } } };
    for (const items of [
      [bad, good],
      [good, bad],
    ]) {
      const result = aggregateReports(items, "request.1");
      expect(result.STATUS).toBe("ERROR");
      expect(result.FILES).toHaveLength(1);
      expect(result.MESSAGE).toContain("failed");
    }
  });
  it("preserves the successful public result and file keys", () => {
    expect(
      aggregateReports(
        [{ json: { agent_id: "agent", payload: payload() } }],
        "request.1",
      ),
    ).toEqual({
      STATUS: "SUCCESS",
      REQUEST_ID: "request.1",
      MESSAGE: "Documentos gerados com sucesso",
      FILES: [
        {
          NAME: "report",
          TYPE: "pdf",
          CHAVE: "test=1",
          VALUE: "JVBERi0=",
          PROVIDER: "test",
          AGENT_ID: "agent",
        },
      ],
    });
  });
  it("reports empty and missing responses as errors", () => {
    expect(aggregateReports([]).STATUS).toBe("ERROR");
    expect(aggregateReports([{ json: {} }]).STATUS).toBe("ERROR");
  });
  it("preserves exact request IDs containing periods", () =>
    expect(context()._report.requestId).toBe("request.1"));
  it("uses the original total deadline across agents", () =>
    expect(initializeReport(origin(), 9000)._report.deadline).toBe(11000));
  it("does not dispatch another read after the deadline", () =>
    expect(prepareReportRead(context(), context(), 11000)._report.error).toMatch(
      /Prazo/,
    ));
  it("does not treat an uncertain run as permission to replay", () => {
    const c = prepareReportRead({ error: "timeout" }, context(), 1000);
    expect(c.execution_id).toBeUndefined();
    expect(c._report.error).toContain("chave original");
  });
  it("finds an action on the second page with the same context", () => {
    const next = selectReportAction(
      { actions: [], next_cursor: "page2" },
      context(),
      1000,
    );
    expect(next._report.moreCatalog).toBe(true);
    const found = selectReportAction(
      {
        actions: [
          { name: "GeradorRelatorioBotN8N", action_id: "found", trigger_ids: ["t"] },
        ],
        next_cursor: null,
      },
      next,
      1001,
    );
    expect(found.ACTION_ID).toBe("found");
    expect(found.AGENTS).toBe("agent");
    expect(found._report.moreCatalog).toBe(false);
  });
  it("distinguishes denied and empty catalogs", () => {
    expect(
      selectReportAction({ error: "denied" }, context(), 1000)._report.error,
    ).toMatch(/escopos/);
    expect(
      selectReportAction({ actions: [], next_cursor: null }, context(), 1000)._report
        .error,
    ).toMatch(/não encontrada/);
  });
  it("rejects repeated cursors and exhausted catalog deadlines", () => {
    const next = selectReportAction(
      { actions: [], next_cursor: "same" },
      context(),
      1000,
    );
    expect(
      selectReportAction({ actions: [], next_cursor: "same" }, next, 1001)._report.error,
    ).toMatch(/cursor/);
    expect(selectReportAction({ actions: [] }, context(), 11000)._report.error).toMatch(
      /Prazo/,
    );
  });
  it("rejects a mismatched execution before consuming bytes", () => {
    const page = pageFor("data");
    page.execution_id = "other";
    const checked = checkReportPage(page, context(), 1000);
    expect(checked._report.error).toMatch(/identidade/);
    expect(checked._report.sequence).toBe(0);
  });
  it("rejects byte overflow while reading and preserves the previous checkpoint", () => {
    const c = context();
    c._report.offsets.stdout = 67108864;
    const page = pageFor("x");
    page.events[0].offset = 67108864;
    const checked = checkReportPage(page, c, 1000);
    expect(checked._report.error).toMatch(/64 MiB/);
    expect(checked._report.sequence).toBe(0);
  });
  it("accepts the exact byte limit and a completion-only last page", () => {
    const c = context();
    c._report.offsets.stdout = 67108864;
    const p = {
      execution_id: "execution",
      events: [{ sequence: 1, type: "completed", output_complete: true }],
      next_sequence: 1,
      next_offsets: c._report.offsets,
    };
    expect(checkReportPage(p, c, 1000)._report.drained).toBe(true);
  });
  it("rejects missing completed, sequence gaps and checkpoint divergence", () => {
    expect(
      checkReportPage(
        {
          execution_id: "execution",
          events: [],
          terminal: true,
          next_sequence: 0,
          next_offsets: { stdout: 0, stderr: 0 },
        },
        context(),
        1000,
      )._report.error,
    ).toMatch(/completed/);
    const p = pageFor("x");
    p.next_sequence = 99;
    expect(checkReportPage(p, context(), 1000)._report.error).toMatch(/Checkpoint/);
    p.events[0].sequence = 3;
    expect(checkReportPage(p, context(), 1000)._report.error).toMatch(/Sequência/);
  });
  it("returns the real report diagnostic on exit 1 without exposing stdout", () => {
    const p = pageFor(
      reportText({
        ...payload(),
        status: "error",
        message: "Título não encontrado",
      }),
      true,
    );
    const c = checkReportPage(p, context(), 1000);
    const result = normalizeReport(
      { ...success(), status: "failed", process: { exit_code: 1 } },
      c,
      [p],
    );
    expect(result.error.message).toBe("Título não encontrado");
    expect(result).not.toHaveProperty("debug");
    expect(result.payload).toBeNull();
  });
  it("rejects a response from another request", () => {
    const p = pageFor(reportText({ ...payload(), id: "other" }));
    expect(
      normalizeReport(success(), checkReportPage(p, context(), 1000), [p]).error.message,
    ).toMatch(/ID da resposta/);
  });
  it("preserves UTF-8 across output chunks", () => {
    const text = "ação 🌱\n" + reportText();
    const bytes = Buffer.from(text);
    const p = pageFor(text);
    p.events = [2, 5, bytes.length].map((end, i) => {
      const start = [0, 2, 5][i];
      return {
        sequence: i + 1,
        type: "output",
        stream: "stdout",
        offset: start,
        data_base64: bytes.subarray(start, end).toString("base64"),
      };
    });
    p.events.push({ sequence: 4, type: "completed", output_complete: true } as never);
    p.next_sequence = 4;
    expect(
      normalizeReport(success(), checkReportPage(p, context(), 1000), [p]).payload,
    ).toEqual(payload());
  });
  it("redacts long base64 and credentials in failure diagnostics", () => {
    const p = pageFor("");
    p.events[0] = {
      sequence: 1,
      type: "output",
      stream: "stderr",
      offset: 0,
      data_base64: Buffer.from("password=secret " + "A".repeat(200)).toString("base64"),
    };
    p.next_offsets = { stdout: 0, stderr: 216 };
    p.next_offsets.stderr = Buffer.from(p.events[0].data_base64, "base64").length;
    const result = normalizeReport(
      { ...success(), status: "failed", process: { exit_code: 1 } },
      checkReportPage(p, context(), 1000),
      [p],
    );
    expect(result.error.message).not.toContain("secret");
    expect(result.error.message).not.toContain("A".repeat(200));
  });
  it("keeps cancellation failures explicit with a resumable checkpoint", () => {
    const result = reportFailure(context(), { error: "connection lost" });
    expect(result.error.cancellation).toBe("unconfirmed");
    expect(result.error.checkpoint).toEqual({
      next_sequence: 0,
      next_offsets: { stdout: 0, stderr: 0 },
    });
  });
});

const branches = ["2", "3", "1", ""];
function originalWorkflow() {
  const destinations = (node: string, index = 0) => [{ node, type: "main", index }];
  const connections: Record<string, { main: ReturnType<typeof destinations>[] }> = {
    ROUTER: { main: branches.map((suffix) => destinations("GET-ACTIONS" + suffix)) },
  };
  const names = ["ROUTER", "Merge", "Stop and Error", "RESULT"];
  branches.forEach((suffix, index) => {
    const path = [
      "GET-ACTIONS",
      "GET-ACTION-ID",
      "RUN-ACTION",
      "READ-OUTPUT",
      "FULL-READ",
      "FINAL-OUTPUT",
      "NORMALIZE",
    ].map((name) => name + suffix);
    names.push(...path);
    path.forEach((name, i) => {
      connections[name] = {
        main: [
          i === path.length - 1
            ? destinations("Merge", index)
            : destinations(path[i + 1]),
        ],
      };
    });
    connections["GET-ACTION-ID" + suffix].main.push(destinations("Stop and Error"));
    connections["FULL-READ" + suffix].main.push(destinations("READ-OUTPUT" + suffix));
  });
  return {
    connections,
    nodes: [
      {
        name: "PARAMS",
        parameters: { assignments: { assignments: [{ name: "TIMEOUT", value: "" }] } },
      },
      ...names.map((name) => ({
        name,
        position: [0, 0],
        parameters: {},
        type: "test",
        typeVersion: 1,
      })),
    ],
  };
}

describe("report workflow builder", () => {
  it("refuses to patch a changed route that could still dispatch the original action", () => {
    const original = originalWorkflow();
    original.connections["GET-ACTION-ID"].main[0][0].node = "RUN-ACTION1";
    expect(() => buildReportWorkflowFixes(original)).toThrow(/GET-ACTION-ID/);
  });
  it("emits ordered operations and one completion path per agent without mutating the input", () => {
    const original = originalWorkflow();
    const { document, operations } = buildReportWorkflowFixes(original);
    expect(original).toEqual(originalWorkflow());
    const names = new Set(original.nodes.map((node) => node.name));
    for (const op of operations) {
      if (op.type === "addNode") names.add(op.node.name);
      if (op.type === "addConnection") {
        expect(names.has(op.source)).toBe(true);
        expect(names.has(op.target), op.target).toBe(true);
      }
    }
    const outputs = (node: string, index = 0) => document.connections[node].main[index];
    branches.forEach((suffix, route) => {
      expect(outputs("ROUTER", route)).toMatchObject([
        { node: "REPORT-CATALOG-CONTEXT" + suffix },
      ]);
      expect(outputs("FULL-READ" + suffix, 1)).toMatchObject([
        { node: "REPORT-READ-CONTEXT" + suffix },
      ]);
      for (const name of ["NORMALIZE", "REPORT-CANCEL-RESULT", "REPORT-FAILURE"]) {
        expect(outputs(name + suffix)).toMatchObject([{ node: "REPORT-DONE" + suffix }]);
      }
      expect(outputs("REPORT-DONE" + suffix)).toMatchObject([
        { node: "Merge", index: route },
      ]);
    });
    expect(() => buildReportWorkflowFixes(document)).toThrow(/REPORT-CATALOG-CONTEXT/);
  });
  it("embeds executable code that reads only this agent's page runs", () => {
    const { document } = buildReportWorkflowFixes(originalWorkflow());
    const page = pageFor(reportText());
    const run = (name: string, json: unknown, linked: unknown) => {
      const source = document.nodes.find((node: { name: string }) => node.name === name)
        .parameters.jsCode;
      const evaluate = new Function("$json", "$", "$runIndex", source);
      return evaluate(
        json,
        () => ({
          item: { json: linked },
          all: (_output: number, index: number) => (index === 8 ? [{ json: page }] : []),
        }),
        8,
      ).json;
    };
    const checked = run("REPORT-CHECK-OUTPUT", page, context());
    expect(run("NORMALIZE", success(), checked).payload).toEqual(payload());
  });
});
