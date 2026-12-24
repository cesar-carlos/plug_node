import {
  initializeReport,
  selectReportAction,
  prepareReportRead,
  checkReportPage,
  reportFailure,
  normalizeReport,
  aggregateReports,
} from "./report-workflow-runtime.mjs";

export function buildReportWorkflowFixes(original) {
  const document = structuredClone(original);
  const operations = [];
  const connections = [];
  const find = (name) => {
    const node = document.nodes.find((n) => n.name === name);
    if (!node) throw new Error(`Nó obrigatório ausente: ${name}`);
    return node;
  };
  const update = (name, parameters) => {
    find(name).parameters = parameters;
    operations.push({
      type: "updateNodeParameters",
      nodeName: name,
      parameters,
      replace: true,
    });
  };
  const settings = (name, values) => {
    Object.assign(find(name), values);
    operations.push({ type: "setNodeSettings", nodeName: name, settings: values });
  };
  const add = (node) => {
    if (document.nodes.some((existing) => existing.name === node.name))
      throw new Error(`Nó já existe: ${node.name}`);
    document.nodes.push(node);
    operations.push({ type: "addNode", node });
  };
  const edge = (source, target, sourceIndex = 0, targetIndex = 0, remove = false) => {
    const previous = document.connections[source]?.main?.[sourceIndex];
    if (
      remove &&
      (previous?.length !== 1 ||
        previous[0].node !== target ||
        previous[0].index !== targetIndex)
    )
      throw new Error(`Conexão inesperada em ${source} para ${target}.`);
    // Both endpoints must exist when a client applies operations sequentially.
    connections.push({
      type: remove ? "removeConnection" : "addConnection",
      source,
      target,
      sourceIndex,
      targetIndex,
    });
    document.connections[source] ||= { main: [] };
    document.connections[source].main[sourceIndex] ||= [];
    if (remove)
      document.connections[source].main[sourceIndex] = document.connections[source].main[
        sourceIndex
      ].filter((e) => e.node !== target || e.index !== targetIndex);
    else
      document.connections[source].main[sourceIndex].push({
        node: target,
        type: "main",
        index: targetIndex,
      });
  };
  const code = (name, jsCode, position) =>
    add({
      name,
      type: "n8n-nodes-base.code",
      typeVersion: 2,
      parameters: { mode: "runOnceForEachItem", jsCode },
      position,
    });
  const condition = (expression) => ({
    conditions: {
      options: {
        caseSensitive: true,
        leftValue: "",
        typeValidation: "strict",
        version: 2,
      },
      conditions: [
        {
          id: "report-condition",
          leftValue: expression,
          operator: { type: "boolean", operation: "true" },
        },
      ],
      combinator: "and",
    },
    options: {},
  });
  const gate = (name, expression, position) =>
    add({
      name,
      type: "n8n-nodes-base.if",
      typeVersion: 2.2,
      parameters: condition(expression),
      position,
    });
  const params = structuredClone(find("PARAMS").parameters);
  const timeout =
    "($json.TIMEOUT > 0 ? Number($json.TIMEOUT) : (Math.max(4, $json.REQUEST?.reporters?.length || 5) * 3000))";
  params.assignments.assignments.find((a) => a.name === "TIMEOUT").value =
    `={{ ${timeout} }}`;
  params.assignments.assignments.push({
    id: "report-deadline",
    name: "DEADLINE_MS",
    type: "number",
    value: `={{ Date.now() + ${timeout} }}`,
  });
  update("PARAMS", params);
  update("RESULT", {
    jsCode: `${aggregateReports.toString()}\nreturn { json: aggregateReports($input.all(), $('PARAMS').first().json.REQUEST_ID) };`,
  });
  const routing = { "": 3, 1: 2, 2: 0, 3: 1 };
  const routes = find("ROUTER").parameters.rules?.values;
  const groups = [];
  for (const suffix of ["", "1", "2", "3"]) {
    const n = (prefix) => prefix + suffix;
    const y = find(n("GET-ACTIONS")).position[1];
    const linked = (name) => `$('${n(name)}').item.json`;
    code(
      n("REPORT-CATALOG-CONTEXT"),
      `${initializeReport.toString()}\nreturn { json: $json._report ? $json : initializeReport($json, Date.now()) };`,
      [-1050, y - 80],
    );
    edge("ROUTER", n("GET-ACTIONS"), routing[suffix], 0, true);
    edge("ROUTER", n("REPORT-CATALOG-CONTEXT"), routing[suffix]);
    edge(n("REPORT-CATALOG-CONTEXT"), n("GET-ACTIONS"));
    update(n("GET-ACTIONS"), {
      ...find(n("GET-ACTIONS")).parameters,
      catalogPageSize: 50,
      catalogCursor: "={{ $json._report.cursor }}",
    });
    settings(n("GET-ACTIONS"), { onError: "continueRegularOutput", retryOnFail: false });
    update(n("GET-ACTION-ID"), {
      mode: "runOnceForEachItem",
      jsCode: `${selectReportAction.toString()}\nreturn { json: selectReportAction($json, ${linked("REPORT-CATALOG-CONTEXT")}, Date.now()) };`,
    });
    settings(n("GET-ACTION-ID"), { onError: "stopWorkflow" });
    edge(n("GET-ACTION-ID"), "Stop and Error", 1, 0, true);
    edge(n("GET-ACTION-ID"), n("RUN-ACTION"), 0, 0, true);
    gate(n("REPORT-MORE-ACTIONS"), "={{ $json._report.moreCatalog === true }}", [
      -720,
      y - 80,
    ]);
    gate(
      n("REPORT-ACTION-READY"),
      "={{ Boolean($json.ACTION_ID) && !$json._report.error && Date.now() < $json._report.deadline }}",
      [-560, y - 80],
    );
    edge(n("GET-ACTION-ID"), n("REPORT-MORE-ACTIONS"));
    edge(n("REPORT-MORE-ACTIONS"), n("REPORT-CATALOG-CONTEXT"));
    edge(n("REPORT-MORE-ACTIONS"), n("REPORT-ACTION-READY"), 1);
    edge(n("REPORT-ACTION-READY"), n("RUN-ACTION"));
    edge(n("REPORT-ACTION-READY"), n("REPORT-FAILURE"), 1);
    code(
      n("REPORT-READ-CONTEXT"),
      `${prepareReportRead.toString()}\nreturn { json: prepareReportRead($json, ${linked("REPORT-ACTION-READY")}, Date.now()) };`,
      [-420, y + 60],
    );
    gate(n("REPORT-READ-ALLOWED"), "={{ !$json._report.error }}", [-220, y + 60]);
    gate(n("REPORT-CANCEL-NEEDED"), "={{ Boolean($json.execution_id) }}", [-20, y + 160]);
    code(
      n("REPORT-CHECK-OUTPUT"),
      `${checkReportPage.toString()}\nreturn { json: checkReportPage($json, ${linked("REPORT-READ-CONTEXT")}, Date.now(), $runIndex) };`,
      [-120, y - 60],
    );
    edge(n("RUN-ACTION"), n("READ-OUTPUT"), 0, 0, true);
    edge(n("RUN-ACTION"), n("REPORT-READ-CONTEXT"));
    settings(n("RUN-ACTION"), { onError: "continueRegularOutput", retryOnFail: false });
    edge(n("REPORT-READ-CONTEXT"), n("REPORT-READ-ALLOWED"));
    edge(n("REPORT-READ-ALLOWED"), n("READ-OUTPUT"));
    edge(n("REPORT-READ-ALLOWED"), n("REPORT-CANCEL-NEEDED"), 1);
    edge(n("REPORT-CANCEL-NEEDED"), n("REPORT-CANCEL"));
    edge(n("REPORT-CANCEL-NEEDED"), n("REPORT-FAILURE"), 1);
    const cancel = find(n("FINAL-OUTPUT"));
    add({
      name: n("REPORT-CANCEL"),
      type: cancel.type,
      typeVersion: cancel.typeVersion,
      credentials: cancel.credentials,
      parameters: {
        ...cancel.parameters,
        operation: "cancel",
        actionExecutionId: "={{ $json.execution_id }}",
      },
      position: [180, y + 160],
    });
    settings(n("REPORT-CANCEL"), {
      onError: "continueRegularOutput",
      retryOnFail: false,
    });
    code(
      n("REPORT-CANCEL-RESULT"),
      `${reportFailure.toString()}\nreturn { json: reportFailure(${linked("REPORT-CANCEL-NEEDED")}, $json) };`,
      [390, y + 160],
    );
    code(
      n("REPORT-FAILURE"),
      `${reportFailure.toString()}\nreturn { json: reportFailure($json) };`,
      [390, y + 260],
    );
    edge(n("REPORT-CANCEL"), n("REPORT-CANCEL-RESULT"));
    update(n("READ-OUTPUT"), {
      ...find(n("READ-OUTPUT")).parameters,
      actionAfterSequence: "={{ $json._report.sequence }}",
      actionStdoutOffset: "={{ $json._report.offsets.stdout }}",
      actionStderrOffset: "={{ $json._report.offsets.stderr }}",
      actionMaxBytes:
        "={{ Math.max(65536, Math.min(262144, 67108864 - $json._report.offsets.stdout - $json._report.offsets.stderr)) }}",
      actionWaitMs:
        "={{ Math.max(0, Math.min(2000, $json._report.deadline - Date.now())) }}",
    });
    settings(n("READ-OUTPUT"), { onError: "continueRegularOutput", retryOnFail: false });
    edge(n("READ-OUTPUT"), n("FULL-READ"), 0, 0, true);
    edge(n("READ-OUTPUT"), n("REPORT-CHECK-OUTPUT"));
    edge(n("REPORT-CHECK-OUTPUT"), n("FULL-READ"));
    update(
      n("FULL-READ"),
      condition("={{ $json._report.drained === true && !$json._report.error }}"),
    );
    edge(n("FULL-READ"), n("READ-OUTPUT"), 1, 0, true);
    edge(n("FULL-READ"), n("REPORT-READ-CONTEXT"), 1);
    settings(n("FINAL-OUTPUT"), { onError: "continueRegularOutput", retryOnFail: false });
    update(n("NORMALIZE"), {
      mode: "runOnceForEachItem",
      jsCode: `${checkReportPage.toString()}
${normalizeReport.toString()}
const context = ${linked("REPORT-CHECK-OUTPUT")};
const pages = [];
const history = $('${n("READ-OUTPUT")}');
const first = context._report.firstReadRun;
for (let index = first; index < first + context._report.pages; index++) {
  let items;
  try { items = history.all(0, index); } catch { break; }
  const matches = items.filter(item => item.json.execution_id === context.execution_id);
  if (matches.length !== 1) break;
  pages.push(matches[0].json);
}
return { json: normalizeReport($json, context, pages) };`,
    });
    code(n("REPORT-DONE"), "return { json: $json };", [620, y]);
    edge(n("NORMALIZE"), "Merge", 0, routing[suffix], true);
    for (const prefix of ["NORMALIZE", "REPORT-FAILURE", "REPORT-CANCEL-RESULT"]) {
      edge(n(prefix), n("REPORT-DONE"));
    }
    edge(n("REPORT-DONE"), "Merge", 0, routing[suffix]);
    const prefixes = [
      "REPORT-CATALOG-CONTEXT",
      "GET-ACTIONS",
      "GET-ACTION-ID",
      "REPORT-MORE-ACTIONS",
      "REPORT-ACTION-READY",
      "RUN-ACTION",
      "REPORT-READ-CONTEXT",
      "REPORT-READ-ALLOWED",
      "READ-OUTPUT",
      "REPORT-CHECK-OUTPUT",
      "FULL-READ",
      "FINAL-OUTPUT",
      "NORMALIZE",
      "REPORT-CANCEL-NEEDED",
      "REPORT-CANCEL",
      "REPORT-CANCEL-RESULT",
      "REPORT-FAILURE",
      "REPORT-DONE",
    ];
    groups.push({
      name: `Relatórios — ${routes?.[routing[suffix]]?.outputKey || "Rota " + (routing[suffix] + 1)}`,
      description:
        "Catálogo paginado, ação única, leitura limitada, cancelamento e resultado compatível.",
      nodeNames: prefixes.map(n),
    });
  }
  document.nodeGroups = groups;
  operations.push(...connections, { type: "setNodeGroups", nodeGroups: groups });
  return { document, operations };
}
