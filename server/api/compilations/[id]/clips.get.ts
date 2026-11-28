import { defineEventHandler, getRouterParam } from 'h3'
import type { CompilationClip } from '../../../../shared/types/domain'
import { getCompilationOr404 } from '../../../lib/api'
import { toCompilationClip } from '../../../lib/db'
import { useServices } from '../../../lib/services'

/** The Compilation's clips, newest first. */
export default defineEventHandler((event): CompilationClip[] => {
  const { repos } = useServices()
  const compilation = getCompilationOr404(repos, getRouterParam(event, 'id'))
  return repos.compilationClips.listByCompilation(compilation.id).map(toCompilationClip)
})
