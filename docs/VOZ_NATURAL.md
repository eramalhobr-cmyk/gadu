# Voz natural · evolução da fala do GaDu

A saída opcional usa ElevenLabs Flash v2.5 pelo Vercel AI Gateway. A preferência é separada da transcrição Microsoft com OpenAI de reserva. O piloto grava apenas consumo no orçamento. Desde a fluidez da conversa (01/12/2026), a resposta é sintetizada **frase a frase, enquanto chega** (cada chamada com até 400 caracteres, bem abaixo do limite de 2.400 da rota), em vez de esperar a resposta inteira. Se a síntese estiver indisponível ou o navegador recusar o áudio, aquele trecho e o resto da resposta seguem pela fala do aparelho. Confirmações continuam no aparelho.

## Custos e publicação

- Catálogo do Gateway em 25/11/2026: US$ 0,04 por mil caracteres. Exemplo: 30 respostas de 500 caracteres por mês custariam cerca de US$ 0,60 em fala. Chat e transcrição são cobrados separadamente.
- A rota só funciona com sessão, valida texto, checa termos bloqueados e dados sensíveis, e reserva no orçamento antes de chamar o Gateway. O áudio não fica armazenado. O texto a ser pronunciado é enviado ao provedor quando a opção está ligada.
- A migração `20261125090001_orcamento_fala.sql` inclui o tipo `speech` na reserva e na liquidação. Aplicar em produção só após testes e aprovação. Confirmar a credencial do Gateway e então ligar `SPEECH_ENABLED=1` para expor a opção **Voz natural** em Ajustes. A preferência começa desligada.
- Validar MP3 no Gateway, tempo até a primeira fala, interrupção, tela bloqueada e retorno a “sim ou não” no Android e no iPhone. O navegador pode restringir a reprodução automática.
- Rollback: `SPEECH_ENABLED=0` volta à síntese local sem apagar consumo já registrado.

## Fluidez da conversa (01/12/2026)

Queixa do Eduardo: "eu falo, ele escreve e demora muito para começar a me responder" e "no meio ele manda uma aprovação e você não sabe se ele parou de escutar". A voz natural foi mantida.

### Diagnóstico: esperas entre "parei de falar" e "ouço a 1ª palavra" (antes)

Estimativas a partir do código (sem medição no aparelho; servidor na Vercel e Supabase em `sa-east-1`, ~30 a 80 ms por consulta).

| # | Espera | Antes | Causa |
|---|---|---|---|
| 1 | Fim da fala detectado | ~1 s (aparelho) · **1,6 s** (nuvem) | `gravador.ts` esperava 1,6 s de silêncio; o reconhecimento do aparelho decide sozinho |
| 2 | Transcrição na nuvem | 0,4 a 0,8 s | upload do WAV + modelo (rodada 1: 0,36 a 0,74 s) |
| 3 | Tela de escuta | **3,0 s** | contagem `WAIT_S = 3` antes de enviar, mesmo no modo conversa |
| 4 | Servidor antes do modelo | 0,4 a 0,9 s | em série: login, acesso, gasto por provedor, limites do agente (até 3 consultas), reserva, cota, conversa, contexto (8 consultas em paralelo + embeddings); Google lido **depois** de Core/Finanças/Metas/Compras/Filhos (+0,3 a 1 s quando o assunto pede agenda ou e-mail) |
| 5 | 1º token do modelo | 0,5 a 1,5 s | provedor |
| 6 | Voz natural: resposta inteira | **2 a 5 s** | `announceNatural(answer)` só começava no fim do stream: geração completa (500 caracteres ≈ 2 s) + pós-processamento do servidor antes de fechar o stream (gravar mensagens, orçamento, memórias, lembretes, `resolveAcoes`: 0,2 a 1 s) |
| 7 | Síntese da resposta inteira | 0,8 a 2 s | uma chamada com até 2.400 caracteres + download do MP3 |

Total típico com a voz natural e a tela de escuta: **~8 a 13 s** até a 1ª palavra (com voz do aparelho, ~5 a 7 s, porque ela já falava por frase).

### O que mudou

1. **Voz natural por frase** (`src/lib/voz/fila-fala.ts`, `Speaker` em `src/lib/speech.ts`): os mesmos trechos que a voz do aparelho já usava vão para `/api/voz/falar` assim que a 1ª frase completa chega (mínimo de 24 caracteres, para não deixar um "Claro." solto seguido de silêncio). Até 2 sínteses correm à frente enquanto a anterior toca; a reprodução é em ordem. Interromper aborta tudo. Falha numa síntese ou recusa do navegador: aquele trecho e o resto vão pela voz do aparelho, sem voltar a misturar as vozes na mesma resposta. O botão "Ouvir" dos painéis também usa a fila (e agora textos acima de 2.400 caracteres também saem na voz natural). No iPhone, o tocador é liberado no toque (WAV vazio).
2. **Tela de escuta com etapas** (`src/lib/voz/fluxo-voz.ts`, `ListenSheet`): Ouvindo → Entendendo (nuvem) → Entendi → Pensando → Falando → Sua vez / Ouvindo de novo. Indicador **Microfone aberto/fechado** sempre à vista. Envio **na hora** no modo conversa ou com envio automático; senão, janela de **1,2 s** (antes 3 s) com barra, Cancelar e Corrigir. A tela **continua aberta** depois do envio, com o que a pessoa disse e a resposta; abrir uma tela ou o guia pela voz fecha a escuta.
3. **Interromper tocando** (barge-in por toque): o microfone da tela de escuta, enquanto o GaDu pensa ou fala, para a resposta e já abre o microfone.
4. **Confirmação clara** (`ConfirmSheet`, `textoConfirmacao`): "Ouça a pergunta · quando eu terminar, abro o microfone" (microfone fechado) → "Pode falar: sim ou não" (microfone aberto, ponto pulsando) → "Gravando…". Sem reconhecimento de voz: "Toque para responder". A confirmação de ações (AGENTS 8.1) não mudou.
5. **Bipe ao abrir e fechar o microfone** (`src/lib/voz/sinal-mic.ts`): tom curto (90 ms) e baixo (volume 0,05), sobe ao abrir e desce ao fechar; vibração leve só ao abrir e nunca com "reduzir movimento". Ajustes → "Som ao abrir e fechar o microfone" (ligado por padrão).
6. **Silêncio da transcrição na nuvem**: 1,6 s → **1,2 s**.
7. **Servidor** (`/api/chat`, mudança mínima): gasto por provedor e limites do agente em paralelo (mesma ordem de checagens e fail closed); leitura do Google começa junto com as outras leituras quando o Core não vai rodar. Reserva, cota, preços e orçamento não mudaram.
8. Modo conversa: pausa antes de reabrir o microfone depois da fala 400 → 300 ms.

### Antes e depois (estimado)

| Trecho | Antes | Depois |
|---|---|---|
| Fim da fala (nuvem) | 1,6 s | 1,2 s |
| Tela de escuta | 3,0 s | 0 s (conversa) · 1,2 s (padrão) |
| Servidor antes do modelo | 0,4 a 0,9 s (+0,3 a 1 s com Google) | 0,35 a 0,8 s (Google em paralelo) |
| Voz natural até a 1ª palavra, contando do 1º token | 3 a 7 s (resposta inteira + pós-processamento + síntese inteira) | **0,5 a 1 s** (1ª frase + síntese curta) |
| **Total até a 1ª palavra (voz natural, modo conversa)** | **~8 a 13 s** | **~2,5 a 4 s** |

O teste `src/lib/voz/fluidez.test.ts` ("medição") simula o texto chegando em streaming e a síntese com atraso e confirma que o 1º áudio toca antes de o texto terminar de chegar.

### Decisões

- Interromper **falando** (barge-in por voz) não foi feito: com o microfone aberto durante a fala, o Chrome do Android e o Safari captam a própria voz do GaDu (eco) e reconheceriam a resposta como pedido. Fica o toque.
- A confirmação sim/não continua no microfone do aparelho e na voz do aparelho (curta, grátis e sem espera).
- Cada trecho da voz natural passa pela mesma rota (sessão, privacidade, termos bloqueados, reserva e liquidação). O custo por caractere é o mesmo; há mais reservas pequenas no orçamento. Interromper pode deixar até 2 trechos já sintetizados (cobrados) sem tocar.
- "Respostas faladas curtas" continua desligando a voz natural, como antes.

### Validar no celular

Android e iPhone, com a voz natural ligada: tempo até a 1ª palavra, emendas entre frases (sem silêncio longo), interromper tocando no microfone, tela bloqueada, modo conversa voltando a ouvir, confirmação mostrando "Microfone fechado" enquanto lê e "Microfone aberto" ao esperar o sim, e o bipe baixo.
