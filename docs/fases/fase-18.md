# Fase 18 — Tela e mouse fluidos (Controladora PC)

Status: pedida pelo usuário em 30/11/2026: "Faça a análise e o desenvolvimento. Quando finalizar, faça o commit e publique a versão". A análise segue direto para o código, com a decisão registrada aqui.

## 1. Objetivo

Na Tela do PC:
1. poder **ligar e desligar a transmissão da imagem**, para não carregar o PC quando só o mouse é usado;
2. deixar o **mouse rápido e sem travadas**;
3. chegar o mais perto possível de **60 Hz** na imagem.

## 2. Levantamento (30/11/2026)

- **Captura** (`Pc/ScreenCapture.cs`): passa por três etapas. Primeiro `StretchBlt` com `HALFTONE`, direto da tela para um DIB do tamanho final. Depois o cursor é desenhado por cima. Por fim, o JPEG é feito pelo `BitmapEncoder` do WinRT. O log das últimas sessões mostra **40 a 45 ms por quadro**, nas qualidades normal e eco. Só a captura já limita a imagem a cerca de 22 quadros por segundo.
- **Envio** (`RemoteServer`, laço da tela): só um quadro de cada vez (crédito 1). O próximo só é capturado depois que o celular confirma o anterior com `{ok:1}`. A taxa real fica em 1 / (captura + rede + decodificação no celular), algo entre 8 e 15 quadros por segundo no Wi-Fi.
- **Ponteiro**: vem desenhado dentro da imagem. A posição chega no `{"p":[x,y]}` só junto de cada quadro (Fase 15c). Com isso, o mouse que você vê no celular anda na velocidade da imagem, e é por isso que ele parece lento e travando.
- **Mouse**: o comando já vai direto na thread de rede, sem a fila da tela (D13 da Fase 9b), como movimento relativo do `SendInput`. Por isso a aceleração do Windows ("aprimorar a precisão do ponteiro") também entra. O celular soma o movimento e manda uma vez por quadro de animação (`requestAnimationFrame`), com sensibilidade fixa (Baixa, Média ou Alta).
- **Rede**: a imagem (JPEG de 50 a 120 KB) e o mouse (mensagens pequenas) usam o mesmo Wi-Fi. Com a imagem ligada, as mensagens do mouse esperam atrás dos quadros, o que confirma a suspeita do usuário.
- Hoje a Tela do PC transmite sozinha ao abrir (desvio da 15c), e não há como desligar.

## 3. Decisões

| # | Decisão |
|---|---|
| D1 | **Ligar/desligar a imagem:** um botão "Imagem" na barra da Tela do PC (ícone de olho; ligado em destaque). Desligado, o `/tela/ws` fecha (o PC para de capturar: zero CPU da captura) e o touchpad ocupa a tela toda. A escolha fica guardada (`tela.imagem`, padrão ligada). |
| D2 | **Ponteiro desenhado no celular:** o PC para de desenhar o cursor na imagem quando o celular pede (`cur:0`). Com `pv:1` ("ponteiro ao vivo"), o PC manda `{"p":[x,y]}` sempre que a posição muda, no máximo a cada 16 ms (60 por segundo), por um laço leve com `GetCursorPos`, só enquanto o canal está aberto. Parado, não manda nada. O celular desenha o ponteiro por cima da imagem (um elemento SVG movido por `transform`), no tamanho escolhido (1× a 3×, a P3 da Fase 15 passa a valer aqui, sem custo no PC). Sem `cur` e `pv`, o canal faz como hoje. |
| D3 | **Previsão no celular:** ao mexer o dedo, o ponteiro desenhado anda na hora, pela conta do movimento enviado convertido para a fração da tela. Quando chega a posição real do PC, ele se corrige suavemente. |
| D4 | **Imagem mais rápida:** (a) pipeline, com a captura do próximo quadro começando enquanto o anterior viaja (crédito 2: no máximo 2 quadros sem confirmação); (b) qualidade nova **"Fluida"**: largura de até 960, JPEG 0,55, intervalo de 16 ms e `StretchBlt` com `COLORONCOLOR`, mais rápido que `HALFTONE`; (c) tempo de cada etapa (copiar, desenhar, codificar) somado e escrito no log ao fechar o canal, para medir. A meta realista com JPEG é de **30 a 45 quadros por segundo** na Fluida. Ela vira a qualidade padrão da Tela do PC no celular. |
| D5 | **60 Hz de verdade (vira a parte 18b, a pedido do usuário: a placa de vídeo dá conta):** pede vídeo H.264 com codificação pela placa de vídeo (Media Foundation) e decodificação no Safari (WebCodecs). Fica como próxima etapa, se a medição da D4 não for suficiente. Com a D2 e a D3, o ponteiro já anda a 60 Hz mesmo com a imagem mais lenta. |
| D6 | ~~Aceleração própria no touchpad~~: **retirada a pedido do usuário (30/11)**. A sensibilidade continua como está. |
| D7 | **O mouse na frente da imagem:** o celular desenha um quadro novo só em `requestAnimationFrame`, descartando quadros que chegaram atrasados (fica só o mais novo). A decodificação (`createImageBitmap`) não segura o envio do mouse. |
| D8 | Leveza no PC: o laço do ponteiro só existe com o canal aberto e `pv:1`. Com a imagem desligada (D1) não há captura nem laço. |
| D10 | **Pausa sem uso (pedido do usuário em 30/11):** depois de 2 min sem nenhum toque na Tela do PC, a imagem pausa: o canal fecha, como no botão Imagem, mas a preferência não muda. Um aviso diz "Imagem pausada — toque para voltar", e qualquer toque retoma. Continua valendo o que já existia: ao sair da tela ou com a página escondida, a transmissão para. |
| D9 | Versão **2.1.0**, com Novidades curtas. O usuário já autorizou o commit e a publicação ao fim desta fase. |

## 4. Arquivos

- **PC:**
  - `Pc/ScreenRules.cs`: qualidade Fluida;
  - `Pc/ScreenStreamRules.cs`: `cur:0`, `pv` e a regra "mandar só se mudou e com 16 ms desde o último envio", pura e com teste;
  - `Pc/ScreenCapture.cs`: sem cursor quando pedido, `COLORONCOLOR` na Fluida e tempo por etapa;
  - `Remote/RemoteServer.cs`: crédito 2, laço do ponteiro e log do tempo por etapa.
- **Celular:**
  - `app/js/telas/tela-pc.js`: D1, D2, D3, D7 e a Fluida como padrão;
  - `app/css/telas/tela-pc.css`;
  - `app/js/componentes/touchpad.js` e o `LEIAME.md` (D6);
  - `app/js/icones.js`: ícone de olho e de ponteiro, se faltarem.
- **Testes:** `ScreenStreamRulesTests` e `ScreenRulesTests`, mais o `WebFront15cTests` (mensagens e preferência `tela.imagem`).
- **Roteiro:** `tools/testes/roteiro-f18.ps1`.
- **Entrega:** `MixerDeAudio.csproj` com a versão 2.1.0 e `Novidades.json`.

## 5. Testes

### 5.1 Unitários

A bateria inteira (1216 hoje) passa. Os testes novos cobrem:
- a leitura de `cur:0` e `pv`;
- a regra do ponteiro: parado não manda; mudou manda, mas no máximo a cada 16 ms;
- a qualidade Fluida;
- o crédito 2: no máximo 2 quadros sem confirmação.

### 5.2 Roteiro sem janela (`roteiro-f18.ps1`, rodado pelo Opus)

| Caso | Por que precisa do app | Esperado |
|---|---|---|
| 18.1 | Medição real | Fluida por 5 s: quadros por segundo e tempo por etapa no log. A meta é ≥ 30 qps. O número fica registrado aqui. |
| 18.2 | Ponteiro ao vivo | Com `pv:1` e o ponteiro parado, só a primeira posição chega, e os quadros vêm sem o cursor. |
| 18.3 | Imagem desligada | Ao fechar o canal, o log tem "tela encerrada" e nenhuma captura depois disso. |
| 18.x | Sem regressão | `roteiro-f15c` (sem `pv`, igual a antes) e `roteiro-f17` |

### 5.3 Usuário (2.1.0)

- U1: na Tela do PC, desligar e ligar a imagem; com ela desligada, o mouse responde liso.
- U2: com a imagem ligada, o ponteiro do celular acompanha o dedo na hora.
- U3: a imagem na Fluida parece mais fluida que antes.

## 6. Resultados

- **Pedido do usuário em 30/11 (1):** a D6 (aceleração própria no touchpad e a opção "Aceleração") saiu da fase. `touchpad.js` e o `LEIAME.md` dos componentes ficam como estavam; a sensibilidade não mudou.
- **Pedido do usuário em 30/11 (2), D10:** a imagem pausa sozinha após 2 min sem toque (`OCIOSO_MS` em `tela-pc.js`). Pausar fecha o `/tela/ws` (como o botão Imagem), sem gravar `tela.imagem`. Aviso sobre a imagem: "Imagem pausada — toque para voltar"; qualquer toque na tela retoma. Sair da tela ou página escondida continuam parando a transmissão.
- **Pedido do usuário em 30/11 (3):** a D5 (H.264 a 60 Hz) vira a parte 18b, a ser analisada depois. Nada dela foi feito; a decodificação do quadro ficou separada em `decodificarQuadro()` (devolve `{w, h, pintar, descartar}`) para outro formato entrar só ali.
- **Arquivos:** `Pc/ScreenRules.cs` (Fluida, campo `Fast`), `Pc/ScreenStreamRules.cs` (`cur:0`, `pv`, `ShouldSendPointer`, `InsideScreen`, `MaxInFlight`, `CanSend`, texto `{"p":null}`), `Pc/ScreenCapture.cs` (sem cursor com cur 0, `COLORONCOLOR` na Fluida, ms por etapa), `Interop/NativeMethods.cs`, `Remote/RemoteServer.cs` (crédito por contagem, laço do ponteiro, trava de envio, log), `tela-pc.js`/`tela-pc.css`/`icones.js` (`eye`, `pointer`), `MixerDeAudio.csproj` (2.1.0), `Novidades.json` (2 itens, JSON conferido por parse), `tools/testes/roteiro-f18.ps1` e `celular.cs` (oitavo campo `pv` e `{"p":null}`).
- **Build:** Release x64, 0 avisos, 0 erros.
- **Testes:** `dotnet test`: 1247 aprovados (1216 + 31 novos), 0 falhas. `node --check` em `tela-pc.js` e `icones.js`: ok. `roteiro-f18.ps1` sem caractere de controle nos bytes (só ASCII).
- **Desvios:**
  - o crédito 2 só vale com `pv:1` ou qualidade Fluida; sem eles fica 1 quadro em trânsito, como antes (mantém o 15c.2 igual);
  - o `cur` 0 passou a valer (antes virava 1): o teste `Config_Cur_...` mudou de "0 vira 1.0" para "0 fica 0.0";
  - o front manda sempre `cur:0, pv:1` (sem `p:1`): o zoom segue a posição ao vivo; o tamanho do ponteiro muda só o desenho; o teste de `WebFront15cTests` foi atualizado;
  - com a imagem desligada, ficam escondidos Toque direto/Touchpad, zoom, qualidade e tamanho do ponteiro (só o touchpad e o teclado);
  - a ordem das qualidades virou Fluida, Normal, Alta, Econômica, e Fluida é o padrão (quem já tinha qualidade salva mantém a dela);
  - o laço do ponteiro espera até 2 ms a mais com `SpinWait` quando falta pouco para os 16 ms (o relógio do Windows tem passo de ~15,6 ms);
  - o linha do log é "tela encerrada (N quadros, M iguais, X ms por quadro, q) etapas: copiar a ms, cursor b ms, jpeg c ms; d quadros por segundo" (o trecho antigo vem primeiro, o `roteiro-f10` continua lendo);
  - o 18.x do roteiro é só um aviso para rodar `roteiro-f15c` e `roteiro-f17` à parte.
- **Sem conferir (Opus/usuário):** nenhum roteiro nem o app foi executado; metas de qps e tempo por etapa (18.1) ainda sem número; que o quadro com `cur:0` realmente vem sem o cursor (só olho); o ponteiro desenhado, a previsão, o botão Imagem e a pausa de 2 min no celular de verdade; o laço do ponteiro a 60 Hz medido; Controle intacto (não foi alterado).

### Conferência (Opus, 30/11/2026)

- `roteiro-f18`: 18.1, 18.2 e 18.3 OK. A primeira execução abortou porque a linha "modo de teste ligado" ainda não tinha chegado ao log; na segunda, tudo passou. `roteiro-f15c` (sem `pv`, igual a antes) e `roteiro-f17` OK.
- **Medição da Fluida (18.1):** copiar 26,8 ms, cursor 0 ms, JPEG 2,3 ms; 14 a 15 qps no celular de teste. No navegador embutido, com o PC de teste de verdade: copiar 26,2 ms, JPEG 1,9 ms e 10,6 qps. **O gargalo é a cópia por GDI (`StretchBlt` da tela inteira, monitor largo); o JPEG é barato.**
- Navegador embutido: a Tela do PC abre com a imagem e o ponteiro desenhado por cima. O botão Imagem desliga (o log tem "tela encerrada", a preferência fica `false`) e liga de novo.
- Testes 1247/1247; build sem avisos. Entrega: 2.1.0.

### Próximo passo (18b)

Com a medição, os 60 qps ficam ao alcance **sem HTTPS**: capturar pela placa de vídeo com o Windows.Graphics.Capture (cópia de 1 a 3 ms, só quando a tela muda e sem o cursor), reduzir para 960 px e manter o JPEG, que leva cerca de 2 ms. O vídeo H.264 fica para quando houver HTTPS (16c).

## 7. Pendências

- 18b: H.264 a 60 Hz pela placa de vídeo (análise depois da 18a).
