# SQL Via Socket

`Plug Database` executa comandos SQL via Socket quando:

- `Resource = SQL`
- `Channel = Socket`
- a operação selecionada é compatível com Socket

O node autentica por REST, abre uma conexão Socket.IO no namespace `/consumers`, aguarda `connection:ready` e usa o transporte compatível com a versão do nó.

## Operações Compatíveis

> **Nota sobre versões**: a "versão" abaixo refere-se ao `typeVersion` do nó `Plug Database` no n8n, não à versão do pacote npm. O `typeVersion 2` é o padrão em workflows novos desde o pacote 2.0.0; o `typeVersion 1` continua suportado para compatibilidade com workflows criados antes da consolidação.

No `typeVersion 1` do nó, Socket está disponível para:

- `Validate Context`
- `Execute SQL`
- `Cancel SQL`
- `Discover RPC`
- `Get Agent Profile`
- `Get Client Token Policy`

O `typeVersion 2` é o padrão para novos nós. Além das operações acima, permite **Execute Batch** e **Bulk Insert SQL** por Socket.

## Recursos fora deste guia

**Agent Action I/O** e **SQL Extensions** têm um [seletor próprio de canal](../guia-acoes-remotas-n8n.md#preparar-o-computador-e-o-n8n) com REST, Socket ou Relay. As regras de fallback deste guia se aplicam ao recurso SQL. **Client Access** e **User Access** usam REST. Para publicar ou aguardar eventos, veja [Tools → Socket](./custom-events.md).

Lista canónica de operações do pacote: [README do pacote `n8n-nodes-plug-database`](../../packages/n8n-nodes-plug-database/README.md#supported-operations).

## Fluxo

O diagrama ilustra o caminho direto pelo evento `agents:command`. As mensagens de stream só aparecem quando o agente devolve a resposta em blocos.

```mermaid
sequenceDiagram
  participant N as n8n Plug Database
  participant A as Plug Auth REST
  participant S as Plug Socket /consumers
  participant G as Agent

  N->>A: POST /client-auth/login
  A-->>N: accessToken
  N->>S: Socket.IO connect(token)
  S-->>N: connection:ready PayloadFrame
  N->>S: agents:command { protocolVersion, requestId, clientRequestId, command }
  S->>G: encaminha comando
  G-->>S: resposta ou stream
  S-->>N: agents:command_response
  S-->>N: agents:command_stream_chunk
  S-->>N: agents:command_stream_complete
  N->>S: disconnect
```

## Correlação de comando

O body validado pelo hub para `agents:command` é o mesmo `AgentCommandBody` do REST (`agentId`, `command`, `timeoutMs`, `pagination`, `payloadFrameCompression`, `requestServerTimings`). A correlação no hub usa o `id` JSON-RPC de `command` (ecoado como `requestId` nas respostas).

O node envia `protocolVersion` e `requestId` no envelope Socket. Hubs com suporte a `clientRequestId` devolvem esse identificador externo também em respostas de erro, notificações e arrays JSON-RPC. O node confere o eco quando presente e usa o `requestId` do Hub para acompanhar o stream. Um eco de outra execução invalida a correspondência mesmo quando o `requestId` coincide.

Para comandos únicos, o node preserva `command.id` e omite o campo externo opcional se o ID ultrapassar 128 caracteres. A sondagem `rpc.discover` usa um UUID como ID JSON-RPC e aceita o documento OpenRPC dentro do limite padrão de 8 MiB. Isso permite correlacionar a resposta em Hubs anteriores pelo `requestId` mesmo sem eco.

Notificações explícitas mantêm `id: null`. Elas e os arrays recebem um UUID externo. Um Hub antigo que atribui outro ID e omite o eco pode causar timeout nesses dois casos. A resposta alheia é descartada. O contrato de `sql.executeBatch` com um único ID é independente dos arrays JSON-RPC.

O runtime só aceita `agents:command_response`, `agents:command_stream_chunk`, `agents:command_stream_complete` e `agents:stream_pull_response` que correspondem ao `requestId` e ao `streamId` ativos.

Em lotes mistos, versões anteriores do Hub incluem uma falha `agent_offline` de ID nulo por notificação quando o agente está desconectado. A validação de identidade desconsidera esses itens apenas nesse envelope de falha anterior ao envio. O tratamento pode ser removido quando todos os Hubs suportados omitirem esses itens.

Veja as [condições de fallback](#fallback) antes de decidir como tratar uma falha de conexão.

## Contrato mínimo do servidor

Para compatibilidade com `agents:command`, o servidor deve cumprir estes pontos:

| Evento                           | Requisito                                                                                                                                                |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agents:command`                 | Aceitar o body REST (`agentId`, `command`, …). Campos extras do cliente (`protocolVersion`, `requestId`, `clientRequestId`) podem ser ignorados.         |
| `agents:command_response`        | Ecoar `requestId` no sucesso (tipicamente o `command.id`); em stream, também enviar `streamId`. Falhas devem incluir `error.code` e `error.message`.     |
| `agents:stream_pull`             | Receber `requestId`, `streamId` e `windowSize`.                                                                                                          |
| `agents:stream_pull_response`    | Ecoar `requestId`, `streamId` e `windowSize` positivo no sucesso.                                                                                        |
| `agents:command_stream_chunk`    | Enviar `request_id` e `stream_id` do stream ativo.                                                                                                       |
| `agents:command_stream_complete` | Enviar `request_id`, `stream_id` e `terminal_status`.                                                                                                    |
| `connect_error` / `app:error`    | Usar códigos estáveis como `TOKEN_EXPIRED`, `INVALID_TOKEN`, `ACCOUNT_BLOCKED` e `AGENT_ACCESS_REVOKED` para permitir reconnect ou encerramento correto. |

O node ignora mensagens que não batem com a correlação ativa. Isso protege execuções concorrentes e respostas atrasadas, mas exige que batch e stream usem `requestId`/`streamId` corretamente.

## PayloadFrame

`connection:ready` e o tráfego que usa o codec partilhado passam por `PayloadFrame` (descompactação, limites e HMAC quando aplicável). O comando enviado também respeita preferências de compressão do frame (`default`, `none`, `always`). Detalhe do envelope, limites locais e erros típicos: [PayloadFrame](./payload-frame.md).

## Response Mode

`Response Mode` controla como a resposta chega ao n8n:

- `Aggregated JSON`: padrão. Linhas SQL viram **um item n8n por linha** quando possível; outros retornos viram JSON agregado.
- `Aggregated Single Item`: um único item n8n com `rowCount` e `rows[]` (útil quando o downstream não deve fazer fan-out por linha).
- `Chunk Items`: útil para streams SQL via Socket. Chunks são convertidos em itens sem esperar montar tudo em uma lista única.
- `Raw JSON-RPC`: preserva o envelope RPC normalizado para depuração e fluxos avançados.

Se `Chunk Items` for usado em uma combinação que não produz stream, a execução cai para saída agregada.

## Buffer e Pull

Para streams grandes, o runtime aplica limites locais:

| Limite                  | Valor padrão | Unidade         |
| ----------------------- | ------------ | --------------- |
| `maxBufferedChunkItems` | 512          | chunks          |
| `maxBufferedRows`       | 50 000       | linhas SQL      |
| `maxBufferedBytes`      | 8 MiB        | bytes estimados |
| Janela máxima de pull   | 1 000        | chunks por pull |

Quando qualquer limite é ultrapassado, a execução falha com `SOCKET_BUFFER_LIMIT`. As ações recomendadas são: reduzir `Max Rows` na query, paginar o resultado ou usar `Chunk Items`.

Esses limites evitam que um workflow consuma memória indefinidamente quando o agente retorna muito dado ou quando o consumidor demora para processar chunks.

### Janela de pull adaptiva

O tamanho da janela de pull não é fixo. O runtime lê as dicas de janela enviadas pelo servidor no `connection:ready` (`recommendedStreamPullWindowSize`, `maxStreamPullWindowSize`) e ajusta o tamanho automaticamente. A prioridade é:

1. Valor configurado manualmente no node (quando disponível)
2. Valor recomendado pelo servidor (do `connection:ready`)
3. Máximo permitido pelo servidor (teto)
4. Padrão local como fallback (**256** chunks quando não há dica do agent/hub)

O teto absoluto do cliente é 1 000 chunks por pull. Quando o servidor envia um `maxStreamPullWindowSize` menor, esse valor vence.

## Timeouts

A [política de prazos](../performance-and-reliability.md#timeouts-and-cancellation) distingue conexão, espera pelo Hub e inatividade do stream.

- A espera por `connection:ready` tem teto de 10 segundos.
- Para `sql.execute`, `sql.executeBatch` e `sql.bulkInsert`, o Hub usa o maior valor entre o prazo solicitado para a chamada e `options.timeout_ms` acrescido de 5 segundos, limitado a 360 segundos. O transporte soma mais 5 segundos. Com ambos os prazos solicitados em 15 segundos, a espera do Hub é de 20 segundos e a do transporte é de 25 segundos.
- Durante um stream, apenas respostas, blocos, conclusões e confirmações de pull da própria requisição renovam o prazo de inatividade. O transporte não impõe uma duração total ao stream.

## Fallback

O `typeVersion 1` usa relay. O `typeVersion 2` prefere `agents:command`. Se a sondagem `rpc.discover` expirar **antes do envio do comando real**, o cliente pode usar relay para um comando único. Depois do envio, a perda da resposta não provoca outro envio por relay.

No modo guiado, **Execute Batch** reúne vários comandos SQL em uma única chamada `sql.executeBatch`. Um array de requisições JSON-RPC no transporte direto exige respostas correlacionadas por `agents:command`. Se o servidor não oferecer esse recurso, configure REST antes de iniciar o lote.

## Metadados de Saída

Com `Include Plug Metadata = true`, a saída inclui `json.__plug` com metadados seguros, por exemplo:

```json
{
  "__plug": {
    "channel": "socket",
    "socketMode": "agentsCommand",
    "agentId": "agent-1",
    "requestId": "request-1"
  }
}
```

Os metadados não incluem SQL, tokens, senha, `clientToken` ou payloads binários.
