# Documentação do Plug Database

Para começar, [instale o pacote e configure a credencial](../packages/n8n-nodes-plug-database/README.md#installation). No n8n, adicione **Manual Trigger → Plug Database**, selecione **SQL → Validate Context** e execute o nó para conferir o acesso ao agente.

## Montar um workflow

| Quero…                                                                     | Por onde começar                                                                                                                                                                                                          |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Consultar dados                                                            | [Consulta por REST](./workflow-examples.md#query-rows-over-rest), [SQL por Socket](./socket/sql-socket.md) e [tratamento de resultados vazios](./workflow-examples.md#zero-rows-aggregated-json)                          |
| Executar uma ação remota                                                   | [Guia da equipe](./guia-acoes-remotas-n8n.md), [teste de eco](./guia-acoes-remotas-n8n.md#teste-de-eco-com-término-normal) e [leitura da saída](./guia-acoes-remotas-n8n.md#leitura-completa-output_drained-e-checkpoint) |
| Consultar a saúde do agente, inspecionar tabelas ou acompanhar uma escrita | [SQL Extensions](./guia-acoes-remotas-n8n.md#sql-extensions-no-n8n)                                                                                                                                                       |
| Solicitar ou conceder acesso                                               | [Client Access](./client-access.md) para quem solicita e [User Access](./user-access.md) para quem administra o agente                                                                                                    |
| Publicar, aguardar ou receber eventos                                      | [Guia Socket](./socket/README.md) e [workflows JSON para importar](./socket/examples.md)                                                                                                                                  |
| Gerar PDFs e códigos ou transformar dados                                  | [Exemplos de Tools](./workflow-examples.md#generate-a-pdf-document)                                                                                                                                                       |
| Disponibilizar ferramentas para IA                                         | [MCP Server e AI Hub](./mcp-hub/README.md) e [workflow de referência](./mcp-hub/examples/README.md)                                                                                                                       |

## Diagnosticar e recuperar

- Para escolher entre REST, Socket e relay, consulte os [padrões de comunicação](./communication-patterns.md).
- Se o login funcionar e a operação for recusada, confira a [origem da credencial](./communication-alignment.md#workflow-use-and-safety) e os [erros de autorização](./error-and-authorization-contracts.md).
- Se a conexão cair depois do envio, [recupere o estado da ação](./guia-acoes-remotas-n8n.md#retomar-após-timeout-desconexão-ou-reinício-do-n8n) ou [consulte a operação SQL original](./guia-acoes-remotas-n8n.md#executar-consultar-e-cancelar-uma-operação-sql-durável) antes de iniciar outra execução. Veja também o [diagnóstico de Socket](./socket/troubleshooting.md).

## Desenvolver e publicar

Para um ajuste pontual, abra o [índice de instruções](../AGENTS.md) e busque a operação no [índice de implementação](./implementation-index.md). Por exemplo, `rg -i 'checkpoint' docs/implementation-index.md` localiza o código, o teste e a seção do guia sobre retomada da leitura.

| Assunto              | Referências                                                                                                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estrutura do projeto | [Visão geral](./project-summary.md), [arquitetura](./architecture.md), [decisões de UX](./ux-decisions.md) e [contribuição](../CONTRIBUTING.md)                                                                                                               |
| Protocolos           | [Contratos do Hub](./hub-contract-alignment.md) e [operações e evidências de integração](./communication-alignment.md)                                                                                                                                        |
| Qualidade            | [Estratégia de testes](./testing-strategy.md), [testes E2E](../tests/e2e/README.md) e [desempenho e confiabilidade](./performance-and-reliability.md)                                                                                                         |
| Atualizações         | [Migração do pacote Advanced](../packages/n8n-nodes-plug-database/README.md#migration-from-advanced), [versionamento](./versioning-strategy.md), [publicação](./release-process.md) e [histórico do pacote](../packages/n8n-nodes-plug-database/CHANGELOG.md) |
