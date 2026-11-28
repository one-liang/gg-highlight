import { defineEventHandler, getRouterParam } from 'h3'
import { getCompilationOr404 } from '../../../lib/api'
import { compilationDir } from '../../../lib/config'
import { deleteInsideDataDir } from '../../../lib/library'
import { useServices } from '../../../lib/services'

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

/**
 * Deletes the Compilation with its compilation clips: queued ones are cancelled and a running one is
 * aborted first, then the rows and data/compilations/<id>/ go. Source Videos and Highlights stay.
 */
export default defineEventHandler(async (event): Promise<{ ok: true }> => {
  const { config, repos, exports } = useServices()
  const compilation = getCompilationOr404(repos, getRouterParam(event, 'id'))
  await exports.cancelCompilation(compilation.id)
  repos.compilations.delete(compilation.id)
  if (SAFE_ID_RE.test(compilation.id)) {
    try {
      await deleteInsideDataDir(config, [compilationDir(config, compilation.id)])
    }
    catch (err) {
      // The rows are gone already; leftover files are only wasted space.
      console.warn(`[gg-highlight] 刪除合集檔案失敗（${compilation.id}）：${(err as Error).message}`)
    }
  }
  return { ok: true }
})
