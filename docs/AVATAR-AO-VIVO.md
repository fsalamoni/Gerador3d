# Avatar ao vivo: finalidade, metas e plano

> Documento que define a prioridade do projeto. `ROADMAP-IA.md` continua valendo
> para geração 3D e rigging, mas uma tarefa de lá só passa na frente se melhorar o
> resultado ao vivo. Estado verificado em 2026-12-22.

## Finalidade

Substituir a imagem do Flavio pela do personagem 3D que ele criar, **em tempo real,
em transmissão de vídeo**, com movimentação facial completa, expressões e tudo mais
que puder ser implementado.

O produto é o personagem se mexendo na transmissão. Gerar, riggar e exportar são
meios para chegar lá.

## O caminho ao vivo

```
webcam → MediaPipe → FaceStabilizer → AvatarCanvas → /obs → OBS → live ou câmera virtual
         face-tracking  face-smoothing  avatar-mapping  ObsView
```

O OBS atende os dois usos: transmite direto (YouTube, Twitch) e, com a Câmera
Virtual dele, entrega o personagem como webcam para Zoom, Meet e Teams.

## Metas

Os números são uma proposta inicial, ainda não medidos no PC do Flavio. Ajustar
depois da primeira medição real.

| # | Meta | Como saber que chegou |
|---|---|---|
| M1 | O personagem que aparece no OBS é igual ao montado no Studio | Mesmos morphs, boca, olhos, cabelo e materiais em `/obs` com perfil de navegador limpo |
| M2 | Configurar uma vez só | Fechar e abrir o app mantém o rig, a calibração e o endereço usado no OBS |
| M3 | Resposta imediata | Até 100 ms entre o gesto e o avatar; 30 capturas/s; 60 quadros/s de render |
| M4 | Rosto completo | Todo sinal que o MediaPipe emite move algo visível, inclusive o olhar |
| M5 | Estável por horas | 2 h ao vivo sem travar, sem crescer memória e sem parar com a janela coberta |
| M6 | A imagem real nunca vaza | Se a câmera ou o rastreio falhar, aparece o personagem em repouso, nunca o vídeo real |
| M7 | Presença além do rosto | Ombros, tronco e mãos acompanham |

## O que funciona hoje

Testado em Chromium com câmera simulada (foto de um rosto sorrindo) e uma cabeça
GLB de teste:

- Da câmera ao avatar, o caminho funciona: o sorriso da foto chegou ao modelo em `/obs`
  (`mouthSmileLeft/Right` = 0,9).
- O rig de um clique (`face-rig.ts`, v0.6.0) corta lábios e pálpebras na malha do personagem,
  transfere as 52 expressões ARKit do ICT-FaceKit e fabrica gengivas, dentes, língua, cavidade
  e globos oculares. Detalhes, medidas e limites em "Rosto real", abaixo.
- `npm run build` e os 7 scripts de teste Python passam.

Não testado: OBS real, Windows, GPU, webcam real, latência e desempenho.

## Defeitos do caminho ao vivo

**Resolvidos na Etapa 1 (v0.5.5)**, cada um reproduzido antes e testado depois, salvo indicação:

| # | Era assim |
|---|---|
| D1 | Fechar o painel "Mapear rosto" apagava boca, dentes, língua e olhos |
| D2 | Em `/obs`, um GLB aparecia sem nenhuma expressão |
| D3 | O `.vrm` exportado saía sem geometria (36 KB em vez de 6 MB) |
| D4 | O `.vrm` exportado abria de costas |
| D5 | O app abria em outra porta a cada vez, mudando o endereço do OBS (o motor foi testado; a troca de porta no Electron, só por leitura) |
| D9 | VRM 1.0 abria de costas (só por leitura: falta testar com um VRM 1.0 real) |
| D11 | Intensidade, espécie, cabelo e cores não eram salvos |
| D12 | Mudar a intensidade não alterava o rosto na tela: o three.js reaproveitava os morphs antigos |
| D13 | Em VRM 0.x a cabeça inclinava para o lado contrário |

**Resolvido no rosto real (v0.6.0):** D15, o ponto claro no centro da pupila. Pupila, íris e
branco passaram a ser faixas da mesma esfera, então nada atravessa nada ao girar o olho.

**Abertos:**

| # | Defeito | Onde |
|---|---|---|
| D6 | A captura pode parar com a janela coberta ou minimizada | O laço usa `requestAnimationFrame`; o Chromium para de renderizar janelas cobertas no Windows |
| D7 | `/obs` abre a própria webcam dentro do OBS, que pode negar o acesso | `ObsView.tsx`. Confirmado no OBS 32.0.4 (`NotAllowedError`). Desde a 0.7.72 o Estúdio transmite pela mesa (`useStudioStream.ts`): a câmera fica no Estúdio e o OBS abre `/mesa/tela`. Desde a 0.7.74 a janela de "Estou numa chamada" usa o mesmo caminho. O `/obs` segue só para janela de navegador. Há relato de que exige iniciar o OBS com `--enable-media-stream` |
| D8 | Sem internet não há rastreio, embora o app seja "100% local" | WASM e modelo vêm de CDN; a URL fixa 0.10.20 e o pacote instalado é 0.10.35 |
| D10 | Rosto perdido congela o avatar na última expressão | `toFaceFrame` devolve quadro vazio e ninguém volta ao repouso |
| D14 | A cabeça gira em torno do ponto errado: o GLB gira inteiro pela origem e o `.vrm` exportado por um osso a 92% da altura, então o mesmo gesto desloca cada um de um jeito | `AvatarCanvas.tsx`, `BONES` em `avatar-export.ts` |
| D16 | Em VRM de terceiros a cabeça se move como espelho, mas piscar e olhar não | `applyFaceToVrm` |
| D17 | A calibração do rosto neutro vale só na janela em que foi feita, não no OBS | `useFaceTracking.ts` |

**Olhos que fechavam ao levantar a cabeça** (relato do dono com a câmera, 2026-12-25; corrigido na
0.7.21). Com a cabeça erguida e os olhos na tela, o olhar vai para baixo. A forma `eyeLookDown` do
rig já fecha 54% da abertura do olho (medido na cabeça de referência, `tests/olhar.ts`), e a
piscada lida pela câmera entrava inteira por cima: com piscada 0,45 e olhar 0,8 o olho fechava 86%.
Agora `applyFaceToGlbMorphs` dá à piscada só o que o olhar não fechou (`blinkBesidesGaze`), e o
mesmo caso fecha 45%; a piscada de verdade continua fechando. Medido aqui: o MediaPipe quase não
muda a piscada com a inclinação da cabeça em si (foto de olhos abertos encurtada na vertical até
40°: de 0,04 para 0,07). **Não medido:** os valores com uma pessoa de verdade na câmera; a
confirmação é o teste do dono.

**Olho que não fechava todo e enquadramento** (relato do dono com a câmera, 2026-12-25; 0.7.22).
Medido com o MediaPipe sobre renders do rosto modelo (não é uma pessoa): `eyeBlink` lê 0,15 com o
olho aberto e só 0,64 a 0,73 com ele fechado (0,54 com a cabeça 25° erguida), e `eyeLookDown` sobe
junto com a piscada (0,86 de olho fechado). Por isso a correção da 0.7.21, sozinha, deixava a
piscada em 69%. Agora `lidShut` (`avatar-mapping.ts`) leva 0,10–0,66 a 0–1 antes de descontar o
olhar, em GLB, VRM e na cabeça de demonstração. Nos mesmos renders: olho fechado fecha 100%
(calibrado ou não, de frente e 15° para baixo); cabeça 25° erguida olhando a câmera fecha 51%
(a pálpebra cobre 43% de verdade); sorriso largo 8%. **Limite conhecido:** com a cabeça 25° erguida
o olho fechado lê 0,54 e o personagem fecha cerca de 75%: ali a leitura de aberto-olhando-para-baixo
(0,44) e a de fechado quase se encostam. **Não medido:** uma pessoa de verdade.
Enquadramento: o Studio e o `/obs` passam a usar o mesmo quadro da mesa (cabeça inteira com folga,
`headFit`), e o Studio ganhou "Enquadramento" (aproximar, esquerda/direita, baixo/cima). O valor
vai na receita (`view`), então chega ao OBS; conferido por imagem no rosto modelo e no lobo.

**Fala e risada chegavam fracas (corrigido na 0.7.27; relato do dono com a câmera).** O filtro
One-Euro das expressões usava `beta` 0,25 num sinal que vai de 0 a 1: o corte mal abria com o
movimento, e o passo do desenho era 0,5 fixo por quadro (dependia da taxa de quadros). Medido em
`tests/resposta.ts` (leitura a 30 quadros, desenho a 60, tremor de ±0,012), antes e depois: fala a
3 por segundo chegava com 43% da amplitude e passa a 88%; a 5 por segundo, 24% e 68%; atraso a 5
por segundo, 48 ms e 34 ms; abrir de repente até 90%, 200 ms e 83 ms; tremor com o rosto parado,
desvio 0,002 nos dois. Agora `BS_MIN_CUTOFF` 1,5 e `BS_BETA` 6 (`face-smoothing.ts`) e
`renderLerp(delta)` pelo tempo (`avatar-mapping.ts`). **Não medido:** a câmera e o MediaPipe, que
somam o atraso deles, nem uma pessoa de verdade.

**Olho que não fechava 100% e boca que abria pouco (0.7.27).** Medido nos personagens do dono: com
`eyeBlink` em 1 o olho fecha inteiro, mas em 0,9 sobram 7 a 8% (a faixa de olho à mostra) e ao vivo
o valor parava ali. `shutTight` leva 0,8–0,9 a 0,8–1 e `eyeWide` some enquanto pisca. A boca
aceita `jawOpen` até 1,3 (acima disso o queixo entra na gola), e o padrão passa a 1,25 porque a
câmera lê baixo a boca bem aberta.

**Ajustes ao vivo na receita (`live`, 0.7.27):** fechar dos olhos, abertura da boca, força das
expressões (não mexe em olhar nem pálpebra), brilho dos olhos com cor (`applyEyeShine`, só nos
globos fabricados) e fundo (pronto em CSS ou imagem enviada, reduzida a 1280 px). Tudo fora do
laço de desenho. Valem no Studio e no `/obs`; na versão web a imagem enviada não cabe no link e
só os fundos prontos chegam ao OBS. O brilho não foi conferido por imagem num globo fabricado
nesta sessão (o rosto modelo usa olhos próprios).

**Lacunas de expressão:** o rig cobre os 52 nomes ARKit, incluindo os 8 `eyeLook*` (os olhos
criados acompanham o olhar). O MediaPipe emite 51 sinais úteis: o morph `tongueOut` existe,
mas pôr a língua para fora exige outra detecção. Em VRM
de terceiros só cerca de 13 expressões são dirigidas, a não ser que os morphs da malha
tenham os nomes ARKit exatos.

**Câmera errada (corrigido na 0.7.47):** `startWebcam` pedia só `facingMode: 'user'`, e num PC com
câmeras virtuais (OBS, OBSBOT, Animaze) o sistema entregou a tela de espera de uma delas; o Estúdio
dizia "Rastreando seu rosto" sem rosto algum. Agora há seletor de câmera (guardado em `localStorage`,
por navegador), sem escolha feita uma câmera de nome "virtual" cede a vez a uma física (vale também
no `/obs` e na mesa), e o Estúdio avisa quando passa 1,5 s sem rosto (`faceSeen`, mudança de estado
só na transição, nada por quadro). Limites: o seletor só existe no Estúdio; a troca automática foi
conferida só por leitura, não num PC com as duas câmeras.

**Calibração sem rosto (corrigido na 0.7.48):** `FaceStabilizer` contava quadros sem pose durante a
calibração: diante de uma câmera vazia terminava em 30 quadros com o repouso zerado. Agora só quadro
com rosto conta (`tests/olhar.ts`), o botão fica desligado sem rosto e o Estúdio tem "Desfazer
calibração". A mesa ainda não tem o botão de desfazer.

**Risada lida errado (corrigido na 0.7.49, primeira medida com pessoa real):** quatro fotos do dono na
câmera, lidas pelo MediaPipe em recortes ampliados. Rindo de olhos abertos: `eyeBlink` 0,52 a 0,58,
`eyeLookDown` 0,53 a 0,64, sorriso 0,8 a 0,9. Gargalhada de olhos fechados e boca aberta: `eyeBlink` 0,79,
`eyeLookDown` 0,84, `jawOpen` só 0,20, lábios afastados 0,081 da altura do rosto (no rosto modelo, mandíbula
inteira = 0,164). Boca em "o": `jawOpen` 0,70, lábios 0,093. Daí `blinkWhileSmiling`, `jawWhileSmiling`
(`face-smoothing.ts`) e o desconto do olhar que some com o olho fechado (`avatar-mapping.ts`); a distância dos
lábios vem dos pontos 13/14 e 10/152 em `toFaceFrame`, quatro leituras por quadro, sem alocar. Limites: uma
pessoa, fotos de 125 px; os números 0,45 e 0,015 pedem conferência com mais gente e com vídeo.

**Dentes no riso, boca em V e moldura do olho (corrigido na 0.7.50):** com as leituras das fotos do dono
(sorriso + `mouthPress` 0,35 a 0,54 + `mouthRollUpper` até 0,66) os dentes atravessavam a pele: 117 pontos no
riso apertado e 26 na gargalhada, na cabeça de teste. A arcada agora recua com o lábio em cada expressão da
boca; `tests/rosto.ts` soma as expressões como o ao vivo faz (4 dos 5 testes novos falham no código antigo).
Comparado antes e depois em 20 personagens da biblioteca nas quatro expressões: nenhum piorou. O olho desigual
no riso era da leitura (`eyeSquint` 0,78 e 0,65; `eyeLookDown` 0,53 e 0,71) e saiu com `eyesTogether`, uma
conta escalar por canal, sem alocar. **Em aberto:** rasgos na testa quando os pontos dos olhos estão na altura
da sobrancelha (o painel monta com o que recebe; falta saber se o detector falha no PC do dono); o palpite de
`estimateFaceLandmarks` nesse personagem põe o olho 0,09 e a boca 0,10 acima do lugar.

**Doze personagens do dono, da imagem ao busto (2026-12-26, 0.7.50 e 0.7.51):** da imagem ao 3D, 78 a
139 s cada na placa dele. Oito montaram bem na 0.7.50; quatro piscavam com remendo de pele (corrigido na
0.7.51, medido em 20 personagens e 160 fotos: muda só dentro do olho, no máximo 0,44% da imagem). **Em
aberto:** (a 0.7.54 clareia a imagem escura, segura o ombro escuro no recorte e acerta a câmera da foto pelo
desenho, o que tirou o rosto duplicado do nobre; a 0.7.55 gera a cabeça maciça, sem furo nem gengiva à mostra, e
lê o gato preto sozinho; a 0.7.56 tira a mancha sob o olho ao rir, monta o lagarto sozinho e deixa o olho do
hobgoblin escuro como na pintura; a 0.7.57 dá à onça os próprios olhos) boca da onça ainda um pouco alta; rosto de
criatura muito de lado pode errar um olho (a 0.7.58 monta o lagarto com olhos e boca de bicho; a 0.7.59 abre a boca
dele com língua e fundo, fecha os lábios no sorriso e tira o fio claro sob o olho fechado); a 0.7.60 reconhece a águia (os olhos dela ainda
não fecham) e não trata mais olho semicerrado de rosto inclinado como fechado; vaca e robô de teste seguem sem rosto; a 0.7.61 fecha os olhos da águia,
acha a boca do kobold e não lê sobrancelha como olho; minotauro sai com dentes de réptil até se escolher o tipo herbívoro nos
dentes; a 0.7.62 prende a ponta do gancho do bico em cima, tira o fio claro do olho na sombra e a folha de trás
que saía pelo queixo; a pálpebra fechada do aarakocra parece uma bola lisa e ave montada sozinha vem com dentes; a 0.7.63 confere o recorte da foto pela rede de visão
(ombro e roupa escuros voltam) e pinta a pálpebra de ave e kobold com a pele em volta; a 0.7.64 reconhece cabeça de ave
(nasce com bico, sem dentes) e monta coruja; tartaruga ainda sai com olho de gente; a 0.7.65 tira a mancha escura
que a sombra cortada na beira da foto deixava na testa; a 0.7.66 faz a ave de cara chata
(coruja) sair com bico também no app instalado; a 0.7.67 mantém o focinho médio de olho pintado
(lobisomem) no rig de focinho e fecha a pálpebra do draconato na cor da pele; a 0.7.68 desce a boca do dragão
até a linha dela e reconhece como focinho a hiena lida como gente; a 0.7.69 fecha o olho da coruja
inteiro e abre o bico comprido (tucano, corvo) por inteiro; a 0.7.70 dá à pálpebra do bicho o couro dele (textura que
atravessa o Worker e chega ao OBS), mostra os dentes no sorriso do focinho de boca aberta e monta a tartaruga como focinho; tabaxi preto gerado de novo nasce com bigode em placa; o detector falhou
1 vez em 4 no hobgoblin com duas detecções ao mesmo tempo; um olho do meio-orc fecha menos que o outro; olhos
do hobgoblin saem escuros em vez de laranja. A 0.7.102 prende a bochecha redonda à cara (dragão de desenho), pinta a pálpebra de ave com a pele em volta, fecha os dois olhos do crocodilo e clareia o forro da boca do réptil ao abrir; a 0.7.103 reconhece dragão e lagarto de desenho como réptil em cerca de 6 de cada 10. A 0.7.104 acha os olhos do jacaré de desenho (antes iam para as narinas), abre a boca larga do sapo sem rasgar e fecha o olho todo preto da raposa; sobram lascas verdes nos cantos da boca do jacaré e a pálpebra cinza da raposa. A 0.7.106 faz a barba comprida virar inteira com a cabeça (antes, em 6 de 10 personagens com barba uma parte ficava presa ao corpo), abre a boca do kobold até o fim da linha pintada e põe os dentes da frente dos felinos em fileira. A 0.7.107 faz os fios da barba comprida se mexerem com a expressão (nos morphs, sem custo por quadro), alisa os molares de baixo da boca comum e escurece o forro nos cantos da boca. A 0.7.108 refaz a cabeça que chega com um lado sem pintura (espelha o lado bom e põe cabeça e corpo de frente, guardado em `landmarks.whole` na receita) e dá ao Enquadramento o controle "Girar o personagem" (`view.turn`); os dois chegam ao /obs pela receita. A 0.7.109 põe de frente também quem vem pouco virado (3 a 25 graus, pela simetria da cabeça) e acrescenta "Girar só o corpo" (`view.body`, no sombreador do pescoço, sem custo por quadro além de uma matriz); a Configuração passou a ter um botão só. Nada disso foi visto ainda com a câmera real.

**Atraso medido em /obs (2026-12-26, PC do dono, RTX 5060 Ti, câmera simulada, sem câmera real nem OBS):**
pedaços, em mediana: esperar o quadro 5 a 14 ms, ler o rosto 11 a 12 ms, quadro da tela 17 a 18 ms, iguais num
personagem de 27 mil faces e num de 1,96 milhão. Na 0.7.50 a boca chegava à metade em 52 ms e a 90% em 87 ms
(30 fps). Na 0.7.52 (corte 2,5, beta 10, passo de 12 ms) a 90% em 52 a 55 ms; metade igual; tremor parado
igual. `tests/resposta.ts`: fala a 5 por segundo passa de 68% para 83% do movimento, piscada de 100 ms fecha
0,996. **Em aberto:** o fim da piscada a 30 fps (160 a 190 ms) e o fim do movimento medido em pixels não
melhoraram; o personagem de 1,96 milhão de faces leva 294 ms a 90% sem causa achada; tremor com olho
semicerrado não medido; nada medido com câmera real.

**Cabeça lenta (corrigido na 0.7.53) e o que sobra do atraso:** giro de cabeça em `/obs` (PC do dono,
câmera simulada): 90% na tela de 256 para 112 ms a 30 fps e de 213 para 107 ms a 60; saída do filtro a 90% de
222 para 59 ms; tremor parado igual (até 0,03°). Do filtro à tela sobram uns 50 ms, que são o `headLerp`
(tau 32,6 ms); encurtar não foi medido. **Piscada, por etapa, 90% ao fechar a 30 fps:** leitura crua do
MediaPipe 115 a 118 ms (uns 3 quadros para o `eyeBlink` subir), filtro 128 a 149, morph 154 a 158; ao abrir, 53
a 56 ms. A maior parte é do MediaPipe, a nossa cadeia soma 40 a 50 ms. **Em aberto:** na troca de boca,
`browInnerUp` e `eyeSquint` chegam por último (90% em 255 e 322 ms a 30 fps), sem separar leitura crua de
filtro, e pode ser artefato da troca de imagem; nada medido com câmera real.

## Plano, em ordem

**Etapa 1: o que se monta é o que se transmite (M1, M2). Feita, falta validar no PC do Flavio.**
A receita do avatar (`avatar-recipe.ts`: pontos, intensidade, partes, espécie, cores) fica no
motor local, ao lado do modelo, e o Studio e `/obs` reconstroem tudo pela mesma função.
A porta é fixa (8765), com alternativa se estiver ocupada.

**Etapa 2: confiável ao vivo (M3, M5, M6).** Na 0.7.72 o Estúdio passou a mandar os números ao OBS pela mesa (relés públicos, precisa de internet), o que resolve o D7 sem o WebSocket local; o caminho local sem internet segue por fazer. D6, D7, D8, D10, D14 e D17. Direção recomendada: o app captura o rosto e
envia os coeficientes para `/obs` por WebSocket no motor local. Assim o OBS não
precisa de câmera. Incluir medidor de latência e quadros por segundo, e volta
suave ao repouso quando o rosto some.

**Etapa 3: rosto completo (M4).** Feito no v0.6.0: rosto real com as 52 expressões e olhar nos
olhos criados. Falta: D16, calibração por expressão, atalhos para expressões e detecção de língua.

**Etapa 4: presença (M7).** Respiração e movimento ocioso, tronco e ombros (MediaPipe Pose), mãos
(Hand Landmarker), esqueleto de corpo (UniRig, já estruturado), luz e cenário.

**Depois:** adaptar cada etapa para criaturas, conforme o `CLAUDE.md`.

## Mesa: vários jogadores num único OBS

Alternativa ao caminho de cima, pedida pelo dono em 2026-12-23. Não muda o Studio nem o `/obs`.

```
jogador (/mesa):   webcam → MediaPipe → FaceStabilizer → pacote de 62 bytes ─┐
                   arquivo do personagem + receita, uma vez ─────────────────┤ WebRTC
quem transmite (/mesa/tela, no OBS):  AvatarCanvas, um por jogador ◄─────────┘
painel (/app/mesa): convite, endereços do OBS, quem está na sala
```

**Como funciona.** Quem transmite manda o convite (`/mesa#sala=…`) e põe `/mesa/tela#sala=…` como
fonte de navegador no OBS. `?j=<jogador>` mostra um só (uma fonte por pessoa), `nomes=1` escreve os
nomes, `fps=1` mostra os quadros por segundo. Código em `lib/mesa.ts`, `pages/MesaPage.tsx`,
`MesaPlayerPage.tsx` e `MesaScreen.tsx`. A tela usa o mesmo `AvatarCanvas` e a mesma receita (M1).

**Encontro sem servidor nosso.** [Trystero](https://github.com/dmotz/trystero) (MIT) apresenta os
navegadores por relés públicos Nostr; depois os dados vão direto. O código da sala tem 20 letras: 8
acham a sala, 12 cifram a apresentação e nunca são enviadas. Foram comparados PeerJS (um só
servidor público para o encontro) e o Firestore do projeto (exigiria login ou regra aberta a
anônimos). A versão da biblioteca e a lista de relés são fixas, porque o app de quem transmite e o
site do jogador podem estar em versões diferentes.

**Pacote.** Ordem (2 bytes), "tem rosto" (1), 51 expressões (1 cada), giro da cabeça (4 × 2). Vai num
canal sem reenvio, então um quadro perdido não atrasa os seguintes. O arquivo vai em outro canal. A
30 capturas por segundo são 1,9 KB/s por jogador, sem contar os cabeçalhos da rede.

**O que vem de fora é conferido** (`frontend/tests/mesa.ts`): tamanho e ordem dos pacotes, ficha do
jogador, arquivo só se foi pedido, até 200 MB, com o SHA-256 anunciado e sem endereços externos
dentro. Quem tem o convite consegue entrar e também abrir a tela e receber os personagens; se ele
vazar, "Trocar o convite" cria outra sala.

**Janela coberta (D6).** Durante a partida o jogador está em outra janela, e o navegador para o
`requestAnimationFrame`. Na mesa o rastreio usa um relógio num worker. Medido com a aba escondida:
zero quadros de `requestAnimationFrame` em 20 s e o rastreio seguiu chegando, 7 capturas por segundo
sem placa de vídeo. O Studio e o `/obs` continuam como eram; o mesmo parâmetro (`background`)
serve para eles.

**Rosto perdido (D10).** Na mesa, sem rosto, câmera desligada, 1,5 s sem dados ou conexão caída
levam o personagem ao repouso. Quem cai continua no lugar, para o arranjo não mudar no ar.

**Entrada e troca no ar.** Na tela, cada personagem é montado escondido, com os shaders compilados
antes (`onReady` do `AvatarCanvas`), e só então aparece no lugar do antigo. Ele também mede os
vértices uma vez e afasta a câmera para a cabeça inteira caber, em qualquer formato de quadro. O
contexto WebGL de quem sai é devolvido na hora: sem isso, a 17ª montagem derrubava o mais antigo, que
podia ser o de outro personagem no ar (reproduzido com 20 contextos; com a devolução, não acontece).

**Montagem fora do desenho** (`rig-offthread.ts`, `rig-worker.ts`). Na mesa, `applyRecipe` roda num
Worker, com a mesma função do Estúdio. JavaScript na linha principal quando alguém entra, antes e
depois, duas medidas cada: lobo 1.432 e 1.366 ms → 283 e 289 ms; águia 2.379 e 2.211 ms → 298 e
283 ms. Geometria, morphs e materiais conferidos iguais aos do `/obs` em lobo, onça, dragão, águia e rosto
humano com textura. Se o Worker não abrir, monta na página, como antes.

**Quedas** (simuladas no Chromium). Conexão direta cortada: o personagem fica no lugar, em repouso, e
volta sozinho em 3 s. Relé fora do ar por 12 s: quem já está na mesa não sente, e alguém novo entrou
38 s depois. Placa de vídeo reiniciada: o `AvatarCanvas` monta tudo de novo quando o navegador
devolve o contexto, também no `/obs` e no Estúdio (antes o personagem sumia até recarregar).

**Medido** (Chromium sem placa de vídeo, tudo na mesma máquina):

| Personagens na tela | Vértices | JavaScript por quadro | Memória da página |
|---|---|---|---|
| 1 | 40 mil | 1,2 ms | 199 MB |
| 4 | 323 mil | 1,8 ms | 491 MB |
| 6 | 452 mil | 2,6 ms | 747 MB |

Personagens em repouso; ler cada pacote que chega soma 0,5 µs. A 60 quadros por segundo há 16,7 ms por quadro, então o processador não é o limite. O custo na placa
de vídeo **não foi medido**: abrir a tela com `&fps=1` no PC de quem transmite.

**Limites conhecidos:**

- Testado com navegadores separados na mesma máquina e um relé local. Relés públicos, internet
  real, OBS, Windows e webcam: não testados.
- Sem servidor de retransmissão (TURN). Se a rede de um jogador bloqueia conexão direta (algumas
  redes de empresa e de celular), ele não entra e a página avisa. Resolver pede uma conta num
  serviço desses.
- Quando alguém entra ou troca de personagem, os outros ainda param um pouco: 0,3 s de JavaScript
  (abrir o arquivo e preparar os morphs), mais o envio à placa de vídeo (não medido com placa). Vale pedir que todos entrem antes de ir ao ar.
- Até 8 jogadores: cada um usa um contexto WebGL e o Chromium limita a 16.
- O convite do app desktop aponta para o site público, então só funciona depois que esta versão
  estiver publicada lá.

## Rosto real (v0.6.0)

**Como funciona.** Uma cabeça de referência (ICT-FaceKit, USC, licença MIT: rosto neutro, 53
formas, dentes, gengivas, língua e bolsa da boca, em `assets/ict-face.bin`) é ajustada ao
personagem por pontos do rosto. A malha do personagem é refinada e cortada na linha dos lábios
e das pálpebras; cada vértice recebe o movimento do triângulo de referência mais próximo, na
escala da boca do próprio personagem. Interior da boca e globos oculares são geometria nova,
filhos da malha do rosto, com os mesmos nomes ARKit. Studio e `/obs` usam a mesma função
(`applyRecipe`).

**Pontos do rosto.** Em rosto humano ou humanoide, 68 pontos são detectados sozinhos
(MediaPipe sobre uma imagem do modelo de frente, tudo local). Em animais, monstros e
criaturas o detector não acha rosto: o usuário marca 4 pontos (os dois olhos e os dois cantos
da boca; o meio dos lábios sai deles e pode ser corrigido; sobrancelhas e queixo são
opcionais) e escolhe a espécie (dentes e pupila mudam com ela).

**Focinho.** O referencial do rosto tirava a frente do plano olhos-boca. Num focinho a boca
fica bem à frente dos olhos, o plano inclina para baixo (23° com focinho de meio vão dos
olhos, 33° com um vão, 41° com um vão e meio) e cortes, olhos e interior da boca iam junto:
com um vão o interior da boca saía pelo queixo. Agora `faceForward` (`face-frame.ts`) pergunta
à superfície para onde o rosto olha (normais em volta dos olhos e dos lábios) e soma 17°, que
é o desvio dela para o plano em rosto humano (medido em 3 cabeças: 12°, 21° e 23°). Se as duas
respostas ficam a menos de 7°, vale o plano, e rosto humano monta igual a antes (mesma
contagem de vértices nas 5 cabeças de teste). Acima de 12° vale a superfície. O meio dos
lábios estimado dos 4 pontos usa a mesma frente. Testado só com focinho sintético (a cabeça
humana esticada para a frente), em malha densa, em malha de poucos polígonos e com 9 pontos
manuais; falta um modelo real de animal com boa malha. O cabelo (`hair-anatomy.ts`) ainda usa
o plano.

**Malha densa.** Os três modelos que o dono importou no app têm de 277 mil a 1 milhão de
vértices, e o rig recusava todos ("Malha muito densa", limite de 200 mil). Agora
`mesh-reduce.ts` reduz a malha para cerca de 100 mil vértices antes do rig, com o
`meshoptimizer` (MIT, já vinha com o three.js), guardando UV, cor e morphs. O kobold foi de
1.030.510 para cerca de 124 mil em uns 2 s; a distância normal de câmera não mostra diferença,
de muito perto o relevo fino fica um pouco mais suave. Malha com mais de um material não é
reduzida. Quadros por segundo antes e depois não foram medidos.

**Busto humano realista do dono** (309 mil vértices, texturizado, olhos abertos): reduzido
para 133 mil, pontos achados sozinhos, 52 formas sem NaN, rig em 13 a 26 s conforme a carga da máquina de teste (lento; o tempo
cresce com os vértices e não foi atacado). O olho saía arregalado: na cabeça de referência os
pontos das pálpebras ficam por dentro do contorno do corte, então, encaixados nas pálpebras
detectadas, o contorno caía fora delas (1,17 de altura para pálpebras a 0,75). Agora, com
pontos detectados e olho aberto, a altura do corte é a das pálpebras do personagem. A cor
da íris, quando ninguém escolheu outra, vem da textura: média num anel em volta do centro do
olho detectado, só a metade de baixo. No busto (olho azul-acinzentado) saiu cinza-claro em vez
do castanho padrão: a média perde saturação. **Corrigido em 2026-12-23:** o motivo era outro, na
malha reduzida quase não há vértice dentro da íris e a média pegava branco do olho e pálpebra.
Agora o detector lê os texels pelo UV do ponto visto, num disco em volta dos centros de íris do
MediaPipe (pontos 468 e 473), tira o que é escuro ou cor de pele e fica com o terço mais
colorido; a cor vai na receita (`irisColor`), então chega ao `/obs`, e o seletor do painel
mostra essa cor. No busto saiu azul-acinzentado, perto do original (conferido no `/obs`; um
modelo só). **2026-12-24:** a mesma leitura dá também a cor do globo (`scleraColor` na
receita), num anel logo fora da íris, metade de baixo; só é usada quando essa cor é viva (olho
todo vermelho de criatura), senão fica o branco padrão. Conferido em dois modelos gerados pelo
app. Nesse caso a íris passa a ser um tom mais fundo da cor do globo (0,45), porque a lida da
textura era a mesma cor e saía rosada sobre o vermelho. No mesmo dia: modelo sem normais (o que o gerador com cor produz) ganhava faces chapadas;
`addMissingNormals` calcula normais suaves uma vez na carga, no Studio e no `/obs`. Só vale quando o rosto é detectado e há textura; a leitura por vértice continua
como reserva. Se a cor do anel fica a menos de 0,1 da cor da
bochecha (cabeça com o olho em malha separada, onde ali só há pálpebra), vale o castanho; a
cabeça do readyplayer.me continuou castanha. Quando a cor vem só da leitura por vértice (a reserva), o
seletor de cor do painel ainda mostra castanho, embora o olho esteja com a cor lida.

**Focinho comprido com olho esculpido (`muzzle-rig.ts`).** Quando o meio dos lábios fica mais
de 0,6 da largura da boca à frente dos cantos, a boca humana não serve: num kobold de teste a
cabeça de referência dava globos gigantes fora da cabeça e a boca virava um rasgo sem forma.
Esse rig é outro e não usa a cabeça de referência:

- acha a linha da boca esculpida (o sulco entre os lábios, seguido dos cantos até a ponta) e
  corta a malha nela;
- a mandíbula gira em dobradiça na linha dos cantos; lábio de cima, rosnar, sorriso e os
  outros movimentos da boca são deformações em volta dessa linha;
- fabrica céu da boca, assoalho, dentes em cone (com presas) e língua;
- acha o globo ocular esculpido e fabrica duas pálpebras (a de cima desce uns dois terços do caminho e a de baixo sobe o resto) sobre ele, com a cor
  média da pele em volta;
- sobrancelhas sobem e descem por deformação;
- olhar: a superfície do globo esculpido gira em torno do centro (até 20°), inteira no meio da
  abertura e nada na borda das pálpebras. A pupila anda; perto da borda a textura estica.

São 36 formas ARKit, não 52. Montou em cerca de 3 s no kobold reduzido, sem NaN. Se o globo
esculpido não é encontrado, o modelo segue o caminho da cabeça de referência (é o caso dos
focinhos sintéticos, que montam igual a antes). Limites: o olhar é curto (20°) e é
deformação da pele do globo, não um globo separado; as pálpebras são lisas, de uma cor só; beiço e canto andam pouco (0,025 a 0,045), para o sorriso de boca fechada não abrir uma faixa escura, então rosnar mostra pouco dente; os dentes são genéricos e
não seguem os dentes esculpidos, se houver; a língua é uma faixa simples; o kobold exportado tem 90 MB
(.glb) e 93 MB (.vrm), 3 malhas, 36 formas, sem NaN ao reler; não foi montado pela tela do
Studio, só pela mesma função (`applyRecipe`). Testado em **um** modelo real (o kobold do dono). Bico: ver
"Próxima rodada". Cliques ruins no kobold (4 casos): olhos trocados ou cantos da boca trocados montam
igual; um clique de olho fora do globo dá aviso ("Só achei o globo de um dos olhos"), porque
antes a boca ia parar na testa; os dois cliques de olho fora do globo caem no caminho da
cabeça de referência, que nesse modelo dá um resultado inutilizável e não avisa. Com a opção da boca desligada o
focinho não é cortado: a mandíbula só estica a pele. Com a opção dos olhos desligada o focinho
continua no caminho próprio, só sem pálpebras. Limite conhecido (lido no código, não visto em
modelo real): se outra casca da mesma malha cruza a linha da boca (dentes ou língua já
esculpidos, cabeça e focinho em cascas separadas), o interior fabricado pode seguir o contorno
errado.

**Olho de desenho e boca que já vem aberta (2026-12-25).** Medido em 10 bustos feitos pelo app,
com os pontos marcados à mão (a detecção automática não foi exercitada).

- *Olho pintado maior que o humano* (`painted-eye.ts`). O rig mede na textura o branco e a íris em
  volta do ponto marcado; se o olho pintado passa da folga (1,15 na largura ou 1,35 na altura do
  humano encaixado), o recorte segue rente a esse contorno e o globo recebe **a pintura original**
  (íris, brilho e branco), em cor por vértice. Cílio e dobra ficam na pele. Fora do contorno o globo
  é só branco do olho: é o que aparece quando ele vira. A cor da íris do painel continua valendo (a
  pintura é guardada dividida pela cor do material). Espécie que muda íris, tamanho ou pupila em
  fenda usa o globo fabricado, como antes.
- Quem fecha é uma pálpebra fabricada, lisa, na cor da pele em volta, que vai além do recorte
  (1,17): esticar a pele até lá arrastava cílio e sobrancelha. O globo recua um pouco no meio do
  piscar, porque o morph anda em reta e a pálpebra o furaria. O olhar gira 0,65 do humano (0,3 para cima se a boca já é aberta). Íris
  pintada à vista com o olho fechado, nos 5 bustos de olho grande: de 43 a 94% para 0 a 1,1%.
- *Boca aberta* (`mouth-gap.ts`, usado também pelo rig de focinho). Um vão de ar entre céu e assoalho
  já esculpido é achado com raios verticais. Aí nada é cortado nem fabricado: o assoalho vai com a
  mandíbula, o céu fica, e a garganta e os cantos esticam pela malha. No focinho aberto a dobradiça
  recua 0,25 da largura da boca. Bico da águia: abertura extra de 11,4% para 21,3% da largura.
- Humano, estátua e macaco saem com os mesmos números de antes. A montagem com olho grande ou
  boca aberta fica mais lenta (medidas no PR), sempre fora do laço de quadros.

Limites: pálpebra lisa, de uma cor só, sem os cílios pintados; em
boca já aberta a língua esculpida não tem movimento próprio; olho em que o branco não se distingue
da pele fica no caminho humano; olho grande no rig de focinho segue como estava. Teste:
`frontend/tests/rosto.ts` (comando no topo).

**Na tela do Studio e em `/obs`, com câmera simulada (2026-12-23).** Os dois modelos do dono
foram enviados ao motor local, montados pela tela do Studio num navegador sem placa de vídeo
e abertos em `/obs` num perfil limpo com um vídeo de rosto sorrindo no lugar da webcam.
Busto humano: "Riggar tudo automaticamente" montou as 52 formas e `/obs` mostrou o mesmo
rosto sorrindo com os dentes. Kobold: girando o modelo e clicando olhos e cantos da boca na
tela, montou as 36 formas (32 na pele e 4 na pálpebra; repetido duas vezes) e `/obs` abriu a boca com o sorriso. Defeitos vistos:

- **O kobold aparecia de perfil em `/obs`** (o arquivo dele olha para o lado e em `/obs` não
  dá para girar). Corrigido: depois de montar, `turnToCamera` (`AvatarCanvas.tsx`)
  vira a raiz pelo referencial do rosto, igual no Studio e em `/obs`, e a pose da cabeça é
  composta com esse giro. Só age quando o rosto está a mais de 25° da frente; o busto e a
  cabeça de teste não mudaram (13 testes de ponta a ponta passam). Em focinho comprido a
  frente vem da linha dos olhos até a ponta do lábio; os olhos vão para a altura da câmera e
  a ponta do focinho é afastada dela. Visto no kobold: de frente e com a cabeça inteira no
  quadro. Sem rosto montado o modelo continua como veio no arquivo. Testado em um modelo só.
- **Montar o kobold pela tela levou cerca de 4 minutos** nesse navegador sem placa de vídeo
  (pela função sozinha são segundos). Não foi separado quanto é a redução da malha de 1 milhão
  de vértices, quanto é desenhar essa malha sem GPU.
- **Sem o detector de rosto (sem internet para baixá-lo), "Riggar tudo automaticamente" cai na
  estimativa por proporção**, que no busto pôs os pontos no peito e montou olhos e boca fora
  do rosto, sem aviso. **Corrigido (2026-12-23):** sem rosto reconhecido o botão só mostra os
  pontos estimados e avisa; a pessoa confere e clica em "Gerar expressões". Custo: uma cabeça
  estilizada em que a estimativa acertava agora pede esse clique a mais. Os pontos estimados
  no busto continuam caindo no peito; a estimativa em si não foi melhorada.
- **As bolinhas dos pontos ficam grandes demais no busto** (2% do modelo inteiro) e cobrem o
  rosto na hora de ajustar. **Reduzidas para 1%** (2026-12-23); não revistas na tela.

**Interior aparecendo com a boca fechada (visto pelo dono no kobold, 2026-12-23).** Com
sorriso e a mandíbula fechada, o beiço de cima subia e o canto recuava, mas o interior só
acompanhava a mandíbula: ficava parado e a casca aparecia por fora como uma faixa vermelha
lisa, inclusive além do canto da boca. Agora o interior recebe todas as formas da boca. Com
sorriso forte aparecem os dentes; sobra uma borda vermelha fina na linha do lábio, mais visível
de frente. Em repouso não aparecia nada, antes nem depois.

**Olho fabricado menos "de boneco" (2026-12-23).** No busto do dono o olho fabricado tinha o
branco liso e claro, a pupila grande e a íris chapada, longe do original. Agora o branco
escurece para longe da íris (a sombra das pálpebras), a pupila padrão caiu de 0,18 para 0,13
do raio do globo e a íris tem fibras e a borda mais escura. São tons por vértice, sem textura.
Os valores foram escolhidos comparando com o original desse busto na página `/obs`; não foram
medidos em outras cabeças realistas. Vale para todo olho fabricado sem espécie escolhida.

**Os 4 cliques num focinho de olhos de lado.** `lipsFromCorners` (agora em `face-frame.ts`)
estimava o meio dos lábios com a frente tirada da linha olhos-boca. No kobold os cantos da
boca ficam atrás dos olhos, essa frente apontava para cima e o meio dos lábios caía no alto
do focinho. Agora, quando as normais dos dois olhos divergem mais de 60°, a frente parte da
soma delas, a ponta do focinho é o ponto mais longe do meio dos cantos em volta dessa direção
(51 raios, pesados pelo cosseno para não escolher chifre nem testa) e a linha da boca é o
primeiro entalhe do perfil abaixo da ponta (61 raios de meio em meio grau). Os raios usam a
malha reduzida: 4,7 s no kobold, uma vez, depois do quarto clique (20 s na malha inteira). Esse
kobold tem dois sulcos parecidos na frente do focinho, um por cima e outro por baixo de uma
fileira de escamas, e não dá para afirmar pela malha qual é a boca. O peso que segura o corte
perto do plano dos pontos subiu de 0,5 para 3 para o corte não pular de um para o outro no
meio do caminho, mas a escolha entre os dois ainda depende do clique: deslocando os cantos da
boca ou os olhos de 10 a 18 px (4 variações), três cortaram por cima da fileira e uma por
baixo. Todas montaram, com 36 formas e sem NaN, e a mandíbula abre nas quatro.
**Corrigido em 2026-12-23, a pedido do dono ("a boca está acima do que realmente é a boca"):**
a busca media só a fundura da pele em cada altura, e por isso subia para onde o focinho afina,
acima da boca. Agora mede o vinco: quanto a pele fica mais funda que os dois lados dela (os
dois beiços), em janelas de 4 passos. O peso do plano dos pontos caiu para 1,5 e o custo de
mudar de altura para 0,006, porque a escala do vinco é menor que a da fundura. No kobold o
corte passou a ficar embaixo da fileira de escamas de cima, com os 7 pontos e com só os 4
cliques, e de lado segue a linha esculpida. Conferido só nesse modelo e nos focinhos
sintéticos da bateria; as 4 variações de clique não foram repetidas. Rosto de olhos
para a frente não entra nesse caminho; nele o raio só passou a partir de fora do modelo.
Testado só no kobold.

Achar os pontos de criaturas sozinho, só pelo relevo do modelo, foi tentado e descartado
(dez/2026): o par de cavidades simétricas mais forte ora é o olho, ora o encontro da orelha
com a cabeça; o sulco horizontal mais forte ora é a boca, ora a dobra acima do nariz ou o
pescoço; em busto a largura é a dos ombros. Cada regra nova consertava um modelo e quebrava
outro. O OmniFaceRig resolve esse passo com um modelo de visão grande e ainda relata erros
(duas bocas numa raposa). O caminho que existe aqui para isso é "Sugerir pontos por foto (IA)".

**Medido** (Chromium sem GPU, uma execução cada, todas as 52 formas sem NaN):

| Modelo | Vértices | Tempo do rig | Dados de morph |
|---|---|---|---|
| Cabeça de captura (facecap) | 2,7 mil | 1,6 s | |
| Cabeça esculpida de olhos fechados (Lee Perry-Smith) | 9,3 mil | 2,3 s | |
| A mesma, subdividida | 71 mil | 7,3 s | 47 MB |
| A mesma, subdividida | 123 mil | 11,3 s | 79 MB |

Acima de 40 mil vértices os morphs saem sem normais próprias (sombreamento menos fiel nas
dobras). Só cerca de 13% dos valores de morph são diferentes de zero numa cabeça, e menos num
corpo inteiro: gravar o `.vrm` com acessores esparsos reduziria o arquivo nessa proporção
(não feito). Quadros por segundo com malha densa não foram medidos.

**Aproximações e limites conhecidos:**

- Escultura de olhos fechados: a pálpebra é cortada e aberta, mas a pele dela estica e fica
  facetada de perto ao levantar a sobrancelha; a pálpebra fechada fica levemente arredondada.
- Cabeça com olho em casca separada (Suzanne, do Blender): no piscar completo sobra um entalhe
  no terço externo da pálpebra.
- Boca esculpida com um lábio por cima do outro (Lee Perry-Smith): a tira de pele que ficava
  pendurada no lábio de cima com a boca aberta foi resolvida. Ela era o topo do lábio de baixo,
  que passa por trás do de cima; depois do corte ficava solta do resto do rosto, e agora todo
  pedaço acima do corte sem ligação com o rosto é retirado (a ligação conta por posição, senão
  malhas com vértices duplicados, como a Suzanne, perdiam pele boa). A borda nova que essa retirada
  deixa é alisada (8 passadas ao longo da borda). De perto ainda sobram pontas pequenas do forro
  da boca nos cantos: o corte continua sendo
  uma linha vista de frente, não a silhueta em 3D.
- A língua para fora atravessa os dentes de baixo (o MediaPipe não emite esse sinal).
- Focinho fino (Suzanne) com lábios estimados: um ponto do interior da boca pode aparecer
  por trás, visto de 3/4.
- Intensidade perto de 2 exagera: a boca aberta pode mostrar pele por dentro e a bochecha
  fica ondulada.
- Criaturas dependem dos pontos manuais. Boca que rasga o focinho até perto do olho tem o rig
  de dobradiça acima, testado num só modelo real. Bico: testado só numa ave sintética. Rosto modelo humano: ver "Próxima rodada". Modelos com esqueleto
  (SkinnedMesh) não foram testados.
- Não testado: personagem gerado pelo próprio app com textura, OBS real, Windows, webcam real.

**Comparação com o estado da arte (pesquisa de dez/2026).** Os métodos mais novos são redes
neurais: OmniFaceRig (Meta, arXiv 2606.08043) gera até 155 formas com dentes, gengiva e língua
por arquétipo (humano, canino, monstro, plano) em 20 a 30 s numa GPU A100; RigAnyFace
(Roblox, arXiv 2511.18601) leva 3,1 s numa T4. Nenhum dos dois declara código ou pesos
públicos, e ambos pedem GPU. O caminho daqui é o clássico que eles usam de comparação
(transferência de deformação, Sumner e Popović 2004) com a mesma ideia de arquétipos para o
interior da boca, rodando no navegador sem GPU. No RigAnyFace, a transferência clássica teve
erro médio de 2,93 mm contra 1,01 mm do método neural em 12 cabeças humanoides: é a medida
de quanto ainda se pode ganhar se um deles publicar o modelo.

### Focinho: o interior cobre a boca inteira (2026-12-23)

Montando o kobold pela tela do Studio várias vezes, a boca saía diferente de uma rodada para
outra: em 3 de 6 o interior tinha 6 mil vértices e a boca abria inteira, nas outras 2 mil e só
um pedaço. A diferença entre as rodadas era de meio milímetro no clique do canto da boca. Causa:
o contorno do interior seguia a borda do corte aresta por aresta, a partir da ponta solta mais à
esquerda, e parava no primeiro ramo sem saída. Agora vai do nó mais à esquerda ao mais à direita
pelo caminho mais curto ao longo da borda; com 7 variações do clique (de 226 a 234 pixels) o
contorno ficou entre 447 e 480 nós de cerca de 500. Ou seja, as imagens anteriores do kobold
"de boca aberta" mostravam, em parte das rodadas, uma boca incompleta. Com a boca inteira
coberta, o sorriso de boca fechada voltou a mostrar um risco vermelho no `/obs` (a luz de
frente clareia o vinho-escuro); a beirada do interior agora é quase preta e o risco ficou
escuro. Limite: se a borda do corte vier em pedaços separados, o contorno ainda para no fim
do primeiro pedaço.

### Próxima rodada: bico e rosto modelo humano (caminho proposto, nada disto foi escrito nem testado)

**Bico: primeiro passo feito (2026-12-23).** Espécie "Ave (bico)" no painel (`beak` nas
opções da boca). No rig de focinho ela tira os dentes e zera as formas de beiço e de canto;
ficam mandíbula, língua, pálpebra e olhar. Só age no rig de focinho (focinho comprido com globo
esculpido); numa ave sem olho esculpido cai no caminho humano e a opção não faz nada.

**Testado numa ave feita do zero (2026-12-23).** Não achei modelo de ave de licença livre que
desse para baixar aqui, então `scripts/build-test-bird.py` fabrica uma cabeça de ave de rapina
(campo de distância + marching cubes, 49 mil vértices, cor por vértice, vinco do bico e globos
esculpidos). Com olhos e cantos do bico marcados e os lábios achados pelo app: entra no rig de
focinho, 36 formas, sem NaN, o bico abre pela linha esculpida, sem dentes, com língua; as
pálpebras fecham na cor da pena; o olhar mexe. Dois defeitos apareceram e foram corrigidos no
rig (valem para todo focinho): a cúpula do interior tinha altura fixa e saía por baixo da
mandíbula fina, agora acompanha a largura da boca naquele ponto; a mandíbula girava tudo até um
corte seco abaixo da boca e deixava um degrau no pescoço, agora some aos poucos. Limites: é
**um** modelo, sintético e feito por mim com o que o rig procura, então não prova que uma ave
qualquer monta; uma ave com o globo ocular não esculpido continua caindo no caminho humano;
testado pela função `applyRecipe`, não pelos cliques na tela do Studio; a ave de teste com as
faces viradas para dentro (meu primeiro arquivo) caía no caminho humano sem aviso. O texto
abaixo é o plano original.

**Bico.** Reaproveitar `muzzle-rig.ts`, que já acha a linha da boca esculpida, corta e gira a
mandíbula num eixo. O que muda num bico: as duas metades são rígidas, então saem as formas de
lábio (sorriso, bico de beijo, esticar, rosnar) e ficam `jawOpen`, os desvios da mandíbula,
língua, pálpebra e olhar; o interior não leva dentes. Falta decidir como reconhecer um bico
(proposta: opção de espécie no painel, como já existe para réptil e felino, em vez de
adivinhar pela forma) e arranjar um modelo de ave para testar, porque não há nenhum aqui.

**Rosto modelo humano: primeira versão feita (2026-12-23).** Em vez de esperar cabeças
texturizadas de licença livre, o rosto modelo é a própria cabeça do ICT-FaceKit (USC, MIT), a
mesma que já servia de molde para o rig. `scripts/build-model-head.py` grava
`frontend/public/models/rosto-modelo.glb` (14,0 MB, 40 mil vértices): pele com cabeça e pescoço,
cavidade da boca, gengiva, língua, dentes e globos oculares, com as **51 expressões de fábrica**
em todas as partes (acessores esparsos). Não passa pelo rig: os morphs já vêm com os nomes que o
driver ao vivo procura, então não há erro de transferência nem corte. No Studio é o botão "Rosto
humano modelo"; por ser arquivo do próprio app, o `/obs` abre igual. Conferido com a câmera
simulada: sorriso com dentes, piscar, olhar, boca aberta, sobrancelha e nariz no Studio e no
`/obs`. O site e o instalador ficam 14,0 MB maiores.

**Pele, cílios e cabelo (2026-12-23).** O ICT-FaceKit não traz nenhuma textura; as daqui são
feitas pelo próprio script (ruído que se repete nas bordas) e embutidas no arquivo. Pele: cor por
vértice (tom, lábios, sobrancelhas, rubor) mais um mapa de relevo de poros e uma variação de cor
em manchas pequenas, repetidos sobre as coordenadas de textura do ICT. Cílios: as 6 tiras por olho
do ICT, com uma textura de fios com transparência atravessada da raiz à ponta; acompanham o
piscar porque já têm as expressões. Cabelo: uma casca de 1 cm sobre o couro cabeludo, cada vértice
copiando as formas do vértice de origem (acompanha o formato do rosto), com relevo de fios e a
borda cortada em fios (alfa do vértice × alfa da textura, `alphaMode MASK`); liga/desliga e cor
pela receita (`hair`, `hairColor`). O busto pede o próprio enquadramento pelo arquivo (extras da
cena `fit`/`lift`, lidos em `frameObject`), senão o alto da cabeça saía do quadro.
O que fica aquém, com clareza: não há foto nem escaneamento de pele, então de perto ainda parece
um boneco bem acabado, não uma pessoa; sem espalhamento de luz na pele; um só corte de cabelo
(curto, penteado para trás, com a lateral alta) e ele é uma casca, não fios; as sobrancelhas são
pintadas e não seguem a cor do cabelo; falta `tongueOut` (o ICT não tem); sem barba.

**Rodada de qualidade (2026-12-23, tarde).** O que mudou no arquivo, tudo feito pelo script e
embutido (o app só ganhou uma linha, a cor de pele em `rm_pele`):
- *Textura do rosto* (2048, JPEG): pintada nas coordenadas de textura do ICT, que no rosto são uma
  planificação frontal limpa. Cada pixel sabe sua posição 3D (interpolação dos vértices), então
  lábios saem do contorno dos pontos 48–59 com vincos e mais escuros junto à fenda, sobrancelhas
  são 800 pelos desenhados um a um ao longo dos pontos 17–26, há linha dos cílios (36–47), sardas
  e zonas de cor. Na borda a textura vira pele lisa para emendar com cabeça e pescoço, que são
  outro material (`rm_pele`) sem essa textura. Mapa de brilho: lábio úmido, nariz e testa oleosos.
- *Sombra de reentrâncias*: 48 raios por vértice da pele (trimesh + embree), no máximo entre
  boca fechada e aberta, gravada na cor do vértice. O app não tem oclusão ambiente.
- *Olhos*: esclera com textura polar (veias, borda rosada, anel escuro em volta da íris); a íris é
  uma película transparente 0,04 mm acima (`rm_iris`, cor trocável) com fibras, anel claro perto
  da pupila e pupila preta; verniz (`KHR_materials_clearcoat`) para o brilho úmido; a peça de
  oclusão do ICT entrou como sombra preta com transparência (`rm_sombra`), opaca junto à pálpebra.
- *Pele e boca*: `KHR_materials_sheen` na pele (brilho aveludado na borda), verniz em dentes,
  gengiva e língua.
- *Normais por expressão*: cada forma leva também o deslocamento das normais (8 bits, esparso),
  então a luz marca o sulco do sorriso e a bochecha cheia. Antes a luz era a do rosto parado.
Conferido em closes no Studio (câmera simulada) e Studio = `/obs` pelo link. Não medido: custo
por quadro das normais por expressão e dos materiais com verniz (o shader fica mais pesado); sem
medição em máquina real não se afirma que a fluidez ficou igual.
Continua aquém: nenhuma foto ou escaneamento (os poros são ruído, não poros de verdade); a luz
não atravessa a pele de verdade (ver abaixo); cabelo ainda é casca, agora em três camadas; as
veias do olho só aparecem de muito perto.

**Luz de estúdio e segunda rodada do rosto (2026-12-23, noite).**
- *Iluminação (todos os personagens, `AvatarCanvas.tsx`, logo igual no Studio e em `/obs`)*:
  ambiente refletido (`RoomEnvironment` do three.js, passado pelo `PMREMGenerator` uma vez na
  montagem da cena; nada por quadro), intensidade 0,3; luz principal levemente quente de cima e
  de lado; contraluz fraca; luz de preenchimento reduzida; tom de imagem `NeutralToneMapping`
  (Khronos PBR Neutral), que segura o estouro de branco sem lavar a cor. Comparado antes e depois
  no rosto modelo, na ave de teste, no busto e no kobold: mais contraste e reflexo, tom de pele
  mantido. As duas primeiras tentativas (ambiente 0,55 e 0,4) lavavam a pele e foram descartadas.
- *Custo por quadro, medido*: só há aqui desenho por software (Chromium sem GPU, 1280×720, média
  de 6 s em `/obs`, ruído de uns 10%). Tempo entre quadros antes → depois: ave 77 → 139 ms, busto
  286 → 383 ms, kobold 914 → 1130 ms. Rosto modelo: 101 ms (arquivo e luz antigos) → 223 ms
  (arquivo e luz novos); no arquivo, o que mais pesa são as normais por expressão e o relevo de
  poros (uns 15 ms cada), `sheen` e verniz uns 5 ms cada. Desenho por software é limitado pelo
  preenchimento de pixels e exagera o custo de material; **não vale como número de GPU**. Para
  medir na máquina real: `&fps=1` no link do `/obs` mostra os quadros por segundo no canto.
  Se cair abaixo da taxa da transmissão, o primeiro corte é o ambiente refletido.
- *Sobrancelha*: saiu da textura do rosto e virou uma película sobre a pele (`rm_sobrancelha`),
  com os pelos na transparência e a cor no material; `tintRecipe` dá a ela a cor do cabelo.
- *Pele fina*: espessura medida com um raio para dentro; orelha, asa do nariz e pálpebra ganham
  tom quente fixo na cor do vértice. É imitação: não muda com a direção da luz. Luz atravessando
  de verdade pede outro material (transmissão, com um passe extra de desenho) e não foi feito.
- *Cabelo*: primeiro três cascas (na têmpora as camadas apareciam como lâminas); trocadas por
  **mechas** ("hair cards", o método dos jogos): uma casca fechada tapa o couro cabeludo e por cima
  vão 1.200 fitas de 4 trechos, cada uma nascendo num ponto do couro cabeludo, seguindo a
  superfície na direção do penteado e se afastando até a ponta; a textura de fios cortada pela
  transparência faz de cada fita um punhado de fios. Cada vértice herda as formas do vértice de
  pele mais próximo (acompanha o formato da cabeça) e a normal da pele (pega a luz como a cabeça).
  Custo medido por software: 236 ms por quadro contra 223 ms antes das mechas, dentro do ruído.
  Erro achado: as fitas saíram viradas para dentro e ficavam pretas; a ordem dos triângulos foi
  trocada. Aquém: um só penteado (curto, para trás), as mechas não balançam, sem cabelo comprido.
- **Criaturas prontas (2026-12-23)**: botões Lobo, Dragão, Onça e Águia no Studio carregam `/models/lobo.glb`,
  `dragao.glb`, `onca.glb` e `ave.glb`, esculpidos do zero por `scripts/build-creature-heads.py` (campo de distância +
  marching cubes, como a ave de teste; cor por vértice; 74 mil e 87 mil vértices). Ao lado de cada um
  vai `<nome>.rig.json`, a receita de fábrica (pontos do rosto e espécie), que `loadRecipe` busca quando
  não há receita salva: o rig de focinho monta ao abrir, no Studio e no `/obs`, sem clique e sem nada
  no link. Medido por software: rig em 2 a 4 s. O ponto do olho na receita tem de estar na superfície
  do globo, no meio da abertura da órbita (com o centro da esfera o rig não acha o globo e cai no
  caminho humano, que rasga o focinho). Dentes do lobo maiores pela opção `toothScale` da espécie.
  Cada arquivo leva o enquadramento nos extras da cena (`fit`, `lift`): sem isso o pescoço comprido da
  onça e da águia punha os olhos fora do quadro.
  Relevo fino (2026-12-24): cada arquivo leva um mapa de normais que se repete (fios de pelo, escamas
  sobrepostas ou penas), gerado pelo script, com UV por projeção em caixa (os vértices na divisa são
  duplicados com a mesma normal; o arquivo vai a 84 a 111 mil vértices e 5 a 6 MB). O UV é zerado no globo
  do olho e no bico. Olhos com íris de fibras, anel escuro e brilho pintado. A onça foi refeita: focinho
  curto mais estreito que a bochecha, boca pequena sob as almofadas do bigode, queixo e focinho claros.
  Segunda passada no mesmo dia: lobo com focinho mais curto e alto (era um tubo fino; com os sulcos de pelo
  esculpidos mais rasos os dentes e o interior passaram a aparecer na boca inteira) e onça com focinho mais
  estreito e arredondado. Tom da pelagem no Studio (`CreatureTint`): multiplica a cor pintada, então escurece
  e tinge mas não clareia, e pega os olhos junto; vai em `material.color` da receita e chega ao `/obs` pelo
  link. Da receita salva de uma criatura pronta só a cor é usada: os pontos do rosto vêm sempre do arquivo.
  Limite do método: esculpir por fórmula dá forma estilizada. Bicho realista pede malha feita por artista
  ou escaneada, com textura de foto; o rig de focinho já monta em malha importada.
  Tentado e descartado: esticar o rosto humano num focinho (saía um babuíno). Aquém: escultura de
  desenho animado (lobo sem pelo de verdade, olho que é só íris), sem sobrancelha nem bochecha que se
  mexam além do que o rig de focinho dá (32 formas, contra 77 do humano), sem controle de cor nem de
  formato no painel. No rosto humano: traços `id24` (orelhas no alto) e `id25` (chifres, curtos e em
  parte sob o cabelo) e a raça Tiefling.
- *Defeito corrigido (2026-12-23)*: `faceMeshRef` é a maior malha, e desde o cabelo em camadas a maior
  malha do rosto modelo é o cabelo; a cor da pele ia para o cabelo e era sobrescrita. `tintRecipe`
  agora pinta o material `pele` pelo nome. As imagens de raça anteriores tinham o rosto cor de pele humana.
- *Visto no teste*: ao abrir o Studio ou o `/obs`, o rosto padrão aparece antes de a receita
  (formato e cores) ser aplicada; no desenho por software isso leva de 10 a 25 s. Não medido em GPU.
- *Lição de teste*: a sala do ambiente também é uma `Scene`; o gancho de teste `__scenes` passou
  a filtrar pela cena que tem `environment`.

**Raças e traços de criatura (2026-12-23, noite).** O ICT só tem gente, então os traços são
fabricados no script como campos de deslocamento no espaço, gravados como morphs `id16`…`id23`
depois dos 16 de formato: orelhas pontudas, orelhas (tamanho), arcada da testa, mandíbula para a
frente, presas (os caninos de baixo esticados), nariz largo e chato, nariz comprido, focinho
curto. Como o campo vale para todo vértice da região, dentes, gengiva e língua vão junto com a
pele, e as 51 expressões continuam por cima. Vão na mesma lista `shape` da receita, então Studio
e `/obs` não precisaram de código novo. No painel (`ModelHeadPanel.tsx`) há raças prontas, que
são só pesos e cores: Humano, Elfo, Orc, Goblin. Conferido em imagem: frente, 3/4, perfil, boca
aberta e cara de bravo em cada uma. Dois defeitos achados e corrigidos: pontas dos dentes de cima
eram esticadas junto com as presas (a escolha era pela altura; agora é por quem desce com a
mandíbula) e a mandíbula do orc fazia um degrau na bochecha.
Aquém: são humanoides; o "focinho curto" só dá um rosto prognata, não um animal (a raça "Fera"
foi testada e tirada por isso). Animal, dragão ou monstro de focinho continua sendo importar o
modelo e montar (rig de focinho). As presas atravessam o lábio de cima em vez de empurrá-lo. A
cor do lábio é uma razão sobre a pele, então em pele verde ele sai oliva escuro. Sem barba
(anão), sem chifres.

**Construtor de rosto (2026-12-23).** Os 100 modos de identidade do ICT-FaceKit são componentes
estatísticas misturadas (um modo mexe em crânio, pescoço e queixo ao mesmo tempo). O script mede
16 coisas no rosto pelos 68 pontos do ICT (tamanho da cabeça, largura e comprimento do rosto,
mandíbula, queixo, nariz, boca, lábios, olhos, sobrancelhas, testa, pescoço) e, para cada uma,
calcula a combinação dos 100 modos que a muda segurando as outras (mínimos quadrados com
amortecimento), normalizada para um desvio-padrão do espaço de rostos por unidade. Vão no arquivo
como morphs `id0`…`id15`; o driver ao vivo só toca nos nomes ARKit, então eles ficam onde a
receita os põe. Medido: cada controle muda a própria medida em 0,4 a 0,9 desvio por unidade e o
maior vazamento para outra medida é 0,38. No Studio, sob o botão do rosto modelo
(`ModelHeadPanel.tsx`): "Sortear rosto", "Rosto médio", os 16 controles com nome, cor da pele
(vai no material; os vértices guardam a razão para lábios e sobrancelhas), cor dos olhos (a íris
é uma peça com material próprio), cabelo e cor do cabelo. Tudo entra na receita (`shape`,
`material.color`, `irisColor`, `hair`, `hairColor`) e é aplicado por `tintRecipe`, igual no
Studio e no `/obs`. Conferido: link do `/obs` com rosto sorteado, pele e olhos trocados mostra os
mesmos pesos e cores; reabrir o Studio mantém.
Limites: como o modelo é do app e não do motor local, a receita viaja no link do `/obs`, então
**depois de mexer no rosto é preciso copiar o link de novo para o OBS**; alguns controles são
sutis (olhos, sobrancelhas) porque a população do ICT varia pouco neles; as normais não
acompanham o formato; os morphs são inteiros de 16 bits (KHR_mesh_quantization, passo de 30 µm).
Próximos passos: guardar rostos prontos, mais cortes de cabelo, barba, sobrancelha na cor do
cabelo. O texto abaixo é o plano original.

**Rosto modelo humano.** A ideia da "maquiagem" sobre rostos modelo precisa de cabeças
humanas texturizadas e de licença livre para embutir no app; não achei nenhuma nesta rodada.
O que funciona hoje para humano realista é o caminho do busto do dono: modelo texturizado
importado, detecção automática e as 52 formas. O que mais separa esse resultado do original
são os olhos fabricados (globo e íris lisos); melhorar isso rende mais do que uma biblioteca
de rostos. Passos propostos: (1) íris com textura no olho fabricado;
(2) procurar cabeças CC0 texturizadas e medir se montam; (3) só então a tela de escolha.

### Modelo importado deitado ou virado (2026-12-23)

Prioridade dita pelo dono: o que importa é o modelo 3D que o usuário importa; a plataforma tem de
desmontá-lo e gerá-lo de novo com olhos, boca, língua e pálpebras. Criaturas prontas e rosto modelo
são secundários.

Um busto gerado por IA que ele importou vem deitado no arquivo (cabeça para +X, rosto para +Z). O
botão automático não achava o rosto e mostrava pontos chutados. Agora `detectFaceLandmarks`, quando
não acha na posição do arquivo, tenta as outras 23 posições de um cubo; e `turnToCamera` põe o rosto
de pé (pela linha da boca e pelos olhos acima dela) antes de virar para a câmera, no Studio e em
`/obs`. Medido nesse busto pela tela: 52 formas em 33 s por software, de pé e de frente nos dois.

Fora da posição do arquivo o detector acha rosto onde não há (no kobold: na sola do pé e num relevo
da armadura, e o rig humano montava ali). Por isso, nas posições tentadas, o achado só vale com
relevo de rosto (nariz 0,2 a 0,7 da distância entre os olhos à frente do plano olhos-boca) e
tamanho de pelo menos 6% do modelo. Limites: corpo inteiro deitado não passa nesse tamanho (marcar à
mão); os limiares saíram de um busto e dois enganos, é pouco; criatura continua sem detecção
automática (4 cliques); a busca nas 23 posições custa tempo quando não há rosto humano (não medido
em GPU).

Medido na mesma noite, ainda sem correção:

- **Personagem de corpo inteiro com esqueleto e várias peças** (Michelle do Mixamo e um Ready Player
  Me, pelo botão automático): não montava; **corrigido em 2026-12-24**. Três causas e o que foi feito:
  a geometria de uma `SkinnedMesh` está na pose de ligação (deitada, outra escala), então ao carregar
  o `.glb` cada peça com esqueleto vira malha comum na pose do arquivo (`bake-skinned.ts`; o ao vivo
  não usa os ossos de um `.glb`); o rosto era procurado só na maior peça (a roupa), agora cada peça é
  tentada, da maior para a menor, até 8; e em corpo inteiro (olhos a menos de 0,12 um do outro)
  `turnToCamera` amplia até a escala de busto e leva a origem da raiz para o pescoço, senão a pose
  da cabeça giraria o personagem pelos pés. Igual no Studio e em `/obs`. Limites: o corpo fica na
  pose do arquivo (pose em T se for assim que ele vem); óculos sobre os olhos atrapalham (na
  Michelle os globos fabricados aparecem por cima das lentes); o CesiumMan (rosto de poucos
  polígonos) continua sem detecção; custo de memória de assar malhas grandes não medido.
- **Criatura sem cliques**: existe detector aberto de animais (RTMPose-m treinado no AP-10K, 54 MB em
  ONNX, dá olhos e focinho; Apache 2.0, dados do AP-10K com licença própria a conferir). Não foi
  medido: a rede da sessão de trabalho bloqueia o huggingface.co. Achar olho e boca pelo relevo já
  tinha sido tentado e descartado.
- **Olhos fabricados com película úmida** (`MeshPhysicalMaterial`, verniz): ganham o ponto de luz; sem
  ele o olhar ficava morto no busto realista. Custo por quadro não medido (três materiais pequenos).
- **Prova no app instalado (0.7.13) e o que ela corrigiu**, com 13 bustos e detecção automática:
  - *Metal*: material glTF sem `metallicFactor` vale 100% metal, e o gerador exportava assim (modelo de fora não é tocado: vale só para arquivo escrito pelo trimesh). `undoDefaultMetal`
    (`gltf-metal.ts`) corrige ao abrir e `_sem_metal` (`backends.py`) ao gerar. Arquivo já exportado pelo app
    com metal 1 escrito precisa ser exportado de novo.
  - *Rosto falso*: o MediaPipe só vale se 3 de 5 vistas (de lado e sem luz) concordarem (`steady`; sem textura, as 2 de lado). Sem rosto,
    `paintedFace` procura par de olhos grandes e boca pela pintura; sem boca, avisa em vez de montar.
  - *Personagem de costas*: a caixa do three soma o alcance dos morphs; `turnToCamera` usa `restBoxes`.
  - *Íris*: a cor é lida dentro da abertura do olho (`readEyes`). A lida (`irisSeen`) não tinge íris pintada; a escolhida, sim.
  - *Pálpebra fabricada*: cor da pele em volta, ponto a ponto, e traço dos cílios da pintura. Fechada, deixa ver
    de 0 a 1,3% do globo (4 desenhos, 3 ângulos).
  - *Worker*: com a textura, monta igual ao Studio; sem ela, o olho de desenho cai no caminho humano.
  - *Borda da pálpebra*: ela passa um pouco do recorte e some aos poucos sobre a pele (alfa por vértice), com a
    normal e a aspereza da pele ali. No contorno da cabeça a borda é curta: esfumada, virava névoa contra o fundo.
  - *Par de olhos*: em 51 modelos, manchas de onça e placas de casco de tartaruga passavam por rosto. Agora o par tem
    de ter a mesma pele em volta (certos: diferença até 6; errados: 10 a 33) e um espelhar o outro (0,65 ou mais; até 0,32).
  - *Boca sob o bigode* (Noel): segundo corte, só para o que é bem escuro; os cantos ficam nivelados com os olhos.
  - *Boca larga* (macaco): os cantos vão até o fim da linha pintada (`mouthEnd`). O corte mudou só para boca com
    mais de 1,3 vez a largura humana encaixada: nada é apagado nos 10% de cada ponta (era o rasgo), o corte segue o
    vinco com pele à frente dos dois lados (no focinho o queixo recua) e os dentes de cima descem meio centímetro da
    referência. Na boca que já vem aberta (palhaço) só os cantos mudam.
  - *Pálpebra a meio caminho*: a folha parte da beira do olho, não da pele, e a de cima parte mais alta onde a reta
    do morph entraria na pele. Escondida na pele em 0,3 / 0,5 / 0,7: era 29 a 42% / 16 a 25% / 8 a 18%; ficou até 3,5 / 5 / 6,4%
    (5 desenhos, de frente). Levantar também a de baixo foi testado e descartado: virava um filete solto sob o olho.
  - *Pálpebra vista de lado*: fechada, ganha uma saia em volta que fecha o vão até a pele. Globo à mostra nos mesmos 5
    desenhos, a ±0,5 e ±0,9 rad: até 1.490 pixels; ficou 0 em quatro e 52 no pior ângulo do anime. A de cima agora
    faz 95% do caminho e a de baixo 5% (era 86 e 20): o filete sob o olho afinou. Nascer rente à pele tirava o
    filete, mas soltava lascas a meio caminho; descartado.
  - *Dentes na boca larga*: o arco ocupa 80% da largura (inteiro, saía pelos cantos) e o fundo escurece mais devagar com a
    profundidade. Macaco de frente, boca toda aberta: 549 pixels de dentes; ficou 7.306. O fundo não é mais preto.
  - *Ave com os pontos à mão*: a mandíbula perde força pela distância andada na malha, não só pela altura, e a cor da
    pálpebra vem da pele colada ao olho. Na águia (busto), arestas esticadas mais de 3 vezes: 238; ficou 0. A pior
    era 22,9 vezes; ficou 2,8. O bico abre o mesmo tanto (0,32 da distância entre os olhos). O peito
    andava 0,42 com ele; com o alcance mais curto (meio bico, em vez de um bico inteiro) ficou em 0,04.
  - *Olho com o branco pintado da cor da pele* (anime): a medida parava na íris e sobrava olho pintado ao lado da
    pálpebra fechada. Agora vai até o risco escuro da beira, e nesse lado o globo mostra branco, não o risco.
    Olho à mostra com a pálpebra fechada, a −0,9 e −0,5 rad: 40 e 26 pixels; ficou 0 nos cinco ângulos medidos.
  - *Ave reconhecida sozinha* (`openBeak`): olhos mais afastados que os de gente só contam se a FORMA mostrar um bico
    aberto entre eles (avança, tem um degrau para dentro embaixo, e o degrau termina num canto de cada lado). Em 51
    modelos só a águia (busto) mudou. Bigode saliente (Noel) também faz degrau, mas ele não termina num canto.
  - *Linha sob o olho no meio da piscada*: a pálpebra de baixo agora parte de trás do globo e só chega à pele no fim. Pixels
    dela à mostra em 0,3 / 0,5 / 0,7, no anime: 1.326 / 2.072 / 2.448; ficou 0 / 0 / 17. Em cinco desenhos o pior caso era 447
    (antes, 3.583). O olho fechado não muda. Esses 447 eram a folha de baixo saindo pela pele perto da boca (Azul de orelhas
    grandes); ela agora parte mais de trás e mais de baixo, e ficou 0 / 0 / 0.
  - *Cinco fotos novas, da foto ao `/obs`* (policial, menino de óculos, touro, onça e gorro): na 0.7.18 uma saía boa, duas
    montavam com erro e duas ficavam sem rosto, com aviso. Corrigido nas duas que erravam:
    - O canto da boca seguia a linha escura até a armação dos óculos (ou o bigode). Agora, se a linha avança, o canto não
      vai com ela; a exceção é a boca já aberta, em distância curta.
    - Armação e sobrancelha grossa se emendavam na íris, e a medida do olho desistia ou crescia para cima. Se isso
      acontece num dos olhos, os dois são medidos sem o que está bem à frente deles. Os 12 bustos de antes não mudaram.
  - *Bico que cobre a boca* (`behindBeak`, águia de corpo inteiro): a pintura escura embaixo dele é o pescoço (0,76 da
    distância entre os olhos atrás da ponta; nos rostos certos, até 0,52). Agora avisa em vez de montar ali.
  - *Olho de desenho sem branco, ou com branco quase da cor da pele* (gorro, menina): íris chapada e escura, de outra cor que a
    pele, conta como olho mesmo sem pupila preta; sombra em degradê não. Em 62 modelos só o gorro passou a ser achado, sem
    rosto falso novo.
  - *Gola e corpo sob o queixo* (`keepToChin`): a mandíbula perde força pela distância andada na malha a mais que a reta, como
    no bico. O corte da boca segue a linha pintada quando não há vinco (`findCrease`).
    A folga antes de perder força é maior quando a boca vem fechada: o fundo do queixo já dá uma volta de 2, ficava parado e
    furava o queixo que descia (homem barbudo importado). Com a boca aberta no modelo o corte segue apertado, senão o corpo estica.
  - *Olho de cor única, bem diferente da pele* (`followPaint`, cabeça azul de olho vermelho): o contorno encaixado cobria só a
    metade de cima, e a piscada deixava uma faixa vermelha. Agora ele vai até onde a cor acaba e o globo leva a pintura. Só
    quando a cor do olho e a da pele diferem 40 ou mais em Lab (a, b), nos dois olhos: nos 20 bustos de prova nada mudou.
  - *Dentes da boca larga*: de baixo é o dente que anda com a mandíbula. Pela altura, canino e molar de baixo ficavam metade em
    cada arcada e apareciam esticados (porco, macaco).
  - *Rasgo na bochecha* (`easeTears`): vale para todos os rostos, menos na beira da boca e das pálpebras.
  - *Mais cinco fotos novas, da foto ao `/obs`* (menino de camiseta, menina, porco, monge e vaca): uma saía quase boa, três com
    erro e uma sem rosto, com aviso. Corrigido:
    - Menina: o detector de gente punha os lábios no queixo. Se a boca pintada é alta e a linha entre os lábios lidos cai fora
      dela, vale a pintura (`missesMouth`).
    - Monge: olho fechado na foto era lido como aberto, acima do cílio. Só pele entre as pálpebras e um traço de cílio logo abaixo
      (`closedLash`) levam os pontos para o cílio, e a cor da íris fica a de fábrica.
    - Um olho medido com menos de 0,88 da largura do outro é espelhado do outro.
  - *Manchas vermelhas e um dente sob o nariz* (visto pelo Flavio no homem ruivo, com a cabeça erguida). Duas causas, em `face-rig.ts`:
    - A limpeza das dobras atrás dos lábios tirava também a pele sob o nariz, que de frente fica atrás dele, e abria um buraco.
      Agora fica o que está à frente dos lábios ou que se vê de baixo.
    - Gengiva, raiz dos dentes e fundo da boca eram postos atrás da "frente" do rosto, que ali é o nariz, e só com o rosto parado.
      Agora ficam atrás dos lábios, também com o lábio erguido, e a raiz escondida dos dentes de cima não é desenhada.
    - Medido em 24 rostos, de frente e 23° de baixo, em repouso, falando e de boca aberta: pontos do interior da boca acima do
      lábio, somados, foram de 2.934 para 35 (todos no porco). Teste novo em `tests/rosto.ts` ("nariz saliente").
  - *Olho e boca realistas*:
    - Foto de gente com os 68 pontos guarda no globo o olho da própria foto (`ownIrises`), em vez do olho de fábrica. Estátua, ou
      íris achada num olho só, segue com o de fábrica.
    - Os dentes de cima descem um pouco e aparecem no sorriso; a língua descansa atrás dos de baixo.
    - Boca que já vem aberta: abrir a mandíbula não puxa mais mãos e corpo (`keepToChin` também com `gap`).
    - Bicho de frente (vaca, burrinho) é achado pela pintura e pela forma (`beastFace`), quando o detector de gente não acha
      rosto ou acha um torto (`crooked`). Nos 62 modelos de teste, nenhum rosto achado por engano.
  - Limites: ave de bico fechado pede os pontos à mão. A onça também: o 3D dela saiu sem mandíbula, e só gerando de novo. Na vaca
    o queixo entra no avental com a boca toda aberta. No porco sobram riscos sob a boca. Na menina sobra uma dobra na bochecha ao
    sorrir. Com o lábio de cima muito erguido aparece bastante gengiva.
  - *Página da mesa*, com quatro bustos (humano, águia, anime e menino): personagem escolhido na biblioteca, arquivo
    enviado por WebRTC e montado em `/mesa/tela`. Peças, cores e morphs idênticos aos do Studio; boca, pálpebra e sorriso
    mandados a 0,8 chegam a 0,8, e sem pacotes o rosto volta ao repouso. Foi na mesma máquina, com o relé simulado e
    sem câmera: a conexão pela internet entre dois PCs não foi testada aqui.

  - *Criaturas reconhecidas sozinhas* (`creature-face.ts` + `worker-3dgen/face_points.py`, só no app do PC). Quando nem o
    detector de gente nem o de desenho acham rosto, o motor usa a rede de visão que já vem no Hunyuan3D-2mini (DINOv2, sem
    download novo) e procura no modelo as mesmas partes das quatro criaturas de fábrica. O navegador fotografa a volta
    inteira, acha para onde a cabeça olha, refaz de perto em cinco vistas e leva os pontos à malha. Custa 7 a 14 s e 3,7 GB
    de placa, só nesses casos; com a placa ocupada ou sem a rede, segue como antes (marcar à mão).
    Medido: arqueiro réptil com a cabeça virada 54° (e a versão gerada dele), águia, dino, lobo e onça de fábrica montam
    sem clique. Barco, baú, casa, caminhão, carro e carruagem são recusados (semelhança até 0,35; bichos aceitos, 0,38 ou mais).
  - *Focinho.* Fundo da garganta fechado (via-se o cenário através da cabeça). Borda do corte em pedaços é emendada: a onça
    e a ave de fábrica abriam a boca quase sem interior. Marca na borda do olho ainda acha o globo, e um globo achado ajuda a
    achar o outro. Focinho comprido sem globo esculpido fica neste rig, com os olhos parados; o de gente rasgava a cabeça.
  - Limites: crocodilo, jacaré, cavalo, carpa e burrinho de corpo inteiro ainda pedem os pontos à mão. Bocarra que já vem aberta
    também: é recusada de propósito, porque a fala esticaria uma cortina de pele. Nos 20 bustos de teste nada mudou (40 fotos).

## Pronto para entregar

Uma mudança no caminho ao vivo só está pronta quando:

1. `npm run build` passa.
2. Foi exercitada em `/obs` com perfil de navegador limpo, não só no Studio.
3. Continua certa depois de recarregar a página e de reabrir o app.
4. Foi testada sem rosto na câmera e sem modelo.
5. O relato diz o que foi medido e o que ainda depende do PC do Flavio.

## Fontes

- [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker)
- [Chromium: detecção de janela coberta no Windows](https://chromium.googlesource.com/chromium/src/+/master/docs/windows_native_window_occlusion_tracking.md)
- [Fórum do OBS: câmera em Browser Source](https://obsproject.com/forum/threads/cant-get-mediastream-permissions-in-browser-source.143858/latest) (relatos de usuários, não documentação oficial)
- three-vrm 3.5.4, `VRMUtils.rotateVRM0`: gira apenas modelos com `metaVersion` 0

**Dentes, língua e íris (0.7.29).** A receita ganhou `look` (tipo, tamanho, cor e sombra dos dentes; com ou sem língua; com ou
sem íris), escolhido no painel do rig e aplicado ao remontar; o `/obs` reconstrói igual. A língua agora é uma malha fechada, com
o morph `tongueOut`. O MediaPipe não mede a língua: `live.tongue` (0 a 1) a põe para fora quando `jawOpen` passa de 0,45 e chega
inteira em 0,75. É uma regra, não uma leitura: língua para fora com a boca pouco aberta não é reproduzida. O reflexo pintado na
textura de um olho de uma cor só é apagado na montagem (`withoutGlint`), porque o brilho em 0 não o tirava; ainda sobra uma marca
leve. No focinho, a língua não tem `tongueOut` e o olho esculpido não perde a íris.

**Piscada com a cabeça erguida (0.7.30).** `blinkAtLevel` (face-smoothing.ts) traz a leitura de `eyeBlink` ao que seria com a
cabeça reta, pela inclinação da cabeça no próprio quadro (a partir da pose de repouso, se calibrada). Medido em renders do rosto
modelo, de -20° a 25°: o olho fechado fechava de 88% a 100% e passa a 100% em todos; o olho aberto saía até 52% fechado a 25° e
passa a no máximo 32% (`tests/olhar.ts`; `LID_SHUT` desceu de 0,66 para 0,62, a menor leitura de olho fechado de frente). De 30° em diante o MediaPipe lê aberto e fechado quase igual (0,41 e 0,47) e nada resolve. Os números vêm
de um rosto só, em render: falta medir em pessoa.

**Formas da boca lidas fraco (0.7.34).** Com cada forma ARKit a 100% no rosto modelo, o MediaPipe lê sorriso 0,91, bico 0,95 e
queixo 0,81, mas o "o" da fala (`mouthFunnel`) 0,18, canto para baixo 0,18, boca esticada 0,49, lábio de cima erguido 0,61 e
bochecha (`cheekSquint`) 0. `READ_GAIN` (face-smoothing.ts) multiplica essas formas por 1,5 a 2, e a bochecha passa a subir com
o sorriso (`CHEEK_WITH_SMILE` 0,6). O ganho para em 2 porque a medida é de um rosto só, em render: falta medir em pessoa.
O "o" da fala para em 0,45 (`FUNNEL_MAX`, 0.7.35): a 0,7, em 4 personagens, virava bico e mostrava dente.

**Meio sorriso lido pela metade (0.7.82).** O sorriso inteiro chega (0,80 a 0,91), mas o de boca fechada não: em renders de
4 personagens humanos com `mouthSmile` a 25, 50, 75 e 100%, o MediaPipe leu 0,08, 0,39, 0,65 e 0,80 (média). Suavização,
calibração e morph não perdem nada. `smileFull` (face-smoothing.ts) aplica `v * (1,5 - 0,5 v)` só em `mouthSmileLeft/Right`:
0,39 vira 0,51 e 0,65 vira 0,76; perto do zero multiplica por 1,5 no máximo, para o tremor não virar sorriso (parado, falando
"o" e "a", piscando e bravo, o sorriso fica em 0,007 ou menos). A piscada e a mandíbula durante o sorriso seguem usando a
leitura crua. O sorriso de 25% continua fraco. Falta medir em pessoa, durante a fala e com câmera real.
Câmera (0.7.35): `startWebcam` pede `frameRate: { ideal: 60 }` e o laço usa `requestVideoFrameCallback` onde existe.
Fundo enviado (0.7.36): o motor recusava receita acima de 64 mil letras, e a imagem vai dentro dela. Foto grande
aparecia no Estúdio e não chegava ao `/obs`, nem os ajustes seguintes. Limite do motor em 1,5 milhão; a imagem é
guardada com até 1920 px e menos de 900 mil letras (`parseLive`). Na web a imagem enviada segue não indo ao OBS.
Mesa (0.7.36): personagem sem rosto montado tem o rosto achado na página do jogador antes de ser apresentado.
Medido num PC só, sem câmera: 8 personagens em 1920x1080 a 59,9 qps; ao entrar alguém, engasgos de até 367 ms.
Tentado e adiado (0.7.36): montar o rosto do Estúdio no Worker. Ao remontar com outra aparência, a anatomia
antiga ficava na cena (`applyRecipeOffthread` não substitui o que já existe); o Estúdio segue travando na montagem.
Montagem do Estúdio no Worker (0.7.37): `applyRecipeOffthread` passou a mandar a malha original e a instalar pelo
mesmo `install` da página; o `AvatarCanvas` usa esse caminho no Estúdio, no `/obs` e na mesa. No painel, pedidos
feitos durante uma montagem se juntam na seguinte (`pending`/`running` em `FaceRigPanel`). Medido com a cabeça
leve de teste: maior intervalo entre quadros ao remontar 783 a 817 ms antes e 800 a 817 ms depois, ou seja, sem
ganho ali; sobra uma tarefa de 0,8 s na tela principal, ainda não localizada. Falta medir com personagem pesado.
Medido depois no PC do dono, com placa (ruivo, 28.826 vértices, 6 repetições): maior parada 1.938 a 2.260 ms na
0.7.36 e 114 a 224 ms na 0.7.37; tempo total até a troca 1,96 a 2,29 s antes e 2,20 a 2,44 s depois. O que sobra
é o primeiro desenho da malha nova (`WebGLRenderer.render`); os 0,8 s acima são provavelmente isso sem placa.
Quadro (0.7.39): `shoulderLine` no `AvatarCanvas` põe o corte de baixo na altura dos ombros (boca menos 1,6 vez a
distância olhos-boca, sem passar do fim do busto), igual no Estúdio e no `/obs`. Mesa (0.7.39): a esfera envolvente
vem do Worker; pior intervalo com 3 entradas de 250/167/134 para 117/117/117 ms, uma rodada de cada lado.
Pescoço (0.7.40): `neck-bend.ts` deixa os ombros parados e dobra o pescoço no shader de vértice (`uNeckUndo`, uma
matriz por quadro em `scene.onBeforeRender`, sem alocar). Vale no Estúdio, no `/obs` e na mesa; não no VRM. O material
criado depois de `settle()` não entra: quem trocar material do rosto tem de chamar `bendNeck` de novo. Custo por
quadro medido depois no PC do dono (RTX 5060 Ti, 1920x1080, 2 personagens): mediana 0,5 a 0,6 ms com e sem a dobra,
p95 0,6 a 0,9 nos dois. Doze controles do Estúdio mexidos depois de montado: nenhum material ficou sem a dobra.
Pescoço (0.7.91): a altura sozinha girava ombreira, aljava e capa de busto sem pescoço (relato do dono com a câmera,
2026-12-28, tabaxis). `headMap` monta uma vez, ao montar o rosto, uma grade 3D pela ligação da malha (rosto 1, base 0),
lida no shader como textura 3D (`uNeckMap`); `turnAtNeck` gira a raiz em volta do pescoço, sem alocar por quadro.
Custo: 0,1 a 0,25 s por montagem, 1,2 s com 1 milhão de vértices (pode ir ao Worker). Mesa com 2 personagens no PC do
dono: 59,9 quadros por segundo e p95 de 17 ms, igual à 0.7.90. Quadro (0.7.91): o enquadramento desloca a imagem
(`setViewOffset`), não a câmera, que passava a ver o personagem de lado; `faceYaw` tira a frente do valor do meio de
três linhas. Não visto: câmera de verdade e o navegador do OBS (textura 3D é WebGL2 básico, que o three já exige).
Simulado com o filtro atual, desenho a 60: câmera a 15/30/60 quadros entrega 77/88/93% da fala a 3 Hz com 57/41/28 ms
de atraso. Falta medir com câmera real.
Sobrancelha e olhar não foram tirados dessa medida (o render não os mostra como um rosto de verdade). `tests/olhar.ts`.


**Pelo (0.7.95).** O pelo dos felinos é só desenho (`fur.ts`, 28 camadas instanciadas), montado na página depois do
Worker, igual no Studio e em `/obs`. Custo medido: 1 ms a mais por quadro em placa dedicada, 7 ms a mais com dois
felinos em vídeo integrado. Sem aceleração de vídeo ele fica de fora (`softwareGl`). Desde a 0.7.96, quadro acima de 22 ms por 3 s
seguidos corta as camadas pela metade e depois tira o pelo (`thinFur`); falta medir isso em placa fraca.

**Répteis (0.7.97).** Membrana do olho na piscada rápida (`eye-film.ts`, dirigida por `eyeBlinkLeft/Right` em
`onBeforeRender`, sem alocar por quadro) e grão emprestado do lado nítido (`twin-skin.ts`), ambos levados do Worker
para a página por `rig-offthread.ts`. O limite do pelo passou a usar a média do tempo de quadro. Falta medir os
quadros por segundo com isso em placa integrada.

**Barba (0.7.98).** Barba comprida achada sozinha (`beard.ts`), presa ao queixo no rig e virando com a cabeça em
`neck-bend.ts`; o balanço da ponta (`beardSway`) roda em `scene.onBeforeRender` com passo fixo, sem alocar. Vale
igual no Estúdio e em `/obs` (diferença 0 em dois barbudos). Bigode e barba curta seguem o rosto de referência.

**Espécie sozinha (0.7.99).** A montagem automática escolhe felino, réptil, canino, ave ou herbívoro e os óculos
pela rede de visão local (`face_points.py`, `creature-face.ts`), sem ponto nem escolha à mão; a escolha do usuário,
quando existe, vence. Nada disso roda por quadro: acontece uma vez, na montagem.
