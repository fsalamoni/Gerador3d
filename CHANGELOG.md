# Changelog

Datas no formato AAAA-MM-DD. "Funciona sem ligar nada" = não precisa de GPU nem chave.

## 0.7.111 — 2026-12-31 (o "Padrão" de Olhos e boca não apaga mais o fundo)

- Erro da 0.7.110: com o fundo em cartão próprio, o botão "Padrão" de "Olhos e boca" continuava a apagar o fundo
  escolhido (o Desfazer trazia de volta). Agora ele guarda o fundo.
- Biblioteca: a ordem diz que é pela criação ("Criados por último primeiro", "Criados primeiro"), já que o cartão mostra
  também a última revisão; na ordem por nome, personagem sem nome vai para o fim.
- Sabido e não mexido: em janela muito estreita (390 px) a barra lateral fixa espreme o conteúdo.

## 0.7.110 — 2026-12-31 (desfazer o enquadramento na hora, ordem da Biblioteca, fundo em cartão próprio)

- Estúdio: Desfazer e Refazer que só mudam o enquadramento (aproximar, mover, girar) aplicam na hora, sem recarregar o
  personagem (`stepRecipe`). Antes o personagem aparecia uns segundos sem o rosto montado. Medido no PC do dono com o
  Tabaxi preto: 4,1 s antes, 0,1 s depois. Qualquer outra mudança desfeita ainda recarrega.
- Biblioteca: ordem da lista ao lado da busca (mais recentes, mais antigos, por nome); a escolha fica guardada no
  navegador do app. Não muda o personagem nem vai ao OBS.
- Estúdio, Enquadramento: cada controle mostra o valor (aproximação e posição em %, giros em graus).
- Estúdio: o "Fundo" saiu do cartão "Olhos e boca" e ganhou cartão próprio.
- Não testado: câmera real e OBS de verdade.

## 0.7.109 — 2026-12-31 (Configuração com um botão, todo personagem de frente, girar só o corpo)

- Configuração com um botão só ("Iniciar configuração"): o app examina o PC (placa, driver, disco, o que já existe),
  mostra o que vai instalar com o tamanho, pede a permissão uma vez e instala tudo em sequência (`GET /api/local/setup`,
  alvo `setup` no provision). Os modelos baixam já na instalação, e não mais na primeira criação. Depois a tela lista
  "Instalado" e "Não instalado" com o motivo de cada parte (sem placa NVIDIA, placa de 6 GB, driver antigo, disco).
  Falha no meio fica guardada em `setup.json` e vira "Tentar de novo". Escolhas manuais foram para o "Avançado".
- Painel: o aviso "Falta instalar uma parte" só aparece quando há o que instalar ou algo que a pessoa resolve; em PC
  sem placa NVIDIA ele não sumia nunca.
- Todo personagem de frente também quando vem pouco virado (entre 3 e 25 graus): a direção sai da simetria da cabeça
  (`headAcross`, em `whole-head.ts`). Custa de 0,2 a 0,4 s ao abrir. Quem foi acertado à mão com "Girar" nessa faixa
  precisa zerar o giro.
- Estúdio, Enquadramento: "Girar só o corpo" (`view.body`, até 60 graus), com a cabeça parada; o controle anterior
  passou a se chamar "Girar o personagem inteiro". Vale no OBS e no Desfazer. Não age em VRM nem em modelo sem rosto
  montado; "Centralizar" zera os dois giros; o GLB exportado não leva os giros.
- Não testado: instalação de verdade em PC limpo, placas reais de 6 e 8 GB, internet lenta; câmera real e OBS de verdade.

## 0.7.108 — 2026-12-31 (cabeça inteira e de frente, girar o personagem)

- Cabeça inteira (`whole-head.ts`, novo): de uma imagem quase de perfil o gerador inventa o lado que não vê, liso e sem
  olho (Lagarto arqueiro do dono). Ao abrir ou montar o rosto, quando um lado da cabeça vem sem pintura e o outro é bom,
  o lado bom é espelhado, forma e cor, e cabeça e corpo ficam de frente. O arquivo não muda: a medida vai na receita
  (`landmarks.whole`), chega ao OBS, entra no Desfazer e, desfeita, não volta sozinha.
- Recusa e fica como veio: dois lados pintados, falta pequena (cicatriz, tapa-olho), lados que não são espelho em forma,
  modelo com ossos ou expressões próprias, várias texturas, arquivo deitado. Nos 50 personagens com rosto da biblioteca
  do dono só o lagarto passa do corte (0,45; o seguinte 0,31; corte 0,38).
- Estúdio, Enquadramento: "Girar o personagem" (até 90 graus para cada lado), para acertar à mão quem veio um tanto de
  lado. Fica em `view.turn`, então vale no OBS e no Desfazer. A câmera e as luzes dão a volta; rig e pescoço intocados.
- Teste novo: `tests/cabeca.ts` (17), mesmo comando dos outros.
- Sobra: inclinação de uns 1,5 graus da cabeça do lagarto; faixa de pintura fraca no meio do queixo, que é do original;
  GLB/VRM exportado do personagem refeito não conferido. Sem câmera real nem OBS de verdade.

## 0.7.107 — 2026-12-31 (fios da barba com a expressão, dentes de trás, data da revisão)

- Barba comprida (`face-rig.ts` `BEARD_STIR`, `beardLock`): os fios se mexem com a expressão. Abrem no riso, se juntam
  no bico e se soltam um pouco quando a boca abre. Vai tudo nos morphs, na montagem do rig; nada a mais por quadro.
- Barba grossa (`beard.ts`): a lateral vira com a cabeça sem esticar a pintura (Papai Noel).
- Répteis (`muzzle-rig.ts`): o olho fechado cobre também o brilho pintado no alto do olho (dragão dourado).
- Boca comum dos humanos (`face-rig.ts`): os molares de baixo, que com a boca bem aberta pareciam papel amassado, ficam
  lisos e com a largura de antes; o forro da boca escurece perto dos cantos, onde aparecia uma ponta vermelha por cima
  do bigode. Muda o interior da boca de 42 dos 58 personagens do dono; pele e olhos iguais.
- Biblioteca: "Última revisão" só aparece quando é posterior à criação (18 personagens mostravam revisão anterior).
- Sobra: pedacinho cinza na base da barba do Papai Noel com a cabeça bem virada; ponta do canto da boca do anão careca
  escureceu, mas não sumiu; pálpebra de réptil parece adesivo com ampliação de 3 vezes; retalhos no lenço dos tabaxis
  vêm da pintura do modelo. Sem câmera real nem OBS de verdade.

## 0.7.106 — 2026-12-30 (barba vira com a cabeça, boca do kobold, felinos)

- Barba (`beard.ts`): a barba comprida vira inteira com a cabeça. Mechas separadas do queixo por um vão escuro, a ponta
  de tranças longas e a borda da silhueta não ficam mais presas ao corpo; a roupa atrás fica parada. Medido antes: em
  6 de 10 personagens com barba do dono alguma parte ficava com o corpo ao virar a cabeça 30 graus.
- Répteis (`muzzle-rig.ts` `mouthEnds`, `face-rig.ts`): em réptil de cara chata os cantos da boca vão até o fim da linha
  pintada (o kobold abria só uma fresta) e o beiço de baixo dobra para dentro com a cor da pele antes de virar gengiva.
- Felinos (`face-rig.ts`): dentes da frente miúdos, iguais e em fileira, com vão antes da presa; o olho fechado não
  deixa mancha amarela ou escura na pálpebra.
- Conferido: `tests/rosto.ts` 408, ombros 27, painel do rig 14, mesa 22, reajuste 10, transmitir 17, painel 11. No PC
  do dono só mudam os personagens de barba, os 7 répteis e 2 tabaxis; a estátua de barba cacheada fica idêntica.
- O teste "painel reaberto restaura" falhou uma vez: lia a primeira cor da tela 2,2 s depois de abrir, e com o modelo
  ainda carregando essa era a cor dos dentes. Agora espera o editor de material aparecer.
- Sobra: recorte pequeno na borda lateral da barba do Papai Noel; kobold leva cerca de 390 ms a mais para montar;
  presas do tabaxi cortadas pelo lábio no sorriso. Sem câmera real nem OBS de verdade.

## 0.7.105 — 2026-12-30 (data e hora nos personagens da Biblioteca)

- Biblioteca: cada personagem mostra "Criado em" com data e hora e, quando o rosto já foi salvo, "Última revisão em"
  (o `savedAt` da receita). Pedido do dono.
- "Reconhecido como: X" volta ao reabrir o personagem: o tipo reconhecido na montagem automática vai na receita
  (`seenAs`, opcional).
- Conferido: teste da tela da Biblioteca com a data de criação (largo e estreito) e teste da receita em
  `tests/rosto.ts`. A linha "Última revisão" não tem teste automático.

## 0.7.104 — 2026-12-30 (bichos de desenho: olhos nas narinas, boca que rasgava, pálpebra da raposa)

- `face-landmark-detect.ts`: quando os "olhos" achados pela rede são na verdade narinas (jacaré de desenho), procura os
  olhos pintados perto e usa a boca da rede se for mais larga. `painted-face.ts` ganha o parâmetro `near`.
- `face-rig.ts`: a pele que segue o olho para antes da linha do lábio (`eyeReach`), então a boca larga do sapo abre em
  curva sem rasgar; segunda chance para pupila grande; forro recuado para dentro da bochecha em cara larga.
- `painted-eye.ts` (`blackEyes`) e `muzzle-rig.ts`: olho todo preto de desenho (raposa) fecha inteiro; cor da pálpebra
  tirada da pele logo abaixo do olho.
- Medido no PC do dono: 55 dos 58 personagens da biblioteca (cópia) com geometria idêntica à 0.7.103; os outros 3 mudam
  pouco e nenhum piora em repouso, boca aberta, piscada e sorriso.
- Sobra: lascas verdes nos cantos da boca aberta do jacaré; borda de cima da boca do sapo quase reta e bochecha que
  enruga; pálpebra da raposa cinza em vez de laranja. Depois do último ajuste (limite de tamanho de 0,20 para 0,14) só 6
  dos 125 modelos de estudo foram remontados.
- `tests/rosto.ts`: 397 (5 novos). Sem câmera real.

## 0.7.103 — 2026-12-30 (espécie de bicho em estilo desenho)

- `worker-3dgen/face_points.py` (`TOON`): segundo jogo de pesos de felino, réptil e canino, ensinado também com figuras
  de desenho geradas para isso. Por vista vale o maior entre a nota de antes e a nova menos 0,35, então nenhuma nota
  baixa. Vale só para personagem montado do zero; receitas guardadas não mudam.
- Medido no PC do dono: em 15 figuras inéditas, 4 de 4 répteis reconhecidos e nenhuma espécie errada (raposa e leão
  seguem Humano); com o grupo da figura fora do ensino, répteis de desenho 5 para 19 de 34, caninos 7 para 11 de 25,
  felinos 14 de 23 igual, falsos 1 igual. Cerca de 4 em 10 répteis de desenho ainda saem Humano. Nos 58 da biblioteca
  (cópia) nenhum muda de espécie; a folga de 0,35 foi escolhida olhando esses 58, então eles não são prova independente.
- Efeito colateral: gato de desenho liso, quando reconhecido como felino, ganha pelo nas orelhas.
- `desktop/tests/test_engine.py`: 66 de 66 (2 novos, que pedem numpy). Sem câmera real.

## 0.7.102 — 2026-12-30 (aviso de versão nova, bochecha redonda, pálpebra de ave, forro da boca do réptil)

- `desktop/update.js` (novo) + `main.js` (`offerUpdate`): ao abrir, o app consulta uma vez o Release público mais recente
  e, se houver versão maior, mostra "Saiu a versão X" com "Baixar agora" (abre a página do Release) e "Depois" (não
  repete até sair outra). Não baixa nem instala sozinho; sem internet fica quieto. `node desktop/update.js`: 9 de 9.
  Conferido numa cópia de teste do app com versão forjada; não conferido sem internet nem dentro do pacote instalado.
- `muzzle-rig.ts` (`held`, `inside`): em cara de bochecha redonda, o que está ao lado da boca fica com a cara e o forro
  acompanha o beiço (dragão de desenho: a bochecha abaixo do canto descia 0,342 e o forro 0,273 larguras de boca; agora
  os dois abaixo de 0,05).
- `painted-eye.ts` (`ringTones`): a pálpebra de ave usa a cor da pele em volta, por direção (coruja manchada, riscos na
  águia de desenho).
- `painted-eye.ts` (`globesMissed`, `mirrored`): crocodilo fecha os dois olhos na piscada.
- `muzzle-rig.ts` (`FLESH`, `wetness`): no réptil o forro da boca clareia para carne conforme abre (morph de cor em
  `jawOpen`); fechada continua escuro. O GLB exportado não leva essa mudança de cor.
- Fica de fora: dragão de desenho ainda reconhecido como Humano; a faixa cinza no bico do corvo e os pontos na barba do
  anão careca a 70 graus estão na pintura do 3D, não no rig.
- Conferido: `tests/rosto.ts` 392 e demais baterias; no PC do dono, 51 de 58 personagens da biblioteca idênticos à
  0.7.101 e só os 7 répteis mudam (repouso e piscada iguais). Sem câmera real.

## 0.7.101 — 2026-12-30 (olho redondo de ave, raposa, boca de crocodilo e lagarto)

- `painted-eye.ts` (`roundEyes`) + `muzzle-rig.ts`: ave fecha o olho pelo círculo da íris pintada, que passa do globo
  esculpido (na coruja, 41 de 192 pontos do olho ficavam descobertos); sem círculo claro (corvo) fica como antes.
- `muzzle-rig.ts`: pintura que serve num olho só não basta, os dois fecham com a pele em volta (raposa); réptil de boca
  mais larga que a distância entre os olhos, com cantos marcados à mão, usa a boca de bicho (`muzzleFrame(lm, scaly)`).
- `creature-face.ts` (`aboveFold`): a dobra do papo não vota como canto da boca (crocodilo parado de boca aberta,
  lagarto abrindo no lugar errado).
- `muzzle-rig.ts`: em bochecha redonda, bem mais larga que a boca (dragão de desenho, tigre, rato), o corte para no
  canto da boca em vez de derrubar meia bochecha com a mandíbula; olhão de desenho fecha inteiro, com pálpebra lisa
  (`roundEyes(..., huge)`).
- `FaceRigPanel.tsx`: depois da montagem automática o painel diz "Reconhecido como: X. Não é? Clique no tipo certo."
- `local_server.py` + `GeneratePage.tsx`: quando a alta qualidade cai para o TripoSR, o trabalho grava `fallback`
  (missing, memory, error) com a frase do motivo, e a tela oferece "Tentar de novo em alta qualidade" ou "Abrir a
  Configuração". Falta de memória de verdade na placa não foi testada, só simulada.
- Conferido: `tests/rosto.ts` 382, `test_engine.py` 64 de 64, demais baterias, `tsc` e builds. No PC do dono, os 58 personagens já montados têm
  geometria idêntica à da 0.7.100; 66 de 67 modelos de estudo remontam do zero (o outro não tem rosto e o app avisa).
- Limites: dragão de desenho ainda tem abas escuras nos cantos da boca aberta e entra como Humano; pálpebra manchada na coruja,
  com riscos na águia de desenho e clara no crocodilo; cunha preta no canto da boca do lagarto; pontinhos pretos na
  barba do Anão careca a 70 graus. O app não avisa de versão nova: quem recebe o instalador atualiza à mão.

## 0.7.100 — 2026-12-30 (aves, orc, troll e download que continua)

- **Regressão da 0.7.99 corrigida:** com as cabeças de referência novas, um papagaio montado do zero ficava com a
  boca na testa (`beakTip` agora acha a ponta de bico largo, sem crista).
- `creature-face.ts` (`hookBeak`): em coruja, corvo, papagaio e aarakocra a boca começa na raiz do bico, e não só na
  ponta; `jawOpen` 1,25 no bico curto.
- `muzzle-rig.ts` (`sideTusks`): presas grandes por fora dos cantos (orc) ficam inteiras; o corte para antes delas e a
  pele ao lado cede aos poucos.
- `face-rig.ts` + `painted-eye.ts` (`amberEdge`): olho âmbar em pele cinza (troll) tem a pálpebra cobrindo o olho; os
  dois olhos decidem juntos (corte 25; o troll dá 34, o segundo rosto mais alto 14).
- `painted-face.ts` (`underLip`): boca lida no contorno do lábio de cima (anão de lábio escuro) desce para o traço.
- `local_server.py` (`_download`): baixa para `.part`, confere o tamanho, tenta mais 4 vezes seguindo de onde parou
  quando o servidor deixa; arquivo cortado não ganha mais o nome final. Vale para os zips de código e o Blender, não
  para o pip nem para os pesos dos modelos.
- `SetupPage.tsx`: o tamanho do download diz uns 20 GB (medido), não 3 a 13.
- Conferido: `tests/rosto.ts` 373, `test_engine.py` 61 de 61, demais baterias, `tsc` e builds. No PC do dono, 57 de 58
  personagens já montados ficam com geometria idêntica à da 0.7.99 (o outro não tem pontos e não monta em nenhuma).
- Limites: tucano e aarakocra não refotografados com o código final; pálpebra da coruja cobre só parte do olho; risco
  cinza na ponta do bico do corvo; manchas escuras na barba de dois anões com a cabeça virada mais de 45 graus.

## 0.7.99 — 2026-12-30 (o app reconhece a espécie sozinho; instalação num clique)

- `face_points.py` + `face_heads.npz` (40 KB, médias de 19 cabeças de estudo) + `creature-face.ts`: a mesma rede de
  visão que acha os pontos do rosto diz se a figura é felino, réptil, canino, ave ou herbívoro e se usa óculos.
  `AvatarCanvas.tsx`, `FaceRigPanel.tsx` e `MesaPlayerPage.tsx` aplicam a espécie e a aparência quando o usuário
  ainda não escolheu. Herbívoro ganha dente chato.
- `muzzle-rig.ts`: sulco raso não vira boca aberta; olho oval pintado é tratado como olho.
- `backends.py`: cor em placa de 8 GB (`minVramGb` 12 para 8, fatiamento e folga de memória), recorte que não apaga
  ombros e corpo, e 7,5 GB de cópias a menos no download dos modelos de cor.
- `local_server.py`: `jobs.json` gravado com nova tentativa quando outro programa o segura; instalação recusa
  começar sem espaço em disco (507, com os GB que faltam); limite por etapa de 30 min para 2 h e mensagem de erro
  que diz o que fazer.
- `SetupPage.tsx`: um clique instala a parte básica e, com placa de 8 GB ou mais, segue sozinho para a de cor e alta
  qualidade; textos de 12 GB corrigidos para 8; some o "opcional". `GeneratePage.tsx`: números medidos.
- Medido no PC do dono: montagem sozinha 68 de 68, 24 de 24 e 5 de 5 recém-gerados; espécie sem falso positivo em
  73 modelos não vistos; óculos com cerca de 6 erros em 84; cor com a memória limitada a 7 GB 2 de 2 (era 0 de 2).
- Conferido: `tests/rosto.ts`, `tests/ombros.ts`, painel do rig, mesa, reajuste, transmitir, painel, `tsc`, builds,
  `desktop/tests/test_engine.py` 57 de 57, `test_cabecas`, `test_disco`, `test_recorte`. `test_paint` só no PC (39).
- Limites: placa de 8 GB real não testada (só limite por software numa maior); instalação em PC limpo não testada;
  o download dos modelos não retoma se cair; óculos escuros não são reconhecidos; presas do orc, pálpebras do troll
  e bico de aves ainda com defeito. Sem placa NVIDIA não há criação em 3D local.

## 0.7.98 — 2026-12-29 (barba comprida faz parte da cabeça)

- `beard.ts` (`findBeard`): acha a barba comprida sozinho, pela pintura e pelo relevo vistos de frente, e separa da
  roupa. Barba curta devolve nulo e segue como antes; felinos não são examinados.
- `face-rig.ts`: a barba desce com o queixo, com peso que cai até a ponta; atributo `beard` (quanto é barba, quanto
  pende solto) na malha.
- `neck-bend.ts`: a barba vira inteira com a cabeça (`neckTurn` usa `beard.x`) e a ponta balança (`beardSway`: mola
  em passos fixos de 240 Hz, sem alocar no laço, igual a 30 e a 144 quadros).
- Medido nas 8 barbas compridas da biblioteca do dono: com a boca toda aberta a barba desce 1,31 a 2,05 cm nos seis
  que falhavam (era 0,14 a 0,43); partes que não viravam com a cabeça de 84-100% para 0%. Nos outros 39 humanos,
  nenhuma barba achada por engano. Quadro: RTX 0,5 ms antes e depois; Radeon 760M 2,0-2,6 e 2,2-2,6 ms.
- Conferido: `tests/rosto.ts` 356, `tests/ombros.ts` 27, painel do rig 14, mesa 22, reajuste 10, transmitir 17,
  painel 11, `tsc` e builds.
- Limites: montagem de barbudo 0,7 a 1,7 s mais lenta; o GLB simples leva um atributo `_beard` sem uso (~220 KB) e
  não balança fora do app; com o atraso no máximo há manchas escuras pequenas na borda de baixo da barba em dois
  anões; répteis não comparados por foto. Sem teste com câmera de verdade nem dentro do OBS.

## 0.7.97 — 2026-12-29 (répteis: pálpebra, membrana e escamas; fivela do tabaxi; ajuste que não se perde)

- Réptil: a beira da pálpebra usa a luz da pele vizinha (`skinTilt`), sem o contorno de peça encaixada.
- Réptil: membrana do olho (`eye-film.ts`). Passa do canto de dentro para o de fora numa piscada rápida e recolhe
  depois; fechar devagar ou semicerrar não a chama. Só está na cena enquanto passa e não vai para o arquivo exportado.
  Nos felinos não: num gato sadio a terceira pálpebra não aparece.
- Réptil: onde a pintura saiu borrada de um lado, o claro e escuro fino vem do ponto espelhado do rosto, no shader
  (`twin-skin.ts`, `finishHide`). Recusa quando os dois lados não são espelho (lagarto). Textura, receita e GLB não mudam.
- Réptil de íris viva: o molde da pálpebra cresce para baixo pela cor da íris; no Kobold sobrava um canto amarelo
  com o olho fechado.
- Felino: o remendo do furo do pano segue por baixo da peça da frente (fivela), sem fresta serrilhada.
- Estúdio: o ajuste de aparência pendente é gravado na receita do personagem dele ao sair da página ou trocar de
  personagem, mesmo antes dos 500 ms; só a remontagem é abandonada.
- Pelo: o limite usa a média do tempo de quadro (22 ms), não quadros lentos seguidos, que nunca disparava com a
  tela alternando 16 e 33 ms.
- Mesa: personagem sem nome aparece como "Personagem".
- Conferido: `tests/rosto.ts` 354, `tests/ombros.ts` 24, painel do rig 14, mesa 22, reajuste 10, transmitir 17,
  painel 11, `tsc` e builds.
- Limites: montagem de réptil 0,2 a 0,9 s mais lenta; limiar de simetria (0,02) calibrado em dois personagens; o
  grão emprestado não vai no GLB; quadros por segundo não medidos com a membrana e o grão em placa integrada. Sem
  teste com câmera de verdade nem dentro do OBS.

## 0.7.96 — 2026-12-29 (lenço dos felinos, pelo que cede, três consertos de tela)

- Felino: furo no lenço, na gola e na armadura é tapado com um pedaço vizinho do mesmo pano, escolhido pela cor da
  beira (`closeHoles` com `clothes`, `EditMesh.blend`). Vão entre duas peças e furo sem pano parecido ficam.
- Pelo: `thinFur` corta as camadas pela metade (uniform `uFurLayers`, mesma altura do pelo) e depois tira o pelo,
  quando o quadro fica acima de 22 ms por 3 s seguidos no `AvatarCanvas`. Só desce.
- Estúdio: ajuste de dentes, língua, íris, óculos ou pelo é gravado antes de remontar o rosto e a receita anterior
  volta se a remontagem falhar. Antes, sair da página durante a remontagem (5 s num tabaxi) perdia o ajuste.
  Trocar de personagem no meio não leva mais a receita do anterior.
- Estúdio: modelo que já traz o rosto no arquivo (exportado daqui) não mostra mais "o rosto não foi montado".
- Mesa: a lista da biblioteca usa `jobName` (sem "Upload: " nem extensão).
- Conferido: `tests/rosto.ts` 341, `tests/ombros.ts` 24, painel do rig 14, mesa 22, reajuste 10, transmitir 17,
  painel 11, `tsc` e builds.
- Limites: o limite do pelo não foi medido em placa fraca de verdade (só a lógica, em teste); os três consertos de
  tela não têm teste automático próprio. Sobra um resto de furo junto da fivela do Tabaxi preto. Sem teste com
  câmera de verdade nem dentro do OBS.

## 0.7.95 — 2026-12-29 (répteis: pálpebra, boca e escamas; felinos: pelo, bigodes e orelhas)

- Réptil, pálpebra fechada: a cor entra pelas beiras e se encontra no meio (`tautSkin`), com as escamas copiadas sem
  entortar, dobra com sombra e mais relevo. Antes era um disco de uma cor só.
- Réptil, boca: `sinkThroat` mede até `JAW_MAX` (a câmera leva a mandíbula a 1,3; o pescoço atravessava a língua no
  grito); dente de cima cresce o que o beiço esconde; focinho muito comprido (Lz > 0,96) abre em ângulo menor.
- `hide.ts` (`finishHide`): escama com relevo tirado da própria pintura e menos fosca no preset Réptil; boca de focinho
  e língua/gengiva do felino com grão e saliva. Só desenho; a receita continua mandando no brilho.
- Felino: `cat-face.ts` recolhe os bigodes esculpidos e põe 24 fios finos que reagem; orelhas reagem a susto, raiva e
  riso; `closeHoles` tapa furos da bochecha. `fur.ts`: pelo em 28 camadas instanciadas por cima da pele, fora do
  arquivo exportado (`shorn`). Desligável: `look.fur` na receita e a caixa "Pelo em 3D (felinos)".
- Custo do pelo (medido no PC do dono): RTX 5060 Ti, 1920x1080, um personagem 0,5 a 0,6 ms sem e 1,5 a 1,6 ms com;
  Mesa com dois, 1,1 ms sem e 3,0 a 3,1 ms com. Radeon 760M integrada, Mesa com dois: 5,1 a 6,3 ms sem e 12,9 a
  13,1 ms com. `growFur` leva 30 a 45 ms por montagem.
- Sem placa de vídeo (SwiftShader, llvmpipe) o pelo da espécie fica de fora (`softwareGl` em `rig-offthread.ts`): no
  /obs o rosto levava 46 a 47 s para aparecer contra 11 s sem pelo. `look.fur: true` ainda força.
- `rig-worker.ts` responde com erro quando a resposta não pode ser copiada; antes a página esperaria para sempre.
- Mesa: a lista "Da sua biblioteca" mostra o nome dado ao personagem.
- Conferido: `tests/rosto.ts` 337, `tests/ombros.ts` 24, painel do rig 14, mesa 22, reajuste 10, transmitir 17,
  painel 11, `tsc` e builds.
- Limites: três ou mais felinos com pelo em vídeo integrado devem passar de 16,7 ms (estimado, sem limite automático
  ainda); GLB e USDZ com pelo não foram exportados de verdade (só OBJ testado); o `bumpMap` das escamas pode sair no
  GLB como extensão. Sem teste com câmera de verdade nem dentro do OBS.

## 0.7.94 — 2026-12-29 (Minotauro, tabaxis, pupila em fenda, óculos)

- Minotauro: some o fio de pele que atravessava a boca aberta; mandíbula de herbívoro.
- Tabaxis: lenço e gola ficam parados quando a mandíbula abre; recorte do olho pintado de gato; `face-holes.ts`
  (`closeHoles`) tapa furos da pele junto da sobrancelha, com a pintura da pele em volta.
- Focinho comprido: `looked` só testa as direções da grade dentro do cone do triângulo. O Bill Kobold (1 milhão de
  vértices) monta em 6,4 s em vez de 13,2 s na bancada do PC; 10 personagens de focinho saem byte a byte iguais.
- Pupila em fenda abre com `eyeWide` e estreita com `eyeSquint` (morphs nas faixas da pupila e da íris).
- Óculos fundidos na pele: `look.glasses` na receita e a caixa "Usa óculos" na tela; a armação fica firme nas
  expressões (`holdGlasses`). Desligado por padrão.
- Conferido: `tests/rosto.ts` 315, `tests/ombros.ts` 24, painel do rig 14, mesa 22, reajuste 10, transmitir 17,
  painel 11, `tsc` e builds.
- Limites: a pupila reage à expressão, não à luz. Sem teste com câmera de verdade nem dentro do OBS.

## 0.7.93 — 2026-12-29 (tabaxis: olho, presas e boca de gato)

- Felino sem olho pintado que sirva: a íris enche o olho (`irisFrac` 0,74) com pupila em fenda alta. Olho pintado
  bom continua como está.
- Presa de criatura em cone de raiz grossa e ponta aguda, no lugar de bloco. Incisivos de gato menores e soltos;
  gengiva e língua mais claras.
- Focinho curto (`throat: 'sink'`): a pele de baixo do queixo desce com a mandíbula e não aparece mais pela boca
  aberta, à frente do forro (placa parda no tabaxi preto). A nuca não se mexe.
- Conferido: `tests/rosto.ts` 305, `tests/ombros.ts` 24, painel do rig 14, mesa 22, reajuste 10, transmitir 17,
  painel 11, `tsc` e builds. Na bancada: 38 personagens de boca aberta e rosnando, só o tabaxi preto muda.
- Limites: pupila não reage à luz; sem terceira pálpebra; bigodes e orelhas sem movimento próprio. Testado só nos
  dois tabaxis da biblioteca. Sem teste com câmera de verdade nem dentro do OBS.

## 0.7.92 — 2026-12-29 (répteis, camadas e personagem escondido enquanto monta)

- Répteis (draconato, dragão, kobold, lagarto): o sorriso sobe pelos cantos, sem virar "V"; o rosnado ergue a ponta
  do focinho sem abrir buraco na bochecha; dentes curvos, desiguais, com gengiva, de cima e de baixo no mesmo tom;
  língua mais escura e lisa; o pescoço não atravessa mais a língua com a boca aberta. Na espécie Réptil / Dragão a
  pálpebra de baixo sobe 55% do olho (`lowerLid`) e tem tom de escama.
- Camadas: o fundo do forro da boca que ficava fora da pele (rasgo escuro no pescoço) não é mais criado
  (`outsideSkin`); canto da boca marcado mais baixo não inclina o rosto nem tira os globos da pele quando não há os
  68 pontos; lábio marcado baixo num rosto chato não é mais lido como focinho (`isSnout`), que punha o personagem
  de costas; clicar em cima de uma marca não a desloca.
- Pálpebra fechada de focinho com o grão da pele (escama, pelo) em tamanho real. Ombro do Minotauro parado.
- O modelo fica escondido até o rosto salvo estar montado (o arquivo cru podia aparecer de lado por até 20 s, também
  no `/obs`); no Estúdio aparece "Montando o personagem…". Enquadramento limitado a 0,6 de meia tela (`VIEW_REACH`).
- Conferido: `tests/rosto.ts` 300, `tests/ombros.ts` 24, painel do rig 14, mesa 22, reajuste 10, transmitir 17,
  painel 11, `tsc` e builds. Na bancada: 57 personagens com a orientação igual; 7 répteis, Lobisomem, Aarakocra e
  Minotauro fotografados antes e depois.
- Limites: membrana do olho de réptil não feita; pálpebra dos dragões ainda um pouco mais escura que a pele; canto
  da boca do Dragão vermelho irregular no grito; rasgo no pescoço do Policial só diminuiu. Montar custa 0,2 a 0,4 s
  a mais. Sem teste com câmera de verdade nem dentro do OBS.

## 0.7.91 — 2026-12-29 (cabeça solta dos ombros, personagem de frente e marcas no rosto)

- Pescoço (`neck-bend.ts`): o que é cabeça e o que é ombro sai da ligação da malha (rosto 1, base do busto 0,
  grade 3D de 56 células lida no shader), não mais só da altura. Ombreira, aljava e capa que sobem ao lado do
  queixo ficam paradas; capuz, cabelo, chifre e orelha seguem a cabeça. A cabeça gira em volta do pescoço.
- Enquadramento: arrastar o quadro desloca a imagem (`setViewOffset`) em vez de mover a câmera. Um quadro salvo
  no canto mostrava o personagem de lado e de cima. No painel dos pontos o rosto fica sempre no meio.
- Frente do personagem (`faceYaw`): valor do meio entre a linha do focinho, a dos olhos e a da boca. Em focinho
  comprido, um lábio marcado meio olho de lado virava o personagem 27 graus; um clique que pegava a capa atrás
  punha o personagem de costas.
- Marcas dos pontos seguem o rosto a cada quadro: apareciam soltas no ar quando o modelo era virado para a frente.
- Língua de focinho com ponta redonda e sulco; gengiva menos brilhante (faixa clara na boca do Correntes).
- Conferido: `tests/ombros.ts` 20, `tests/rosto.ts` 288, painel do rig 14, mesa 22, reajuste 10, transmitir 17,
  painel 11, `tsc` e builds. Na bancada: ombros parados em 20 personagens; Kobold do dono de frente em 7 poses;
  mesa com 2 personagens a 59,9 quadros por segundo e p95 de 17 ms, igual à 0.7.90.
- Limites: sem teste com câmera de verdade nem no OBS (só `/obs` no Chrome); o mapa do pescoço para a página
  uma vez por montagem (0,1 a 0,25 s; 1,2 s num modelo de 1 milhão de vértices); no Gnomo e no Minotauro o alto
  do ombro ainda acompanha um pouco a cabeça.

## 0.7.90 — 2026-12-28 (bigode, tipo de rosto em botões e aviso da boca)

- Bigode por cima do lábio: o rig tirava a parte de baixo dele como se fosse dobra do lábio e ficava um rasgo com
  forro e dentes à vista, até em repouso (Gnomo; pontos vermelhos no Anão de D&D).
- Pálpebra de criatura: matiz estranho longe da beira cede à cor comum da pele (riscos azulados do Dragão
  vermelho); pele escura em volta de um olho só não vale para o outro (Lagarto).
- Painel do rosto: o tipo de rosto (Humano, Felino, Réptil / Dragão, Canino, Ave, Olhos grandes) vira botões
  sempre à vista, acima de "Montar o rosto automaticamente". Rosto de gato não é reconhecido como focinho, então
  a escolha fica com a pessoa.
- Painel do rosto: aviso quando a boca é marcada longe da que o detector achou (mais de 0,20 da largura da
  boca, ou largura fora de 0,6 a 1,5 vez). Só avisa, e só enquanto o painel lembra do que achou.
- Conferido: `tests/rosto.ts` 288 (3 novos), painel do rig 14, mesa 22, reajuste 10, transmitir 17, painel 11,
  `tsc` e builds. Na bancada: 41 personagens sem focinho em 7 poses, antes e depois; botões e aviso vistos na tela.
- Limites: bigode muito saliente ainda deixa um resto; no Anão de D&D a beira de cima segue recortada nos cantos
  com a boca aberta; reflexo claro na parede esquerda da boca do Correntes.

## 0.7.89 — 2026-12-28 (boca de focinho, camadas e pálpebras)

- Corte da boca em focinho: a linha é lida na superfície inteira e na linha pintada, não só nos vértices. No
  Kobold enviado pelo dono o beiço de baixo ficava preso ao de cima. Bico segue no cálculo anterior.
- Focinho comprido: o fundo da boca fica fechado como pele de bochecha (sumiram as manchas escuras dos lados).
- Focinho mais largo que a boca (minotauro): o interior vai de canto a canto.
- Humano fazendo bico: o forro da boca não passa mais na frente do lábio de cima (sem teste automático; medido
  no homem azul, 98 pontos de imagem -> 0).
- Pálpebra de criatura: o aro da cor do globo não é lido como pele (meia-lua verde do Kobold de D&D), e pele
  escura em volta de um olho só não escurece a pálpebra do outro (Lagarto).
- Conferido: `tests/rosto.ts` 285 (5 novos), painel do rig 14, mesa 22, reajuste 10, `tsc` e builds.
- Limites: ponto da boca marcado fora do rosto abre a boca fora do rosto (falta aviso no painel). Riscos
  azulados na pálpebra direita do Dragão vermelho. No Lagarto fechado ainda se vê o contorno da pálpebra.

## 0.7.88 — 2026-12-28 (Felino, pálpebra de criatura e dentes dentro do queixo)

- Dentes de baixo: a raiz não fura mais o queixo quando a boca é marcada perto dele (barba, correção à mão).
- Espécie Felino: presas, dentes da frente miúdos (`incisors`) e o olho pintado do modelo fica (`keepPainted`,
  também em Réptil e Canino; antes trocava por um globo de fábrica).
- Olhos de criatura com globo esculpido: a pálpebra cobre o globo inteiro, e não só a íris, e é feita com a pele
  do próprio personagem em volta do olho (`lidSkin` em `muzzle-rig.ts`). Um globo certo e uma fenda do outro lado:
  vale o espelho do certo.
- Sorriso e tristeza de focinho mais fortes (`mouthSmile`/`mouthFrown`).
- Montagem um pouco mais lenta em criatura (Draconato de D&D 2,4 s -> 3,3 s; Kobold de D&D 0,9 -> 1,0 s).
- Conferido: `tests/rosto.ts` 280 (5 novos), painel do rig 14, mesa 22, reajuste 10, `tsc` e builds.
- Limites: quem já está montado só muda ao ser montado de novo. Os tabaxis salvos como "Humano" só ganham presas e
  olho de gato se passarem a Felino. Kobold de D&D deixa uma lua fina do aro verde na pálpebra direita; Lagarto tem
  mancha escura no olho direito; bigode e canto da boca rasgados do Tabaxi rajado são da malha dele.

## 0.7.87 — 2026-12-28 (Reajustar um rosto já montado sem abrir buracos)

- Corrigido: num rosto já montado, o clique para remarcar um ponto passava pelo furo do olho ou da boca e marcava
  a nuca; o rosto seguinte saía furado e, às vezes, de costas. O clique agora é medido na malha original, sem os
  cortes (`uncut` em `face-rig.ts`). Medido em cópias de 4 personagens da biblioteca do dono: remarcar o olho no
  mesmo lugar fugia 332 a 360% da largura da boca; agora 0 a 5% nos olhos e até 12% nos lábios.
- Personagem já salvo com o lábio na nuca se conserta ao ler a receita (`healLips` em `face-frame.ts`).
- Corrigido: em criatura já montada (rosto estimado, sem detector), "achar os pontos" lia a malha cortada e
  trocava todos os pontos.
- Estúdio: cartão "Dentes, língua e íris" na tela principal. O rosto é remontado sozinho a cada ajuste, com os
  mesmos pontos (`LookFields.tsx`, usado também no painel).
- Painel de um rosto já montado: explica como corrigir um ponto só; "Montar de novo do zero" e "Achar todos os
  pontos de novo" passam a ser botões secundários, com o aviso de que trocam os pontos ajustados. Durante a
  montagem, aviso de que modelo pesado pode levar até 2 minutos.
- Lixeira: registro sem id num `jobs.json` estragado não apaga mais a pasta inteira na limpeza de 30 dias.
- Conferido: rosto, painel do rig, mesa, motor 55, e um teste novo de navegador (reabrir, achar pontos de novo,
  dentes curtos e recarregar dão a mesma imagem).
- Limites: o teste de navegador daqui usa uma cabeça sem rosto e sem o detector; os personagens de verdade foram
  medidos em cópias, fora do app instalado. Dentes de baixo ainda podem atravessar o queixo quando a boca é
  marcada mais baixa (próxima versão).

## 0.7.86 — 2026-12-28 (Lixeira: personagem excluído pode voltar)

- Excluir um personagem deixou de apagar os arquivos. Ele vai para a **Lixeira**, no fim da Biblioteca, e fica lá
  30 dias com modelo, nome e ajustes; "Restaurar" devolve tudo. Passados 30 dias, o motor apaga de vez ao abrir o app.
  Só no app do computador (é o motor quem guarda). O espaço em disco só é liberado depois desses 30 dias.
- Corrigido: mexer no painel do rosto e cancelar, num personagem sem mudança anterior, deixava um botão "Desfazer"
  que não fazia nada. O botão e o desfazer passam a contar os mesmos passos.
- Versões salvas: o botão de voltar uma versão apagada diz qual volta (`Voltar "nome"`), em vez de "Desfazer".
- Conferido: motor 54 (`desktop/tests/test_engine.py`, com lixeira, restauração e os 30 dias), `tests/desfazer.ts` 22,
  24 verificações no navegador com o motor local, mais os testes antigos.
- Limites: não há botão para esvaziar a Lixeira antes dos 30 dias. Versão salva apagada só volta enquanto o Estúdio
  está aberto naquele personagem.

## 0.7.85 — 2026-12-28 (Refazer, e o Desfazer sem perdas)

- Corrigido: na Biblioteca, excluir dois personagens seguidos apagava o primeiro na hora, sem volta. Agora cada
  exclusão (e cada troca de nome) tem o seu aviso e os seus 10 segundos.
- Estúdio: botão "Refazer" ao lado do "Desfazer", para quando se desfaz um passo a mais. Vale até fechar o app.
- Tudo o que é feito entre abrir e fechar o painel do rosto volta com um clique só (antes, íris e dentes eram dois
  passos). Cancelar no painel não deixa passo vazio.
- Versões salvas: apagar uma versão, ou salvar por cima de uma de mesmo nome, oferece "Desfazer" ali mesmo.
- Armazenamento cheio (dezenas de imagens de fundo): o passo anterior saía de uma cópia velha e o "Desfazer" podia
  voltar ao fundo errado. Agora sai do que está valendo, e a receita e as versões têm prioridade sobre os históricos.
  Gravar sem mudar nada deixou de esconder a mudança seguinte.
- Conferido: `tests/desfazer.ts` (20) e 21 verificações no navegador com o motor local, mais os testes antigos.
- Limites: depois dos 10 segundos a exclusão segue definitiva. Dentro do painel do rosto não há "Desfazer" passo a
  passo, só o "Cancelar". Históricos e versões de um personagem excluído ficam no armazenamento do app.

## 0.7.84 — 2026-12-28 (Desfazer o que muda um personagem)

- Estúdio: botão "Desfazer" sobre o personagem. Volta a última mudança guardada nele: montagem do rosto, espécie,
  dentes, língua, íris, cores, brilho, fundo, enquadramento, ajustes de olhos e boca, e a troca por uma versão salva.
  Guarda até 20 passos por personagem; mudanças seguidas (arrastar um controle) contam como um passo. O que volta é a
  receita, então o OBS mostra o mesmo (`avatar-recipe.ts`: `undoRecipe`, `undoCount`).
- Biblioteca: excluir não pergunta mais; o card some e um aviso com "Desfazer" fica 10 segundos na tela. O arquivo só é
  apagado quando o aviso some ou ao sair da página. Renomear ganha o mesmo aviso e devolve o nome antigo.
- Corrigido junto: depois de voltar a uma versão salva, os painéis de cor guardavam a cópia antiga por cima.
- Conferido: `tests/desfazer.ts` (10) e 15 verificações no navegador com o motor local (excluir, renomear, dois passos
  no Estúdio, recarregar, e a receita no motor de onde o OBS lê), mais os testes antigos.
- Limites: o histórico começa nesta versão e fica no app deste computador. Passados os 10 segundos, a exclusão é
  definitiva. Apagar uma versão salva não tem desfazer. Não há "refazer".

## 0.7.83 — 2026-12-28 (Sem linha de dentes no sorriso do kobold)

- Rig de focinho (`muzzle-rig.ts`): `mouthSmile` somava à linha da boca um levantamento de 0,008 só no beiço de cima.
  Isso separava os beiços e deixava uma linha de dentes à mostra no sorriso de boca fechada (kobold; defeito anterior à
  0.7.80). Agora o sorriso é só a linha, que já leva os dois beiços juntos.
- Um teste novo em `tests/rosto.ts` (os beiços não se separam na borda do corte ao sorrir).
- Conferido: rosto 272, painel do rig 14, mesa 22, `tsc` e build. Em fotos contra o rig da 0.7.82, 14 poses nos 10
  personagens de focinho ou bico: 95 iguais e 45 diferentes, todas em poses com sorriso; a maior diferença é 0,36% da
  imagem. As 10 do sorriso de frente foram olhadas; as outras 35 só medidas.
- Medido na 0.7.82 instalada, com vídeo no lugar da câmera: a curva do sorriso chega ao personagem, mas a diferença para
  a 0.7.81 é de 0,2 a 0,5% da imagem, quase invisível. O sorriso de boca fechada não está resolvido; a hipótese, ainda
  não medida, é o tamanho da própria forma `mouthSmile`. Falando sem sorrir, a curva soma no máximo 0,03 ao sorriso.
- Limites: no kobold restam pontos escuros de 1 pixel. Este pacote não foi visto com câmera, nem simulada.

## 0.7.82 — 2026-12-28 (O sorriso de boca fechada chega ao personagem)

- Ao vivo (`face-smoothing.ts`): a câmera lê o meio sorriso pela metade. Em renders de 4 personagens humanos com o
  sorriso a 25, 50, 75 e 100%, a leitura foi 0,08, 0,39, 0,65 e 0,80; suavização, calibração e morph não perdem nada.
  `smileFull` sobe o meio (0,39 vira 0,51; 0,65 vira 0,76) e quase não mexe no sorriso inteiro. A bochecha sobe junto.
- Parado, boca apertada, "o", "a", piscada, testa e bravo: o sorriso segue em 0,007 ou menos.
- Conferido: olhar 60, resposta 10, mesa 22, `tsc` e build. Um teste novo e dois ajustados em `tests/olhar.ts` (o
  sorriso inteiro lido a 0,91 agora sai a 0,95).
- Limites: medido em renders, não em pessoas, nem durante a fala, nem com câmera real. O sorriso bem leve (25%)
  continua fraco. `docs/AVATAR-AO-VIVO.md` atualizado.

## 0.7.81 — 2026-12-28 (A ave sorri; os cantos da boca do kobold)

- Rig de focinho (`muzzle-rig.ts`), bico: a linha da boca agora curva em `mouthSmile`, `mouthFrown` e `mouthStretch`.
  Antes ficava em zero de propósito, e a ave não sorria nem fazia cara triste. As formas de lábio seguem sem movimento.
- Focinho curto e largo: a fila de dentes chega mais perto do canto da boca, que de frente aparecia como uma ponta preta
  com a boca aberta (kobold). A partir de 0,60 de comprimento a conta é a mesma de antes.
- Dois testes novos em `tests/rosto.ts`.
- Conferido: rosto 271, painel do rig 14, mesa 22, olhar e resposta. Em fotos da 0.7.80 instalada contra esta, 14 poses
  nos 10 personagens de focinho ou bico de uma cópia da biblioteca: 126 idênticas e 14 diferentes, todas do Aarakocra
  (5) e do Kobold (9), sem dente furando o beiço; repouso idêntico em todos.
- Medido na 0.7.80 instalada (parte da imagem que muda com o botão "Sorrir", antes e depois): Dragão vermelho 1,4% e
  5,5%; Lobisomem 1,1% e 4,3%; Draconato azul 0,7% e 2,6%; Draconato vermelho 0,1% e 2,2%. Com vídeo no lugar da
  câmera, a risada chega ao Draconato vermelho e ao Lobisomem.
- Limites: o sorriso de boca fechada ao vivo chega fraco nas duas versões, e a medida não separou a causa (vídeo de
  teste discreto, leitura do rosto ou mapeamento). Este pacote não foi visto com câmera, nem simulada.

## 0.7.80 — 2026-12-28 (O sorriso aparece nos personagens de focinho)

- Rig de focinho (`muzzle-rig.ts`): `mouthSmile`, `mouthFrown` e `mouthStretch` mexiam só uma área pequena em volta do
  canto da boca, que no focinho fica lá atrás; de frente quase não se via (parte da imagem que mudava ao sorrir: 11,8%
  num rosto humano, 0,2% no Draconato vermelho). Agora mexem a linha da boca toda de cada lado, mais quanto mais longe
  do meio, com os dois beiços juntos, sem abrir fresta.
- Dois testes novos em `tests/rosto.ts` (o sorriso ergue o lado da boca na frente e o meio fica; os beiços vão juntos).
- Conferido: rosto 269, painel do rig 14, mesa 22, olhar e resposta. Em fotos da versão instalada contra a nova, 14
  poses nos 10 personagens de focinho ou bico de uma cópia da biblioteca: em 9 mudaram só as poses com sorriso; repouso,
  piscada e fala saíram idênticos.
- Limites: o Aarakocra (bico) saiu idêntico, o sorriso dele não melhorou. No Kobold, as pontas escuras nos cantos com a
  boca aberta, que já existiam, ficaram um pouco mais visíveis. Franzir e esticar também mudaram e não têm foto na
  força final. Nada visto com câmera.

## 0.7.79 — 2026-12-28 (Expressões faciais: o personagem acompanha a rolagem)

- Estúdio, modo de rosto (`StudioPage.tsx`): em tela larga o personagem fica preso no alto enquanto o painel de
  expressões rola. Antes, quem descia até "Testar (segure)", cores, dentes ou intensidade deixava de ver o personagem
  e não via o efeito do que mexia.
- Busca da Biblioteca e do Estúdio sem depender de acento nem de maiúsculas ("anao" acha "Anão"; `fold` em
  `jobs-store.ts`). No Estúdio, busca sem resultado avisa, e a cabeça de demonstração sai dos resultados.
- Painel de expressões (`FaceRigPanel.tsx`): "Riggar tudo automaticamente" vira "Montar o rosto automaticamente".
- Conferido em navegador: o personagem segue à vista com o painel rolado até o fim; painel do rig 14, painel 11,
  Biblioteca, Gerar, Mesa e Configuração 23, quadro de transmissão 17.
- Limites: em tela estreita (uma coluna) o personagem não fica preso; ali ele ocuparia a tela toda.

## 0.7.78 — 2026-12-28 (Estúdio: o personagem vem primeiro; Configuração sem troca acidental de modelo)

- Estúdio (`StudioPage.tsx`): o quadro "Personagem" sobe para o alto da coluna, antes da câmera e da transmissão, pois
  escolher o personagem é o primeiro passo. A lista ganha busca pelo nome (com mais de oito personagens). O quadrinho
  da webcam some com a câmera desligada; antes era um retângulo preto sobre o personagem.
- Configuração (`SetupPage.tsx`): escolher um modelo de geração que o app não instala ("manual") pede confirmação;
  antes um clique trocava o gerador em uso por um que podia não existir. Com tudo pronto, o botão de reinstalar a alta
  qualidade deixa de ser o mais chamativo da tela, e some a frase que mandava instalar.
- Conferido em navegador, largo e estreito: Biblioteca, Gerar, Mesa e Configuração 23 checagens, quadro de
  transmissão 17, painel 10, painel do rig 14, mesa 22.
- Limites: a confirmação do modelo "manual" não foi exercitada (a máquina de teste não lista esses modelos como
  instalados nem tem placa de vídeo). Textos novos só em português.

## 0.7.77 — 2026-12-28 (Configuração em duas partes; o técnico vai para "Avançado")

- Configuração (`SetupPage.tsx`): a tela abre só com "Rosto e expressões" e "Criação em 3D", em linguagem comum, cada
  uma com o estado e o botão de instalar. A lista "Status das ligações" e as chaves de IA passam para um bloco
  "Avançado", fechado. O andamento da instalação sobe para logo abaixo do título. Nenhuma função saiu.
- Painel: o aviso de instalação diz onde se instala, em vez de prometer um clique que o botão não dá.
- Mesa: o passo 2 passa a "Coloque a mesa no OBS" ("Cole a tela" soava como captura de tela).
- Biblioteca: a etiqueta "Enviado" sai dos cartões; fica só a dos gerados pelo app.
- Conferido em navegador, largo e estreito: Biblioteca, Gerar, Mesa e Configuração 23 checagens, quadro de
  transmissão 17, painel 10, mesa 22.
- Limites: textos novos só em português. A instalação em si não foi exercitada (sem placa de vídeo nesta máquina).

## 0.7.76 — 2026-12-28 (Acabamento da Biblioteca e do Gerar 3D)

- Biblioteca (`LibraryPage.tsx`): a etiqueta de estado só aparece quando há algo a dizer (na fila, gerando, falhou);
  "Concluído" e "local" saem dos cartões. O botão "Enviar arquivo 3D" não quebra mais em duas linhas.
- Gerar 3D (`GeneratePage.tsx`): a prévia vazia mostra só o texto do que vai aparecer ali, sem o boneco de exemplo,
  que parecia um resultado e ficava por baixo do texto.
- Conferido em navegador, largo e estreito: Biblioteca, Gerar e Mesa 19 checagens.

## 0.7.75 — 2026-12-28 (Busca na Biblioteca; Gerar abre em imagem; Mesa em três passos)

- Biblioteca (`LibraryPage.tsx`): campo de busca pelo nome, que aparece com mais de seis personagens.
- Gerar 3D (`GeneratePage.tsx`): abre em "A partir de imagem", que vem primeiro; a área de envio diz que imagem dá
  melhor resultado (de frente, dos ombros para cima, rosto à vista).
- Mesa (`MesaPage.tsx`): três passos numerados (mandar o convite, colar a tela no OBS, ver quem entrou); o texto de
  privacidade passa a dizer o que de fato é enviado (o arquivo do personagem e os números da expressão, nunca a imagem
  da câmera); atalho para o Estúdio para quem transmite aparecer também. O pacote e as mensagens não mudam.
- Quadro de transmissão (`BroadcastCard.tsx`): com a câmera desligada, avisa que "Transmitir também liga a câmera".
- Conferido em navegador, largo e estreito: Biblioteca, Gerar e Mesa 19 checagens, quadro de transmissão 17, painel 10,
  mesa 22.
- Limites: textos novos só em português. A Biblioteca ainda não tem ordenação.

## 0.7.74 — 2026-12-28 (Chamada com um clique e uma câmera só; Biblioteca e Gerar mais claras)

- "Estou numa chamada" (`BroadcastCard.tsx`): o botão da janela abre a `/mesa/tela` e já começa a transmitir. A câmera
  fica aberta uma vez só, no Estúdio; antes a janela `/obs` abria a câmera de novo. Depende de internet, como o
  "Transmitir". Medido em Chrome com câmera simulada: 10 s do clique ao "No ar", janela a 57 fps. Janela minimizada
  para de desenhar; o passo 2 pede para deixar um pedaço à vista. Não testado com o Discord.
- Avisos de espera falam em "tela do personagem", pois servem ao OBS e à janela (`useStudioStream.ts`).
- Biblioteca (`LibraryPage.tsx`): "Abrir no Estúdio" é o primeiro botão e o de destaque; "Editar" virou "Editar
  rosto"; excluir fica sempre à vista (só aparecia com o mouse em cima, e nunca no toque); textos falam em
  "personagem" e dizem o que cada botão faz.
- Gerar 3D (`GeneratePage.tsx`): título e subtítulo dizem o que acontece depois; o botão desligado explica o que
  falta; a prévia vazia diz o que vai aparecer ali.
- Conferido em navegador, largo e estreito: Biblioteca e Gerar 13 checagens, quadro de transmissão 17, mesa 22.
- Limites: textos novos só em português. Nada visto com câmera real.

## 0.7.73 — 2026-12-28 (Painel com o caminho em ordem; o Estúdio reabre o último personagem)

- Painel inicial (`DashboardPage.tsx`): quatro passos numerados, cada um com o que a tela faz (criar, conferir na
  biblioteca, dar vida no Estúdio, transmitir), mais a Mesa. "Comece aqui" marca criar para quem não tem personagem e o
  Estúdio para quem já tem. Antes eram três cartões sem descrição e sem a Mesa.
- O Estúdio reabre o último personagem usado quando se entra sem escolher um (`StudioPage.tsx`): abrir e transmitir
  ficam a dois cliques. Antes abria sempre a cabeça de demonstração.
- Um nome só, "personagem": o título da lista deixa de ser "Avatar", e as etiquetas passam de "Avatar" e "Gerado" a
  "Pronto" (vem com o app) e "Seu" (gerado ou enviado).
- No app instalado, o aviso da câmera deixa de citar "navegador" e diz que a imagem não é enviada nem gravada.
- `/obs`: sem câmera, o personagem fica em repouso, sem "camera error" escrito por cima (o texto ia para a
  transmissão). O aviso segue no modo de medição (`&fps=1`).
- Conferido em navegador, largo e estreito: painel 10 checagens, quadro de transmissão 17; painel do rig 14.
- Limites: textos novos só em português; o inglês das telas antigas não foi revisto. Nada visto com câmera real.

## 0.7.72 — 2026-12-28 (botão Transmitir no Estúdio: o personagem chega ao OBS sem câmera dentro dele)

- Medido no OBS 32.0.4 de verdade (cópia portátil no PC do dono, câmera simulada): a página `/obs` não recebe a câmera
  dentro do OBS (`NotAllowedError`; só abrindo o OBS com `--enable-media-stream`). O botão antigo "Abrir vista para OBS"
  deixava o personagem parado, com "camera error" no ar. É o defeito D7.
- Quadro "Levar para a transmissão" no Estúdio (`components/BroadcastCard.tsx`, `hooks/useStudioStream.ts`), com três
  situações e o passo a passo de cada uma: eu transmito, estou numa chamada, outra pessoa transmite.
- Botão **Transmitir**: o Estúdio entra na própria sala da mesa como jogador e o OBS abre `/mesa/tela`, que só desenha.
  A câmera fica no Estúdio. O aviso diz o que falta até "No ar". A câmera liga sozinha.
- "Outra pessoa transmite": link público para o OBS de outro computador (quem transmite não precisa do app), ou convite
  da mesa colado ali mesmo. Endereço e link não mudam: nas próximas vezes é um clique.
- Mesa (`MesaPage.tsx`): escolha "o OBS está neste computador / em outro computador" (`screenUrl(…, remote)`).
- O Estúdio segue lendo o rosto com a janela coberta pelo OBS ou pelo jogo. Ao abrir o modo de rosto, o personagem
  volta para a vista.
- Medido no PC do dono, câmera simulada: no ar no OBS em 11 s (link público, 12,7 s; convite, 7,6 a 11,9 s); tela da
  mesa a 60 quadros por segundo no OBS; aproximar e fundo pronto chegam ao OBS, vistos por imagem.
- Testes: mesa 22, rosto 267, painel 14, olhar 59, resposta 10; quadro conferido em navegador largo e estreito (17).
- Limites: transmitir depende de internet (relés públicos), mesmo com o OBS no próprio PC. Não testado: dois computadores
  em redes diferentes, webcam real, app instalado com a janela coberta, imagem de fundo enviada pela mesa. "Estou numa
  chamada" ainda abre a câmera uma segunda vez na janela do `/obs`. A proporção muda entre o Estúdio e o OBS (16:9).

## 0.7.71 — 2026-12-27 (pálpebra do lobo não parece olho branco)

- Pálpebra de olho pintado com contorno escuro em pelo claro (`muzzle-rig.ts`, `lidHide` devolve `brink`): a pálpebra
  fechada herda o escuro do contorno do olho, por cor de vértice. Sem isso era um disco claro recortado e parecia olho
  branco (lobisomem). A textura não muda; a pálpebra que já é escura fica como está.
- Medido no PC do dono, 392 fotos dos 56 personagens com rosto, montados pelo Worker: mudam só o lobisomem e o draconato
  de bronze, nas fotos de piscar e sorrir.
- Testes: rosto 267, painel 14, mesa 19, olhar 59, resposta 10.
- Limites: os da 0.7.70; nada visto com câmera.

## 0.7.70 — 2026-12-27 (pálpebra com o couro do bicho; dentes e sorriso de focinho; tartaruga e lagarto num clique)

- Pálpebra dos bichos (`muzzle-rig.ts`, `lidHide`, `PELT_BAND`): a pálpebra fechada leva a escama ou o pelo lido em volta do
  olho, numa textura pequena, em vez de cor lisa (draconatos, lobisomem, lagarto).
- A textura atravessa o Worker (`rig-offthread.ts`, `openMats`): o `MaterialLoader` sozinho a deixava de fora, e a pálpebra
  chegaria lisa ao Studio e ao OBS. Teste novo em `tests/rosto.ts`.
- Dentes chatos só na frente do focinho (minotauro); bico em gancho abre 1,5 vez (aarakocra).
- Focinho que já vem de boca aberta no modelo (lobisomem, águia): `mouthUpperUp` abre um pouco a mandíbula, e o sorriso
  mostra os dentes.
- Fundo da boca e raiz da língua na sombra (`gloom`): some o risco vermelho no canto da boca do minotauro, de lado.
- Olho de desenho com a íris quase do tamanho do olho (`face-rig.ts`, `filled`, `room`): o olhar de lado anda menos, e a
  faixa clara por cima da íris quase some.
- Tartaruga monta como focinho (`face-landmark-detect.ts`, `crease`, `blunted`; `snouted` a 0,6). Lagarto e draconato
  vermelho num clique (`creature-face.ts`, `startsOf`, `better`: até três começos, outro começo só com semelhança 0,40).
- Nariz em dobro na geração (`worker-3dgen/backends.py`, `_fluxo_foto(…, longe)`): só vale para modelos gerados depois.
- Medido no PC do dono, 392 fotos dos 56 personagens com rosto: a leitura nova não muda nenhum já montado; as pálpebras
  e dentes mudam 14, só nas fotos esperadas; sorriso e sombra mudam 8 bichos, só de boca aberta ou sorrindo.
- Limites: olho esquerdo do lagarto arqueiro quase não aparece (modelo nasceu virado); onças montam errado e a vaca não
  é reconhecida; nada visto com câmera.

## 0.7.69 — 2026-12-27 (aves: pálpebras da coruja, do tucano e do papagaio; bico comprido abre inteiro)

- Pálpebras de ave (`muzzle-rig.ts`): a coruja, de pupila enorme, fecha o olho inteiro, sem o filete dourado; o tucano
  fecha; o papagaio fica com as duas pálpebras iguais (antes uma branca grande e outra verde). Vale para personagem já
  montado. O teste da coruja falha no código anterior (sobra de íris 0,040 contra limite 0,03).
- Bico comprido (`creature-face.ts`, `longBeak`): no tucano e no corvo a boca lida era a ponta do bico, e só ela abria.
  Agora o bico abre inteiro, com língua. Só para bico que avança 0,7 ou mais da distância entre os olhos, e só para quem
  for montado depois desta versão.
- Medido: 66 fotos (6 personagens da biblioteca e 5 focinhos novos) sem pixel acima de 8 em 255 em relação à 0.7.68.
- Limites: coruja, papagaio e gavião continuam abrindo pouco o bico (a mesma regra cortaria o bico de cima ao meio);
  pálpebras lisas (azulada no tucano, alaranjada no papagaio); sobra uma ponta sob o olho esquerdo da coruja; a regra
  do bico foi acertada só com tucano e corvo; nada visto com câmera.

## 0.7.68 — 2026-12-27 (boca do dragão na linha dela; hiena é focinho; pálpebras de olho pintado)

- Boca do focinho (`creature-face.ts`, `lipLine` e `light`): no dragão e no draconato de bronze a boca lida no beiço
  ficava um dedo acima dos dentes. Ela desce até a linha escura da boca quando essa linha é 15 pontos de claridade mais
  escura que a pele de cima e de baixo (18 e 23 nos errados, até 11 nos certos). Vale no próximo "Riggar tudo".
- Focinho lido como gente (`face-landmark-detect.ts`, `snouted`): um gnoll (hiena) era montado como rosto humano. Boca a
  mais de 0,8 distância entre os olhos à frente deles é focinho (hiena 1,25; 59 rostos de gente até 0,42). Vale no
  próximo "Riggar tudo".
- Pálpebras de olho pintado (`muzzle-rig.ts`): na hiena um caroço da sobrancelha passava por globo e a íris marrom fechava
  só embaixo; um draconato vermelho não fechava os olhos. Vale para quem já está montado.
- Medido: fotos da 0.7.66 contra este código em 6 focinhos e bicos da biblioteca, 6 poses cada: só muda a pálpebra do
  draconato de bronze (era listrada, ficou lisa; sobra um filete dourado no olho direito). O teste novo da hiena falha
  no código anterior (0,113 contra limite 0,03).
- Limites: só fotos, sem câmera; o homem-rato ainda abre a boca acima da pintada; pálpebras lisas, sem pelo nem escama.

## 0.7.67 — 2026-12-27 (lobisomem fica com focinho; pálpebra do draconato fecha na cor da pele)

- Focinho médio (`muzzle-rig.ts` `BLIND_LENGTH = 0.55`, `face-rig.ts`): um lobisomem gerado de imagem realista, de olho
  só pintado (sem globo esculpido) e focinho de comprimento 0,55 a 0,70, ia para a cabeça humana: ganhava olho de gente
  e boca sem dentes nem língua. Agora fica no rig de focinho, com os olhos e os dentes dele.
- Pálpebra de olho pintado (`muzzle-rig.ts`, `paintOf(…, vivid)`): no draconato uma pálpebra não cobria o olho todo e a
  outra fechava dourada, da cor da íris. A íris passa a ser procurada pela cor viva (junta as duas metades de uma pupila
  em fenda), a pálpebra é um oval com folga, na cor da pele em volta, com linha escura no encontro.
- Medido: 42 fotos (6 poses de 7 personagens da biblioteca com focinho ou bico) entre a 0.7.66 e esta, nenhum pixel com
  diferença maior que 8 em 255. Dois testes novos em `tests/rosto.ts`; o primeiro falha no código anterior.
- Limites: conferido por foto em 1 lobo e 1 draconato novos; a pálpebra é lisa, sem textura de pelo ou escama; no
  dragão a boca pintada da foto ainda aparece como uma linha abaixo do corte.

## 0.7.66 — 2026-12-27 (ave de cara chata montada num clique sai mesmo com bico)

- Ave (`creature-face.ts`): no app instalado, a coruja montada num clique era reconhecida como ave, mas saía com olho
  de gente e o bico não abria. Todos os palpites do canto da boca caíam na pena e o código desistia da ave. Agora,
  quando a rede de visão diz que é ave, a falta dos cantos não derruba a leitura (o bico é achado no fim), e a ponta
  lida acima dos cantos conta como começo do bico. Coruja, corvo, papagaio e tucano em 7 giros no motor em que
  falhava: 28 de 28 com bico. Águia e aarakocra da biblioteca: idênticas a antes.
- Limites: não há teste automático novo (a falha depende da leitura do motor do app); papagaio e tucano abrem pouco
  o bico; as pálpebras do papagaio saem lisas e de cores diferentes.

## 0.7.65 — 2026-12-27 (sombra cortada na beira da foto não vira mancha)

- Pintura (`worker-3dgen/backends.py`, `_sombra_da_beira`): a foto projetada termina perto do contorno do rosto, em
  cima da sombra que há ali, e a sombra cortada virava mancha escura na testa e na bochecha (anão, gnomo, carecas).
  Perto dessa beira a claridade geral vai à da pintura; o detalhe e o miolo do rosto continuam os da foto.
  Medido em 7 personagens com os mesmos dados: degrau de claridade na beira 5 a 12% menor nos 7; mudança média no
  miolo de 0,2 a 0,7 (escala de 0 a 100). Em 10 gerados de verdade, 3 melhoram à vista e, nos 8 com par de antes,
  nenhum piorou. Tempo por geração igual (85 a 101 s). Só vale para personagem gerado daqui para a frente.
- Limite: a nuca continua mais avermelhada que o rosto (vem da pintura).

## 0.7.64 — 2026-12-27 (ave nasce com bico; coruja; aviso do Estúdio só quando vale)

- Cabeça de ave reconhecida (`worker-3dgen/face_points.py`, `creature-face.ts`): a rede de criaturas diz quanto a
  cabeça parece de ave (pesos aprendidos em 10 aves e 10 outros bichos); acima de 0,6 a detecção devolve `beak`.
  Na biblioteca do dono, só águia e aarakocra em 68 (0,79 e 0,83; o resto até 0,38). De 6 bichos novos, coruja,
  papagaio, corvo e tucano reconhecidos; raposa e tartaruga não.
- Ave reconhecida nasce com o tipo "Ave (bico)", sem dentes, na montagem de um clique e na mesa
  (`FaceRigPanel.tsx`, `MesaPlayerPage.tsx`); quem já escolheu outro tipo fica com o seu.
- Ave de cara chata (coruja): caía no rosto de gente e ganhava globo humano por cima do olho; agora o app acha a
  crista do bico (`beakTip`), usa os olhos dela, pisca e abre o bico. No papagaio o vão embaixo do bico não conta
  mais como bocarra aberta.
- Pálpebra: beira clara num olho e escura no outro faz valer a pele em volta (na coruja saía uma de cada cor).
- Estúdio: o aviso amarelo "O rosto deste modelo não se mexe?" aparecia para todo personagem; agora só para o
  que ainda não tem rosto montado.
- Limites: filete dourado no olho direito da coruja ao piscar; papagaio abre pouco o bico; tartaruga continua
  com olho de gente abaixo do dela.

## 0.7.63 — 2026-12-27 (recorte da foto conferido pela rede de visão; pálpebra de ave)

- Recorte da foto (`worker-3dgen/backends.py`, `_conferir_corte`): a rede de visão que o gerador de forma já traz
  na placa (DINOv2) confere o recorte do rembg. Ombro, peito, roupa e cabelo escuros que ele apagava voltam, e sobra
  de fundo sai; a troca só vale onde a cor confirma. Nas 23 fotos de teste, 8 mudam (anão 42,5%, lagarto 15%,
  gnomo 7,7%, as outras até 3%), nenhuma pior a olho. Os 8 gerados de novo com a mesma semente: 5 muito melhores,
  2 um pouco, e no anão da espada a saia volta mas a pintura deixa uma mancha azul no cotovelo cortado pela borda.
  Personagem já gerado só ganha o recorte novo se for gerado de novo.
- Sobra de fundo liso presa à figura (sombra no pé da foto) sai do recorte (`_fundo_liso`).
- Lasca solta e fina (menos de 5% das faces e de 10% da espessura) sai da forma; ponta de chifre fica.
- Pálpebra de ave e kobold (`muzzle-rig.ts`, `skinBeyond`): cor da pele em volta, com linha fina de fechamento,
  em vez da cor do aro do olho (parecia um buraco). Nos 67 modelos com rosto só mudam aarakocra e kobold.
- Os testes de recorte pedem scipy e opencv; test_foto, test_paint e test_rasterizer só rodam com a placa.

## 0.7.62 — 2026-12-27 (gancho do bico, branco do olho na sombra, casca dupla no queixo)

- Ave de rapina (`muzzle-rig.ts`): a ponta do gancho desce abaixo da linha da boca, e o corte a prendia à mandíbula;
  ela caía ao falar. Pedaço pequeno que só encosta no corte volta para o bico de cima, e a língua não passa mais
  da mandíbula.
- Olho fundo, na sombra (`face-rig.ts`): o branco que a pálpebra esconde segue o tom do branco pintado logo antes
  da beira; sumiu o fio claro junto à pálpebra (anão, ladino, nobre).
- Casca dupla em volta da boca (`lineMouth`): com a mandíbula aberta a folha de trás saía pelo queixo num pedaço
  cinzento; agora copia o movimento da pele à frente (anão das correntes, meio-orc verde, os dois tabaxis).
- Pálpebra de criatura: brilho pintado na escama ou na pena não vira mais risco claro solto no olho fechado.
  Sem teste próprio; visto por fotos em 4 criaturas.
- Limite: a pálpebra fechada do aarakocra ainda parece uma bola escura lisa; ave montada sozinha vem com dentes
  até se escolher "Ave (bico)".

## 0.7.61 — 2026-12-27 (olhos de ave, sobrancelha lida como olho, boca do kobold, pupila em fenda)

Seis personagens originais de D&D gerados no PC do dono (humana, gnomo de óculos, genasi, aarakocra, minotauro,
kobold) passaram pelo caminho inteiro; kobold e aarakocra mostraram dois defeitos, corrigidos aqui.

- Ave (`creature-face.ts`): o ponto do olho vai para o meio dos palpites que concordam. Os dois olhos da águia fecham.
- Sobrancelha grossa lida como olho (`face-landmark-detect.ts`, `onBrows`): olhos da pintura acima dos que a rede
  de criaturas vê em mais de 0,25 da distância entre os olhos (erro medido 0,38; certos até 0,09) cedem aos da rede.
  Custo: personagem de desenho passa a consultar a rede, uns 7 s a mais num navegador sem placa (não medido no app).
- Focinho curto (kobold): a boca lida no papo, a mais de 0,8 da que a rede vê (certos até 0,52), é procurada de
  novo só ali perto (`seamMouth(…, near)`); sem achar, o app pede os cliques. Antes o rosto saía montado de costas.
- Olho pintado (`muzzle-rig.ts`): teto também pela distância entre os olhos (certos 0,15 a 0,20; erros de 0,41
  para cima); pupila em fenda que corta a mancha faz valer a casca redonda nos dois olhos (corte 0,7 raio;
  amostra pequena, 4 modelos usam esse refinamento).
- Sombra embaixo do queixo não é boca (`painted-face.ts`): recuo por altura 1,00 nela; nas bocas certas, até 0,36.
- Dentes retos de herbívoro: tipo "Retos (herbívoro)" na escolha de dentes, para focinhos (o minotauro saía com
  dentes de réptil). O app não escolhe sozinho: é o usuário que marca. Em rosto de gente não muda nada. Vai na receita.
- Olho que é só uma fenda na pele (minotauro, `muzzle-rig.ts`): a esfera assentava na bochecha e a pálpebra saía
  umas três vezes maior que o olho; agora vale um olho de tamanho comum no ponto marcado, nos dois lados. Focinho
  comprido sem olho redondo nenhum também passa a piscar (só provado em teste sintético).
- Dente de cima que furava o beiço de boca fechada encurta até caber (todo focinho com dentes, menos as presas).

## 0.7.60 — 2026-12-27 (olho semicerrado em rosto inclinado; águia reconhecida)

- Olho semicerrado (`face-rig.ts`, `lidGape`): com presas, a boca lida fica à frente e o rosto é montado
  inclinado; a altura da fresta entre as pálpebras encolhia e o olho era tratado como fechado. Um olho ficava
  maior que o outro e a pintura dele se perdia (meio-orc novo de D&D). Agora vale a distância entre as pálpebras
  no espaço. Dos modelos de teste, só 3 antigos passam do limite: 1 fotografado, sem piora; 2 não fotografados.
- Bico curto para baixo (`creature-face.ts`): o canto da boca vai para o lado do bico e a águia passa a ser
  reconhecida. Sem teste automático (depende da rede local); em 17 bichos relidos só mudam a águia e o lagarto.
  Os olhos da águia ainda não fecham.

## 0.7.59 — 2026-12-27 (sobras dos doze personagens: olho fechado, sorriso, branco do olho, boca do lagarto)

- Olho fechado (`face-rig.ts`, `toToneEdge`): a borda de baixo do olho vai até o fim do branco pintado. Some o fio
  claro sob o olho fechado (nobre da pintura, ladino) e quase todo o fio amarelo do tabaxi preto.
- Branco de fábrica do olho acompanha a luz da pintura: no olho à sombra ele não brilha mais (anão careca).
- Sorriso em cabeça de casca dupla (`followFront`, `evenRim`): a folha de trás copia a pele da frente e a volta
  da pálpebra é alisada; somem os degraus e rasgos cinzentos.
- Sorriso de boca fechada (`sealLips`): o lábio de baixo sobe com o de cima; some o fio vermelho entre os dois.
- Lagarto (`muzzle-rig.ts`): o queixo raso desce inteiro com a mandíbula e deixa ver língua e fundo; o interior
  da boca fica fosco.
- Mesa: "Desfazer calibração" na página do jogador, como no Estúdio. Avatar .vrm: o passo por quadro passa a
  seguir o tempo (igual ao de antes a 60 quadros por segundo), como já era nos outros modelos.
- 55 modelos fotografados em 5 poses, antes e depois: duas pioras achadas na primeira volta (raposa, um ruivo),
  corrigidas; na segunda, nenhuma vista. Não foi foto por foto das 275.
- Em aberto: risco no lábio e reflexo rosado no nariz do nobre das velas (estão no 3D gerado); a leitura de
  rosto dos modelos de teste era feita sem as normais que o app acrescenta, e está sendo refeita.

## 0.7.58 — 2026-12-27 (lagarto com olhos e boca de bicho; língua fosca; gato realista)

- Língua fosca (`face-rig.ts`): a luz de trás batia de raspão e deixava um clarão cinza-azulado (nobre, meio-orc, ladino).
- Pálpebra de bicho de focinho (`muzzle-rig.ts`): leva o desenho da pele rente ao olho (escamas, pelo), por cor
  de vértice, em vez de uma cor só. A cor que já é outra coisa (pena branca além da pele amarela) fica de fora.
- Focinho curto (lagarto) usa a boca e os olhos de bicho: corte de 0,60 para 0,45 larguras de boca (rosto chato
  vai até 0,39; focinho, de 0,52 para cima), com 0,62 quando o eixo sai invertido (boca funda atrás do bigode).
- Rede de criaturas (`creature-face.ts`): canto da boca achado no peito deixa de votar, em vez de derrubar a
  leitura inteira. Sem teste automático (depende da rede); conferido montando o lagarto antes e depois.
- Gato realista: nota mínima da linha da boca de 1,5 para 1,4 (a certa deu 1,48; erradas, até 1,17), e o
  contorno do olho aguenta traço preto fino e falhado. A onça passa a fechar os olhos inteiros.
- Nos 60 modelos relidos contra a 0.7.57, só o lagarto muda.

## 0.7.57 — 2026-12-27 (onça com os próprios olhos; narigão de desenho não é bico)

- Onça (`painted-face.ts`, `eyeRim`): olho claro em pelo malhado é achado pelo traço preto em volta, quando a
  cor não separa; a leitura de bicho pintado (`beastFace`) também busca o contorno do olho, e o rig guarda a
  íris pintada em vez de pôr olho de gente. Nos 60 modelos relidos só a onça muda.
- Homem de desenho com a boca lida no nariz (`openBeak`): o bico tem de cair 0,25 da distância entre os olhos
  (era 0,08; a águia mede 0,39, o nariz 0,14). Águia igual nas fotos.
- Em aberto: a boca da onça ainda abre um pouco alta; rosto de criatura muito de lado pode errar um olho; a
  releitura dos 60 modelos não foi refeita com as duas mudanças juntas.

## 0.7.56 — 2026-12-27 (risada sem mancha sob o olho; lagarto e hobgoblin)

- Risada (`face-rig.ts`): a trava que impede a pele de entrar no globo segurava também a olheira, e a bochecha
  subia por cima dela numa dobra escura. A trava vale só na borda da pálpebra e some em meio raio; o globo
  humano perde o que o olhar nunca mostra, senão furava a bochecha. Em fotos de 8 cabeças a dobra sumiu em 2
  e as outras 6 ficaram iguais ou melhores.
- Lagarto (`painted-face.ts`: `onJaw`, `seamMouth` com `flat`): boca lida na beira do focinho, onde o relevo cai
  para o pescoço, é trocada pelo traço pintado; o olho guarda a íris pintada. Monta sozinho.
- Hobgoblin (`eye-color.ts`): olho aberto na sombra da testa não é mais tomado por olho fechado, e deixa de
  receber o branco de fábrica.
- Nos 60 modelos relidos, só o lagarto e o hobgoblin mudaram.
- Em aberto: onça (boca lida na beira do nariz, olhos de gente); bigode em placa do tabaxi preto gerado de novo
  (o gerador o inventa; não se separa de correntes e mechas no volume); homem ruivo de desenho com a boca no nariz.

## 0.7.55 — 2026-12-27 (cabeça maciça na geração; gato preto reconhecido)

- Geração (`worker-3dgen/backends.py`, `_encher`): a rede de forma entregava a cabeça oca em 7 de 8 bustos, uma
  casca de 2 ou 3 voxels que furava onde afinava e deixava o avesso e a gengiva à mostra. O volume agora é
  preenchido antes de virar malha. Nenhum voxel da casca original muda; copo e gaiola continuam ocos (teste).
  Os 8 bustos refeitos saíram sem furo no rosto. Custa uns 7 s por geração.
- Rosto de bicho de cara chata (`painted-face.ts`: `seamMouth`, `eyeRim`, `beastPoints`): a boca é achada onde a
  sombra coincide com o degrau do beiço, e o contorno do olho pela cor que destoa do pelo. O gato preto monta
  sozinho com a íris dele. Um rosto de gente achado longe da cara que a rede de criaturas vê é recusado
  (`samePlace`). Em 62 modelos, nenhum perdeu o rosto nem mudou de pontos; 4 que davam "sem rosto" passam a ser lidos.
- Limites: só o gato preto foi visto montado e certo; o lagarto é lido mas errado (olho de gente, boca no
  pescoço). A montagem demora de 5 a 8 s a mais em modelos cujas vistas não concordam.

## 0.7.54 — 2026-12-26 (geração: rosto no lugar, imagem escura, ombro escuro)

Três defeitos da geração do busto a partir da imagem (`worker-3dgen/backends.py`), achados nos doze personagens do dono:

- Rosto duplicado ou torto: a câmera que projeta a foto no modelo vinha só da silhueta, e o contorno de um
  busto quase não muda em 10 graus (um nobre: 30 graus pela silhueta com o rosto a 20, e ele saía com dois
  narizes). Um refino local soma desenho e silhueta e só sai do lugar com ganho de 0,08. Em 13 capturas, 3
  mudaram de câmera, as 3 para melhor (acordo 0,61 para 0,85, 0,44 para 0,85 e 0,67 para 0,79); 10 ficaram
  idênticas. Custa uns 4 s por geração.
- Imagem escura: a figura é clareada antes de gerar quando a cabeça é escura (percentil 90 abaixo de 125),
  com o mesmo ganho nos três canais e teto de 1,6 na sombra. Pele ou pelo escuro bem iluminado fica como está.
- Ombro e roupa escuros que o recorte de fundo apagava: quando mais de 5% da figura sai indecisa, o recorte
  olha de novo a imagem clareada.

Provado gerando em 3D na placa do dono: nobre (2 sementes, rosto limpo), meio-orc, hobgoblin, gato preto e anão.

## 0.7.53 — 2026-12-26 (cabeça acompanha o giro em menos da metade do tempo)

O filtro dos ângulos da cabeça quase não abria em movimento rápido (ângulos em radianos, beta 0,2), e o passo
do desenho era 0,4 fixo por quadro, mais lento a 30 quadros que a 60. Agora beta 5 e passo pelo tempo
(`headLerp`). Medido na página `/obs` no PC do dono, câmera simulada, troca para o rosto virado, mediana:

- 30 quadros por segundo: metade do giro na tela de 114 para 51 ms; 90% de 256 para 112 ms.
- 60 quadros por segundo: metade de 89 para 51 ms; 90% de 213 para 107 ms.
- Cabeça parada com ruído na imagem: desvio de 0,008° a 0,031° antes e 0,009° a 0,028° depois.

Não mede a câmera real nem o OBS. Uma rodada por caso.

## 0.7.52 — 2026-12-26 (boca chega mais cedo ao fim do movimento)

Suavização das expressões mais solta: corte mínimo 2,5 (era 1,5), beta 10 (era 6), passo do desenho de 12 ms
(era 20). Medido na página `/obs` no PC do dono, câmera simulada, personagem gerado de 27 mil faces, do
instante da troca na câmera até o comando do rosto, mediana, antes e depois:

- Boca a 90% do movimento: 87 ms para 52 a 55 ms a 30 quadros por segundo; 68 ms para 51 ms a 60.
- Boca à metade do movimento: igual (52 e 51 ms a 30; 33 a 60).
- Piscada à metade: 79 para 65 a 68 ms a 30; 68 para 50 a 53 ms a 60. A 90%: sem ganho a 30 (143 a 163 para
  162 a 187 ms); 139 para 122 a 125 ms a 60.
- Tremor com o rosto parado e ruído na imagem: igual (desvio 0,002 a 0,006 antes e depois).

Não mede a câmera real nem o OBS. Pela mudança de pixels na tela, o fim do movimento (90%) não melhorou, e a
60 quadros piorou (88 para 117 ms): há outra etapa lenta ainda não identificada.

## 0.7.51 — 2026-12-26 (olhos dos personagens gerados: piscada sem remendo)

Achado ao gerar doze personagens do dono (humanos realistas, ilustrações, anões, orc, hobgoblin, gatos, lagarto):

- Piscada com remendo de pele em volta do olho, em quatro deles: sobrancelha grossa colada ao olho e pintura
  de guerra escura eram tomadas por "olho grande de desenho". Agora não são (`notAnEye` em `face-rig.ts`).
- Branco do olho tingido da cor da pele volta ao neutro, e a pupila que a textura perdeu volta. Olho amarelo
  ou vermelho de criatura fica como está (`ownPaint`).
- Réptil: o anel escuro em volta do olho não vira pálpebra cobrindo meia cara (`muzzle-rig.ts`).
- Detecção do rosto: segunda tentativa só com a pintura, sem luz, para pele verde e olho fundo na sombra
  (orc); boca lida na roupa é descartada (`tooLow`). A segunda tentativa não tem teste automático.
- Brilho do olho sem cor: a superfície por baixo do verniz reflete 0,15 em vez de 1; o olho escuro perdia a
  cor numa névoa cinza (`applyEyeShine`).
- Aviso do Estúdio para rosto parado diz que os pontos podem precisar ser marcados de novo.

As receitas já salvas valem: basta atualizar o app.

## 0.7.50 — 2026-12-26 (dentes, boca aberta e moldura do olho no riso)

Os defeitos de montagem do teste do dono com a câmera, reproduzidos no personagem dele pelo caminho do Estúdio:

- Dentes gigantes e caco de dente atravessando o lábio: `mouthPress`, `mouthRoll` e `mouthShrug` puxam o lábio
  para trás e a arcada ficava parada. Agora cada expressão da boca leva a arcada para trás o quanto o lábio
  dela recua, sozinha ou somada ao sorriso (`face-rig.ts`).
- Boca aberta em V: o lábio de baixo da referência desce em reta do canto ao meio; agora desce em arco, com o
  forro junto (`roundMouth`).
- Buraco preto acima da íris com o olho semicerrado: a moldura preta pintada em volta do olho ficava na
  pálpebra e descia com ela. Ela passa a contar como olho quando dá boa parte da volta.
- Um olho mais aberto que o outro no riso: a câmera lê os lados diferentes sem que o rosto esteja. Diferença
  de até 0,15 vira a média dos dois; de 0,35 em diante (piscadela) cada olho segue o seu (`eyesTogether`).

Os rasgos vermelhos na testa do mesmo teste não são defeito de malha: são os olhos do rig cortados na altura
da sobrancelha, porque os pontos dos olhos daquele personagem foram salvos acima do lugar. Não muda nesta versão.

Custo: a montagem do rosto ficou de 10 a 20% mais longa na cabeça de teste (8,2 a 10,8 s antes, 10,2 a 11,9 s
depois, medida com o PC ocupado).

## 0.7.49 — 2026-12-26 (risada na câmera: olhos e boca)

Medido nas quatro fotos do dono na câmera (recortes pequenos, uma pessoa só):

- Rindo de olhos abertos, a câmera lê piscada de 0,52 a 0,58 e o personagem fechava os olhos. A parte da
  piscada que o sorriso explica sai (`blinkWhileSmiling`); o aperto dos olhos segue por `eyeSquint` e bochecha.
- Na gargalhada a câmera lê a boca quase fechada (`jawOpen` 0,20 com a boca bem aberta). Com sorriso, a
  abertura vem também da distância entre os lábios, pelos pontos do rosto (`FaceFrame.lipGap`, `jawWhileSmiling`).
- De olhos fechados a câmera também lê "olhando para baixo" e sobrava uma fresta: acima da leitura de olho
  fechado esse desconto some (`blinkBesidesGaze`).

Os defeitos de dentes e de malha do mesmo teste (dentes gigantes, dente atravessando o lábio, rasgos na testa)
não estão nesta versão.

## 0.7.48 — 2026-12-26 (voltar, cancelar e concluir no painel do rosto; calibração)

- Painel do rosto: rodapé sempre à vista com "Voltar" (sai mantendo o que foi feito; quem veio da biblioteca
  volta para ela), "Cancelar" (repõe o personagem como estava quando o painel abriu) e "Concluir" (aplica o que
  ficou pendente, como ponto corrigido ou dentes sem remontar, e fecha). Antes havia só um X e um "Concluir"
  no fim da página. Cancelar e Concluir ficam desligados enquanto o rosto está sendo montado.
- "Calibrar rosto neutro": quadro sem rosto não conta mais (antes calibrava com a câmera vazia e guardava um
  repouso zerado); o botão fica desligado sem rosto à vista; há "Desfazer calibração".

## 0.7.47 — 2026-12-26 (Estúdio e biblioteca mais fáceis, escolha de câmera)

- Biblioteca: "Abrir no Estúdio" abre o personagem daquele card (antes abria o Estúdio sem personagem). Cada
  card ganhou "Renomear" (o nome vale em todas as listas) e "Editar" (rosto, dentes, língua, olhos e cores).
- Estúdio: uma lista só de personagens, com etiqueta "Avatar" ou "Gerado", rolagem própria e o envio de .vrm
  no fim. Antes dela, o quadro "Usados recentemente" (5, 10 ou 20). Os ajustes do personagem foram para baixo
  do quadro, e a coluna ao lado ficou com câmera, personagem e OBS. O endereço acompanha o personagem escolhido.
- Câmera: seletor de câmera no Estúdio; sem escolha feita, uma câmera virtual de outro programa não passa na
  frente de uma câmera física; aviso "Câmera ligada, nenhum rosto à vista" em vez de "Rastreando seu rosto".
  A troca automática da virtual pela física não foi testada em PC com as duas.

## 0.7.46 — 2026-12-26 (molares, forro sob o queixo, presas)

- Dentes de baixo: na risada vista de lado os molares amontoavam-se como uma presa branca torta. A arcada de
  baixo desce para os lados. Num dos rostos de teste ainda aparece um montinho ao fundo.
- Queixo raso sobre pescoço recuado: o forro da boca não sai mais por baixo dele visto de lado (sobra até 0,5%).
- Presas para fora da boca fechada (meio-orc): o corte da boca dá a volta nelas e elas descem inteiras com a
  mandíbula. Vale para 1 ou 2 presas claras e estreitas, em boca humana sem vão. Provado só em cabeça sintética.

## 0.7.45 — 2026-12-26 (bigode, peito do focinho, olho em pele branca)

- Bigode que pende sobre o lábio de baixo: a pele escondida só por ele não é mais apagada, e o interior da boca
  deixa de aparecer com a boca fechada (no teste, de 51 para 15 de 1640 raios; melhora, não zera).
- Focinho com a cabeça sentada no peito: o peito fica parado quando o queixo desce.
- Olho grande pintado em pele branca: rubor da bochecha, narina e canto da boca não entram mais no contorno; a
  pálpebra passava da cabeça.
- Limites: dragão de perfil marcado à mão fala, mas a pálpebra cobre só metade do olho. Presas para fora da boca
  ainda não têm caso de teste.

## 0.7.44 — 2026-12-26 (boca rasa ganha interior)

- Boca que o modelo traz como um sulco raso ou pintada (cachorro de desenho, gnomo de barba): é fechada antes do
  corte e ganha dentes, gengiva e língua como uma boca de lábios encostados.
- Limites: vão bem mais alto que fundo (entre as pontas de um bigode) fica como estava, abrindo pouco e sem
  interior. O limite 1,7 vem de três personagens e não tem teste próprio. De perto sobra uma linha fina entre os
  lábios do cachorro e dentes de recorte irregular no gnomo.

## 0.7.43 — 2026-12-26 (boca que veio aberta fecha)

- Personagem gerado de imagem com a boca aberta: em repouso a boca fecha, e abrir devolve a abertura do modelo.
  Vale para focinho, bico e rosto humano.
- Fundo da boca que o gerador pinta com pedaços da pele: ganha uma película escura por cima.
- Limites: risada de orelha a orelha (a beira de baixo teria de subir mais de 0,3 da largura da boca) fica como
  veio. A ligação no rosto humano foi vista em foto de 5 personagens, sem teste próprio.

## 0.7.42 — 2026-12-26 (dentes do fundo, queixo fino, pálpebra)

- Dente do fundo: era quase preto e brilhante, parecia metal. Escurece até 0,3 e brilha menos.
- Queixo fino ou preso ao pescoço: dente e gengiva de baixo que sairiam pela pele do queixo com a boca aberta não
  são criados.
- Cor da pálpebra: brilho forte de um lado do rosto era lido como pele e a pálpebra saía clara demais.
- Focinho: quando a marca de um olho assenta na sobrancelha, o olho é refeito no lugar espelhado do outro. A
  pálpebra pintada não passa de 1,2 raio do globo.
- Olho de desenho: a sobrancelha não entra mais no contorno do olho (limite de 0,75 para 0,85 da altura).
- Limites: os limites 0,85 e 1,2 não têm teste próprio. Imagem com a boca já aberta: a boca não fecha. Dragão de
  perfil pede os cliques. Fala e risada foram medidas com sinal simulado, sem câmera.

## 0.7.41 — 2026-12-26 (olho de desenho fecha inteiro)

- Olho de desenho bem maior que o contorno dos pontos (gnomo, palhaço, monstro, policial): sobrava íris e branco
  abaixo da pálpebra fechada. O contorno cresce até onde a pintura do olho acaba, e a pálpebra de cima vai mais
  longe e passa mais à frente da de baixo. Em 99 rostos, mudam 38.
- Íris: menor raio de 0,16 para 0,14. Em 22 olhos marcados à mão, erro médio 0,285 para 0,253 raio, nenhum pior.
- Medido: a dobra do pescoço (0.7.40) não tem custo mensurável (0,5 a 0,6 ms por quadro com e sem ela, 1920x1080).
  Mexer em 12 controles do Estúdio depois de montado não deixa material sem a dobra.
- Limites: a íris direita de um ruivo segue fora do centro (é quase tão clara quanto o branco); o olho que é só uma
  mancha escura não tem teste próprio; num personagem a linha do olho fechado fica um pouco serrilhada.

## 0.7.40 — 2026-12-26 (ombros parados quando a cabeça vira, íris no lugar)

- A pose girava o busto inteiro e a borda cortada de baixo aparecia. Agora os ombros ficam parados e o pescoço
  dobra na placa de vídeo (uma matriz por quadro). Conferido em fotos de 14 personagens com a cabeça inclinada.
  Não vale para VRM, onde quem vira já é o osso da cabeça.
- Íris: o brilho pintado na imagem puxava o disco da íris para o lado. Em 22 olhos marcados à mão (12 personagens):
  não achados 4 para 0, erro médio 0,427 para 0,287 raio. Três olhos pioraram um pouco. Os parâmetros foram
  escolhidos nesses mesmos olhos.
- O brilho pintado sai de dentro da íris (o globo já tem o dele, que se move).
- Quadro: ao montar o rosto no Estúdio o personagem se enquadra na hora; chapéu ou chifre para a frente não sai
  cortado.
- Limites: custo do shader por quadro não medido; num ruivo a íris direita segue um pouco fora do centro; gnomo e
  palhaço mostram, de olho fechado, um pedaço do olho pintado abaixo da pálpebra de baixo.

## 0.7.39 — 2026-12-26 (busto inteiro no quadro, mesa mais suave)

- Quadro: num busto curto o corte de baixo era fixo e deixava queixo e ombros de fora, no Estúdio e no OBS. A
  altura dos ombros passa a ser calculada pela distância dos olhos à boca. Em 12 personagens: 5 melhoram, os
  que já cabiam ficam iguais. Quem já salvou zoom ou posição vê o avatar um pouco menor.
- Mesa: a esfera de cada peça vem medida do Worker. Pior intervalo da tela com 3 entradas: 250, 167 e 134 ms antes,
  117, 117 e 117 ms depois (uma rodada de cada lado).
- Olho: o ajuste do contorno pela pintura (0.7.38) serrilhava a pálpebra quando a íris tem o tom da pele (macaco);
  nesse caso ele se desliga.
- Limites: com a cabeça uns 17 graus inclinada, a borda de baixo do busto pode aparecer; montar o rosto no Estúdio
  só reenquadra ao recarregar; a íris direita do ruivo sai mais pálida que a esquerda (causa não investigada).

## 0.7.38 — 2026-12-26 (pálpebra limpa em rosto realista, aviso de modelo sem cor)

- Olho realista fechado: a malha gerada às vezes vem em casca dupla (uma segunda folha de pele logo atrás) e as
  duas brigavam na pálpebra, dando manchas escuras. A folha de trás agora fica sempre atrás.
- O contorno do olho vai até onde a pintura do olho acaba: não sobra faixa de íris e de branco na pálpebra fechada.
- Gerador: quando a pintura falha, o modelo saía só com a forma e ninguém avisava. Agora a tela de geração avisa.
- Medido no PC do dono (ruivo, 28.826 vértices): ao remontar no Estúdio a tela parava 1,9 a 2,3 s na 0.7.36 e
  para 0,11 a 0,22 s desde a 0.7.37; a espera total ficou uns 0,2 s maior.
- Limite: o ajuste do contorno pela pintura não tem teste automático; a prova são os modelos reais.

## 0.7.37 — 2026-12-26 (olho pintado fecha inteiro, rosto achado mais rápido, montagem do Estúdio no Worker)

- Olho pintado em pele que não é esfera (águia, raposa): a pálpebra segue o contorno da pintura e fecha inteira,
  na cor da pele de baixo do olho.
- Achar o rosto: a rede de criaturas fica 20 s na placa entre pedidos e sai antes de gerar (raposa: 13,9 para
  5,7 s). A busca de olhos descarta cedo quem não chega ao mínimo, com o mesmo resultado.
- Boca larga vale mais que uma mancha na altura do peito.
- O Estúdio monta o rosto no Worker, pelo mesmo caminho do OBS e da mesa. Remontar com outra aparência dá o mesmo
  que na página (antes sobrava a anatomia antiga). Ajustes feitos durante uma montagem se juntam na seguinte.
- Limite: com o personagem leve de teste a tela ainda para uns 0,8 s ao remontar, igual a antes; ganho em
  personagem pesado ainda não medido.

## 0.7.36 — 2026-12-26 (cabeça virada na imagem, montagem mais rápida, mesa e fundo)

- Personagem gerado com a cabeça virada (dragão, raposa, águia): o rosto passa a ser achado sozinho, lendo a
  pintura de frente para onde a cabeça olha. Só vale quando olhos e boca batem com o reconhecimento de criaturas.
- Olho grande em pele quase branca (dragão branco) é medido inteiro.
- Interior da boca que aparecia embaixo de um queixo curto sobe até ter pele na frente.
- Montagem do rosto de 24 a 33% mais rápida (ruivo 4,7 para 3,2 s; outro 5,0 para 3,8 s, sem contar a detecção).
- Mesa: personagem que nunca passou pelo Estúdio tem o rosto montado sozinho ao entrar (11 a 15 s; antes só a
  cabeça mexia). Rosto não reconhecido entra só com a cabeça, com aviso. Medido num PC só: 8 personagens falando
  em 1920x1080 a 59,9 quadros por segundo.
- Fundo com imagem enviada: foto grande aparecia no Estúdio e não chegava ao OBS, sem aviso (o motor recusava a
  receita acima de 64 mil letras). O limite sobe, a imagem é guardada com até 1920 px, há "Trocar imagem…" e
  aviso quando o arquivo não abre.
- Limites: achar o rosto de cabeça virada ainda leva de 14 a 43 s; onça segue pedindo os pontos à mão; na águia
  sobra um canto do olho ao piscar e o bico quase não abre; a tela ainda trava durante a montagem no Estúdio.

## 0.7.35 — 2026-12-26 (rosto reconhecido em desenho, robô e bicho; gerador com menos memória)

- Rosto reconhecido sozinho em mais personagens: desenho de boca miúda (a sombra do pescoço ganhava da boca),
  robô (a boca era lida no peito) e bicho de olhos de botão (os olhos caíam no focinho). Olho de botão e lente
  de robô viram olho que pisca (`buttonEye`).
- Olho fechado: fim do dente que sobrava na borda da pálpebra.
- Gerador: a pintura carrega um modelo por vez e em meia precisão. Pico de memória 23,9 para 16,1 GB (placa:
  12,7 para 9,8 GB), tempo 45,8 para 49,9 s, mesma malha e mesma textura. Com pouca memória livre, o modelo de
  forma sai antes da pintura.
- Ao vivo: o "o" da fala para em 45%; acima disso virava bico e mostrava os dentes.
- Ao vivo: o app pede 60 quadros por segundo à câmera (a que não chega lá entrega o que tem) e lê o rosto assim
  que o quadro da câmera chega. Simulado: fala normal 88% para 93% do movimento, atraso 41 para 28 ms. Não
  medido com câmera de verdade.
- Estúdio: escolhido o personagem, a lista de avatares se recolhe sozinha.
- Limites: cabeça virada na imagem (dragão, raposa) ainda pede os pontos à mão; montar um personagem pesado
  leva uns 40 s.

## 0.7.34 — 2026-12-26 (fala e risada mais fiéis, olho fechado sorrindo)

- Ao vivo: as formas da boca que a câmera lê fraco (o "o" da fala, boca esticada, lábio de cima erguido, canto
  para baixo, lábios apertados) saem de 1,5 a 2 vezes mais fortes; sorriso, bico e queixo, que já chegavam
  inteiros, não mudam. Medido com cada forma a 100% no rosto modelo. Vale no Estúdio, no OBS e na mesa.
- Risada: a bochecha sobe junto com o sorriso (a câmera nunca lê a bochecha).
- Olho fechado sorrindo: a pálpebra de baixo não atravessa mais a de cima (o risco escuro na linha do olho).
- Olho de desenho: o reflexo volta a ser um ponto de luz, em vez de uma névoa sobre o olho.
- Limite: medida em render de um rosto só; falta conferir com pessoa na câmera.

## 0.7.33 — 2026-12-26 (cenários de fundo)

- Fundo do personagem: seis cenários desenhados (taverna, floresta, masmorra, montanhas, espaço, biblioteca),
  no lugar das cores lisas. São feitos por código (`scripts/fundos.py`), sem foto nem download: 180 KB somados.
  Iguais no Estúdio e no OBS; quem já tinha escolhido taverna, floresta ou masmorra passa a ver o cenário.

## 0.7.32 — 2026-12-26 (gerou, o rosto monta sozinho)

- Ao fim da geração, o botão "Usar na câmera (monta o rosto)" abre o Estúdio no personagem novo.
- Aberto por esse botão ou por "Preparar rig", o Estúdio monta o rosto sozinho, uma vez, se o personagem
  ainda não tem rosto montado. Rosto não reconhecido para nos pontos e pede conferência, como antes.
- Risada: os dentes de cima crescem até o lábio erguido, com menos gengiva à mostra.
- Boca aberta: o forro da boca não atravessa mais o queixo que recua, nem a bochecha sob os óculos.
- Bigode na frente de um canto da boca não vira mais o rosto para o lado (quando boca e olhos discordam
  mais de 20°, valem os olhos).
- Limites: porco com a boca ruim, viking com gengiva manchada, onças e crocodilo só marcando os pontos.

## 0.7.31 — 2026-12-26 (dentes e gengiva na risada)

- Risada com o lábio erguido: a gengiva não atravessa mais os dentes de cima e aparece mais dente que gengiva.
- Boca pequena: os dentes do meio acompanham o lábio de cima; antes só os do canto apareciam, como presas.
- Presa de orc segue o lábio de baixo ao abrir a boca e sorrir.
- **Continuam:** dentes do pescador no recorte de ombros, lábio rasgado do porco, viking de olhos fechados no desenho.

## 0.7.30 — 2026-12-26 (piscada com a cabeça erguida)

- A leitura da piscada acompanha a inclinação da cabeça (`blinkAtLevel`). Medido em renders do rosto modelo,
  cabeça de -20° a 25°: o olho fechado fechava de 88% a 100% e agora fecha 100%; o olho aberto saía até 52%
  fechado a 25° e agora no máximo 32%.
- **Limite:** de 30° para cima a câmera lê aberto e fechado quase igual; medido num rosto só, em render.

## 0.7.29 — 2026-12-26 (dentes, língua e íris à escolha)

- Painel do rosto: tipo de dente (do personagem, normal, vampiro, serrilhado, orc, sem dentes), tamanho
  (curto, médio, longo), cor e sombra; com ou sem língua; com ou sem íris. "Aplicar e remontar o rosto"
  refaz o rig; fica na receita e o OBS mostra igual.
- Língua nova: malha fechada, mais clara, com sulco, e o movimento `tongueOut`. No Studio, "Língua ao abrir
  bem a boca" a põe para fora com a boca bem aberta (a câmera não lê a língua).
- Brilho dos olhos: o reflexo branco pintado na foto de um olho de uma cor só é apagado na montagem, e o
  brilho acima de 100% passa a ter efeito.
- Biblioteca: miniaturas em branco com muitos cartões (o navegador só mantém 16 telas 3D) e o rótulo
  "capabilities.upload".
- Detecção em desenho: boca sob bigode, boca em "o" e olho lido no cabelo.
- **Limites:** no focinho a língua não sai e o olho esculpido não perde a íris; vampiro e orc ficam discretos
  no lobo; a língua para fora é uma regra pela abertura da boca, não uma leitura da câmera.

## 0.7.28 — 2026-12-25 (versões do personagem salvas com nome)

- Cartão "Versões salvas" no Studio: guarda com um nome tudo do personagem (rosto, cores, olhos,
  boca, fundo e enquadramento); "Usar" volta àquela versão e o OBS mostra a mesma.
- **Limite:** ficam no armazenamento do app naquele computador.

## 0.7.27 — 2026-12-25 (fala e risada chegam ao personagem; ajustes de olhos, boca, brilho e fundo)

- **Resposta ao vivo.** O filtro das expressões engolia o movimento rápido. Medido antes e depois
  (`tests/resposta.ts`): fala a 5 por segundo chegava com 24% da amplitude e passa a 68%; abrir de
  repente levava 200 ms e passa a 83 ms; sem tremor a mais com o rosto parado. O passo do desenho
  deixou de depender da taxa de quadros.
- **Piscada inteira e boca mais aberta.** A piscada parava em 0,9 (7 a 8% do olho à mostra) e agora
  chega a 1; a boca abre até 30% a mais, 25% de saída.
- **Ajustes no Studio, guardados com o personagem e iguais no OBS:** fechar dos olhos, abertura da
  boca, força das expressões, brilho dos olhos e cor do brilho, fundo (7 prontos ou imagem enviada).
- Roda do mouse aproxima e arrastar move o personagem; lista de avatares recolhível.
- **Limites:** medido na cadeia do app, não com uma pessoa na câmera; o brilho não foi conferido por
  imagem num globo fabricado; na versão web a imagem de fundo enviada não chega ao OBS.

## 0.7.26 — 2026-12-25 (furo no olho não trava; gerar só dos ombros para cima)

- **Furo na malha dentro do olho** (lente de óculos vazada num busto gerado) não trava mais a
  montagem (`painted-eye.ts`).
- **Olho de cor única largo**: some o pontinho vermelho no canto do olho dos azuis.
- **"Só dos ombros para cima" na tela de gerar** (`shoulder-crop.ts`): o app acha o rosto na imagem
  e oferece gerar só o busto. Desligada de saída: em 14 pares o rosto ganha triângulos (1,7 vez),
  mas o resultado ganha em uns e perde em outros (pescador, macaco de desenho).
- **Limites:** boca no lugar errado em dois desenhos (cabelo sobre o olho, viking); olhos de fábrica
  atrás de lente furada.
- `tests/rosto.ts` 106 casos; novo `tests/ombros.ts` (6).

## 0.7.25 — 2026-12-25 (olho de cor única fecha por inteiro; queixo sem furo de boca aberta)

- **Olho de cor única, bem diferente da pele** (cabeça azul de olho vermelho, `followPaint`): o
  contorno vai até onde a cor acaba e o globo leva a pintura original. Antes a piscada deixava uma
  faixa vermelha. Só quando olho e pele diferem 40 ou mais em Lab (a, b), nos dois olhos.
- **Queixo com a boca toda aberta**: o fundo do queixo não fura mais o queixo que desce (homem
  barbudo importado). Modelo que já vem de boca aberta segue a regra antiga.
- **Limites:** nos azuis sobra um fio escuro na linha do olho fechado e, em três, um pontinho
  vermelho no canto de um olho; a fresta fina na piscada do ruivo importado continua.
- `tests/rosto.ts` 103 casos.

## 0.7.24 — 2026-12-25 (criaturas reconhecidas sozinhas; focinho fechado por dentro)

- **Criatura inserida monta sozinha** (só no app do PC). Sem rosto de gente nem de desenho, o motor
  local usa a rede de visão que já vem no Hunyuan3D-2mini (DINOv2, sem download novo) e acha olhos
  e boca comparando com as criaturas de fábrica (`creature-face.ts`, `worker-3dgen/face_points.py`,
  `POST /api/local/face-points`). 7 a 14 s e 3,7 GB de placa, só nesses casos.
  Medido no PC do dono: arqueiro réptil da biblioteca dele, dragão arqueiro, águia, dino, onça e
  lobo. Barco, baú, casa e jacaré são recusados.
- **Focinho.** Fundo da garganta fechado; borda do corte em pedaços emendada (onça e ave abriam a
  boca quase sem interior); marca na borda do olho ainda acha o globo; focinho comprido sem globo
  fica com os olhos parados em vez de ir para o rig de gente, que rasgava.
- **Limites:** crocodilo, jacaré, cavalo, carpa e burrinho de corpo inteiro pedem os pontos à mão;
  bocarra já aberta é recusada. Os 62 modelos de teste não foram refeitos nesta versão.
- `tests/rosto.ts` 101 casos; `desktop/tests/test_engine.py` 41.

## 0.7.23 — 2026-12-25 (nada da boca aparece sob o nariz; olho do próprio rosto)

- **Manchas vermelhas e dente sob o nariz** (homem ruivo e policial, vistos pelo dono com a câmera).
  A limpeza atrás dos lábios abria um buraco na pele sob o nariz, e gengiva, raiz dos dentes e fundo
  da boca ficavam atrás do nariz em vez de atrás dos lábios. Em 24 rostos, de frente e de baixo:
  pontos do interior acima do lábio de 2.934 para 35 (todos no porco).
- Rosto realista com os 68 pontos guarda a íris e o branco do próprio rosto (`ownIrises`).
- Dentes de cima aparecem no sorriso; língua atrás dos dentes de baixo; boca já aberta não puxa
  mãos e corpo.
- Vaca e burrinho de frente reconhecidos sozinhos (`beastFace`).
- **Limites:** onça sem mandíbula no 3D gerado; queixo da vaca entra no avental; riscos sob a boca
  do porco; gengiva demais com o lábio muito erguido.
- `tests/rosto.ts`: 98 casos.

## 0.7.22 — 2026-12-25 (olho fecha todo; enquadramento ajustável)

- **O olho não fechava todo** (relato do dono com a câmera). O MediaPipe lê só 0,64 a 0,73 em
  `eyeBlink` com o olho fechado (medido em renders do rosto modelo). `lidShut` leva essa faixa a
  0–1 antes de descontar o olhar para baixo; vale para GLB, VRM e a cabeça de demonstração.
  Olho fechado: 100%. Cabeça 25° erguida olhando a câmera: 51% (43% de verdade). Sorriso: 8%.
- **Limite:** com a cabeça 25° erguida o olho fechado fecha cerca de 75%.
- **Enquadramento.** Studio e `/obs` mostram a cabeça inteira por padrão (o quadro da mesa). O
  Studio tem "Enquadramento": aproximar, esquerda/direita, baixo/cima e "Centralizar". Fica na
  receita (`view`), então o OBS e a mesa mostram igual, e vale para qualquer personagem.
- `frontend/tests/olhar.ts`: 16 casos com as leituras medidas.
- **Não medido:** uma pessoa de verdade na câmera.

## 0.7.21 — 2026-12-25 (olhos não fecham mais ao levantar a cabeça)

- **Olhos que fechavam sozinhos com a cabeça erguida** (relato do dono com a câmera). Olhando a
  tela de cabeça erguida, o olhar vai para baixo; a forma `eyeLookDown` do personagem já fecha 54%
  do olho, e a piscada lida pela câmera somava por cima. Agora a piscada fica só com o que o
  olhar não fechou (`blinkBesidesGaze`, em `applyFaceToGlbMorphs`, igual no Studio e em `/obs`).
  Com piscada 0,45 e olhar 0,8: o olho fechava 86%, agora 45%. Piscada de verdade segue fechando.
- Personagem sem a forma `eyeLookDown` recebe a piscada como antes.
- **Não medido:** os valores com uma pessoa de verdade na câmera.
- Teste novo: `frontend/tests/olhar.ts` (5 casos; confere também as constantes contra a cabeça de
  referência).

## 0.7.20 — 2026-12-25 (olho de desenho sem branco; gola parada sob o queixo; mais cinco fotos da foto ao OBS)

- **Olho de desenho sem branco** (menino de gorro, menina): íris chapada e escura, de outra cor que
  a pele, conta como olho mesmo sem pupila preta; sombra em degradê não. Em 62 modelos só o gorro
  passou a ser achado, sem rosto falso novo.
- **Gola e corpo sob o queixo** (`keepToChin`): a mandíbula perde força pela volta que a malha dá
  por baixo do queixo. Pixels que se mexem com a boca bem aberta no menino de óculos: de 16.109
  para 1.759; no touro, a metade.
- **Boca de desenho sem vinco:** o corte segue a linha pintada. Se o detector de gente põe os lábios
  fora da boca pintada, vale a pintura (`missesMouth`).
- **Olho fechado na foto** (`closedLash`): os pontos vão para o cílio e a íris fica com a cor de
  fábrica, em vez de flutuar acima dele com cor de pele.
- **Dentes da boca larga:** de baixo é o dente que anda com a mandíbula; canino e molar não ficam
  mais partidos entre as arcadas (porco, macaco). O alívio de rasgo (`easeTears`) vale para todos
  os rostos, menos na beira da boca e das pálpebras.
- Pálpebra de baixo do azul de orelhas grandes no meio da piscada: de 447 pixels para 0.
- **Medido:** 23 bustos da foto ao `/obs`: 20 montam sozinhos e iguais ao Studio; 3 dão o aviso.
- **Limites:** onça e vaca não são reconhecidas, e na onça nem os pontos à mão dão um rosto bom;
  no porco a pálpebra fica irregular; na menina sobra uma dobra na bochecha ao sorrir; o azul de
  orelhas grandes (boca já aberta) puxa mãos e corpo ao abrir toda a mandíbula.
- Testes: `rosto.ts` passa de 75 para 85 casos.

## 0.7.19 — 2026-12-25 (linha sob o olho na piscada; óculos e bigode; da foto ao OBS em cinco fotos novas)

- **Linha sob o olho no meio da piscada.** A pálpebra de baixo fabricada parte de trás do globo e só
  chega à pele no fim. Pixels dela à mostra em 0,3 / 0,5 / 0,7, no anime: de 1.326 / 2.072 / 2.448
  para 0 / 0 / 17. Em cinco desenhos o pior caso é 447 (era 3.583). O olho fechado não muda.
- **Óculos e bigode.** O canto da boca seguia a linha escura até a armação ou o bigode; agora, se a
  linha avança em relação à boca, o canto não vai com ela. Armação ou sobrancelha grossa emendada
  na íris: os dois olhos são medidos sem o que está bem à frente deles.
- **Bico que cobre a boca** (`behindBeak`, águia de corpo inteiro): avisa em vez de montar a boca no
  pescoço.
- **Cinco fotos novas levadas da foto ao `/obs`**: três montam o rosto certo (na 0.7.18, uma). Em 57
  modelos de teste a detecção só mudou na águia inteira e nos dois touros.
- **Painel:** a cor base do material às vezes aparecia branca ao reabrir (o modelo carregava antes
  da receita). O personagem estava certo; só o seletor mostrava a cor errada.
- **Limites:** onça (cabeça fora do centro do busto) e menino de gorro (olho sem branco) não são
  reconhecidos e pedem os pontos à mão; ave de bico fechado também. Com a boca bem aberta a gola
  da roupa ainda se deforma um pouco sob o queixo em dois bustos.
- Testes: `rosto.ts` passa de 64 para 75 casos.

## 0.7.18 — 2026-12-25 (ave reconhecida sozinha; peito da ave parado; olho de anime sem sobra)

- **Ave de bico aberto reconhecida sozinha** (`openBeak`, `painted-face.ts`). Olhos mais afastados
  que os de gente só contam se a forma mostrar um bico aberto entre eles (avança, tem um degrau
  para dentro embaixo e o degrau termina num canto de cada lado). Em 51 modelos só a águia (busto)
  mudou; bigode saliente não passa por bico.
- **Peito da ave** (`muzzle-rig.ts`): o alcance da mandíbula caiu para meio bico. O peito andava
  0,42 da distância entre os olhos com o bico; ficou em 0,04. O bico abre o mesmo tanto (0,32).
- **Olho com o branco pintado da cor da pele** (anime): a medida parava na íris. Agora vai até o
  risco escuro da beira. Olho à mostra com a pálpebra fechada, a −0,9 e −0,5 rad: 40 e 26 pixels;
  ficou 0 nos cinco ângulos medidos.
- **Página da mesa** conferida com quatro bustos (humano, águia, anime, menino): peças, cores e
  morphs idênticos aos do Studio. Foi na mesma máquina, com o relé simulado e sem câmera; a
  conexão entre dois PCs pela internet não foi testada.
- **Limites:** a onça segue pedindo os pontos à mão (os olhos foram pintados como manchas); ave de
  bico fechado também; na águia de corpo inteiro a boca cai no pescoço; no anime resta uma linha
  fina sob o olho no meio da piscada.
- Testes: `rosto.ts` passa de 58 para 64 casos.

## 0.7.17 — 2026-12-25 (dentes na boca larga aberta; ave com pontos à mão; olho fechado visto de lado)

- **Dentes na boca larga** (macaco). O arco ocupa 80% da largura da boca (inteiro, saía pelos
  cantos) e o fundo escurece mais devagar com a profundidade. De frente, boca toda aberta: de 549
  para 7.306 pixels de dentes; o fundo deixa de ser preto. O rasgo não voltou.
- **Ave com os pontos à mão** (`muzzle-rig.ts`). A mandíbula perde força pela distância andada na
  malha, não só pela altura, e a cor da pálpebra vem da pele colada ao olho. Na águia: arestas
  esticadas mais de 3 vezes, de 238 para 0 (a pior, de 22,9 para 2,8 vezes); a pálpebra deixa de
  sair cinza. O bico abre o mesmo tanto.
- **Olho fechado visto de lado.** A pálpebra fabricada ganha uma saia que fecha o vão até a pele.
  Globo à mostra em 5 desenhos, a ±0,5 e ±0,9 rad: de até 1.490 pixels para 0 em quatro e 52 no
  pior ângulo do anime. A de cima faz 95% do caminho e a de baixo 5% (eram 86 e 20): o filete sob
  o olho afinou.
- **Limites:** águia e onça seguem sem reconhecimento automático; com o bico aberto o peito da
  águia ainda acompanha um pouco (0,42 da distância entre os olhos; era 0,50); no anime o contorno
  sob o olho afinou, mas não sumiu. A página da mesa não foi aberta.
- Testes: `rosto.ts` passa de 50 para 58 casos, com teste próprio para a boca larga, a ave e o
  olho de lado (os três falham na 0.7.16).

## 0.7.16 — 2026-12-25 (boca larga com os cantos no lugar; pálpebra a meio caminho não entra na pele)

- **Boca larga** (macaco, palhaço). Os cantos vão até o fim da linha pintada (`mouthEnd`). O corte
  mudou só para boca com mais de 1,3 vez a largura humana encaixada: nada é apagado nos 10% de
  cada ponta (era o rasgo), o corte segue o vinco com pele à frente dos dois lados e os dentes de
  cima descem um pouco. Macaco: interior à mostra em repouso de 29 pontos para 0. O lábio de baixo
  desce mais (em distância entre os olhos): macaco de 0,465 para 0,565; palhaço de 0,628 para 0,665.
- **Pálpebra a meio caminho.** A folha parte da beira do olho, não da pele. Parte dela escondida
  na pele (os dentinhos), em 5 desenhos de frente, em 0,3 / 0,5 / 0,7 de piscada: de 29 a 42% /
  16 a 25% / 8 a 18% para até 3,5 / 5 / 6,4%. De olho aberto a imagem é idêntica.
- Humano, policial, estátua e viajante saem idênticos. 11 de 13 bustos montam sozinhos e saem
  iguais no Studio e no `/obs`; nos 51 modelos, nenhum rosto falso novo.
- **Limites:** com a boca do macaco toda aberta, de frente, aparecem menos dentes que na 0.7.15
  (549 pontos contra 1.287) e o fundo fica mais escuro; a meia abertura aparecem mais (1.832
  contra 1.555). O corte da boca larga não tem teste automático próprio (conferido só no macaco).
  No anime ainda se vê um contorno leve sob o olho; fechado e de lado, uma pontinha do olho
  aparece em alguns personagens. Onça: um olho foi pintado como manchas, não há par. Águia: os
  olhos são achados, mas a boca cai no peito e, com pontos à mão, a pálpebra sai cinza e o pescoço
  estica; segue com o aviso. A página da mesa não foi aberta.
- Testes: `rosto.ts` passa de 42 para 50 casos.

## 0.7.15 — 2026-12-25 (borda da pálpebra some na pele; Noel reconhecido; casco e manchas não passam mais por rosto)

- **Borda da pálpebra fabricada.** Ela passa um pouco do recorte e some aos poucos sobre a pele
  (alfa por vértice), com a normal e a aspereza da pele ali; no contorno da cabeça a borda fica
  curta. Fechada, deixa ver no máximo 1,4% do olho (5 desenhos, 3 ângulos).
- **Par de olhos falso.** Em 51 modelos, a 0.7.14 via rosto no casco de uma tartaruga e nas manchas
  de uma onça de corpo inteiro. Agora o par precisa ter a mesma pele em volta e um espelhar o
  outro; os dois modelos recebem o aviso para marcar à mão.
- **Boca sob o bigode** (Noel): segundo corte, só para o que é bem escuro, com os cantos nivelados
  com os olhos. O Noel monta sozinho, no busto e no corpo inteiro: 11 de 13 bustos.
- **Testado e descartado:** levar os cantos da boca até o fim da linha pintada (macaco, palhaço).
  O ponto ficava certo, mas a boca do macaco rasgava nos cantos e perdia os dentes. Só vale
  refazer junto com o corte da boca. No azul não havia erro: a marca feita à mão é que estava fora.
- **Limites:** bustos da águia e da onça pedem os pontos à mão; na águia de corpo inteiro a boca
  cai no pescoço; com o olho a meio caminho ainda aparecem dentinhos na beira da pálpebra; a
  página da mesa não foi aberta. A 0.7.14 não chegou a ser instalada no PC de teste.
- Testes: `rosto.ts` passa de 38 para 42 casos.

## 0.7.14 — 2026-12-25 (o que a prova no app instalado mostrou: pele metálica, rosto no lugar errado, personagem de costas)

Prova da 0.7.13 no app instalado, com 13 bustos e detecção automática. Studio e `/obs` saíram
iguais (no máximo 91 pixels de 176 mil, arredondamento). Corrigido:

- **Pele com aspecto de metal.** Material glTF sem `metallicFactor` vale 100% metal, e o gerador
  exportava assim: pele escura e contrastada. `_sem_metal` (`backends.py`) corrige ao gerar e
  `undoDefaultMetal` (`gltf-metal.ts`) ao abrir, o que cobre os modelos já na biblioteca (só arquivos escritos pelo gerador; modelo de
  fora com metal de verdade fica como veio). Arquivo
  já exportado pelo app precisa ser exportado de novo.
- **Rosto no lugar errado.** O detector marcava olhos no cabelo (anime) e um "rosto" na mão (azul).
  Agora o rosto só vale se 3 de 5 vistas (de lado e só com a pintura) concordarem; em modelo sem
  textura contam as 2 vistas de lado. Sem rosto humano, `painted-face.ts` procura o par de olhos
  grandes e a boca pela pintura; sem boca, avisa em vez de montar.
- **Personagem de costas.** A caixa do three soma o alcance dos morphs; com as expressões montadas
  o meio caía na frente do rosto. `restBoxes` usa a caixa em repouso. O erro já existia.
- **Cor da íris** lida dentro da abertura do olho (`eye-color.ts`); a cor lida não tinge mais a
  íris que já vem pintada (`irisSeen` na receita); a escolhida à mão continua valendo.
- **Pálpebra fabricada** com a cor da pele em volta, ponto a ponto, e o traço dos cílios da
  pintura. Fechada, deixa ver de 0 a 1,3% do globo (4 desenhos, 3 ângulos); no anime eram 12%.
- Com o código novo, 10 de 13 personagens montam sozinhos e saem iguais no Studio e no `/obs`, em
  3 a 6 s. Águia, Noel (boca sob a barba) e onça não são reconhecidos e pedem os pontos à mão.
- **Limites:** no azul os pontos da boca ficam até 0,6 da distância entre os olhos fora da marca
  feita à mão; no palhaço e no macaco os cantos da boca saem do ponto; de perto a borda da
  pálpebra fabricada ainda aparece; a página da mesa não foi aberta (só a montagem dela). A
  detecção faz 5 vistas a mais, uma vez, ao montar.
- Testes: `rosto.ts` passa de 22 para 38 casos; `test_paint.py` de 25 para 29.

## 0.7.13 — 2026-12-25 (olho grande de desenho fecha de verdade; boca que já vem aberta não é cortada)

- **Olho de desenho** (`painted-eye.ts`). O rig recortava um olho de tamanho humano sobre o olho
  pintado: sobrava íris pintada e ela continuava à vista de olho fechado. Agora mede na textura o
  branco e a íris; se o olho pintado passa da folga do humano, o recorte segue esse contorno, o
  globo leva a pintura original e uma pálpebra fabricada fecha por cima. Íris pintada à vista com
  o olho fechado, em 5 bustos do gerador: de 43 a 94% para 0 a 1,1%.
- **Boca já aberta na forma** (`mouth-gap.ts`, também no rig de focinho). O corte supunha lábios
  fechados: dentes e placa soltos, e o bico de uma águia rasgava na lateral. Agora o vão esculpido
  é achado com raios e nada é cortado nem fabricado ali: o assoalho vai com a mandíbula, o céu fica,
  a garganta estica. Bico da águia: abertura extra de 11% para 21% da largura, sem rasgo. Abertura
  extra de 33 a 66% nos 5 bustos de boca aberta (meta 15%).
- Humano realista, policial, estátua e macaco saem idênticos a antes.
- **Limites:** pálpebra fabricada lisa e de uma cor, sem os cílios pintados; num busto de anime
  ainda aparecem 12% do olho pintado (quase só branco) de olho fechado; olhar para cima limitado
  quando há boca aberta logo abaixo; língua e dentes esculpidos não têm movimento próprio; olho
  grande no rig de focinho segue como estava. Montagem mais lenta nos bustos de olho grande (1,9 a
  2,8 s para 3,0 a 4,1 s), fora do laço de quadros.
- **Não testado:** detecção automática dos pontos (marcados à mão), 68 pontos só em cabeça
  artificial, Studio e `/obs` com esses bustos. Teste novo: `frontend/tests/rosto.ts` (22 casos).

## 0.7.12 — 2026-12-25 (foto fora do lugar não duplica mais traços; malhas saem fechadas)

- **A foto podia ser colada fora do lugar e duplicar um traço** (uma águia saiu com dois bicos). O
  desenho da foto só era conferido contra o modelo quando a foto era girada; de frente, bastava a
  silhueta (0,91 na águia, com o desenho batendo 0,01). Agora, de frente também se confere; se não
  bate, tenta-se um giro pequeno e, sem convencer, a foto fica de fora e vale a pintura. Em 73
  pinturas da bancada só duas mudaram (uma melhorou, outra equivalente) e nenhuma perdeu a foto.
  Custa uns 3 s a mais nos casos de dúvida. Limite: o corte entre giro pequeno e grande vem de
  poucos exemplos; no erro, a tendência é ficar sem a foto.
- **As formas saem fechadas.** A limpeza tirava triângulos ruins e deixava o furo (`_tapar_furos`
  fecha): 47 de 55 formas fechadas antes, 55 de 55 depois. A redução para 40 mil faces deixava
  faces coladas e arestas com quatro faces (`_sem_dobras`): bustos pintados fechados e sem aresta
  defeituosa, 0 de 3 antes, 5 de 5 depois. O corte de lábios e pálpebras do rig sobre essas malhas
  ainda não foi testado.
- **Medido e não adotado:** Hunyuan3D-2 (dit-v2-0) e 2.1 como gerador de forma, em 30 cabeças cada
  contra dois originais (humano e dragão). O 2.0 é pior (olhos 45,9° contra 24,7°). O 2.1 empata no
  humano (rosto 16,3° contra 16,2°), ganha no dragão (boca 26,6° contra 32,6°), leva 60 s contra
  5 s e cria uma chapa plana na base em parte dos bustos; arredondar o corte ou dar margem não
  resolve todos. Escolher a melhor de 3 sementes renderia no máximo 10% no humano e 3% no dragão.
  Pintar com vistas de 768: ganho invisível, 15 s a mais.
- Não rodado: `test_gen.py`.

## 0.7.11 — 2026-12-25 (gerar sem acesso ao huggingface.co; pintar modelo carregado sem rachar)

- **A geração caía no TripoSR ou falhava quando o huggingface.co não respondia**, mesmo com o
  modelo inteiro no disco: a biblioteca consulta o site a cada carga. Visto no PC do dono, onde o
  antivírus passou a trocar o certificado do site (SSLError); vale igual para PC sem internet.
  Agora, se a consulta falha e o modelo pedido está no disco, ele é usado e o registro avisa. Se o
  modelo nunca foi baixado, o erro da rede continua aparecendo. Provado com a recusa real: antes
  3 de 3 falhavam, depois 3 de 3 abrem. Teste novo: `tests/test_disco.py`.
- **Pintar um modelo carregado com textura abria a malha nas costuras** (18 mil e 7 mil arestas
  soltas em dois modelos do dono; zero depois): os pontos das costuras vinham repetidos e a redução
  rachava ali. Agora solda antes de reduzir. Em 28 formas geradas pelo app nada muda.
- Não rodado: `test_gen.py`; PC realmente sem internet (só a recusa de certificado).

## 0.7.10 — 2026-12-25 (pálpebras e lábios sem rugas da redução da malha)

- **A redução da malha antes de pintar tinha pressa demais.** O `fast_simplification` reduzia para
  40 mil faces com `agg=7` (o padrão) e enrugava pálpebras e lábios. Com `agg=3`, mesmas faces e
  mesmo tempo. Medido na placa do dono: o erro das normais que a redução causa no rosto cai de 4,1
  para 2,3 graus (mediana de 13 rostos pintados); melhora de 31% a 45% em 5 bustos inéditos e em
  todas as 107 formas testadas. Cor e tempo de pintura praticamente iguais (uns 23 s).
- **Medido e não adotado** (foco: modelos de ombros para cima, rosto acima de tudo): 80 mil faces
  (1,6 grau, mas 52% mais tempo de pintura); recorte automático para ombros acima (melhora só 8 de
  17 casos e às vezes vira a cabeça); suavizar a emenda entre o lado visto e o não visto (a versão
  forte deixa quadradinhos, a suave rende menos de 20%); octree mais fino ou mais passos (quase
  não muda o rosto).
- **O que mais limita o rosto hoje é a forma** do Hunyuan3D-2mini a partir de uma foto só: de 16 a
  32 graus de erro de normais contra o original 3D, contra 2 a 4 da redução. Próximo passo: medir
  geradores de forma maiores. `test_gen` e `desktop/tests/test_engine.py` seguem sem rodar.

## 0.7.9 — 2026-12-24 (mesa trava menos)

- **Quem entra na mesa trava menos os outros:** boca, olhos e expressões do personagem são montados
  fora da linha que desenha. O trabalho que parava a tela caiu de 1,4 s para 0,3 s com o lobo e de
  2,3 s para 0,3 s com a águia, medido sem placa de vídeo. O personagem sai idêntico ao do Estúdio.
- **O personagem volta sozinho se a placa de vídeo reiniciar**, na mesa, no `/obs` e no Estúdio. Antes
  ele sumia da transmissão até alguém recarregar a fonte no OBS.

## 0.7.8 — 2026-12-25 (foto das costas por cima da pintura)

- **O campo "Costas" da tela de gerar passa a valer na pintura.** Antes só servia ao modelo
  multi-imagem; as costas do personagem eram sempre inventadas. Agora a foto das costas passa pela
  mesma cadeia da frontal (`_projetar_foto(extras=...)`: câmera na volta toda com `_camera_extra`,
  encaixe, travas de peça vizinha e de traço dobrado), tem a luz levada à da foto principal
  (`_mesma_luz`) e a pintura em volta levada ao tom dela (`_emendar`). Onde duas fotos veem o mesmo
  ponto fica a que o vê mais de frente, e a principal ganha os empates. Na dúvida do ângulo, a
  extra não entra. A tela manda `imageSides` junto das imagens; sem ele nada muda.
- Medido na placa do dono: em 20 modelos a foto das costas entrou em 19 (a recusada ficou em dúvida
  entre frente e costas) e o erro de cor das costas caiu de 58% a 86%; a frente não piorou e
  nenhuma foto caiu no lado errado. De ponta a ponta pelo servidor: 67 s contra 56 a 59 s, mesmo
  pico de memória de vídeo (13,9 GB).
- **Não passou em tudo.** Fotos de lado quase nunca encaixam (3 de 26), porque a forma nasce só da
  foto da frente: os campos de lado continuam valendo só no modelo multi-imagem. Com foto de outra
  luz e 12 graus torta, 5 de 6 melhoraram e um piorou (dragão, erro de cor 5,2 para 6,9: a luz da
  foto vai junto). Em 4 de 14 conjuntos ilustrados a vista de lado ficou um pouco pior, porque a
  cor das costas avança até ali. Sobra às vezes uma emenda suave (gorro branco). O que estiver na
  foto vai para o modelo, inclusive assinatura e marca d'água. A tela ainda não diz se a foto foi
  usada ou recusada (só o registro, na linha `[cor]`). A regra do ângulo redondo e `_emendar` só
  foram medidas na placa, sem teste automático.
- Defeito antigo, não corrigido aqui: no modelo multi-imagem as vistas são nomeadas pela posição
  depois de tirar os campos vazios (lado sem costas entra como costas).

## 0.7.7 — 2026-12-25 (corrige o ângulo errado da 0.7.6 e os traços repetidos)

- **Defeito da 0.7.6: ângulo da foto escolhido só pelo contorno.** De lado, um bicho a 40 e a -40
  graus tem a mesma silhueta. Um tigre foi girado para o lado contrário e ganhou um segundo rosto no
  pescoço; uma vaca de frente foi girada 22 graus e ficou com olhos e narinas dobrados; um baú
  recebeu um pedaço da foto do lado errado. Agora `_achar_camera` devolve o melhor ângulo de cada
  lado e `_escolher_camera` fica com o que faz o desenho da pintura concordar com o da foto; se
  nenhum concorda (ou a frente concorda mais), a foto entra de frente. Com acordo baixo (0,32 a
  0,40) só gira se também ganhar da frente por 0,2.
- **Traço repetido** (as quatro narinas do crocodilo): onde a pintura já mostra um traço escuro que
  a foto não cobre e a foto traz outro ali perto, fica só o da pintura (`_traco_dobrado`).
- **Manchas na grade do trem**: vinham de lascas finas de foto entre ripas; o escuro novo que elas
  trazem é barrado.
- Medido na placa do dono, erro de cor contra a foto (menor é melhor), 0.7.6 e agora: tigre 14,07 e
  7,82; vaca 19,05 e 8,91; baú 23,58 e 12,91; crocodilo 8,70 e 8,90; trem 9,58 e 9,77; galinha 7,65
  e 7,67. Nas outras imagens já medidas, no máximo 0,32 a mais e até 8% menos nitidez (a casa). A
  etapa da foto leva uns 3 s a mais (de 9 para 12).
- **Não passou em tudo.** Foram quatro rodadas de 5 imagens inéditas; duas reprovaram (vaca, tigre)
  e levaram às correções acima. Na última, o ângulo saiu certo nas 5, mas o barco perde 14% de
  nitidez no ângulo da foto (o limite era 10%; a 0.7.6 tem a mesma perda). Papai Noel e jacaré
  ficam de frente, com mais erro do que no ângulo que a 0.7.6 escolhia (8,33 contra 5,75 e 12,74
  contra 11,13): a regra que os soltaria dá ao jacaré uma segunda fileira de dentes. A vaca mantém
  contornos fantasmas que já vêm da pintura. O cavalo marrom fica sem a foto (forma não bate).
  `test_gen` e `desktop/tests/test_engine.py` continuam sem rodar (nem aqui, nem no CI).

## 0.7.6 — 2026-12-25 (foto por cima também quando a foto é de lado)

- **A foto era recusada inteira em metade dos casos.** O Hunyuan endireita a forma, mas a foto
  muitas vezes é tirada de lado e com perspectiva; a projeção supunha câmera de frente, a silhueta
  não batia (viajante: 66%) e o modelo ficava só com a pintura. Agora `_achar_camera` procura giro,
  elevação e distância em que a silhueta bate (viajante: 90%) e a foto é projetada desse ângulo.
  Em 20 imagens, 10 eram recusadas e passaram a receber a foto; o erro de cor nessas caiu de 14 a
  19 para 8 a 11.
- **Furinhos na transparência do recorte** apagavam a foto num círculo em volta de cada um (já na
  0.7.5). Tapados.
- **Foto que cai na peça vizinha** (o vaso na parede de uma casa) é barrada perto de degraus de
  profundidade (`_foto_de_outra_peca`), e o ajuste fino ignora correspondência falsa em área lisa.
- Transição da foto para a pintura mais larga (some em 72 graus, antes 60).
- Medido na placa do dono contra a 0.7.5: o erro de cor caiu ou empatou nas 20 imagens; num modelo
  3D conhecido fotografado de lado, o erro contra o original caiu de 13,5 para 10,6 de frente e o
  rosto deixou de sair duplicado. Custa de 5 a 10 s a mais por modelo.
- **Não passou em tudo.** Numa prova cega de 5 imagens novas, 2 falharam: um crocodilo ficou com
  quatro narinas visto de frente (o focinho da foto não coincide com o da forma) e a grade de um
  trem ganhou manchas escuras. A emenda entre o lado que a foto mostra e o que não mostra ainda
  aparece em rostos. Falta encaixar olhos, nariz e boca da foto nos da forma.
  `HUNYUAN_PAINT_PHOTO=0` continua desligando tudo.

## 0.7.5 — 2026-12-24 (qualidade do modelo)

- **A foto volta por cima da pintura, na resolução dela** (`_projetar_foto` em
  `worker-3dgen/backends.py`). A pintura do Hunyuan sai a 512 px por vista, então olhos, pele e
  tecido ficavam borrados e a cor desviava. Agora, nos pontos vistos de frente, a textura recebe a
  própria foto (encaixada pela silhueta, alinhada por fluxo óptico, peso caindo até 60 graus), e a
  cor dos lados e das costas é levada para a da foto. Foto com 1400 px ou mais faz a textura sair
  em 4096. Desliga com `HUNYUAN_PAINT_PHOTO=0`; se falhar, o modelo sai com a pintura normal.
- Medido na placa do dono (antes e depois, mesma forma), em três imagens: erro de cor contra a
  foto 8,3 para 4,2, 16,9 para 7,6 e 11,7 para 7,8; nitidez do rosto realista 37 para 290 (a foto
  tem 648); numa vista lateral verdadeira, que a pintura não viu, o erro caiu de 11,6 para 9,5.
  Custa de 1 a 9 s a mais; o pico de memória não mudou.
- **Não resolvido:** lados e costas continuam lisos (só a cor foi acertada); a luz da foto fica
  gravada na frente; foto cuja silhueta não bate com a forma (IoU abaixo de 0,85) não é projetada;
  o caso realista foi medido com a imagem de um busto, não com foto de pessoa real. Mais faces
  (80 ou 120 mil) não mudou a textura: o padrão segue 40 mil.
- **Íris em olho de uma cor só** (criatura de olho todo vermelho): a íris fabricada saía rosada,
  mais clara que o globo. Agora é um tom mais fundo da cor do globo, igual no Studio e no `/obs`.
  Conferido em dois modelos gerados pelo app; olho de branco normal não muda.

## 0.7.4 — 2026-12-24 (instalar o Hunyuan com o app aberto)

- **O botão de instalar o Hunyuan3D quebrava a geração** quando clicado com o app aberto (ou seja,
  sempre): o app já carregou o numpy, o instalador mandava reinstalar a mesma versão e o Windows
  recusava apagar o arquivo em uso (`WinError 5`), deixando o numpy pela metade. Agora só é
  instalado o que ainda não está na versão certa (conferida por import), e a forma não é
  reinstalada quando já funciona (antes baixava de novo até um torch de 132 MB).
- Conferido no PC do dono em três cópias isoladas, pelo caminho do botão: ambiente bom com o numpy
  em uso (39 s), numpy quebrado (112 s) e dependência faltando (107 s). Quando falta dependência
  ainda sobram registros de versão duplicados em `pylibs` (não atrapalham a geração).
- A 0.7.3 instalada no PC do dono gera com cor pelo app: 87 a 102 s, pico de 14,0 GB.

## 0.7.3 — 2026-12-24 (cor do gerador mais fiel)

Medido na RTX 5060 Ti do dono, no personagem azul de roupa escura; conferido em mais duas imagens.

- **Roupa escura não vai mais a preto:** a etapa do Hunyuan que tira a luz da foto acerta a cor
  pela média da figura inteira e esmagava a roupa (brilho 2,7 contra 19,4 na foto). Agora a luz é
  tirada duas vezes e o que é cor escura, e não sombra, volta à cor da foto: 14,4.
- **Sombras copiadas para os lados e a nuca** quase somem (partes escuras da pele de 37% para
  76 a 78% do tom normal).
- **Risco de pele na fenda da gola:** o que nenhuma vista enxerga era preenchido pelo vizinho no
  atlas da textura; agora é pelo ponto visto mais próximo na malha.
- **Pedacinhos soltos da forma** (menos de 1% das faces) saem; 15 de 16 formas de teste tinham de
  1 a 8. Uma peça solta pequena de verdade, como um brinco, também sai.
- Tempo e memória iguais ou um pouco menores (82 s, pico 13,7 GB).
- **Não resolvido:** faixa fina e clara na roupa volta só como um fio; a pele sai um pouco mais
  esverdeada e o rosto mais chapado; a roupa ainda fica mais escura que na foto; um dos exemplos
  perdeu parte do desenho do abdômen. Não testado pelo app instalado.

## 0.7.2 — 2026-12-24 (modelo gerado no Studio)

- **Modelo gerado com cor não aparece mais facetado:** o arquivo pintado sai sem normais e o
  carregador o mostrava com faces chapadas. Agora o Studio, o `/obs` e o visualizador calculam
  normais suaves quando o arquivo não traz (`smooth-normals.ts`), juntando os vértices duplicados
  nas costuras da textura. Modelos que já trazem normais não mudam.
- **Olho fabricado com a cor do olho pintado:** quando o "branco" do olho do personagem não é
  branco (criatura de olho todo vermelho, por exemplo), o globo fabricado pega essa cor da textura.
  Vai na receita (`scleraColor`), então chega igual ao `/obs`. Conferido em dois modelos gerados
  (um de olho vermelho, um de olho branco, que ficou como estava); a íris continua pela regra antiga
  e pode sair pálida nesses casos.

## 0.7.1 — 2026-12-24 (gerador com cor)

- **Gerar com as cores da imagem:** com o Hunyuan3D-2mini instalado, a tela de geração ganha a
  caixa "Pintar com as cores da imagem" (Hunyuan3D-Paint 2.0, Tencent). Não precisa de CUDA
  Toolkit nem de compilar nada. Medido numa RTX 5060 Ti de 16 GB: cerca de 80 s no total,
  modelo final com 40 mil faces e textura de 2048x2048. Na primeira vez baixa cerca de 17 GB.
  Quem já tinha o Hunyuan instalado precisa instalá-lo de novo para receber as bibliotecas de cor.
- **Limites conhecidos da cor:** usa quase toda a memória de uma placa de 16 GB (feche outros
  programas que usem a placa); o recorte automático do fundo pode apagar ombros e roupa; sombra
  forte na imagem vira preto nas laterais e na nuca; a malha reduzida pode não ser estanque.

## 0.7.0 — 2026-12-24 (mesa com vários jogadores)

- **Todos os jogadores num único OBS**, como alternativa: o modo de um jogador só continua igual.
  Em "Mesa", quem transmite copia um convite e uma tela para o OBS. Cada jogador abre o convite no
  navegador, sem instalar nada e sem login, escolhe o personagem e liga a câmera.
- **A imagem da câmera não sai do computador do jogador.** Viajam o arquivo do personagem, uma
  vez, e 62 bytes por captura, direto de um navegador para o outro.
- **Uma tela com todos ou uma fonte por jogador**, com nome opcional embaixo.
- **O rastreio do jogador continua com a janela coberta** por outra, e quem perde o rosto, a câmera
  ou a conexão volta ao repouso em vez de congelar.
- **Troca de personagem no ar sem lugar vazio:** o antigo fica até o novo estar montado, e quem está
  entrando só aparece pronto. Um arquivo que não abre não vai ao ar, e o jogador é avisado.
- **A cabeça inteira cabe no quadro** na mesa, com orelhas, chifres e cabelo, também em `.vrm`.
- **Trocar muitas vezes de personagem não apaga mais o de outra pessoa:** o navegador derrubava o
  contexto gráfico mais antigo ao passar de 16. Vale também para o Estúdio.
- Falta testar com a internet de verdade, no OBS, no Windows e com placa de vídeo. Detalhes em
  `docs/AVATAR-AO-VIVO.md`, seção "Mesa".

## 0.6.0 — 2026-12-22 (rosto real)

- **A boca abre de verdade:** os lábios são cortados na malha do personagem e por dentro há
  gengivas, dentes, língua e cavidade. As pálpebras também são cortadas e fecham sobre um globo
  ocular com íris e pupila que acompanham o olhar.
- **52 expressões** (antes 44), transferidas de uma cabeça de referência aberta (ICT-FaceKit,
  USC, MIT) na proporção do rosto do personagem: sorriso, bico, bochecha, sobrancelhas, olhar.
- **Modelo importado deitado ou de costas:** o botão automático acha o rosto mesmo assim e o
  personagem aparece de pé e de frente, no Studio e no OBS.
- **Personagem de corpo inteiro com esqueleto e várias peças** (Mixamo, Ready Player Me): o botão
  automático acha a peça do rosto, monta e enquadra na cabeça.
- **Gerador 3D:** o Hunyuan3D-2mini passa a instalar de verdade (faltava uma biblioteca e o app
  caía para o TripoSR sem avisar; agora avisa na tela), recorta o fundo da foto e limpa a malha; o
  TripoSR deixa de sair deitado, do avesso e cinza (eixos trocados no substituto do marching cubes).
  Conferido no PC do dono com cópias de teste; o código do repositório ainda não rodou em placa.
- **Pontos do rosto detectados sozinhos** em humanos e humanoides. Em animais e criaturas
  bastam 4 cliques (olhos e cantos da boca), com dentes e pupila por espécie.
- **Revisão independente do código, 8 correções:** bocas muito mais largas que a humana não
  ficam mais com degrau nos lábios; modelos que já tinham morphs não os perdem nem duplicam ao
  montar de novo; a detecção automática não quebra nesses modelos; o esqueleto do .vrm volta a
  ter o tamanho da malha; olhos marcados no mesmo ponto dão aviso em vez de travar; bocas
  estreitas, cortes em malha com ossos e a reabertura do painel também foram acertados.
- **Focinho:** em rosto com focinho a boca saía pelo queixo e os olhos ficavam tortos; agora a
  frente do rosto vem da superfície e boca, dentes, língua, olhos e pálpebras ficam no lugar.
  Testado só em focinho sintético de até um vão e meio dos olhos. Bico e boca que rasga o
  focinho inteiro ainda não.
- **Modelos pesados montam:** os modelos importados (de 277 mil a 1 milhão de vértices) eram
  recusados por serem densos demais. Agora a malha é reduzida para cerca de 100 mil vértices
  antes do rig (meshoptimizer, MIT).
- **Olho na medida do personagem:** em rosto realista de olhos abertos o olho montado saía
  arregalado; agora a abertura segue as pálpebras do próprio personagem, e a cor da íris vem
  da textura dele quando nenhuma foi escolhida.
- **Criatura de focinho comprido** (testado num kobold): a mandíbula abre em dobradiça pela
  linha da boca esculpida, com céu da boca, dentes e língua por dentro, e uma pálpebra fabricada
  fecha sobre o olho esculpido, que também olha para os lados (até 20°). São 36 expressões e
  só há pálpebra de cima. Bastam os 4 cliques (olhos e cantos da boca): a ponta do focinho e a
  linha da boca são achadas sozinhas.
- **Borda do lábio de cima mais lisa** com a boca aberta; sobram pontas pequenas nos cantos.
- **Correções de uma revisão do código novo:** malha sem índice passa a ser reduzida; remontar
  não reduz de novo; sem WebAssembly a redução é pulada em vez de travar; expressões que o
  modelo já tinha mantêm o nome; a cor da íris não muda com o tingimento da pele; no focinho
  comprido, desligar boca ou olhos não troca mais o tipo de rig, e um clique de olho fora do
  globo dá aviso.
- **Modelo que olha de lado vira para a câmera** depois de montar o rosto, no Studio e em
  `/obs` (visto no kobold: de frente e com a cabeça inteira no quadro).
- **Focinho: o interior da boca acompanha o beiço e o canto**, não só a mandíbula. Antes,
  sorrindo de boca fechada, a casca de dentro aparecia por fora. O chão da boca logo atrás do
  beiço ficou escuro (era um risco vermelho no sorriso).
- **Focinho: pálpebra de baixo.** O olho fecha com as duas pálpebras, como num réptil ou
  mamífero, em vez de só a de cima.
- **Olho fabricado mais natural:** branco sombreado, pupila menor, íris com fibras e borda
  escura.
- **Rosto humano modelo:** novo botão no Studio. É a cabeça humana do ICT-FaceKit (USC, MIT)
  com as 51 expressões de fábrica, dentes, língua e olhos; funciona na hora, sem montar nada, no
  Studio e no OBS. Pele com relevo de poros, cílios e cabelo curto.
- **Rosto modelo de perto:** o rosto ganhou textura própria (lábios com vincos, sobrancelha em
  pelos, linha dos cílios, sardas, brilho por região), sombra nas reentrâncias (narinas, orelhas,
  canto dos olhos), olho com íris em fibras, veias, brilho úmido e a sombra da pálpebra, e a luz
  acompanha cada expressão. Tudo pintado pelo script, sem foto: de perto ainda não é pele filmada.
  A sobrancelha segue a cor do cabelo, o cabelo é feito de mechas e orelha e nariz ganham tom quente.
- **Criaturas prontas no Studio: Lobo, Dragão, Onça e Águia.** Cabeças esculpidas do zero por script
  (`scripts/build-creature-heads.py`; não achei modelo de licença livre que se possa redistribuir).
  Abrem já montadas, sem clique: mandíbula de dobradiça, dentes, língua e pálpebras, iguais no `/obs`.
  Levam relevo fino por mapa de normais (pelo, escamas, penas) e olhos com íris de fibras e brilho; a
  onça ganhou boca de gato e o lobo, focinho e dentes de lobo. Tom da pelagem ajustável no Studio.
  Continuam esculturas estilizadas, não bicho realista. No rosto humano entram chifres,
  orelhas no alto e a raça Tiefling.
- **Correção:** a cor da pele das raças não chegava ao rosto (só ao pescoço) desde o cabelo em camadas.
- **Luz de estúdio para todos os personagens:** ambiente refletido (olhos, dentes e escamas
  ganham reflexo), luz principal de lado, contraluz e tom de imagem neutro, iguais no Studio e
  no OBS. Custa mais por quadro: medido só em desenho por software, de 1,2 a 2,2 vezes o tempo.
- **Raças prontas:** no painel do rosto modelo, botões Humano, Elfo, Orc e Goblin, e 8 traços de
  criatura para misturar (orelhas pontudas e grandes, arcada da testa, mandíbula para a frente,
  presas, nariz chato, nariz comprido, focinho curto). Tudo com as mesmas expressões, dentes e
  olhos do humano. Animal de focinho de verdade ainda é pelo caminho de importar e montar.
- **Medidor no OBS:** acrescente `&fps=1` ao link do `/obs` para ver os quadros por segundo.
- **Construtor de rosto:** sob o rosto modelo, "Sortear rosto", 16 controles com nome (largura do
  rosto, mandíbula, queixo, nariz, boca, lábios, olhos, testa, pescoço), cor da pele, dos olhos e
  do cabelo. Depois de mexer, copie o link do OBS de novo (o rosto viaja no link).
- **Focinho: a boca abre inteira sempre.** Dependendo de meio milímetro no clique do canto da
  boca, o interior (céu da boca, dentes, língua) cobria só um pedaço da boca. Corrigido; a
  beirada do interior ficou mais escura para o sorriso de boca fechada não mostrar risco vermelho.
- **Cor da íris do personagem:** com o rosto detectado, a íris fabricada pega a cor pintada na
  textura (lida nos pontos de íris do detector). No busto de teste saía cinza; agora sai o
  azul-acinzentado do original.
- **Espécie "Ave (bico)"**: no focinho comprido, mandíbula rígida sem dentes nem beiço.
  Testada numa cabeça de ave feita do zero (`scripts/build-test-bird.py`), não em ave de verdade.
  O teste corrigiu o interior que saía por baixo de mandíbula fina e um degrau no pescoço ao abrir.
- **Montagem automática sem rosto reconhecido** não monta mais no chute: mostra os pontos,
  avisa e espera a conferência. Bolinhas dos pontos com metade do tamanho.
- **Focinho: a boca fica na boca de verdade.** A linha do corte agora segue o vinco entre os
  dois beiços; antes subia para cima da boca na ponta do focinho. Beiço e canto andam menos,
  e a boca fechada não abre mais uma faixa escura ao sorrir.
- **Bolinhas dos pontos giram junto** quando o modelo vira para a câmera. Íris fabricada menor
  (proporção humana).
- **Limites conhecidos** em `docs/AVATAR-AO-VIVO.md` ("Rosto real"). Rostos montados em
  versões anteriores são refeitos pela receita ao abrir.

## 0.5.5 — 2026-12-22 (o que se monta é o que se transmite)

- **O avatar montado no Studio aparece igual no OBS:** expressões, boca, olhos, cabelo,
  espécie, intensidade e cores ficam salvos ao lado do modelo e sobrevivem a fechar o
  painel e o app. Antes, fechar o painel apagava boca e olhos, e no OBS não vinha nada.
- **`.vrm` exportado volta a funcionar:** saía sem geometria e de costas. Arquivos `.vrm`
  exportados em versões anteriores estão vazios e precisam ser exportados de novo.
- **Endereço fixo para o OBS** (porta 8765, com alternativa se estiver ocupada).
- **"Intensidade das expressões"** agora muda o rosto na tela.
- **VRM:** a cabeça inclina para o lado certo (0.x) e modelos 1.0 abrem de frente.
- **`.vrm` enviado no Estúdio** passa a ser guardado na Biblioteca (desktop), para o OBS vê-lo.
- **Segurança:** o motor local recusa pedidos vindos de outros sites.

## 0.5.4 — 2026-06-24 (6ª auditoria: rig Blender, worker web, segurança Electron)

Auditadas duas áreas nunca cobertas: o código Blender do rig e o processo Electron.
- **Rig facial Blender (afeta desktop e web):** os 52 shape keys faciais não vão mais
  parar no TORSO em modelos segmentados (cabeça+corpo); e o caminho de transferência
  para malhas de IA agora **nunca grava NaN/Inf** num morph (antes podia corromper o
  GLB/VRM e o avatar sumia) — peso capado + guarda finita + fallback de delta zero.
- **Worker de rigging (web):** aceita o `.glb` de fallback (não marca como falho um
  avatar que funcionou); watchdog (Blender travado não prende o job); erro do script
  detectado mesmo quando o Blender sai com código 0.
- **Segurança Electron:** a janela só navega na origem local; links externos só abrem
  http(s) (nega file:/smb:); sandbox/segurança explícitos; falha de carregamento mostra
  erro em vez de spinner eterno. (CSP adiado: precisaria de teste no runtime p/ não
  quebrar o MediaPipe.)
- Falsos alarmes limpos (auth, providers, build, preload, bind 127.0.0.1, porta dinâmica).

## 0.5.3 — 2026-06-24 (instalação gravável + robustez de app/web)

A correção que faltava + 5ª auditoria (áreas web/app antes não cobertas):
- **Instalação em pasta GRAVÁVEL (%APPDATA%):** pacotes Python e modelos não vão mais
  para `resources/` (somente-leitura em Program Files). Resolve "Instalar Geração 3D
  falha para usuário comum" E "reinstalar após atualizar" (pylibs/repos persistem entre
  versões). Retrocompatível: instalações existentes continuam detectadas.
- **Tela branca total evitada:** adicionado *error boundary* — o erro de uma tela não
  derruba o app inteiro; chunk velho após atualização recarrega sozinho.
- **Geração sem feedback:** "Gerar" agora mostra **erro claro** se falhar (chave/worker)
  em vez de só re-habilitar o botão silenciosamente.
- **Polling infinito:** job travado no servidor não faz mais o navegador consultar para
  sempre (limite de 10 min); o proxy marca como falho quando o worker "concluiu" sem arquivo.
- **Vazamento de câmera no OBS:** corrida ao desmontar a tela durante o start agora libera
  a webcam (luz não fica acesa).
- **Onboarding** não prende mais o usuário se o save falhar; chaves i18n da Biblioteca
  faltantes adicionadas (en/pt-BR).

## 0.5.2 — 2026-06-24 (varredura profunda: 4 auditorias paralelas)

Quatro auditorias adversariais (geração, rig/anatomia, estúdio/memória, shell/pacote).
Bom: os medos centrais foram verificados como CORRETOS — olhos fecham, mandíbula abre,
dentes/língua aparecem. As correções foram em robustez, vazamentos e geração:

Estúdio / memória:
- Vazamento de GPU a cada troca de modelo (geometrias/materiais/texturas + VRM agora
  são descartados); marcadores descartados; listener de perda de contexto WebGL.
- VRM: pose de cabeça/pescoço agora aplicada em UM lugar (corrigido o tremor de pose
  dupla); sem alocações por frame.
- Webcam: guarda de re-entrância (não abre 2 streams/loops); blob da .vrm enviada é liberado.

Rig / anatomia:
- Rejeita frame degenerado (olhos/boca coincidentes/colineares) com erro claro.
- Dentes recuados para não atravessar lábios finos.

Geração:
- "Lixo silencioso" eliminado: malha vazia/NaN agora vira erro claro em vez de um GLB
  vazio marcado como sucesso (TripoSR e Hunyuan).
- Multi-view do Hunyuan: 1 imagem é embrulhada como {front} (não quebra); fallback
  preserva o dict de vistas. Corrigido o fallback de extract_mesh do TripoSR.
- Robustez: watchdog mata processos (pip/Blender) travados; um job de geração por vez
  (sem disputa de GPU); auto-reparo não roda junto com um provisionamento (sem corromper
  o ambiente); upload sem nome de arquivo não dá mais 500; run_rig com timeout.

### Conhecidas/abertas (honesto — exigem trabalho dedicado e validação na sua máquina)
- **Instalação em pasta somente-leitura:** se o app for instalado em Program Files, a
  instalação da geração pode falhar para usuário comum (grava em resources/). A correção
  (instalar em %APPDATA%, que também resolve "reinstalar após atualizar") é uma mudança de
  motor que farei isoladamente, com validação, para não quebrar a geração existente.
- **Orientação +Z:** auto-estimativa de pontos assume frente = +Z; modelos virados (ex.: VRoid)
  riggam no lugar errado — use "Só estimar pontos" e ajuste, ou marque manual.
- **text→3D** depende de diffusers, incompatível com o conjunto travado do TripoSR (image→3D
  não é afetado).

## 0.5.1 — 2026-06-24 (varredura: correções de bugs do pipeline)

Auditoria adversarial do pipeline da v0.5.0 + correções verificadas:
- **[crítico] VRM com a cabeça deslocada:** as matrizes de bind do esqueleto eram
  calculadas como identidade (faltava atualizar as matrizes do mundo antes de criar o
  Skeleton) — o rosto exportado "voava" para fora do corpo. Corrigido; teste prova
  que a pose de repouso fica correta (`boneMatrixWorld × boneInverse = identidade`).
- **Export "assava" o preview:** se um botão de teste estivesse ativo, o VRM saía com a
  expressão congelada. Agora todo export (rosto + anatomia) é zerado para a pose neutra.
- **Malha densa travava o navegador:** o rig de 1 clique numa malha muito densa
  (Hunyuan pode gerar centenas de milhares de vértices) podia congelar/estourar a aba.
  Agora há salvaguarda com erro claro (acima de 200 mil vértices: gere com qualidade
  menor ou simplifique).
- **Auto-Hunyuan respeitando a escolha:** a promoção TripoSR→Hunyuan só ocorre quando
  NÃO há escolha explícita no pedido (corrige a config antiga salva em TripoSR sem
  ignorar quem escolhe TripoSR de propósito).
- exportObj agora fatia o buffer corretamente.
- Limitação honesta ainda aberta: a auto-estimativa de pontos assume a frente = +Z;
  se o gerador entregar o modelo virado, o rig automático pode cair no lugar errado —
  use "Só estimar pontos" e ajuste, ou marque manualmente.

## 0.5.0 — 2026-06-23 (pipeline completo: gerar → riggar → exportar em todos os formatos)

Foco: o objetivo ponta-a-ponta — gerar o personagem 3D, com rosto detalhado
(boca/dentes/língua, olhos, sobrancelha/nariz), expressões completas e rig, e
exportar em todos os formatos.

- **Geração com qualidade por padrão:** se o Hunyuan3D-2mini está instalado, ele
  passa a ser o backend padrão (geometria muito superior ao TripoSR), e qualquer job
  ainda em TripoSR é promovido para Hunyuan automaticamente (TripoSR continua de
  fallback). Desative com `GR3D_NO_AUTO_HUNYUAN=1`.
- **Rig em 1 clique:** botão **"Riggar tudo automaticamente"** — estima os pontos e
  cria, de uma vez, as 44 expressões ARKit + interior da boca (dentes/língua) + olhos
  que fecham. A anatomia passa a vir ligada por padrão.
- **Exportar em TODOS os formatos:**
  - **.glb** — completo (rosto + dentes/língua/olhos + 44 morphs).
  - **.vrm** — AGORA também leva a anatomia (dentes/língua/olhos); os binds de
    expressão acionam rosto + anatomia juntos (VSeeFace/VTube Studio).
  - **.obj** e **.usdz** — malha estática completa (sem rig), no navegador.
  - **.fbx** — via o Blender embutido (desktop): GLB → FBX (Unreal/Maya/Blender).
- Verificado: smoke test do export (VRM com 15 malhas + binds em rosto+dentes+língua,
  blink em rosto+pálpebras, OBJ com vértices) + build + py_compile + testes do worker.
- Honestidade: a conversão FBX (Blender) e a qualidade final do Hunyuan só dá para
  confirmar na sua GPU/Windows. OBJ/USDZ são malha estática (sem morphs, por formato).

## 0.4.4 — 2026-06-23 (qualidade da geração 3D: fim do modelo "achatado")

- **Geração 3D saía achatada/disforme** (uma "laje" com a foto colada). Causa: a
  remoção de fundo (rembg) falhava em silêncio e o TripoSR reconstruía a imagem
  INTEIRA (com fundo) como um relevo plano. Correções:
  - o modelo de remoção de fundo (rembg/u2net) agora é **pré-baixado** no
    provisionamento e cacheado numa pasta **persistente** (U2NET_HOME em APPDATA);
  - a sessão do rembg é reaproveitada;
  - se a remoção de fundo falhar, o app agora **avisa com erro claro** (em vez de
    entregar um modelo achatado silenciosamente).
- Para muito mais qualidade de geometria, instale e selecione **Hunyuan3D-2mini**
  (Configuração) — recomendado para a sua GPU.

## 0.4.3 — 2026-06-23 (boca que abre de verdade + Configuração clara)

- **Boca abre de verdade (não deforma):** o `jawOpen` agora ROTACIONA a mandíbula
  inferior numa dobradiça atrás da cabeça — a boca abre e revela o interior
  (dentes/cavidade/língua), em vez de esticar o queixo. Lábio superior fica parado;
  nada acima dos olhos se mexe. Ângulo limitado (≤34°).
- **Sem exagero:** queixo (jawForward/Left/Right) ~40% menor; `tongueOut` da superfície
  virou um leve indício; a língua interior parou de virar um "slab" gigante (D*1.7→D*0.8).
- **Pescoço:** o VRM agora move cabeça + pescoço conforme sua pose (antes só expressões).
- **Geração 3D:** corrige `TSR.extract_mesh() missing ... 'has_vertex_color'` (duas APIs do TripoSR).
- **Configuração refeita:** seções separadas com o que está instalado (✓) e o que falta,
  ordem de instalação (1) Geração 3D → 2) Hunyuan opcional), e botões idempotentes
  (“já instalado fica salvo; só reinstale se der erro”).
- **Chaves de IA (voz/copiloto):** nova seção em Configuração para colar as chaves de
  ElevenLabs e OpenRouter/Groq (antes não havia lugar para isso).

### Limitação honesta (ainda em aberto)
- Os pacotes pip (PyTorch etc.) instalam dentro da pasta do app, que é trocada ao
  atualizar — então hoje pode ser preciso reinstalar a geração após atualizar. A
  correção (instalar num local persistente) é uma mudança de motor que farei com
  cuidado/validação para não quebrar a geração.

## 0.4.2 — 2026-06-23 (correções de geração + GPU nova + UI)

- **Geração falhava** (`cannot import name 'split_torch_state_dict_into_shards' from
  'huggingface_hub'`): conflito real — TripoSR exige `transformers 4.35`, mas instalar
  o Hunyuan3D sobe o `transformers` p/ uma versão que exige `huggingface_hub` novo,
  deixando o ambiente skewed. O auto-reparo antigo não conseguia rebaixar (o pip
  recusava por conflito). Agora o trio (`transformers/huggingface_hub/tokenizers`) é
  fixado com `--force-reinstall --no-deps` (snap-back determinístico) no reparo
  automático, na instalação e na reafirmação pós-Hunyuan. Se o Hunyuan não rodar, cai
  para o TripoSR automaticamente.
- **GPUs novas (RTX 50xx / Blackwell):** PyTorch passa a usar wheels **cu128** (têm
  kernel sm_120). O cu121 dava "no kernel image" nessas placas. ⚠️ Após atualizar,
  clique **"Reinstalar geração 3D"** uma vez para baixar o PyTorch compatível.
- **UI/textos corrigidos:** o app não tem página "Configurações → Provedores" no
  desktop. O status das ligações e o guia agora apontam o caminho real do painel de
  rosto: **Estúdio → abrir um modelo → "Configurar expressões faciais"** (chaves de
  voz/copiloto são inline no próprio painel). Aviso sobre TripoSR × Hunyuan.

## 0.4.1 — 2026-06-23 (hotfix)

- **Correção crítica de inicialização:** o app desktop não subia (`O motor local não
  iniciou` → `ModuleNotFoundError: No module named 'unirig'`). O motor empacotado
  carrega o `worker-rigging/main.py` por caminho (importlib `exec_module`), o que
  **não** coloca o diretório no `sys.path`; o `import unirig` falhava e derrubava o
  motor. Agora o diretório é garantido no `sys.path` e o import é tolerante a ausência
  (o app sobe normalmente mesmo sem o UniRig, que é opcional e exige GPU).

## 0.4.0 — 2026-06-23

### Funciona sem ligar nada (geometria/UI, testado aqui)
- **Anatomia de criatura (presets):** humano, felino, réptil/dragão, lobo e
  "olhos grandes (anime)". Pupila redonda ou em **fenda** (vertical/horizontal),
  tamanho do globo, **presas** que seguem o `jawOpen`. Seletor no painel *Mapear rosto*.
- **Cabelo procedural:** calota que acompanha o crânio (aproximação de volume, não
  fios), com cor e cobertura; exporta junto no GLB.
- **Editor de material/PBR:** cor base, brilho, metálico e cores de cabelo/íris,
  ao vivo no Studio; salvo no GLB exportado.
- **Status das ligações:** card na *Configuração* (web e desktop) mostrando o que já
  funciona e o estado de cada ligação opcional. Espelha `docs/LIGACOES.md`.
- **Lip-sync por áudio:** no painel *Mapear rosto*, "Áudio de um arquivo" move a boca
  pelo volume — sem chave.

### Estruturado / atrás de ligação (código pronto + smoke test)
- **UniRig (esqueleto de corpo):** adaptador no worker de rigging atrás de
  `method=unirig` (humanos/animais/criaturas, MIT). Exige GPU + repositório clonado.
- **Voz (ElevenLabs):** "Falar um texto" → voz → boca, atrás da chave (localStorage).
  Upgrade futuro: Audio2Face/NeuroSync para precisão por fonema.
- **Copiloto de IA (foto→pontos):** "Sugerir pontos por foto" usa um LLM de visão
  (OpenRouter/Groq) e **gruda os pontos na superfície** (raycast). Precisa de chave.

### Notas honestas
- Cabelo é aproximação (volume, não fios). Texturas PBR realistas e UniRig dependem de
  **GPU**; voz realista e copiloto dependem de **chave** — passo a passo em `docs/LIGACOES.md`.
- O bump de versão **não publica** nada: o release desktop só dispara em push na `main`
  (ou tag `desktop-v*`), sob autorização do dono.
