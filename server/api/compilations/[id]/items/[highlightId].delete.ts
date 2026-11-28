import { defineEventHandler, getRouterParam } from 'h3'
import type { Compilation } from '../../../../../shared/types/domain'
import { compilationWithItems, getCompilationOr404, notFound } from '../../../../lib/api'
import { useServices } from '../../../../lib/services'

/** Takes a Highlight out of the Compilation (the Highlight itself stays). */
export default defineEventHandler((event): Compilation => {
  const { repos } = useServices()
  const id = getCompilationOr404(repos, getRouterParam(event, 'id')).id
  const highlightId = getRouterParam(event, 'highlightId') ?? ''
  if (!repos.compilations.removeItem(id, highlightId)) throw notFound('這個精華片段不在合集裡')
  return compilationWithItems(repos, getCompilationOr404(repos, id))
})
