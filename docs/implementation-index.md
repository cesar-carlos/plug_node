# Índice de implementação

Use os [critérios de leitura](../AGENTS.md) e procure o sintoma, a operação ou o arquivo na raiz do repositório. Cada linha aponta para o código de entrada, um teste ou comando e a seção do guia.

```sh
rg -i 'actionIoReadAll' docs/implementation-index.md
npm run test:root -- tests/internal/actionReadAll.test.ts
```

Para outro ajuste, substitua o termo e o caminho do teste. Para localizar um trecho em um guia longo, use `rg -n '^#{2,4} ' docs/communication-alignment.md` e leia do título indicado até o próximo título de nível igual ou superior. Consulte os [critérios de validação](./testing-strategy.md#local-quality-gates) ao concluir.

## n8n, credenciais e acesso

- **Editor n8n, recursos e visibilidade** · [plugClientDescription](../shared/n8n/plugClientDescription.ts) · [teste](../tests/public/nodeDescription.test.ts) · [guia](./ux-decisions.md#unified-package)
- **Despacho por recurso, itens mistos** · [plugClientExecution](../shared/n8n/plugClientExecution.ts) · [teste](../tests/public/nodeExecution.test.ts) · [guia](./architecture.md#execution-flow)
- **Login, refresh e sessão do Hub** · [session](../shared/auth/session.ts) · [teste](../tests/public/session.test.ts) · [guia](./error-and-authorization-contracts.md#session-refresh-and-retry-behavior)
- **Campos da conta** · [plugAccountCredential](../shared/n8n/plugAccountCredential.ts) · [teste](../tests/public/plugAccountCredentialSnapshot.test.ts) · [guia](./ux-decisions.md#credential-model)
- **Diagnóstico de leitura com conta** · [agentCredentialSource](../shared/n8n/agentCredentialSource.ts) · [teste](../tests/internal/accountReadDiagnostics.test.ts) · [guia](./ux-decisions.md#credential-model)
- **Agent Credential Source, conta ou credencial separada** · [agentCredentialSource](../shared/n8n/agentCredentialSource.ts) · [teste](../tests/internal/agentCredentialSource.test.ts) · [guia](./communication-alignment.md#workflow-use-and-safety)
- **Client Access, solicitação e token** · [plugClientAccessExecution](../shared/n8n/plugClientAccessExecution.ts) · [teste](../tests/public/clientAccessExecution.test.ts) · [guia](./client-access.md#operations)
- **User Access, aprovação e revogação** · [plugUserAccessExecution](../shared/n8n/plugUserAccessExecution.ts) · [teste](../tests/public/userAccessExecution.test.ts) · [guia](./user-access.md#operations)
- **Erros, continueOnFail e mensagens** · [errorOutput](../shared/output/errorOutput.ts) · [teste](../tests/public/output.test.ts) · [guia](./error-and-authorization-contracts.md#output-of-continueonfail)

## SQL, resultados e JSON-RPC

- **sql.execute options.read_only, sql.describeQuery, column_metadata** · [envio único](../shared/contracts/sqlOperation/readOnly.ts) + [esquemas](../shared/contracts/sqlOperation/schema.ts) + [saída](../shared/output/nodeOutput.ts) · [teste](../tests/internal/sqlQuery.test.ts) · [guia](./guia-acoes-remotas-n8n.md#descrever-uma-consulta-e-exigir-somente-leitura)

- **SQL guiado, parâmetros e WHERE** · [plugSqlGuidedCommands](../shared/n8n/plugSqlGuidedCommands.ts) · [teste](../tests/public/plugSqlGuidedCommands.test.ts) · [guia](./ux-decisions.md#guided-sql-ux)
- **SQL avançado, JSON-RPC e validação** · [plugAdvancedJsonRpcValidation](../shared/n8n/plugAdvancedJsonRpcValidation.ts) · [teste](../tests/public/plugAdvancedJsonRpcValidation.test.ts) · [guia](./error-and-authorization-contracts.md#sql-validation-behavior)
- **Limites do Hub e tipos de sql.execute, sql.executeBatch e sql.bulkInsert** · [esquemas](../shared/n8n/plugAdvancedJsonRpcMethodSchemas.ts) · [modos guiado e avançado](../tests/public/legacySqlValidation.test.ts) · [guia](./error-and-authorization-contracts.md#sql-validation-behavior)
- **Execução SQL e sobrescrita de credenciais** · [plugSqlNodeExecution](../shared/n8n/plugSqlNodeExecution.ts) + [plugCommandRequestBuilder](../shared/n8n/plugCommandRequestBuilder.ts) · [teste](../tests/public/nodeExecution.test.ts) · [guia](./ux-decisions.md#credential-model)
- **Execute Batch, coalescência de itens** · [plugBatchCoalesce](../shared/n8n/plugBatchCoalesce.ts) · [teste](../tests/public/plugBatchCoalesce.test.ts) · [guia](./workflow-examples.md#execute-batch-with-coalesced-input-items)
- **Linhas vazias, Aggregated JSON e metadados** · [nodeOutput](../shared/output/nodeOutput.ts) · [teste](../tests/public/output.test.ts) · [guia](./error-and-authorization-contracts.md#empty-sql-result-sets)
- **REST SQL, retry e timeout** · [client](../shared/rest/client.ts) + [plugTransportExecutor](../shared/n8n/plugTransportExecutor.ts) · [teste](../tests/public/plugTransportExecutor.test.ts) · [guia](./communication-patterns.md#rest-flow)
- **503 após envio, outcomeUnknown e reenvio SQL** · [política](../shared/n8n/plugTransientRetry.ts) · [teste](../tests/public/plugTransportExecutor.test.ts) · [guia](./performance-and-reliability.md#transient-retries)
- **sql.cancel, client_token, traceparent e tracestate** · [defaults](../shared/n8n/plugCommandDefaults.ts) · [teste](../tests/public/legacySqlValidation.test.ts) · [guia](./error-and-authorization-contracts.md#sql-validation-behavior)
- **Identidade RPC e correlação de respostas** · [rpcIdentity](../shared/contracts/rpcIdentity.ts) · [teste](../tests/internal/rpcIdentity.test.ts) · [guia](./communication-patterns.md#response-identity-and-legacy-compatibility)

## Agent Action I/O e SQL Extensions

- **Catálogo, seletor e List Available Actions** · [actionCatalogOptions](../shared/n8n/actionCatalogOptions.ts) · [teste](../tests/internal/actionUsability.test.ts) · [guia](./communication-alignment.md#catalog-and-input)
- **Run, Validate Run, entrada UTF-8 e binária** · [actionIoExecution](../shared/n8n/actionIoExecution.ts) + [actionIoDescription](../shared/n8n/actionIoDescription.ts) · [teste](../tests/internal/actionIoExecution.test.ts) · [guia](./guia-acoes-remotas-n8n.md#entrada-de-texto-e-seleção-pelo-catálogo)
- **Read I/O, recibos, sequência e offsets** · [contratos de resposta](../shared/contracts/actionIo/execution.ts) + [validação por método](../shared/contracts/actionIo/results.ts) + [client](../shared/contracts/actionIo/client.ts) · [teste](../tests/internal/actionIoCorrelation.test.ts) · [guia](./communication-alignment.md#output-and-recovery)
- **Read Complete Output, output_drained e checkpoint** · [actionIoReadAll](../shared/n8n/actionIoReadAll.ts) · [teste](../tests/internal/actionReadAll.test.ts) · [guia](./guia-acoes-remotas-n8n.md#leitura-completa-output_drained-e-checkpoint)
- **Gerador de relatórios, paginação e resultados parciais** · [workflow](../scripts/build-report-workflow-fixes.mjs) + [processamento](../scripts/report-workflow-runtime.mjs) · [teste](../tests/public/reportWorkflow.test.ts) · [guia](./workflow-examples.md#report-generator-workflow-contract)
- **SQL Extensions, saúde e agent.getHealth** · [sqlExtensionExecution](../shared/n8n/sqlExtensionExecution.ts) + [contratos](../shared/contracts/sqlOperation/params.ts) + [client](../shared/contracts/sqlOperation/client.ts) · [teste](../tests/internal/agentCredentialSource.test.ts) · [guia](./guia-acoes-remotas-n8n.md#monitorar-a-saúde-do-agente)
- **describeSchema e describeSource** · [schema](../shared/contracts/sqlOperation/schema.ts) + [source](../shared/contracts/sqlOperation/source.ts) · [teste](../tests/internal/sqlExtensions.test.ts) · [guia](./guia-acoes-remotas-n8n.md#identificar-a-fonte-e-inspecionar-uma-tabela)
- **SQL durável, operação e cancelamento** · [params](../shared/contracts/sqlOperation/params.ts) + [client](../shared/contracts/sqlOperation/client.ts) · [teste](../tests/internal/sqlExtensions.test.ts) · [guia](./guia-acoes-remotas-n8n.md#executar-consultar-e-cancelar-uma-operação-sql-durável)
- **Disponibilidade e negociação de capacidades** · [featureAvailability](../shared/contracts/featureAvailability.ts) · [teste](../tests/internal/featureAvailability.test.ts) · [guia](./communication-alignment.md#capability-negotiation)
- **Homologação de disponibilidade nativa e agente v1.8.6** · [verify-native-availability](../scripts/verify-native-availability.mjs) · [agent_1_8_6_availability_test.dart](../tests/fixtures/homologation/agent_1_8_6_availability_test.dart) · [teste](../tests/internal/nativeAvailability.test.ts) · [matriz](./communication-alignment.md#native-availability-matrix)
- **Envio único de ações e SQL durável por REST** · [actionIoTransport](../shared/rest/actionIoTransport.ts) · [teste](../tests/internal/actionIo.test.ts) · [guia](./communication-alignment.md#timeouts-and-transport-limits)
- **Envio único por Socket e relay, perda de ACK** · [actionIoTransport](../shared/socket/actionIoTransport.ts) · [teste](../tests/internal/actionIoSocket.test.ts) · [guia](./communication-alignment.md#output-and-recovery)

## Socket, relay, streams e eventos

- **SQL Socket v2, agents:command** · [consumerCommandSession](../shared/socket/consumerCommandSession.ts) · [teste](../tests/internal/consumerCommandSession.test.ts) · [guia](./socket/sql-socket.md#fluxo)
- **SQL relay v1 e fallback** · [socketCommandExecutor](../packages/n8n-nodes-plug-database/nodes/PlugDatabase/socketCommandExecutor.ts) + [relaySession](../shared/socket/relaySession.ts) · [teste](../tests/internal/socketCommandExecutor.test.ts) · [guia](./socket/sql-socket.md#fallback)
- **Stream pull, janela e buffer** · [streamPullSession](../shared/socket/streamPullSession.ts) + [streamPullWindowPolicy](../shared/socket/streamPullWindowPolicy.ts) · [teste](../tests/internal/streamPullWindowPolicy.test.ts) · [guia](./socket/sql-socket.md#buffer-e-pull)
- **PayloadFrame, gzip e limites** · [payloadFrameCodec](../shared/socket/payloadFrameCodec.ts) · [teste](../tests/internal/payloadFrameCodec.test.ts) · [guia](./socket/payload-frame.md#compressão)
- **Assinatura HMAC** · [payloadFrameSigning](../shared/n8n/payloadFrameSigning.ts) · [teste](../tests/internal/payloadFrameSigning.test.ts) · [guia](./socket/payload-frame.md#assinatura-hmac)
- **Publicar evento por REST** · [customSocketEvents](../shared/rest/customSocketEvents.ts) · [teste](../tests/internal/customSocketEventsRest.test.ts) · [guia](./socket/custom-events.md#publicação-por-rest)
- **Publicar ou aguardar evento por Socket** · [plugToolsSocketEventExecution](../shared/n8n/plugToolsSocketEventExecution.ts) + [customSocketEventSession](../shared/socket/customSocketEventSession.ts) · [teste](../tests/public/plugToolsSocketEventExecution.test.ts) · [guia](./socket/custom-events.md#aguardar-um-evento)
- **Socket Event Trigger, ativação e saída** · [PlugDatabaseSocketEventTrigger.node](../packages/n8n-nodes-plug-database/nodes/PlugDatabaseSocketEventTrigger/PlugDatabaseSocketEventTrigger.node.ts) · [teste](../tests/public/socketEventTrigger.test.ts) · [guia](./socket/socket-event-trigger.md#ativação)
- **Reconexão do trigger** · [triggerReconnectManager](../packages/n8n-nodes-plug-database/nodes/PlugDatabaseSocketEventTrigger/triggerReconnectManager.ts) · [teste](../tests/public/triggerReconnectManager.test.ts) · [guia](./socket/socket-event-trigger.md#reconnect)
- **Temporizadores, prazos e cancelamento de Socket** · [timers](../shared/utils/timers.ts) · [teste](../tests/internal/timers.test.ts) · [reconexão](./socket/socket-event-trigger.md#reconnect)
- **Fila do trigger e backpressure** · [triggerBackpressureQueue](../packages/n8n-nodes-plug-database/nodes/PlugDatabaseSocketEventTrigger/triggerBackpressureQueue.ts) · [teste](../tests/internal/triggerBackpressureQueue.test.ts) · [guia](./socket/socket-event-trigger.md#backpressure)

## Tools, Plura.ai, MCP Server e AI Hub

- **Tools, operações e roteamento** · [plugToolsExecution](../shared/n8n/plugToolsExecution.ts) · [teste](../tests/public/plugToolsExecution.test.ts) · [guia](../packages/n8n-nodes-plug-database/README.md#tool-categories)
- **PDF, extração e mesclagem** · [documents](../shared/tools/documents.ts) + [plugToolsDocumentExecution](../shared/n8n/plugToolsDocumentExecution.ts) · [teste](../tests/public/plugToolsDocumentExecution.test.ts) · [guia](../packages/n8n-nodes-plug-database/README.md#tool-runtime-notes)
- **HTML para PDF e navegador** · [plugToolsHtmlToPdf](../shared/n8n/plugToolsHtmlToPdf.ts) + [pdf](../shared/tools/pdf.ts) · [teste](../tests/internal/plugToolsPdfSmoke.test.ts) · [guia](./testing-strategy.md#real-pdf-smoke)
- **Imagens e conversão** · [plugToolsImageExecution](../shared/n8n/plugToolsImageExecution.ts) · [teste](../tests/public/plugToolsImageExecution.test.ts) · [guia](../packages/n8n-nodes-plug-database/README.md#tool-categories)
- **QR code e código de barras** · [barcode](../shared/tools/barcode.ts) + [plugToolsBarcodeExecution](../shared/n8n/plugToolsBarcodeExecution.ts) · [teste](../tests/internal/plugToolsBarcode.test.ts) · [guia](./workflow-examples.md#generate-a-qr-code-or-barcode)
- **Dados, CSV e JSON Schema** · [data](../shared/tools/data.ts) + [plugToolsUtilityHandlers](../shared/n8n/plugToolsUtilityHandlers.ts) · [teste](../tests/internal/dependencyRuntimeCompatibility.test.ts) · [guia](./workflow-examples.md#transform-and-validate-payload-data)
- **Hash, HMAC e JWT Decode de Tools** · [security](../shared/tools/security.ts) · [teste](../tests/public/securityTools.test.ts) · [guia](../packages/n8n-nodes-plug-database/README.md#tool-categories)
- **Plura.ai Automations Trigger e webhook** · [PluraAiAutomationsTrigger.node](../packages/n8n-nodes-plug-database/nodes/PluraAiAutomationsTrigger/PluraAiAutomationsTrigger.node.ts) · [teste](../tests/public/pluraAutomationsTrigger.test.ts) · [guia](../packages/n8n-nodes-plug-database/README.md#credentials)
- **MCP Server, execução de capacidades** · [mcpCapabilityExecution](../shared/n8n/mcpCapabilityExecution.ts) · [teste](../tests/internal/n8n/mcpCapabilityExecution.test.ts) · [guia](./mcp-hub/architecture.md#fluxo-de-execução)
- **MCP, permissões e limites de chamadas** · [governance](../shared/mcp/governance.ts) · [teste](../tests/internal/mcp/mcpGovernance.test.ts) · [guia](./mcp-hub/ai-hub-rules.md#limite-de-tool-calls)
- **MCP, auditoria e ocultação de dados** · [auditLogger](../shared/mcp/auditLogger.ts) · [teste](../tests/internal/mcp/mcpAuditLogger.test.ts) · [guia](./mcp-hub/architecture.md#wiring-de-audit)
- **AI Hub, configuração e prompt** · [PlugAiHub.node](../packages/n8n-nodes-plug-database/nodes/PlugAiHub/PlugAiHub.node.ts) + [systemPrompt](../shared/mcp/systemPrompt.ts) · [teste](../tests/internal/mcp/mcpSystemPrompt.test.ts) · [guia](./mcp-hub/ai-hub-rules.md#o-que-o-plug-ai-hub-emite)

## Documentação, testes e publicação

- **Documentação e links** · [verificador](../scripts/verify-doc-links.mjs) · `npm run verify:doc-links` · [manutenção](../CONTRIBUTING.md#documentation-and-rules)
- **Regras e contexto dos agentes** · [índice](../AGENTS.md) · [verificador](../scripts/verify-rules.mjs) · `npm run verify:rules` · [manutenção](../CONTRIBUTING.md#documentation-and-rules)
- **Migração de workflows e exemplos** · [migrador](../scripts/migrate-advanced-workflows.mjs) · [teste](../tests/public/workflowMigration.test.ts) · [migração](../README.md#migrate-an-older-workflow)
- **Sincronização de shared e dependências** · [sync](../scripts/sync-shared.mjs) · [teste](../tests/internal/syncShared.test.ts) · [limites](./architecture.md#source-and-generated-files)
- **CI e versões das ferramentas** · [workflow](../.github/workflows/ci.yml) · [versões](../scripts/verify-toolchain.mjs) · `npm run verify:toolchain` · [validação](./testing-strategy.md#local-quality-gates)
- **Paridade de esquemas SQL com plug_agente** · [contratos](../tests/fixtures/sql-contracts/) · [teste](../tests/internal/sqlContractParity.test.ts) · [referências externas](./communication-alignment.md#contract-parity-across-repositories)
- **Catálogo OpenRPC e métodos do Hub** · [inventário](../tests/fixtures/bridge-methods.json) · [teste](../tests/internal/bridgeMethodInventory.test.ts) · [referências externas](./communication-alignment.md#contract-parity-across-repositories)
- **E2E e staging** · [configuração](../tests/e2e/vitest.config.mts) · [comandos](../tests/e2e/README.md#commands) · [condições de execução](../tests/e2e/README.md#ci--staging)
- **Inicialização, cache de JSON Schema e JSONata, SQL guiado, paralelismo e chunkItems** · [benchmark](../scripts/benchmark-node-execution.mjs) · [isolamento](../tests/internal/toolCompilation.test.ts) · [carregamento sob demanda](../tests/internal/toolsLoading.test.ts) · [medição](./performance-and-reliability.md#node-startup-and-item-processing)
- **Desempenho de PayloadFrame** · [benchmark](../scripts/benchmark-payload-frame.mjs) · `npm run bench:payload-frame:check` · [medição](./performance-and-reliability.md#validation-of-performance-changes)
- **Conteúdo do pacote npm** · [inventário](../scripts/package-surface.config.mjs) · [teste](../tests/public/packageSurface.test.ts) · [compatibilidade](./testing-strategy.md#release-gates-and-compatibility-evidence)
- **Regressões do scanner e referência 3.9.8** · `npm run scan:regression` · `npm run scan:public -- --regression` · [comparação](../scripts/scan-regression.mjs) · [testes](../tests/internal/scanRegression.test.ts) · [CI](../.github/workflows/ci.yml) · [guia](./release-process.md#public-scanner-and-self-hosted-runtime)
- **Scanner público e compatibilidade self-hosted** · [workflow](../.github/workflows/scan-public.yml) · [execução](../scripts/run-community-scan.mjs) · [teste do pacote instalado](../scripts/smoke-package-runtime.mjs) · [interpretação](./release-process.md#public-scanner-and-self-hosted-runtime)
- **Changesets e publicação** · [workflow](../.github/workflows/publish.yml) · `npm run changeset:status` · [versão](./versioning-strategy.md#semver-guidance) · [release](./release-process.md#official-flow)
