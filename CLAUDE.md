# Gerador3D — princípios de trabalho (sempre seguir)

Estas diretrizes foram fixadas pelo dono do projeto e **valem para toda tarefa**,
sem precisar repetir. Em caso de conflito, priorize-as.

## Finalidade (a régua de toda decisão)
Substituir a imagem do Flavio pela do personagem 3D que ele criar, **em tempo real,
em transmissão de vídeo**, com movimentação facial completa e expressões. Gerar, riggar
e exportar são meios; o produto é o personagem se mexendo na transmissão.

**Antes de planejar ou mexer no caminho ao vivo, ler `docs/AVATAR-AO-VIVO.md`**: metas
M1–M7, defeitos conhecidos, ordem das etapas e critério de pronto. Ao corrigir um
defeito ou concluir uma etapa, atualizar esse documento no mesmo PR.

## Regras do tempo real (propostas em 2026-12-22; valem com o aceite do dono no PR)
- **O que se monta é o que se transmite.** Toda mudança visual tem de aparecer igual no
  Studio e em `/obs`. O OBS usa outro navegador: `localStorage` e `blob:` não chegam lá.
- **Nada pesado por quadro.** Sem alocar objetos, recalcular geometria ou chamar a rede
  dentro do laço de captura/render. Suavização não pode depender da taxa de quadros.
- **A imagem real nunca aparece na saída.** Em falha de câmera ou rastreio, mostrar o
  personagem em repouso.
- **Rastreio local.** Nenhum quadro da câmera sai do computador.
- **Só declarar ganho de fluidez ou latência com medição antes e depois.**

## Filosofia central
- **Criar geometria, não deformar.** O objetivo é *fabricar* a anatomia que falta
  (interior da boca, dentes, língua, globos oculares, pálpebras, etc.), não apenas
  empurrar a superfície existente. Deformação só como complemento, nunca como
  substituto da estrutura real.
- **Evolução geracional precisa, completa e detalhista.** Cada parte do rosto deve
  ser tratada com fidelidade anatômica: estruturas e detalhes corretos.
- **Foco humano primeiro, criaturas depois.** Modelar com base na anatomia humana e,
  ao final de cada etapa, adaptar para criaturas. **Se encontrar código/modelos de
  criaturas durante a pesquisa, trazer e registrar de imediato.**

## Como trabalhar (obrigatório em toda tarefa)
- **Cautela e precisão.** Mudanças conservadoras, verificáveis e reversíveis.
  Nada de "achismo" — medir, testar, confirmar.
- **Pesquisar repositórios abertos e conhecimento online.** Antes de implementar algo
  não-trivial, procurar projetos/papers/código abertos que ajudem (ex.: ICT-FaceKit,
  FLAME, MediaPipe, Unreal Digital Human, VRoid, three.js). Citar as fontes ao dono.
- **Buscar código que possa auxiliar** e adaptar (respeitando licenças) em vez de
  reinventar.
- **Prever e prevenir erros, falhas e bugs.** Antecipar casos-limite (malhas seladas,
  sem normais, escala/orientação variável, NaN, modelos sem olhos/boca) e tratá-los
  antes que quebrem. Validar com teste de fumaça (geometria sem NaN, morphs presentes)
  e `npm run build` antes de entregar.
- **Honestidade técnica.** Dizer com clareza o que está completo, o que é aproximação
  e o que ainda falta. Sem marketing.

## Mecânica do projeto (referência rápida)
- Frontend em `frontend/` (Vite + React + three.js). Build/typecheck: `npm run build`
  (roda `tsc --noEmit && vite build`). Sem vitest — usar smoke test via esbuild quando
  precisar exercitar lógica de geometria em Node.
- Rig facial: `frontend/src/lib/face-rig.ts` (ajusta a cabeça de referência ICT-FaceKit ao
  personagem, corta lábios e pálpebras, transfere os 52 morphs ARKit e fabrica interior da boca
  e globos oculares), com `face-frame.ts` (`computeFaceFrame`), `face-warp.ts`, `face-mesh-cut.ts`,
  `face-template.ts` e `face-landmark-detect.ts` (pálpebras fecham via
  `eyeBlinkLeft/Right`). Geometria nova segue esse padrão: construir no referencial da face
  (`computeFaceFrame`), adicionar como filho da malha do rosto, com morphs ARKit nomeados
  (dirigidos ao vivo por `applyFaceToGlbMorphs`; preview varre a subárvore do rosto).
- Convenção ARKit com `Left`/`Right` (não `_L`/`_R`) no nosso código, pois é o que o driver
  ao vivo e o exportador usam.
- Caminho ao vivo: `useFaceTracking.ts` → `face-tracking.ts` (MediaPipe) →
  `face-smoothing.ts` (One-Euro + calibração) → `AvatarCanvas.tsx` / `avatar-mapping.ts`
  → `ObsView.tsx` (`/obs`). Tudo que o Studio acrescenta ao modelo passa por
  `avatar-recipe.ts`: campo novo na aparência entra na receita, senão não chega ao OBS. O Kalidokit está no `package.json`, mas não é usado.
- Mesa com vários jogadores: `lib/mesa.ts` (sala, pacote, arquivo) e `pages/Mesa*.tsx`. Mudar o
  pacote ou as mensagens exige trocar `APP_ID`.
  O rig ali roda num Worker (`lib/rig-offthread.ts`): material ou objeto novo no rig tem de sobreviver à ida e volta. Teste: `frontend/tests/mesa.ts` (comando no topo). Olho de desenho e boca já aberta: `frontend/tests/rosto.ts`. Cabeça com um lado liso: `frontend/tests/cabeca.ts`.
- Versão do app em `desktop/package.json`. **Todo push na `main` publica o site**
  (Firebase), e gera também o instalador se tocar em `desktop/`, `frontend/`,
  `worker-rigging/` ou `worker-3dgen/`. Tag `desktop-v*` também gera o instalador.
  **Mesclar ou publicar só com autorização explícita do dono.**
- Testes Python são scripts, não pytest: `python <pasta>/tests/test_*.py`, um por vez.
- Desenvolvimento no branch indicado pela tarefa; **nunca** publicar/empurrar para `main`
  sem autorização explícita.

## Referências abertas úteis (rosto/olhos)
- **ICT-FaceKit** (USC): modelo morfável + olhos (esclera, íris, mesh de oclusão estilo
  Unreal Digital Human), nomes ARKit. Pálpebras via blendshapes de abertura
  (aberto↔meio-fechado↔fechado) e olhar (frente↔cima/baixo/esq/dir).
- **FLAME** (Max Planck): cabeça humana paramétrica com expressões.
- **MediaPipe FaceLandmarker**: 52 blendshapes ARKit ao vivo (já usado no Studio).
- Para criaturas: sem solução "1 clique" — caminho procedural (o que fazemos aqui).
