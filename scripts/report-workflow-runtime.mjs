// Standalone functions embedded in n8n Code nodes by the workflow maintenance script.
export function initializeReport(origin, now) {
  const request =
    typeof origin.REQUEST === "string" ? JSON.parse(origin.REQUEST) : origin.REQUEST;
  const timeout = Number(origin.TIMEOUT);
  if (!request || typeof request.id !== "string" || !request.id)
    throw new Error("REQUEST.id obrigatório");
  if (!Number.isSafeInteger(timeout) || timeout < 1)
    throw new Error("TIMEOUT inválido (milissegundos)");
  return {
    ...origin,
    _report: {
      requestId: request.id,
      deadline: Number(origin.DEADLINE_MS) || now + timeout,
      cursor: "",
      cursors: [],
      catalogPages: 0,
      sequence: 0,
      offsets: { stdout: 0, stderr: 0 },
      pages: 0,
      drained: false,
    },
  };
}

export function selectReportAction(page, context, now) {
  const result = { ...context, _report: { ...context._report, moreCatalog: false } };
  const control = result._report;
  const fail = (message) => {
    control.error = message;
    return result;
  };
  if (now >= control.deadline)
    return fail("Prazo total esgotado antes de iniciar a ação.");
  if (page.error || !Array.isArray(page.actions))
    return fail(
      "Não foi possível consultar o catálogo autorizado. Verifique a conexão e os escopos da credencial.",
    );
  control.catalogPages++;
  const matches = page.actions.filter(
    (action) => action?.name === "GeradorRelatorioBotN8N",
  );
  if (matches.length > 1)
    return fail("Catálogo ambíguo: mais de uma ação com o mesmo nome.");
  if (matches.length) {
    const action = matches[0];
    if (action.io_eligible === false) return fail("A ação selecionada não permite I/O.");
    if (!action.action_id || !Array.isArray(action.trigger_ids) || !action.trigger_ids[0])
      return fail("A ação não possui identificador ou trigger autorizado.");
    result.ACTION_ID = action.action_id;
    result.TRIGGER_ID = action.trigger_ids[0];
    return result;
  }
  if (page.next_cursor == null || page.next_cursor === "")
    return fail("Ação GeradorRelatorioBotN8N não encontrada no catálogo autorizado.");
  if (
    typeof page.next_cursor !== "string" ||
    control.cursors.includes(page.next_cursor) ||
    control.catalogPages >= 100
  )
    return fail(
      "Paginação do catálogo interrompida: cursor repetido ou limite de 100 páginas.",
    );
  control.cursor = page.next_cursor;
  control.cursors = [...control.cursors, page.next_cursor];
  control.moreCatalog = true;
  return result;
}

export function prepareReportRead(input, origin, now) {
  // Continue On Fail can copy the original fields into a failed Run result.
  const confirmed =
    !input.error &&
    typeof input.execution_id === "string" &&
    (input.action_id == null || input.action_id === origin.ACTION_ID) &&
    (input.idempotency_key == null || input.idempotency_key === origin.IDEMPOTENCY_KEY) &&
    (input.trigger?.trigger_id == null || input.trigger.trigger_id === origin.TRIGGER_ID);
  const context =
    input._report && confirmed
      ? input
      : { ...origin, execution_id: confirmed ? input.execution_id : undefined };
  const result = { ...context, _report: { ...context._report } };
  const control = result._report;
  if (!result.execution_id)
    control.error =
      "Não foi possível confirmar o início da ação. Consulte a chave original antes de tentar novamente.";
  if (!control.error && now >= control.deadline)
    control.error = "Prazo total esgotado durante a geração do relatório.";
  if (!control.error && control.pages >= 65536)
    control.error = "Limite de páginas da saída atingido.";
  if (
    !control.error &&
    control.offsets.stdout + control.offsets.stderr > 64 * 1024 * 1024
  )
    control.error = "Limite de saída de 64 MiB excedido.";
  return result;
}

export function checkReportPage(page, context, now, runIndex = 0) {
  const result = {
    ...context,
    _report: { ...context._report, offsets: { ...context._report.offsets } },
  };
  const control = result._report;
  if (control.pages === 0) control.firstReadRun = runIndex;
  control.pages++;
  // Commit sequence and both byte offsets together, only after validating the page.
  const fail = (message) => ({
    ...context,
    _report: { ...context._report, error: message, drained: false },
  });
  if (
    page.error ||
    page.execution_id !== context.execution_id ||
    !Array.isArray(page.events)
  )
    return fail(
      "Falha de leitura ou identidade da execução divergente. Preserve o checkpoint; não reinicie a ação.",
    );
  for (const event of page.events) {
    if (control.drained || event?.sequence !== control.sequence + 1)
      return fail("Sequência de saída inválida.");
    if (event.type === "output") {
      if (
        !["stdout", "stderr"].includes(event.stream) ||
        event.offset !== control.offsets[event.stream]
      )
        return fail("Descontinuidade na saída.");
      if (
        typeof event.data_base64 !== "string" ||
        event.data_base64.length % 4 !== 0 ||
        !/^[A-Za-z0-9+/]*(?:[AQgw]==|[AEIMQUYcgkosw048]=)?$/.test(event.data_base64)
      )
        return fail("Base64 da saída inválido.");
      const size =
        (event.data_base64.length / 4) * 3 -
        (event.data_base64.endsWith("==") ? 2 : event.data_base64.endsWith("=") ? 1 : 0);
      if (control.offsets.stdout + control.offsets.stderr + size > 64 * 1024 * 1024)
        return fail("Limite de saída de 64 MiB excedido.");
      control.offsets[event.stream] += size;
    } else if (event.type !== "completed" && event.type !== "process_exited")
      return fail("Evento de saída inválido.");
    control.sequence = event.sequence;
    if (event.type === "completed") {
      control.drained = true;
      control.complete = event.output_complete === true;
      control.failure = event.failure == null ? null : event.failure.code || "unknown";
    }
  }
  if (
    page.next_sequence !== control.sequence ||
    page.next_offsets?.stdout !== control.offsets.stdout ||
    page.next_offsets?.stderr !== control.offsets.stderr
  )
    return fail("Checkpoint da saída divergente.");
  if (!control.drained && page.terminal && page.events.length === 0)
    return fail("Saída encerrada sem entrega do evento completed.");
  if (!control.drained && now >= control.deadline)
    control.error = "Prazo total esgotado durante a leitura do relatório.";
  return result;
}

export function reportFailure(context, cancellation) {
  const control = context._report || {};
  return {
    execution_id: context.execution_id || "",
    action_id: context.ACTION_ID || "",
    trigger_id: context.TRIGGER_ID || "",
    agent_id: context.AGENTS || "",
    request_id: control.requestId || "",
    exit_code: -1,
    error: {
      message: control.error || "Não foi possível executar a ação dentro do prazo.",
      idempotency_key: context.IDEMPOTENCY_KEY,
      ...(context.execution_id
        ? {
            cancellation:
              cancellation?.error || cancellation?.execution_id !== context.execution_id
                ? "unconfirmed"
                : "requested",
            checkpoint: {
              next_sequence: control.sequence,
              next_offsets: control.offsets,
            },
          }
        : {}),
    },
    payload: null,
  };
}

export function normalizeReport(state, context, pages) {
  const control = context._report;
  const base = {
    execution_id: context.execution_id,
    action_id: context.ACTION_ID,
    trigger_id: context.TRIGGER_ID,
    agent_id: context.AGENTS || "",
    request_id: control.requestId,
    exit_code: state.process?.exit_code ?? -1,
    error: null,
    payload: null,
  };
  const fail = (message) => ({ ...base, error: { message } });
  if (state.error || state.execution_id !== context.execution_id)
    return fail("Não foi possível confirmar o estado da execução correta.");
  if (control.error || !control.drained || !control.complete)
    return fail("Saída incompleta: evento completed com captura completa é obrigatório.");
  const invalidHistory = () => fail("Histórico da saída incompleto ou divergente.");
  if (pages.length !== control.pages) return invalidHistory();
  const streams = { stdout: [], stderr: [] };
  // The n8n history must independently reproduce the consumed checkpoint.
  let replay = {
    execution_id: context.execution_id,
    _report: {
      pages: 0,
      sequence: 0,
      offsets: { stdout: 0, stderr: 0 },
      drained: false,
      deadline: control.deadline,
    },
  };
  for (const page of pages) {
    if (replay._report.drained) return invalidHistory();
    replay = checkReportPage(page, replay, 0);
    if (replay._report.error) return invalidHistory();
    for (const event of page.events || []) {
      if (event.type !== "output") continue;
      streams[event.stream].push(Buffer.from(event.data_base64, "base64"));
    }
  }
  const last = replay._report;
  if (
    !last.drained ||
    !last.complete ||
    last.failure !== control.failure ||
    last.sequence !== control.sequence ||
    last.offsets.stdout !== control.offsets.stdout ||
    last.offsets.stderr !== control.offsets.stderr
  )
    return invalidHistory();
  const stdout = Buffer.concat(streams.stdout).toString("utf8");
  const stderr = Buffer.concat(streams.stderr).toString("utf8");
  const safe = (text) =>
    String(text)
      .replace(/PLUG_REMOTE_RESPONSE=\S+/g, "[resposta omitida]")
      .replace(/[A-Za-z0-9+/=]{160,}/g, "[conteúdo omitido]")
      .replace(
        /(bearer\s+|(?:token|password|senha)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\S+)/gi,
        "$1[omitido]",
      )
      .slice(0, 1500);
  const match = stdout.match(
    /PLUG_REMOTE_RESPONSE=([A-Za-z0-9+/=]+(?:\r?\n[ \t]*[A-Za-z0-9+/=]+)*)/,
  );
  let payload = null;
  if (match) {
    try {
      payload = JSON.parse(
        Buffer.from(match[1].replace(/\s/g, ""), "base64").toString("utf8"),
      );
    } catch {
      return fail("Resposta do gerador inválida: não foi possível interpretar o JSON.");
    }
    if (
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload) ||
      payload.id !== control.requestId
    )
      return fail("ID da resposta não corresponde ao pedido original.");
  }
  if (state.status !== "succeeded" || state.process?.exit_code !== 0 || control.failure)
    return fail(
      safe(
        payload?.message ||
          stderr ||
          `A ação terminou sem sucesso: ${state.status} (ExitCode: ${base.exit_code}).`,
      ),
    );
  if (!payload) return fail("Tag PLUG_REMOTE_RESPONSE não encontrada na saída completa.");
  if (
    typeof payload.status !== "string" ||
    !["success", "error"].includes(payload.status.toLowerCase())
  )
    return fail("Status do relatório inválido.");
  if (payload.status.toLowerCase() === "error")
    return fail(safe(payload.message || "O gerador retornou erro."));
  if (
    payload.data != null &&
    (!Array.isArray(payload.data) ||
      payload.data.some(
        (group) =>
          !group ||
          typeof group !== "object" ||
          Array.isArray(group) ||
          (group.files != null &&
            (!Array.isArray(group.files) ||
              group.files.some(
                (file) =>
                  !file ||
                  typeof file.name !== "string" ||
                  typeof file.value !== "string",
              ))),
      ))
  )
    return fail("Estrutura dos arquivos retornados pelo gerador inválida.");
  return { ...base, payload };
}

export function aggregateReports(items, expectedRequestId = "") {
  const files = [];
  const errors = [];
  let requestId = expectedRequestId;
  for (const item of items) {
    const data = item.json || {};
    requestId ||= data.request_id || data.payload?.id || "";
    if (data.error) {
      errors.push(data.error.message || "Erro na execução remota.");
      continue;
    }
    if (!data.payload || String(data.payload.status).toUpperCase() !== "SUCCESS") {
      errors.push(
        data.payload?.message || "Resposta do relatório ausente ou sem sucesso.",
      );
      continue;
    }
    if (data.payload.id !== requestId) {
      errors.push("ID da resposta não corresponde ao pedido original.");
      continue;
    }
    for (const group of data.payload.data || [])
      for (const file of group.files || [])
        files.push({
          NAME: file.name,
          TYPE: file.type,
          CHAVE: file.chave,
          VALUE: file.value,
          PROVIDER: group.provider || group.PROVIDER,
          AGENT_ID: data.agent_id || "",
        });
  }
  if (!items.length) errors.push("Nenhuma resposta recebida da execução.");
  return {
    STATUS: errors.length ? "ERROR" : "SUCCESS",
    REQUEST_ID: requestId,
    MESSAGE: errors.length
      ? [...new Set(errors)].join(" | ").slice(0, 3000)
      : "Documentos gerados com sucesso",
    FILES: files,
  };
}
