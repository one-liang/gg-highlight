import { defineEventHandler, getRouterParam } from 'h3'
import type { Compilation } from '../../../../shared/types/domain'
import {
  compilationWithItems, conflict, getCompilationOr404, parseWith, readJsonBody, REORDER_STALE_MESSAGE, reorderCompilationSchema,
} from '../../../lib/api'
import { useServices } from '../../../lib/services'

/** A drag: stores the new order and switches the Compilation to 手動排序. */
export default defineEventHandler(async (event): Promise<Compilation> => {
  const { repos } = useServices()
  const id = getCompilationOr404(repos, getRouterParam(event, 'id')).id
  const { highlightIds } = parseWith(reorderCompilationSchema, await readJsonBody(event))
  if (!repos.compilations.reorder(id, highlightIds)) throw conflict(REORDER_STALE_MESSAGE)
  return compilationWithItems(repos, getCompilationOr404(repos, id))
})
