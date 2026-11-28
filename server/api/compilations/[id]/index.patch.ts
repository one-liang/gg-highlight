import { defineEventHandler, getRouterParam } from 'h3'
import type { Compilation } from '../../../../shared/types/domain'
import { compilationWithItems, getCompilationOr404, parseWith, readJsonBody, updateCompilationSchema } from '../../../lib/api'
import { useServices } from '../../../lib/services'

/** Renames the Compilation, or switches its order (「依時間重新排序」 sends order 'chronological'). */
export default defineEventHandler(async (event): Promise<Compilation> => {
  const { repos } = useServices()
  const id = getCompilationOr404(repos, getRouterParam(event, 'id')).id
  const body = parseWith(updateCompilationSchema, await readJsonBody(event))
  const updated = repos.compilations.update(id, body) ?? getCompilationOr404(repos, id)
  return compilationWithItems(repos, updated)
})
