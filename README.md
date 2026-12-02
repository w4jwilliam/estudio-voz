# Estúdio de Voz 🎤

Estúdio de voz tipo BandLab, que roda no navegador do iPhone:

1. **Beat**: cola o link do YouTube ou importa um arquivo de áudio.
2. **Tom automático**: o app descobre o tom do beat e configura o autotune com ele.
3. **Gravação sem retorno**: você grava ouvindo só o beat, e a voz já sai com os efeitos da faixa.
4. **Efeitos por faixa**: autotune (velocidade e força), EQ, compressor, reverb e eco, com presets (Trap, Funk, Natural, Rap seco, Melódico).
5. **Regravar um pedaço**: posicione o cursor e grave de novo; só aquele trecho é substituído.
6. **Masterização e exportação**: exporta em WAV no volume de streaming ou alto, e abre o compartilhar do iPhone.
7. **Projeto salvo no aparelho**: o projeto continua lá quando você fecha e abre o app.

## Como funciona

| Parte | Arquivo | Como |
|---|---|---|
| Detecção de tom | `dsp.js` | cromagrama + perfis de Krumhansl, com peso no baixo |
| Autotune | `dsp.js` | detecção de pitch YIN (via FFT) + correção TD-PSOLA (preserva o timbre da voz) |
| Masterização | `dsp.js` | loudness LUFS (ITU BS.1770) + limitador com lookahead |
| Processamento pesado | `worker.js` | roda em segundo plano para o app não travar |
| Link do YouTube | `server/app.py` | Flask + yt-dlp (uso pessoal) |

Não usa nenhuma biblioteca de terceiros no app: todo o código é seu (pode fechar e vender).

## Colocar no ar (Render, grátis)

1. Em render.com, entre com o GitHub e clique em **New → Blueprint**.
2. Escolha este repositório; o Render lê o `render.yaml` sozinho.
3. Quando terminar, abra o endereço `https://estudio-voz-xxxx.onrender.com` no Safari.
4. No Safari, toque em **Compartilhar → Adicionar à Tela de Início**: ele vira um app.

> O plano grátis do Render "dorme" depois de 15 min parado; a primeira abertura pode levar ~1 min.

Se o YouTube bloquear o servidor (mensagem "O YouTube bloqueou o servidor"), dá para colocar
cookies do YouTube na variável `YT_COOKIES` no Render, ou simplesmente importar o arquivo.

## Dicas

- Grave **de fone**, para o beat não vazar no microfone.
- Se a voz ficar fora de tempo com o beat, ajuste **⚙️ Ajustes → Sincronia da voz**.
- Se o tom detectado estiver errado, escolha outro na lista. Tom menor e tom maior "relativos" (ex.: Lá menor e Dó maior) usam as mesmas notas, então o autotune fica igual.

## Testes

```
node test/dsp.test.mjs
```
