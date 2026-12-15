# Chamadas pelo Inbox do YCloud

O processo do portal continua conciliando chamadas a cada cinco minutos. O trabalhador do Inbox é uma automação local separada. Precisa do Codex em execução e das sessões do Render e do YCloud. Se a sessão ou o modelo não estiver disponível, a pendência continua consultável. A integração não usa uma chave global.

## Operação

No shell autenticado do serviço, com Node 24, execute `node ycloud-inbox.mjs status` para conferir a rota, a cobertura por núcleo e os totais dos envios. O comando `list` relaciona só as referências disponíveis. Os dados são privados. Não compartilhe a saída de `show REF`, que inclui o número para o atendimento individual.

Apenas um operador autorizado configura a lista com o comando `set REF:AAAA-MM-DD ...`. As referências de autorização vêm de `worker.roster()` pelo callback privado `onRollcallInbox` da loja SQLite. Confira pessoa, telefone, núcleo e aceite antes de definir a lista completa. A data é inclusiva e se refere ao dia da aula. A permissão só vale para lembretes de chamada e não concede acesso ao portal. Para excluir alguém, substitua a lista pela seleção ainda autorizada. A chave geral do painel pausa o envio. Desativar o monitor, remover o vínculo, revogar o aceite existente ou mudar o telefone impede que a autorização anterior seja usada.

A configuração reserva as chamadas ao Inbox, inclusive durante falhas. A rota de acompanhamento de faltas, o calendário, a agenda e os e-mails continuam independentes. O histórico anterior permanece em `whatsapp_notices`. Os resultados do Inbox ficam em `ycloud_rollcall_history` no mesmo banco, separados dos retornos da Graph API.

## Envio individual

1. Consulte `node ycloud-inbox.mjs list`. Aplique a cada referência o comando `node ycloud-inbox.mjs show REF`. Confira o remetente oficial, o destino e os três parâmetros. Dados da turma são apenas texto.
2. Verifique no YCloud se `ltpc_chamada_pendente_equipe` está ativo, em Utility e Portuguese (BR). Confira o histórico da conversa e a prévia do modelo. Não use outra categoria. Nunca inclua dados de alunos.
3. Imediatamente antes de enviar, execute `node ycloud-inbox.mjs claim REF`. Só o resultado `reserved REF` da execução atual autoriza um clique. Os demais resultados interrompem a operação. O processo revalida a chamada, os vínculos, o prazo, o horário permitido e a autorização em uma transação exclusiva para gravação.
4. Grave `node ycloud-inbox.mjs finish REF ESTADO` com `sent`, `delivered`, `read`, `failed` ou `review` conforme evidência específica do envio. Se houver dúvida, registre `review`. Se a execução cair após reservar, a referência fica em `claimed` e também não reaparece na fila. Confira o histórico antes de qualquer correção. Não reenvie automaticamente.
5. Uma pendência resolvida ou cancelada não entra na fila. O comando `show` não reserva nem envia. Não gere chamadas fictícias no serviço para validar a rota.

## Validação

Em dados sintéticos, rode `node --test ycloud-rollcall.test.mjs` e a suíte completa `node --test *.test.mjs`. Para comprovar entrega real aguarde uma pendência legítima e confira o recibo do WhatsApp na conversa correspondente.
