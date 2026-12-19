# Socket no Plug Database

O pacote usa Socket.IO no namespace `/consumers`. A credencial **Plug Database Account API** autentica a conta no Hub. Para testar os fluxos, escolha um dos [workflows importáveis](./examples.md).

## Quando usar cada opção

| Objetivo                                                                          | Configuração no n8n                                                                                       |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Consultar dados ou receber resultados em blocos                                   | [SQL → Socket](./sql-socket.md)                                                                           |
| Executar uma ação ou ler a saída de um processo                                   | [Agent Action I/O](../guia-acoes-remotas-n8n.md#primeiro-workflow-passo-a-passo) → Socket ou Relay        |
| Consultar a saúde do agente, inspecionar tabelas ou gerenciar uma escrita durável | [SQL Extensions](../guia-acoes-remotas-n8n.md#sql-extensions-no-n8n) → Socket ou Relay                    |
| Publicar um evento                                                                | [Tools → Socket → Publish Socket Event](./custom-events.md#publicar-evento), com envio por REST ou Socket |
| Aguardar um evento na execução atual                                              | [Tools → Socket → Wait for Socket Event](./custom-events.md#aguardar-um-evento)                           |
| Iniciar uma execução a cada evento                                                | [Plug Database Socket Event Trigger](./socket-event-trigger.md)                                           |

Em **Agent Action I/O** e **SQL Extensions**, confira a [origem da credencial do agente](../guia-acoes-remotas-n8n.md#preparar-o-computador-e-o-n8n). O canal é explícito. Se a resposta se perder, [retome a operação](../guia-acoes-remotas-n8n.md#retomar-após-timeout-desconexão-ou-reinício-do-n8n) com os identificadores originais.

## Referências

- [Glossário](./glossary.md) e [PayloadFrame](./payload-frame.md) explicam nomes de eventos, compressão, limites e assinatura.
- [Diagnóstico de Socket](./troubleshooting.md) reúne sintomas, códigos de erro e ações recomendadas.
- [Notas de implementação](./implementation-notes.md) e [padrões de comunicação](../communication-patterns.md) detalham os contratos e o ciclo das conexões em inglês.

## Namespace e Eventos

Comandos diretos usam os seguintes eventos.

- `connection:ready`
- `agents:command`
- `agents:command_response`
- `agents:command_stream_chunk`
- `agents:command_stream_complete`
- `agents:stream_pull`
- `agents:stream_pull_response`

No relay, `relay:conversation.start` abre a conversa. O cliente envia `relay:rpc.request` e aguarda `relay:rpc.response`. A confirmação `relay:rpc.accepted` por si só não comprova a execução.

Publicação e escuta usam os eventos abaixo.

- `socket:event.publish`
- `socket:event.published`
- `socket:event.subscribe`
- `socket:event.subscribed`
- `socket:event.unsubscribe`
- `socket:event.unsubscribed`
- `client:custom.*`
- `client:agent.profile.updated`

O diagrama mostra os caminhos após o login.

```mermaid
flowchart LR
  A["n8n node"] --> B["Login REST"]
  B --> C["Socket.IO /consumers"]
  C --> D["connection:ready"]
  D --> E{"Modo"}
  E -->|"Comando direto"| F["agents:command"]
  E -->|"Relay"| R["relay:conversation.start"]
  R --> S["relay:rpc.request"] --> T["relay:rpc.response"]
  E -->|"Publicar evento"| G["socket:event.publish"]
  E -->|"Escutar evento"| H["socket:event.subscribe"]
  F --> I["response / chunks / complete"]
  G --> J["socket:event.published"]
  H --> K["client:custom.* ou profile.updated"]
```

## Segurança e dados sensíveis

Não registre SQL, payloads completos, tokens, senhas, chaves de assinatura nem anexos em base64 em logs externos. Em saída, use `Include Plug Metadata` para `json.__plug` seguro (ver [Troubleshooting](./troubleshooting.md#socket-diagnostico-saida)).

Integridade dos frames: [PayloadFrame — assinatura HMAC](./payload-frame.md#assinatura-hmac) e tabela em [Troubleshooting](./troubleshooting.md#socket-troubleshoot-hmac).
