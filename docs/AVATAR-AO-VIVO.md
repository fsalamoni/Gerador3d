# Avatar ao vivo: finalidade, metas e plano

> Documento que define a prioridade do projeto. `ROADMAP-IA.md` continua valendo
> para geração 3D e rigging, mas uma tarefa de lá só passa na frente se melhorar o
> resultado ao vivo. Estado verificado na v0.5.4, em 2026-12-22.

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
- O rig de um clique cria 44 morphs, o interior da boca e os olhos.
- `npm run build` e os 7 scripts de teste Python passam.

Não testado: OBS real, Windows, GPU, webcam real, latência e desempenho.

## Defeitos que bloqueiam a transmissão

**Reproduzidos em teste:**

| # | Defeito | Causa |
|---|---|---|
| D1 | Fechar o painel "Mapear rosto" apaga boca, dentes, língua e olhos | Trocar `interactive` recarrega o modelo e `onModelReady` refaz só os morphs (`AvatarCanvas.tsx`) |
| D2 | Em `/obs`, um GLB aparece sem nenhuma expressão | Os pontos do rosto ficam no `localStorage` do navegador do app, que o OBS não enxerga |
| D3 | O `.vrm` exportado sai sem geometria e não abre (36 KB em vez de 6 MB) | `parseGlb` lê o tamanho no byte 12 (primeiro bloco) e não no 8 (arquivo), e descarta o bloco binário (`avatar-export.ts`) |
| D4 | Com D3 corrigido, o personagem exportado aparece de costas | VRM 0.0 olha para −Z; a malha sai olhando para +Z |

D3 afeta também "Salvar na biblioteca (.vrm)", que usa a mesma função.

**Encontrados por leitura do código, falta reproduzir:**

| # | Defeito | Onde |
|---|---|---|
| D5 | A cada abertura o app usa outra porta: o endereço do OBS muda e o `localStorage` (rig, chaves) fica para trás | `getFreePort` em `desktop/main.js` |
| D6 | A captura pode parar com a janela coberta ou minimizada | O laço usa `requestAnimationFrame`; o Chromium para de renderizar janelas cobertas no Windows |
| D7 | `/obs` abre a própria webcam dentro do OBS, que pode negar o acesso | `ObsView.tsx`. Há relato de que exige iniciar o OBS com `--enable-media-stream` |
| D8 | Sem internet não há rastreio, embora o app seja "100% local" | WASM e modelo vêm de CDN; a URL fixa 0.10.20 e o pacote instalado é 0.10.35 |
| D9 | VRM 1.0 aparece de costas | A rotação de 180° é aplicada a todo VRM; só o 0.x precisa |
| D10 | Rosto perdido congela o avatar na última expressão | `toFaceFrame` devolve quadro vazio e ninguém volta ao repouso |
| D11 | Intensidade, preset, cabelo e materiais não são salvos | `saveLandmarks` guarda só os pontos |

**Lacunas de expressão:** o MediaPipe emite 51 sinais úteis e o rig cobre 43. Faltam os 8
`eyeLook*`, então os olhos criados não acompanham o olhar. O morph `tongueOut` existe,
mas o MediaPipe não emite esse sinal: pôr a língua para fora exige outra detecção. Em VRM
de terceiros só cerca de 13 expressões são dirigidas, a não ser que os morphs da malha
tenham os nomes ARKit exatos.

## Plano, em ordem

**Etapa 1: o que se monta é o que se transmite (M1, M2).** D1 a D5 e D11. Salvar a receita
completa do avatar (pontos, intensidade, partes, preset, cores) no motor local, junto do
modelo, e reconstruir tudo por uma única função no Studio e em `/obs`. Porta fixa com
alternativa se estiver ocupada.

**Etapa 2: confiável ao vivo (M3, M5, M6).** D6 a D10. Direção recomendada: o app captura o rosto e
envia os coeficientes para `/obs` por WebSocket no motor local. Assim o OBS não
precisa de câmera. Incluir medidor de latência e quadros por segundo, e volta
suave ao repouso quando o rosto some.

**Etapa 3: rosto completo (M4).** Olhar nos olhos criados, VRM com os 52 nomes ARKit
("perfect sync"), calibração por expressão, atalhos para expressões e detecção de língua.

**Etapa 4: presença (M7).** Respiração e movimento ocioso, tronco e ombros (MediaPipe Pose), mãos
(Hand Landmarker), esqueleto de corpo (UniRig, já estruturado), luz e cenário.

**Depois:** adaptar cada etapa para criaturas, conforme o `CLAUDE.md`.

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
