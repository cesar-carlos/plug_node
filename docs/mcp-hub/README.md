# Plug MCP Hub

O **Plug MCP Server** executa consultas e ferramentas autorizadas dentro do n8n. O **Plug AI Hub** gera o prompt e a configuração do agente.

## Primeiro teste

1. Importe o [workflow de referência](./examples/mcp-hub-reference.workflow.json) e selecione a credencial de conta nos três nós **Plug MCP Server**.
2. Em cada nó, mantenha **Authoring Mode → JSON**. Troque **Capability Definitions JSON** para o modo **Fixed** e cole o [catálogo piloto](./examples/pilot-capabilities.json).
3. No nó **Wire Hub Config**, adicione `mcpOperation: 'validate',` logo após `...hub,` no objeto `json`. Execute o workflow e confira a validação. Mude o valor para `'list'` e execute de novo para conferir o catálogo.
4. Revise [permissões e limites por turno](./ai-hub-rules.md#limite-de-tool-calls) e siga o [guia dos exemplos](./examples/README.md) para configurar a integração.

## Status da implementação

| Fase                      | Status           | Notas                                                                     |
| ------------------------- | ---------------- | ------------------------------------------------------------------------- |
| Proto-V1 (`usableAsTool`) | Disponível       | Acesso direto, sem regras centralizadas do MCP Server                     |
| V1 (MCP Server + AI Hub)  | **Implementado** | Catálogo em JSON ou visual, validação, listagem e execução de SQL e Tools |
| V2 / V3                   | Planejado        | Ver [roadmap.md](./roadmap.md)                                            |

## Documentos

| Documento                                    | Conteúdo                                            |
| -------------------------------------------- | --------------------------------------------------- |
| [overview.md](./overview.md)                 | Problema, visão, conceitos                          |
| [architecture.md](./architecture.md)         | Camadas, envelope, audit, responsabilidades         |
| [capability-nodes.md](./capability-nodes.md) | Como definir consultas, ferramentas e regras de uso |
| [ai-hub-rules.md](./ai-hub-rules.md)         | Prompt, guardrails e comportamento da IA            |
| [roadmap.md](./roadmap.md)                   | Fases V1–V3                                         |
| [examples/](./examples/)                     | Catálogo piloto e workflow de referência            |

## Relação com o pacote

O MCP Server usa os mesmos módulos de execução do Plug Database. O protocolo funciona dentro do n8n, sem iniciar um servidor HTTP ou stdio.

```
IA / AI Agent
 ↓
Plug AI Hub (system prompt + limites)  +  Plug MCP Server (list | call | validate)
 ↓
shared/mcp + shared/n8n/mcpCapabilityExecution
 ↓
plug_server hub → Agente ERP
```

Na V1, defina as capacidades no próprio **Plug MCP Server**, em JSON ou pelo **Visual Builder**. O nó usa o catálogo configurado e as credenciais Plug. Outros nós presentes no canvas não entram automaticamente no catálogo.
