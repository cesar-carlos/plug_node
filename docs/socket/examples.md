# Workflows para importar no n8n

Escolha um JSON e importe-o no n8n. Os arquivos estão em [examples/](./examples/). Alguns contêm um único nó para incorporar a um workflow. Nos exemplos com credenciais, selecione as credenciais da sua instância pelo editor. Os identificadores ilustrativos, como `__CONFIGURE_IN_N8N__`, precisam ser substituídos. Mantenha os tokens nas credenciais.

## SQL e eventos

| Exemplo                                                                                    | O que configurar e verificar                                                                                                                                       |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [SQL via Socket](./examples/sql-socket-workflow.json)                                      | Preencha os padrões de agente e token na conta. A consulta de teste usa `SELECT 1 AS ok` e dispensa tabelas. Confira a resposta no modo **Chunk Items**.           |
| [Publicar por REST](./examples/publish-socket-event-workflow.json)                         | O evento é `client:custom.status.changed`. Para cada nova publicação, use uma chave de idempotência própria. Confira `recipients`.                                 |
| [Aguardar um evento](./examples/wait-for-socket-event-workflow.json)                       | Aguarda `client:custom.order.finished` por até 60 segundos após a inscrição. Para testar com o exemplo de publicação, use o mesmo nome nos dois nós.               |
| [Trigger de eventos customizados](./examples/socket-event-trigger-workflow.json)           | Escuta `client:custom.status.changed` e `client:custom.order.created`. Ative a escuta antes da publicação.                                                         |
| [Trigger de perfil do agente](./examples/socket-event-trigger-agent-profile-workflow.json) | Escuta `client:agent.profile.updated`. O exemplo exige assinatura. Confira a [chave e o identificador](./payload-frame.md#assinatura-hmac) na credencial da conta. |

### Testar a entrega entre dois workflows

1. No primeiro workflow, inicie o trigger de eventos customizados e aguarde a confirmação da inscrição.
2. No segundo, execute **Tools → Socket → Publish Socket Event** com o evento `client:custom.status.changed` do exemplo.
3. Confira o número de destinatários na publicação e o valor `ready` em `{{ $json.payload.status }}` no workflow receptor.

Para receber um único evento na execução atual, use **Wait for Socket Event**. Uma mensagem publicada antes da confirmação da inscrição pode se perder. Se não puder controlar a ordem, mantenha o [trigger contínuo](./socket-event-trigger.md) ativo. Veja os [limites de payload e anexos](./custom-events.md#limites-de-payload-e-anexos).

## Ações remotas e SQL Extensions

Estes exemplos começam em **REST**. Para testar **Socket** ou **Relay**, ajuste **Channel** em cada nó Plug. Mantenha **Retry On Fail** desativado e confira as [permissões no agente](../guia-acoes-remotas-n8n.md#preparar-o-computador-e-o-n8n).

| Exemplo                                                                           | Preparação                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Eco UTF-8](./examples/action-account-echo-workflow.json)                         | Selecione a conta em todos os nós Plug, configure os padrões do agente e informe o Action ID em `Referencia`. Confira o [formato do eco esperado](../guia-acoes-remotas-n8n.md#teste-de-eco-com-término-normal). |
| [Leitura completa em blocos](./examples/action-complete-output-workflow.json)     | Configure o mesmo eco e a conta. Habilite armazenamento binário externo e [persista os blocos com o checkpoint](../guia-acoes-remotas-n8n.md#leitura-completa-output_drained-e-checkpoint).                      |
| [Saúde e identificação da fonte](./examples/sql-extensions-account-workflow.json) | Selecione a conta e substitua `SUBSTITUA_BANCO`. O exemplo faz apenas consultas.                                                                                                                                 |
| [Catálogo paginado](./examples/catalog-acceptance-workflow.json)                  | Use a conta e três credenciais **Plug Agent API** separadas para os cenários de acesso permitido, lista vazia e recusa. Confira os [resultados esperados](../workflow-examples.md#authorized-action-catalog).    |

Na raiz do repositório, `npm run migrate:workflows:check-examples` detecta migrações pendentes nos JSON desta pasta. A execução no n8n depende das credenciais, do Hub e do agente configurados.
