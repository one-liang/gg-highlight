import { defineEventHandler, getRouterParam } from 'h3'
import type { Compilation } from '../../../../shared/types/domain'
import {
  addCompilationItemSchema, ALREADY_IN_COMPILATION_MESSAGE, compilationWithItems, conflict, getCompilationOr404, getHighlightOr404,
  NOT_SELECTED_MESSAGE, parseWith, readJsonBody,
} from '../../../lib/api'
import { useServices } from '../../../lib/services'

/** Adds a selected Highlight: where it belongs (依時間), or last (手動). */
export default defineEventHandler(async (event): Promise<Compilation> => {
  const { repos } = useServices()
  const id = getCompilationOr404(repos, getRouterParam(event, 'id')).id
  const { highlightId } = parseWith(addCompilationItemSchema, await readJsonBody(event))
  const highlight = getHighlightOr404(repos, highlightId)
  if (highlight.status !== 'selected') throw conflict(NOT_SELECTED_MESSAGE)
  if (!repos.compilations.addItem(id, highlight.id)) throw conflict(ALREADY_IN_COMPILATION_MESSAGE)
  return compilationWithItems(repos, getCompilationOr404(repos, id))
})
