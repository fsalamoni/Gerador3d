/** O Worker de `rig-offthread.ts`: um personagem por vez. */
import { runRigJob, type RigJob } from './rig-offthread'

const scope = self as unknown as { onmessage: (e: MessageEvent<RigJob>) => void; postMessage: (m: unknown, t: Transferable[]) => void }
scope.onmessage = async ({ data }) => {
  const { reply, buffers } = await runRigJob(data)
  scope.postMessage(reply, buffers)
}
