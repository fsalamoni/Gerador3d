/**
 * FaceRigPanel — guided, EDITABLE facial-rig flow for the live studio.
 *
 * The user marks a few facial points (eyes, mouth corners, optional jaw) on the
 * model; the rig opens mouth and eyes and adds ARKit blendshapes, so the
 * webcam drives mouth/smile/jaw/blink — on humans AND creatures. Then they can
 * export a .vrm/.glb with those expressions baked in.
 *
 * Designed to avoid wasted work:
 *  - "Montar o rosto automaticamente" finds the face with the webcam's own detector.
 *  - ANY point can be re-marked individually by clicking it — no full restart.
 *  - "Atualizar expressões" rebuilds after a correction.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { ScanFace, RotateCcw, Sparkles, Check, X, Download, Save, Wand2, Pencil, ArrowLeft } from 'lucide-react'
import type { AvatarCanvasHandle } from './AvatarCanvas'
import type { FaceLandmarks, LandmarkKey } from '../lib/face-frame'
import { movePoints } from '../lib/face-landmark-detect'
import LookFields from './LookFields'
import { DEFAULT_RECIPE, loadRecipe, saveRecipe, undoGroup, type AvatarLook, type AvatarRecipe } from '../lib/avatar-recipe'
import { CREATURE_PRESETS } from '../lib/creature-presets'
import { muzzleFrame } from '../lib/muzzle-rig'
import { upload3DModel } from '../lib/upload-service'
import CopilotPhotoButton from './CopilotPhotoButton'
import VoiceLipSync from './VoiceLipSync'

interface StepDef {
  key: LandmarkKey
  label: string
  hint: string
  optional?: boolean
  color: number
}

const STEPS: StepDef[] = [
  { key: 'eyeLeft', label: 'Olho esquerdo', hint: 'Clique no centro do olho à ESQUERDA do personagem.', color: 0x60a5fa },
  { key: 'eyeRight', label: 'Olho direito', hint: 'Clique no centro do olho à DIREITA do personagem.', color: 0x60a5fa },
  { key: 'mouthLeft', label: 'Canto esquerdo da boca', hint: 'Clique no canto ESQUERDO da boca. Em focinho comprido é onde a linha da boca termina, lá atrás.', color: 0xf472b6 },
  { key: 'mouthRight', label: 'Canto direito da boca', hint: 'Clique no canto DIREITO da boca. Em focinho comprido é onde a linha da boca termina, lá atrás.', color: 0xf472b6 },
  { key: 'upperLip', label: 'Lábio superior (centro)', hint: 'Clique no MEIO do lábio de cima (em focinho, na ponta). Já vem preenchido a partir dos cantos; corrija se precisar.', color: 0xfb7185 },
  { key: 'lowerLip', label: 'Lábio inferior (centro)', hint: 'Clique no MEIO do lábio de baixo (em focinho, na ponta). Já vem preenchido a partir dos cantos; corrija se precisar.', color: 0xfb7185 },
  { key: 'browLeft', label: 'Sobrancelha esq. (opcional)', hint: 'Clique no centro da sobrancelha esquerda.', optional: true, color: 0xa78bfa },
  { key: 'browRight', label: 'Sobrancelha dir. (opcional)', hint: 'Clique no centro da sobrancelha direita.', optional: true, color: 0xa78bfa },
  { key: 'jaw', label: 'Queixo (opcional)', hint: 'Clique na ponta do queixo — reforça o "abrir a boca".', optional: true, color: 0xfbbf24 },
]

const REQUIRED: LandmarkKey[] = ['eyeLeft', 'eyeRight', 'mouthLeft', 'mouthRight', 'upperLip', 'lowerLip']
const AVATAR_META = { title: 'Gerador3D Avatar', author: 'Gerador3D' }
const colorOf = (k: LandmarkKey) => STEPS.find((s) => s.key === k)!.color

const GUESSED = 'Não reconheci um rosto neste modelo e coloquei os pontos por proporção, sem montar. Confira cada um (gire o modelo e clique no lugar certo) e então clique em "Gerar expressões".'

type Marks = Partial<Record<LandmarkKey, [number, number, number]>>

const EXPORTS: { fmt: 'glb' | 'vrm' | 'fbx' | 'obj' | 'usdz'; label: string; file: string; mime: string; note: string }[] = [
  { fmt: 'glb', label: '.glb', file: 'avatar.glb', mime: 'model/gltf-binary', note: 'completo (rosto + dentes/língua + olhos + 52 morphs)' },
  { fmt: 'vrm', label: '.vrm', file: 'avatar.vrm', mime: 'model/gltf-binary', note: 'VTubers (VSeeFace/VTube Studio) — expressões + esqueleto' },
  { fmt: 'fbx', label: '.fbx', file: 'avatar.fbx', mime: 'application/octet-stream', note: 'Unreal/Maya/Blender — via Blender embutido (desktop)' },
  { fmt: 'obj', label: '.obj', file: 'avatar.obj', mime: 'text/plain', note: 'malha estática (sem rig)' },
  { fmt: 'usdz', label: '.usdz', file: 'avatar.usdz', mime: 'model/vnd.usdz+zip', note: 'AR/Apple (sem rig)' },
]

/** Sem as chaves `undefined`, que apagariam os valores do modelo num spread. */
function definedOnly<T extends object>(o: T | undefined): Partial<T> {
  return Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>
}

function downloadBytes(buf: ArrayBuffer, filename: string, mime = 'model/gltf-binary'): void {
  const blob = new Blob([buf], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export default function FaceRigPanel({
  avatar,
  modelUrl,
  auto = false,
  onClose,
  onBack,
  onCancel,
  onBuilt,
}: {
  avatar: RefObject<AvatarCanvasHandle>
  modelUrl: string
  /** Monta o rosto sozinho ao abrir, se o personagem ainda não tem rosto montado. */
  auto?: boolean
  /** Concluir: fica o que foi feito e o painel fecha. */
  onClose: () => void
  /** Voltar: fica o que foi feito e a pessoa volta para de onde veio. */
  onBack: () => void
  /** Cancelar: a receita de quando o painel abriu já foi reposta; quem chama recarrega o personagem. */
  onCancel: () => void
  onBuilt: () => void
}) {
  const [marks, setMarks] = useState<Marks>({})
  // Os 68 pontos do detector, quando os marcos vieram dele: encaixe bem mais fiel.
  const [points, setPoints] = useState<FaceLandmarks['points']>()
  const [activeKey, setActiveKey] = useState<LandmarkKey | null>('eyeLeft')
  const [built, setBuilt] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState<'' | 'vrm' | 'glb' | 'fbx' | 'obj' | 'usdz' | 'save' | 'rig'>('')
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [gain, setGain] = useState(DEFAULT_RECIPE.gain)
  // Anatomia ligada por padrão: o objetivo é um personagem COMPLETO (boca por
  // dentro com dentes/língua + olhos que fecham). Cabelo fica opcional.
  const [interior, setInterior] = useState(true)
  const [eyes, setEyes] = useState(true)
  const [hair, setHair] = useState(false)
  const [presetId, setPresetId] = useState('human')
  const [mat, setMat] = useState<{ color: string; metalness: number; roughness: number } | null>(null)
  const [hairColor, setHairColor] = useState('#2a1a12')
  const [irisColor, setIrisColor] = useState('#5b3a1e')
  const [look, setLook] = useState<AvatarLook>({})

  // O que está de fato aplicado ao avatar na tela (e, portanto, salvo).
  const recipeRef = useRef<AvatarRecipe>(DEFAULT_RECIPE)
  /** A receita salva já foi lida (exista ou não)? */
  const recipeChecked = useRef(false)
  /** A receita de quando o painel abriu (null = personagem ainda cru): é para ela que o Cancelar volta. */
  const opened = useRef<AvatarRecipe | null>(null)
  /** Cor da íris que o detector leu na textura, até a pessoa montar. */
  const irisSeen = useRef<string>()
  const scleraSeen = useRef<string>()

  /** Alguém escolheu a cor da íris? A lida pelo detector (também em receita antiga, sem a marca) não conta. */
  const irisChosen = useCallback(() => {
    const { irisColor: color, irisSeen: seen } = recipeRef.current
    return !!color && !seen && color !== irisSeen.current
  }, [])

  const ready = REQUIRED.every((k) => marks[k])
  // A detecção só sabe "focinho" e "ave": felino, réptil e canino ficam para a pessoa dizer.
  const snout = ready && presetId === 'human' && !!muzzleFrame(marks as FaceLandmarks)
  // Boca marcada longe da que o detector achou: abre fora do rosto (tabaxi, no cachecol). Só avisa.
  // ponytail: limites de poucos casos (0,20 medido com folga; largura é palpite), e só vale enquanto o
  // painel lembra do que achou sozinho; guardar na receita se o aviso fizer falta ao reabrir.
  const [found, setFound] = useState<[number[], number[]]>()
  useEffect(() => setFound(undefined), [modelUrl])
  const strayMouth = (() => {
    const [l, r] = [marks.mouthLeft, marks.mouthRight]
    if (!found || !l || !r) return false
    const wide = Math.hypot(...found[0].map((q, k) => q - found[1][k]))
    const off = Math.hypot(...l.map((q, k) => (q + r[k] - found[0][k] - found[1][k]) / 2))
    const ratio = Math.hypot(...l.map((q, k) => q - r[k])) / wide
    return off > 0.2 * wide || ratio > 1.5 || ratio < 0.6
  })()

  const showLandmarks = useCallback(({ points: detail, ...nine }: FaceLandmarks) => {
    setMarks(nine)
    setPoints(detail)
    setActiveKey(null)
  }, [])

  // Reabrir o painel continua de onde parou, em vez de recomeçar do zero.
  useEffect(() => {
    let cancelled = false
    recipeChecked.current = false
    void loadRecipe(modelUrl).then((r) => {
      if (cancelled) return
      recipeChecked.current = true
      opened.current = r
      if (!r) return
      recipeRef.current = r
      // O modelo pode ter carregado antes da receita: o editor de material já foi semeado sem ela.
      setMat((m) => m && { ...m, ...definedOnly(r.material) })
      setGain(r.gain)
      setInterior(r.mouth)
      setEyes(r.eyes)
      setHair(r.hair)
      setPresetId(r.presetId)
      if (r.hairColor) setHairColor(r.hairColor)
      if (r.irisColor) setIrisColor(r.irisColor)
      if (r.look) setLook(r.look)
      if (!r.landmarks) return
      showLandmarks(r.landmarks)
      setBuilt(true)
    })
    return () => { cancelled = true }
  }, [modelUrl, showLandmarks])

  // Um "Desfazer" no Estúdio volta tudo o que foi feito entre abrir e fechar este painel.
  useEffect(() => undoGroup(modelUrl), [modelUrl])

  const persist = useCallback((r: AvatarRecipe) => {
    saveRecipe(modelUrl, r, () =>
      setError('Não consegui salvar no motor local: o OBS pode mostrar a versão anterior.'))
  }, [modelUrl])

  const pending = useRef<Partial<AvatarRecipe> | null>(null)
  const running = useRef<Promise<void> | null>(null)
  /** Constrói na tela e salva a mesma receita. Lança erro se o rig falhar. */
  const applyAndSave = useCallback((patch: Partial<AvatarRecipe>): Promise<void> => {
    const a = avatar.current
    if (!a) return Promise.resolve()
    // A montagem roda fora da tela e demora: o que for pedido enquanto ela roda se junta numa só montagem seguinte,
    // senão duas se cruzariam e a mais velha ganharia.
    pending.current = { ...pending.current, ...patch }
    running.current ??= (async () => {
      setBusy('rig')
      try {
        while (pending.current) {
          const next = { ...recipeRef.current, ...pending.current, meshIndex: a.getFaceMeshIndex(), savedAt: Date.now() }
          pending.current = null
          // Já vale como a receita atual: um ajuste feito durante a montagem parte dela. Se falhar, volta a anterior.
          const before = recipeRef.current
          recipeRef.current = next
          try { await a.buildFaceRig(next) } catch (e) { recipeRef.current = before; throw e }
          persist(next)
        }
      } finally {
        pending.current = null
        running.current = null
        setBusy('')
      }
    })()
    return running.current
  }, [avatar, persist])

  /** Muda só cores, sem refazer a geometria. */
  const tintAndSave = useCallback((patch: Partial<AvatarRecipe>) => {
    const a = avatar.current
    if (!a) return
    // Com uma montagem em curso, a cor entra na seguinte: pintada agora, a montagem que termina a desfaria.
    if (running.current) return void applyAndSave(patch).catch(() => {})
    const next = { ...recipeRef.current, ...patch, meshIndex: a.getFaceMeshIndex(), savedAt: Date.now() }
    a.tintFaceRig(next)
    recipeRef.current = next
    persist(next)
  }, [avatar, persist])

  // Keep the on-model markers in sync with the marks (and highlight the active).
  useEffect(() => {
    avatar.current?.setMarkers(
      (Object.keys(marks) as LandmarkKey[]).map((k) => ({
        local: marks[k]!,
        color: k === activeKey ? 0xffffff : colorOf(k),
      })),
    )
    // `mat` chega quando o modelo termina de carregar: ao reabrir o painel as marcas vêm antes da malha.
  }, [marks, activeKey, avatar, mat])

  // Arm one-shot pick for the active landmark; store + advance on click.
  useEffect(() => {
    const a = avatar.current
    if (!a || !activeKey) return
    let cancelled = false
    void a.pickPoint().then((hit) => {
      if (cancelled || !hit) return
      const key = activeKey
      const from = marks[key]
      const now = { ...marks, [key]: hit.local }
      // Com olhos e cantos da boca marcados, o meio dos lábios sai sozinho (dá para corrigir).
      const { eyeLeft, eyeRight, mouthLeft, mouthRight } = now
      const lips = eyeLeft && eyeRight && mouthLeft && mouthRight && !now.upperLip && !now.lowerLip
        ? a.lipsFromCorners({ eyeLeft, eyeRight, mouthLeft, mouthRight })
        : null
      Object.assign(now, lips)
      setMarks((m) => ({ ...m, [key]: hit.local, ...lips }))
      // Os pontos finos acompanham a correção; sem marca anterior não há de onde mover.
      setPoints((p) => (p && from ? movePoints(p, key, from, hit.local) : undefined))
      if (built) setDirty(true)
      // Advance to the next still-missing required point, else stop.
      const next = REQUIRED.find((k) => !now[k])
      setActiveKey(next ?? null)
    })
    return () => {
      cancelled = true
      a.cancelPick()
    }
  }, [activeKey, avatar, built, marks])

  // Seed the material editor once the model's material is available. The model
  // loads asynchronously, so poll briefly instead of reading only on mount.
  useEffect(() => {
    setMat(null)
    let tries = 0
    const id = setInterval(() => {
      const info = avatar.current?.getMaterialInfo()
      if (info) {
        setMat({ ...info, ...definedOnly(recipeRef.current.material) })
        clearInterval(id)
      } else if (++tries > 20) {
        clearInterval(id)
      }
    }, 400)
    return () => clearInterval(id)
  }, [avatar, modelUrl])

  const applyMat = useCallback(
    (patch: { color?: string; metalness?: number; roughness?: number }) => {
      setMat((m) => (m ? { ...m, ...patch } : m))
      tintAndSave({ material: { ...recipeRef.current.material, ...pending.current?.material, ...patch } })
    },
    [tintAndSave],
  )

  const autoGuess = useCallback(async () => {
    setBusy('rig')
    const g = await avatar.current?.guessLandmarks().finally(() => setBusy(''))
    if (!g) return
    showLandmarks(g.landmarks)
    setFound(g.detected ? [g.landmarks.mouthLeft, g.landmarks.mouthRight] : undefined)
    irisSeen.current = g.iris
    scleraSeen.current = g.sclera
    if (g.iris && !irisChosen()) setIrisColor(g.iris)
    if (built) setDirty(true)
    setError(g.detected ? 'Rosto encontrado. Gire o modelo e corrija qualquer ponto fora do lugar.' : GUESSED)
  }, [avatar, built, irisChosen, showLandmarks])

  const applyCopilotLandmarks = useCallback(
    (lm: FaceLandmarks) => {
      showLandmarks(lm)
      if (built) setDirty(true)
      setError('Pontos sugeridos pela IA — gire o modelo e ajuste o que estiver fora do lugar.')
    },
    [built, showLandmarks],
  )

  // ONE-CLICK: estima os pontos e constrói o personagem COMPLETO (expressões +
  // interior da boca + olhos) direto dos pontos estimados, sem cliques manuais.
  const autoRigAll = useCallback(async () => {
    const a = avatar.current
    if (!a) return
    setBusy('rig')
    setError(null)
    try {
      const g = await a.guessLandmarks()
      if (!g) throw new Error('Não consegui estimar os pontos automaticamente. Marque os pontos com * manualmente.')
      showLandmarks(g.landmarks)
      setFound(g.detected ? [g.landmarks.mouthLeft, g.landmarks.mouthRight] : undefined)
      // Sem rosto reconhecido os pontos são um chute: montar com eles põe olhos e boca fora do
      // rosto (visto no busto sem o detector). Mostra os pontos e deixa a pessoa conferir.
      if (!g.detected) { setInterior(true); setEyes(true); setError(GUESSED); return }
      // A íris vista na textura vale enquanto ninguém escolheu outra.
      irisSeen.current = g.iris
      scleraSeen.current = g.sclera
      const iris = irisChosen() || !g.iris ? {} : { irisColor: g.iris, irisSeen: true }
      if (iris.irisColor) setIrisColor(iris.irisColor)
      // Ave reconhecida nasce com bico; quem já escolheu outro tipo fica com o seu.
      const pid = g.beak && presetId === 'human' ? 'bird' : presetId
      if (pid !== presetId) setPresetId(pid)
      await applyAndSave({ landmarks: g.landmarks, gain, mouth: true, eyes: true, hair, presetId: pid, ...iris, scleraColor: g.sclera })
      setInterior(true)
      setEyes(true)
      setBuilt(true)
      setDirty(false)
      setSaved(false)
      onBuilt()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao riggar automaticamente.')
    } finally {
      setBusy('')
    }
  }, [avatar, gain, hair, presetId, applyAndSave, irisChosen, onBuilt, showLandmarks])

  // Vindo de "Preparar rig" ou do fim da geração: monta sozinho, uma vez, quando o modelo e a receita
  // chegaram e ainda não há rosto montado. Rosto não reconhecido para nos pontos, como no botão.
  const autoRef = useRef(autoRigAll)
  autoRef.current = autoRigAll
  useEffect(() => {
    if (!auto) return
    let tries = 0
    const id = setInterval(() => {
      const a = avatar.current
      if (++tries > 75) return clearInterval(id)
      if (!recipeChecked.current || !a?.hasRiggableMesh()) return
      clearInterval(id)
      if (!recipeRef.current.landmarks && !a.hasArkitMorphs()) void autoRef.current()
    }, 400)
    return () => clearInterval(id)
  }, [auto, avatar, modelUrl])

  const reset = useCallback(() => {
    avatar.current?.clearMarkers()
    avatar.current?.clearPreview()
    setMarks({})
    setPoints(undefined)
    setActiveKey('eyeLeft')
    setBuilt(false)
    setDirty(false)
    setSaved(false)
    setError(null)
  }, [avatar])

  const buildWith = useCallback(
    async (g: number, withMouth = interior, withEyes = eyes, withHair = hair, pid = presetId) => {
      const a = avatar.current
      if (!a || !ready) return false
      setError(null)
      try {
        const lm: FaceLandmarks = {
          eyeLeft: marks.eyeLeft!,
          eyeRight: marks.eyeRight!,
          mouthLeft: marks.mouthLeft!,
          mouthRight: marks.mouthRight!,
          upperLip: marks.upperLip!,
          lowerLip: marks.lowerLip!,
          ...(marks.browLeft ? { browLeft: marks.browLeft } : {}),
          ...(marks.browRight ? { browRight: marks.browRight } : {}),
          ...(marks.jaw ? { jaw: marks.jaw } : {}),
          ...(points ? { points } : {}),
        }
        await applyAndSave({
          landmarks: lm, gain: g, mouth: withMouth, eyes: withEyes, hair: withHair, presetId: pid,
          ...(scleraSeen.current ? { scleraColor: scleraSeen.current } : {}),
          // Trocar de espécie traz a íris dela; a cor escolhida à mão valia para a anterior.
          ...(pid !== recipeRef.current.presetId ? { irisColor: undefined, irisSeen: undefined } : !irisChosen() && irisSeen.current ? { irisColor: irisSeen.current, irisSeen: true } : {}),
        })
        setBuilt(true)
        setDirty(false)
        setSaved(false)
        onBuilt()
        return true
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Falha ao gerar as expressões.')
        return false
      }
    },
    [avatar, ready, marks, points, applyAndSave, onBuilt, interior, eyes, hair, presetId],
  )

  const build = useCallback(() => buildWith(gain), [buildWith, gain])

  // Refazer o rosto leva um instante: espera o seletor parar.
  const gainTimer = useRef<ReturnType<typeof setTimeout>>()
  const changeGain = (g: number) => {
    setGain(g)
    clearTimeout(gainTimer.current)
    gainTimer.current = setTimeout(() => void buildWith(g), 300)
  }
  useEffect(() => () => clearTimeout(gainTimer.current), [])

  const preview = useCallback(
    (name: string, value: number) => avatar.current?.previewMorph(name, value),
    [avatar],
  )

  const downloadFile = useCallback(async (fmt: 'vrm' | 'glb' | 'fbx' | 'obj' | 'usdz') => {
    const a = avatar.current
    if (!a) return
    const spec = EXPORTS.find((e) => e.fmt === fmt)!
    setBusy(fmt)
    setError(null)
    try {
      downloadBytes(await a.exportAvatar(fmt, AVATAR_META), spec.file, spec.mime)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao exportar.')
    } finally {
      setBusy('')
    }
  }, [avatar])

  const saveToLibrary = useCallback(async () => {
    const a = avatar.current
    if (!a) return
    setBusy('save')
    setError(null)
    try {
      const buf = await a.exportAvatar('vrm', AVATAR_META)
      await upload3DModel(new File([buf], `avatar-${Date.now()}.vrm`, { type: 'model/gltf-binary' }))
      setSaved(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao salvar.')
    } finally {
      setBusy('')
    }
  }, [avatar])

  /** Concluir: o que foi mexido e ainda não montado (ponto corrigido, dentes/língua/íris) entra antes de fechar. */
  const finish = useCallback(async () => {
    avatar.current?.clearPreview()
    clearTimeout(gainTimer.current)
    if (built && dirty && !(await buildWith(gain))) return
    if (built && JSON.stringify(look) !== JSON.stringify(recipeRef.current.look ?? {})) {
      try { await applyAndSave({ look }) } catch (e) { return setError(e instanceof Error ? e.message : 'Falha ao remontar.') }
    }
    onClose()
  }, [avatar, onClose, built, dirty, buildWith, gain, look, applyAndSave])

  /** Desfaz o que foi mudado desde que o painel abriu. Sem mudança, só fecha. */
  const cancel = useCallback(() => {
    avatar.current?.clearPreview()
    clearTimeout(gainTimer.current)
    if (!recipeChecked.current || recipeRef.current === (opened.current ?? DEFAULT_RECIPE)) return onClose()
    saveRecipe(modelUrl, { ...(opened.current ?? DEFAULT_RECIPE), savedAt: Date.now() })
    onCancel()
  }, [avatar, modelUrl, onCancel, onClose])

  return (
    <div className="rounded-2xl border border-brand-500/30 bg-brand-600/[0.06] p-4">
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-2 text-sm font-semibold text-brand-100">
          <ScanFace className="h-4 w-4" /> Mapear rosto
        </p>
        <button onClick={() => void finish()} aria-label="Fechar" disabled={busy !== ''} className="text-slate-400 transition hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>

      {built ? (
        <p className="text-xs text-slate-300">
          Este rosto já está montado. Para corrigir um ponto, clique nele na lista e depois no lugar certo do modelo;
          no fim, <b className="text-brand-200">"Atualizar expressões"</b>. Os outros pontos ficam onde estão.
        </p>
      ) : (
        <p className="text-xs text-slate-300">
          Mais rápido: clique em <b className="text-brand-200">"Montar o rosto automaticamente"</b>.
          Para ajustar, gire o modelo e clique nos pontos da lista.
        </p>
      )}

      <button
        onClick={autoRigAll}
        disabled={busy !== ''}
        title={built ? 'Procura o rosto de novo e troca os pontos que você ajustou. O Cancelar e o Desfazer trazem de volta.' : undefined}
        className={built
          ? 'mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-slate-800/40 px-3 py-1.5 text-xs text-slate-200 transition hover:bg-slate-800/70 disabled:opacity-50'
          : 'mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-500 disabled:opacity-50'}
      >
        <Sparkles className="h-4 w-4" /> {busy === 'rig' ? 'Criando o rosto…' : built ? 'Montar de novo do zero' : 'Montar o rosto automaticamente'}
      </button>
      <p className="mt-1 text-center text-[10px] text-slate-500">
        {busy === 'rig'
          ? 'Não feche: um modelo muito detalhado pode levar até 2 minutos.'
          : built
          ? 'Troca todos os pontos pelos achados sozinho. Use só se o rosto inteiro saiu errado.'
          : 'Encontra o rosto, abre boca e olhos na malha e cria dentes, língua e expressões.'}
      </p>

      <button
        onClick={autoGuess}
        disabled={busy !== ''}
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-slate-800/40 px-3 py-1.5 text-xs text-slate-200 transition hover:bg-slate-800/70"
      >
        <Wand2 className="h-3.5 w-3.5" /> {built ? 'Achar todos os pontos de novo (troca os ajustados)' : 'Só achar os pontos (ajustar antes de gerar)'}
      </button>

      <CopilotPhotoButton avatar={avatar} onLandmarks={applyCopilotLandmarks} />

      <ol className="mt-3 space-y-1.5">
        {STEPS.map((s) => {
          const done = Boolean(marks[s.key])
          const active = s.key === activeKey
          return (
            <li key={s.key}>
              <button
                onClick={() => setActiveKey(s.key)}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                  active
                    ? 'bg-brand-600/25 text-brand-50 ring-1 ring-brand-400/60'
                    : done
                      ? 'text-emerald-300 hover:bg-white/5'
                      : 'text-slate-400 hover:bg-white/5'
                }`}
              >
                <span
                  className="flex h-3.5 w-3.5 shrink-0 rounded-full"
                  style={{ backgroundColor: `#${s.color.toString(16).padStart(6, '0')}` }}
                />
                <span className="flex-1">{s.label}{s.optional ? '' : ' *'}</span>
                {done ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Pencil className="h-3 w-3 opacity-50" />}
              </button>
            </li>
          )
        })}
      </ol>

      {activeKey && (
        <p className="mt-2 rounded-lg bg-slate-800/60 px-2.5 py-2 text-[11px] text-slate-200">
          👉 {STEPS.find((s) => s.key === activeKey)!.hint}
        </p>
      )}
      {strayMouth && (
        <p className="mt-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-2 text-[11px] text-amber-100">
          A boca está marcada longe de onde eu a achei sozinho. Se for de propósito (barba, bigode), pode seguir; se a boca abrir fora do rosto, traga os dois cantos de volta para os lábios.
        </p>
      )}
      {error && (
        <p className="mt-2 rounded-lg bg-slate-700/40 px-2.5 py-2 text-[11px] text-slate-200">{error}</p>
      )}

      <div className="mt-3 flex gap-2">
        <button
          onClick={reset}
          className="flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 transition hover:bg-white/5"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Limpar
        </button>
        <button
          onClick={build}
          disabled={!ready || busy !== ''}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-500 disabled:opacity-40"
        >
          <Sparkles className="h-3.5 w-3.5" />
          {built ? (dirty ? 'Atualizar expressões' : 'Regerar') : 'Gerar expressões'}
        </button>
      </div>
      {!ready && (
        <p className="mt-1.5 text-center text-[10px] text-slate-500">
          Marque os pontos com * ou use "Só achar os pontos".
        </p>
      )}

      <label className="mt-2.5 flex cursor-pointer items-start gap-2 rounded-lg border border-white/10 bg-white/[0.02] px-2.5 py-2">
        <input
          type="checkbox"
          checked={interior}
          onChange={(e) => {
            const on = e.target.checked
            setInterior(on)
            if (built) buildWith(gain, on, eyes)
          }}
          className="mt-0.5 accent-brand-500"
        />
        <span className="text-[11px] leading-snug text-slate-300">
          Abrir a boca <span className="text-slate-500">(lábios separados, dentes, gengiva e língua)</span>
          <br />
          <span className="text-[10px] text-slate-500">
            Corta a malha entre os lábios. Desligue se o modelo já tem boca por dentro.
          </span>
        </span>
      </label>

      <label className="mt-2 flex cursor-pointer items-start gap-2 rounded-lg border border-white/10 bg-white/[0.02] px-2.5 py-2">
        <input
          type="checkbox"
          checked={eyes}
          onChange={(e) => {
            const on = e.target.checked
            setEyes(on)
            if (built) buildWith(gain, interior, on)
          }}
          className="mt-0.5 accent-brand-500"
        />
        <span className="text-[11px] leading-snug text-slate-300">
          Criar olhos <span className="text-slate-500">(globo + íris + pálpebras que fecham)</span>
          <br />
          <span className="text-[10px] text-slate-500">
            Substitui os olhos do modelo; eles piscam e acompanham o seu olhar. Desligue se já forem separados.
          </span>
        </span>
      </label>

      <label className="mt-2 flex cursor-pointer items-start gap-2 rounded-lg border border-white/10 bg-white/[0.02] px-2.5 py-2">
        <input
          type="checkbox"
          checked={hair}
          onChange={(e) => {
            const on = e.target.checked
            setHair(on)
            if (built) buildWith(gain, interior, eyes, on, presetId)
          }}
          className="mt-0.5 accent-brand-500"
        />
        <span className="text-[11px] leading-snug text-slate-300">
          Criar cabelo <span className="text-slate-500">(calota que acompanha o crânio)</span>
          <br />
          <span className="text-[10px] text-slate-500">
            Aproximação (volume de cabelo, não fios). Cor ajustável no editor de material. Experimental.
          </span>
        </span>
      </label>

      <div className="mt-2 rounded-lg border border-white/10 bg-white/[0.02] px-2.5 py-2">
        <label className="text-[11px] leading-snug text-slate-300">
          Espécie / aparência <span className="text-slate-500">(olhos + boca)</span>
        </label>
        <select
          value={presetId}
          onChange={(e) => {
            const pid = e.target.value
            setPresetId(pid)
            if (built) buildWith(gain, interior, eyes, hair, pid)
          }}
          className="mt-1 w-full rounded-md border border-white/10 bg-slate-800/60 px-2 py-1 text-xs text-slate-100"
        >
          {CREATURE_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
        {snout && (
          <div className="mt-1.5 rounded-md border border-amber-400/30 bg-amber-400/10 px-2 py-1.5 text-[11px] text-amber-100">
            Este rosto tem focinho. Que criatura é? Com a espécie certa ele ganha presas e olho próprios.
            <div className="mt-1 flex flex-wrap gap-1">
              {CREATURE_PRESETS.filter((p) => ['feline', 'reptile', 'canine'].includes(p.id)).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setPresetId(p.id)
                    if (built) buildWith(gain, interior, eyes, hair, p.id)
                  }}
                  className="rounded border border-amber-300/40 px-2 py-0.5 text-[11px] hover:bg-amber-300/20"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="mt-1 text-[10px] text-slate-500">
          Humano por padrão. Felino/réptil = pupila em fenda + presas; "olhos grandes" = estilo anime.
          Afeta os olhos/boca criados acima.
        </p>
      </div>

      {mat && (
        <div className="mt-2 rounded-lg border border-white/10 bg-white/[0.02] px-2.5 py-2">
          <p className="text-[11px] font-medium text-slate-300">Material / cor</p>
          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-300">
            <span>Cor base do modelo</span>
            <input
              type="color"
              value={mat.color}
              onChange={(e) => applyMat({ color: e.target.value })}
              className="h-6 w-10 cursor-pointer rounded border border-white/10 bg-transparent"
            />
          </div>
          <div className="mt-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Brilho (menos áspero)</span>
              <span className="text-slate-200">{(1 - mat.roughness).toFixed(2)}</span>
            </div>
            <input
              type="range" min={0} max={1} step={0.05} value={mat.roughness}
              onChange={(e) => applyMat({ roughness: Number(e.target.value) })}
              className="w-full accent-brand-500"
            />
          </div>
          <div className="mt-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Metálico</span>
              <span className="text-slate-200">{mat.metalness.toFixed(2)}</span>
            </div>
            <input
              type="range" min={0} max={1} step={0.05} value={mat.metalness}
              onChange={(e) => applyMat({ metalness: Number(e.target.value) })}
              className="w-full accent-brand-500"
            />
          </div>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            <label className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
              <span>Cabelo</span>
              <input
                type="color" value={hairColor}
                onChange={(e) => { setHairColor(e.target.value); tintAndSave({ hairColor: e.target.value }) }}
                className="h-6 w-10 cursor-pointer rounded border border-white/10 bg-transparent"
              />
            </label>
            <label className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
              <span>Íris</span>
              <input
                type="color" value={irisColor}
                onChange={(e) => { setIrisColor(e.target.value); tintAndSave({ irisColor: e.target.value, irisSeen: undefined }) }}
                className="h-6 w-10 cursor-pointer rounded border border-white/10 bg-transparent"
              />
            </label>
          </div>
          <p className="mt-1 text-[10px] text-slate-500">
            Editado ao vivo e salvo com o avatar (vale no OBS e no GLB exportado). Cabelo/íris só mudam se você os criou acima.
          </p>
        </div>
      )}

      {built && recipeRef.current.landmarks && (
        <div className="mt-2 rounded-lg border border-white/10 bg-white/[0.02] px-2.5 py-2">
          <p className="text-[11px] font-medium text-slate-300">Dentes, língua e íris</p>
          <LookFields look={look} onChange={setLook} />
          <button
            type="button" disabled={busy !== ''}
            onClick={() => { setError(null); applyAndSave({ look }).catch((e) => setError(e instanceof Error ? e.message : 'Falha ao remontar.')) }}
            className="mt-2 w-full rounded-lg border border-brand-500/40 bg-brand-600/15 px-3 py-1.5 text-xs font-semibold text-slate-100 transition hover:bg-brand-600/25 disabled:opacity-50"
          >
            Aplicar e remontar o rosto
          </button>
          <p className="mt-1 text-[10px] text-slate-500">
            Fica salvo com o personagem e vale no OBS. Olho esculpido de focinho não perde a íris.
          </p>
        </div>
      )}

      {built && (
        <div className="mt-4 border-t border-white/10 pt-3">
          <p className="rounded-lg bg-emerald-500/10 px-2.5 py-2 text-xs text-emerald-300">
            Expressões ativas! Teste abaixo; inicie a câmera para animar com seu rosto.
          </p>

          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
              <span>Intensidade das expressões</span>
              <span className="text-slate-200">{gain.toFixed(1)}×</span>
            </div>
            <input
              type="range"
              min={0.6}
              max={2}
              step={0.1}
              value={gain}
              onChange={(e) => changeGain(Number(e.target.value))}
              className="w-full accent-brand-500"
            />
            <p className="text-[10px] text-slate-500">1,0 é o movimento humano. Acima disso, mais caricato.</p>
          </div>

          <p className="mt-3 mb-1.5 text-[11px] uppercase tracking-wider text-slate-500">Testar (segure)</p>
          <div className="grid grid-cols-3 gap-2">
            <TestBtn label="Abrir boca" onDown={() => preview('jawOpen', 1)} onUp={() => preview('jawOpen', 0)} />
            <TestBtn label="Sorrir" onDown={() => { preview('mouthSmileLeft', 1); preview('mouthSmileRight', 1) }} onUp={() => { preview('mouthSmileLeft', 0); preview('mouthSmileRight', 0) }} />
            <TestBtn label="Franzir" onDown={() => { preview('mouthFrownLeft', 1); preview('mouthFrownRight', 1) }} onUp={() => { preview('mouthFrownLeft', 0); preview('mouthFrownRight', 0) }} />
            <TestBtn label="Piscar" onDown={() => { preview('eyeBlinkLeft', 1); preview('eyeBlinkRight', 1) }} onUp={() => { preview('eyeBlinkLeft', 0); preview('eyeBlinkRight', 0) }} />
            <TestBtn label="Bico (ou)" onDown={() => preview('mouthPucker', 1)} onUp={() => preview('mouthPucker', 0)} />
            <TestBtn label='"Ô" (oh)' onDown={() => preview('mouthFunnel', 1)} onUp={() => preview('mouthFunnel', 0)} />
            <TestBtn label="Sobrancelha" onDown={() => { preview('browInnerUp', 1); preview('browOuterUpLeft', 1); preview('browOuterUpRight', 1) }} onUp={() => { preview('browInnerUp', 0); preview('browOuterUpLeft', 0); preview('browOuterUpRight', 0) }} />
            <TestBtn label="Queixo p/ lado" onDown={() => preview('jawLeft', 1)} onUp={() => preview('jawLeft', 0)} />
            <TestBtn label="Língua" onDown={() => { preview('jawOpen', 0.6); preview('tongueOut', 1) }} onUp={() => { preview('jawOpen', 0); preview('tongueOut', 0) }} />
          </div>

          <VoiceLipSync avatar={avatar} />

          <p className="mt-4 mb-1.5 text-[11px] uppercase tracking-wider text-slate-500">Exportar avatar (todos os formatos)</p>
          <button
            onClick={saveToLibrary}
            disabled={busy !== ''}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-600/15 px-3 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-600/25 disabled:opacity-50"
          >
            {saved ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            {busy === 'save' ? 'Salvando…' : saved ? 'Salvo na biblioteca!' : 'Salvar na biblioteca (.vrm)'}
          </button>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {EXPORTS.map((e) => (
              <button
                key={e.fmt}
                onClick={() => downloadFile(e.fmt)}
                disabled={busy !== ''}
                title={e.note}
                className="flex items-center justify-center gap-1 rounded-lg border border-white/10 bg-slate-800/40 px-2 py-2 text-[11px] font-medium text-slate-200 transition hover:bg-slate-800/70 disabled:opacity-50"
              >
                <Download className="h-3 w-3" />
                {busy === e.fmt ? '…' : e.label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[10px] text-slate-500">
            <b className="text-slate-400">.glb/.fbx</b> = completo (dentes/língua/olhos + expressões). <b className="text-slate-400">.vrm</b> = VTubers.
            <b className="text-slate-400"> .obj/.usdz</b> = malha estática. .fbx exige o Blender (Configuração).
          </p>

        </div>
      )}

      {/* Sempre à vista, por mais que o painel cresça: sair não pode depender de rolar até o fim. */}
      <div className="sticky bottom-0 -mx-4 -mb-4 mt-4 flex gap-2 rounded-b-2xl border-t border-white/10 bg-slate-900/95 p-3 backdrop-blur">
        <button
          onClick={() => { avatar.current?.clearPreview(); onBack() }}
          title="Sai mantendo o que já foi feito"
          className="flex items-center gap-1 rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-200 transition hover:bg-white/5"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Voltar
        </button>
        <button
          onClick={cancel} disabled={busy !== ''}
          title="Desfaz o que foi mudado desde que este painel abriu"
          className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-200 transition hover:bg-red-500/10 hover:text-red-200 disabled:opacity-40"
        >
          Cancelar
        </button>
        <button
          onClick={() => void finish()} disabled={busy !== ''}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-40"
        >
          <Check className="h-3.5 w-3.5" /> Concluir
        </button>
      </div>
    </div>
  )
}

function TestBtn({ label, onDown, onUp }: { label: string; onDown: () => void; onUp: () => void }) {
  return (
    <button
      onPointerDown={onDown}
      onPointerUp={onUp}
      onPointerLeave={onUp}
      className="rounded-lg border border-white/10 bg-slate-800/40 px-3 py-2 text-xs text-slate-200 transition hover:bg-slate-800/70 active:bg-brand-600/30"
    >
      {label}
    </button>
  )
}
