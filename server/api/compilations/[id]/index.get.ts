import { defineEventHandler, getRouterParam } from 'h3'
import type { Compilation } from '../../../../shared/types/domain'
import { compilationWithItems, getCompilationOr404 } from '../../../lib/api'
import { useServices } from '../../../lib/services'

export default defineEventHandler((event): Compilation => {
  const { repos } = useServices()
  return compilationWithItems(repos, getCompilationOr404(repos, getRouterParam(event, 'id')))
})
