import { defineEventHandler, getRouterParam } from 'h3'
import type { VideoCompilationUsage } from '../../../../shared/types/domain'
import { getVideoOr404, isActive } from '../../../lib/api'
import { useServices } from '../../../lib/services'

/** What removing this video does to the Compilations (shown by the removal dialog). */
export default defineEventHandler((event): VideoCompilationUsage => {
  const { repos } = useServices()
  const video = getVideoOr404(repos, getRouterParam(event, 'id'))
  const clips = repos.compilationClips.listWithVideo(video.id)
  return {
    compilations: repos.compilations.countWithVideo(video.id),
    compilationClips: clips.filter(c => c.status === 'done').length,
    activeCompilationClips: clips.filter(isActive).length,
  }
})
