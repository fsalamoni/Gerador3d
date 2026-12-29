/** O Worker de `rig-offthread.ts`: um personagem por vez. */
import { runRigJob, type RigJob } from './rig-offthread'

const scope = self as unknown as { onmessage: (e: MessageEvent<RigJob>) => void; postMessage: (m: unknown, t: Transferable[]) => void }
scope.onmessage = async ({ data }) => {
  const { reply, buffers } = await runRigJob(data)
  try {
    scope.postMessage(reply, buffers)
  } catch (e) {
    // Resposta que não dá para copiar: sem este aviso a página esperava para sempre, com o personagem escondido.
    scope.postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) }, [])
  }
}
