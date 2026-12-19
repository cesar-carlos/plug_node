# Troubleshooting de Socket

## Checklist Inicial

1. Confirme que a credencial `Plug Database Account API` faz login.
2. Para SQL, confira os padrões de agente e token da conta e os valores informados no nó. Para ações ou SQL Extensions, confira os dois campos da [origem selecionada](../communication-alignment.md#workflow-use-and-safety).
3. Confirme que o servidor aceita o namespace `/consumers`.
4. Para eventos customizados, confirme que o nome começa com `client:custom.`.
5. Para assinatura, confirme `Payload Signing Key` e `Payload Signing Key ID`.
6. Se o menu antigo ainda aparece no n8n, desinstale `n8n-nodes-plug-database-advanced`, reinicie o n8n e recarregue o cache de community nodes.

## Se a conexão cair depois do envio

Uma resposta perdida pode deixar o resultado desconhecido. Antes de repetir uma escrita ou iniciar outro processo, confira o estado remoto.

| Operação                              | Como verificar                                                                                                                                   |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Run                                   | Use **Find Execution** com o Action ID e a chave de idempotência originais.                                                                      |
| Send Input ou Close Input             | Consulte **Get Input Status** com Execution ID e Message ID.                                                                                     |
| Read I/O ou Read Complete Output      | Retome com o mesmo Execution ID e o [último checkpoint persistido](../guia-acoes-remotas-n8n.md#leitura-completa-output_drained-e-checkpoint).   |
| Cancel                                | Consulte **Get Execution** para confirmar o estado do processo.                                                                                  |
| Execute Operation ou Cancel Operation | Consulte **Get Operation** com a [referência SQL original](../guia-acoes-remotas-n8n.md#executar-consultar-e-cancelar-uma-operação-sql-durável). |
| Escrita em SQL                        | Confira os efeitos no banco antes de decidir se é seguro repetir. Trocar de canal não elimina o risco de duplicação.                             |

## Erros de Conexão

| Sintoma ou código             | Significado                                                | Ação                                                                       |
| ----------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| `SOCKET_CONNECT_ERROR`        | Falha ao abrir Socket.IO.                                  | Verifique URL base, rede, token e disponibilidade do servidor.             |
| timeout em `connection:ready` | O socket conectou, mas o servidor não confirmou prontidão. | Aumente o timeout ou verifique compatibilidade do namespace `/consumers`.  |
| `SOCKET_DISCONNECTED`         | A conexão caiu durante escuta ou comando.                  | No trigger, verifique a reconexão. Para comandos, confira o estado remoto. |
| `NAMESPACE_DEPRECATED`        | Namespace antigo ou não suportado.                         | Use `/consumers` via pacote atual.                                         |

## Erros de Autorização

| Código                            | Significado                             | Ação                                                                                                                                                                        |
| --------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ACCOUNT_BLOCKED`                 | Conta bloqueada no Plug.                | Corrija a conta antes de tentar novamente.                                                                                                                                  |
| `AGENT_ACCESS_REVOKED`            | Acesso do client ao agent foi removido. | Solicite nova aprovação ao dono do agent.                                                                                                                                   |
| token expirado/inválido no socket | Sessão antiga no `/consumers`.          | Veja as [regras de sessão](../error-and-authorization-contracts.md#session-refresh-and-retry-behavior). Ações e SQL Extensions não repetem o comando após renovar a sessão. |
| erro de login                     | Credenciais inválidas.                  | Atualize usuário/senha na credencial global.                                                                                                                                |

## Erros de Comando SQL

| Código ou sintoma                     | Significado                                                                               | Ação                                                                                     |
| ------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `VALIDATION_ERROR`                    | Payload do comando inválido.                                                              | Revise campos guiados ou JSON-RPC avançado.                                              |
| `RATE_LIMITED` ou `TOO_MANY_REQUESTS` | Limite de requisições.                                                                    | Respeite `retryAfterSeconds` quando presente.                                            |
| `SERVICE_UNAVAILABLE`                 | Hub ou agent indisponível.                                                                | Confirme a disponibilidade do Hub e verifique se o comando chegou ao agente.             |
| `SOCKET_BUFFER_LIMIT`                 | Resposta de stream excedeu os limites locais (max chunks, linhas ou bytes).               | Reduza `Max Rows`, paginate a query, ou use `Chunk Items`.                               |
| `SOCKET_STREAM_ABORTED`               | Servidor encerrou o stream antes de completar (`terminal_status = aborted`).              | Verifique `completePayload` e descarte resultados parciais que não possam ser retomados. |
| `SOCKET_STREAM_ERROR`                 | Stream terminou com `terminal_status = error`.                                            | Verifique `completePayload`; pode indicar erro do agent.                                 |
| `RELAY_CONVERSATION_START_FAILED`     | Não foi possível iniciar a conversa de relay (fallback do comando único via socket).      | Verifique `/consumers` e a disponibilidade do relay. Não há troca automática para REST.  |
| `STREAM_LOST`                         | Resposta de stream pull sem identificadores foi recebida (fail-fast adicionado em 3.0.0). | Confira a correlação do stream e se o servidor reiniciou.                                |

## Erros de Transporte HTTP

| Código                         | Significado                                                                             | Ação                                                                                                   |
| ------------------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `HTTP_RESPONSE_MISSING_STATUS` | Resposta do helper HTTP do n8n não trouxe `statusCode` numérico (introduzido em 3.0.0). | Confira a resposta do servidor e o estado da operação antes de repetir.                                |
| `COLLECT_PAGES_LIMIT_EXCEEDED` | Endpoint de lista REST retornou mais de 100 páginas durante coleta agregada (3.0.0).    | Use `page` / `pageSize` manualmente ou reduza o escopo da consulta.                                    |
| `PLUG_TIMEOUT`                 | Timeout local atingido aguardando resposta HTTP ou evento socket.                       | Verifique a latência e os [prazos de SQL](./sql-socket.md#timeouts). Confirme o resultado de escritas. |

## Erros de Eventos Customizados

| Código ou sintoma                           | Significado                                         | Ação                                                                  |
| ------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------- |
| `Event Name must start with client:custom.` | Nome inválido.                                      | Use padrão `client:custom.alguma.coisa`.                              |
| `PAYLOAD_TOO_LARGE` ou validação local      | Payload/anexos excedem limites.                     | Reduza JSON, divida anexos ou use REST multipart.                     |
| `SUBSCRIPTION_LIMIT_EXCEEDED`               | Muitas inscrições no mesmo socket.                  | Reduza eventos por trigger ou divida workflows.                       |
| `SOCKET_EVENT_LISTEN_TIMEOUT`               | Listener one-shot assinou, mas não recebeu evento.  | Publique depois do listener iniciar ou aumente `Listen Timeout (MS)`. |
| `SOCKET_EVENT_BACKPRESSURE_LIMIT`           | Fila do trigger cheia com `Overflow Policy = Fail`. | Aumente fila/inflight, reduza volume ou escolha uma política de drop. |

## Eventos Customizados — Problemas de Infraestrutura

| Sintoma                                                                  | Causa provável                                                     | Ação                                                                                                                         |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Evento publicado mas listener não recebe nada (sem erro)                 | Publisher e listener em réplicas diferentes do Plug Server         | Configure adaptador Socket.IO distribuído no servidor, garanta afinidade de rota ou use publicação por REST como alternativa |
| Evento processado mais de uma vez em workflows com múltiplos workers n8n | Deduplicação é local — cada worker tem sua própria memória         | Valide `eventId` contra store externo (banco/cache) antes de processar; ou concentre o trigger em um único worker            |
| `SOCKET_EVENT_LISTEN_TIMEOUT` mesmo com o publisher enviando o evento    | Race condition: publisher enviou antes do subscribe ser confirmado | Garanta que o `Wait for Socket Event` rode antes do publisher, ou substitua por `Socket Event Trigger` contínuo              |

<a id="socket-troubleshoot-hmac"></a>

## Assinatura HMAC

| Sintoma                                      | Significado                                              | Ação                                                                        |
| -------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------- |
| `Payload Signing Key is required`            | O node exige assinatura, mas a credencial não tem chave. | Configure a chave ou desligue a exigência.                                  |
| `PayloadFrame signature is required`         | O frame chegou sem assinatura.                           | Configure assinatura no servidor ou ajuste `Require Payload Signature For`. |
| `PayloadFrame signature verification failed` | Assinatura não confere.                                  | Verifique a chave compartilhada e se o payload foi alterado.                |
| `PayloadFrame signature key_id mismatch`     | `key_id` diferente do configurado.                       | Alinhe `Payload Signing Key ID`.                                            |

<a id="socket-diagnostico-saida"></a>

## Diagnóstico de Saída

Habilite `Include Plug Metadata` para receber `json.__plug`. Os campos mais úteis são:

- `channel`
- `socketMode`
- `operation`
- `socketId`
- `requestId`
- `payloadFrameRequestId`
- `deliveryStatus`
- `reconnectAttempt`
- `subscriptionCount`
- `backpressure`

Esses metadados ajudam a diagnosticar fluxo e entrega sem expor credenciais ou payloads sensíveis.
