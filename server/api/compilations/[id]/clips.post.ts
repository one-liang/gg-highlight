import { defineEventHandler, getRouterParam } from 'h3'
import type { CompilationClip } from '../../../../shared/types/domain'
import {
  compilationExportError, compilationSnapshot, createClipSchema, exportChecks, getCompilationOr404, parseWith, readJsonBody,
} from '../../../lib/api'
import { toCompilationClip } from '../../../lib/db'
import { isFile } from '../../../lib/jobs'
import { useServices } from '../../../lib/services'

/**
 * Export of a Compilation: checks every item (a video file on disk, a usable Transcript), then queues a
 * compilation clip with a snapshot of the segments; later changes to the Compilation don't affect it.
 */
export default defineEventHandler(async (event): Promise<CompilationClip> => {
  const { repos, exports } = useServices()
  const id = getCompilationOr404(repos, getRouterParam(event, 'id')).id
  const body = parseWith(createClipSchema, await readJsonBody(event))

  const fileExists = new Map<string, boolean>()
  for (const item of repos.compilations.listItems(id)) {
    if (fileExists.has(item.videoId)) continue
    const filePath = repos.videos.get(item.videoId)?.filePath
    fileExists.set(item.videoId, !!filePath && await isFile(filePath))
  }

  // Read again after the awaits, so the checks and the snapshot see the same items.
  getCompilationOr404(repos, id)
  const items = repos.compilations.listItems(id)
  const error = compilationExportError(exportChecks(repos, items, fileExists))
  if (error) throw error
  const clip = repos.compilationClips.insert(compilationSnapshot(id, items, videoId => repos.videos.get(videoId)?.media ?? null, body))
  exports.enqueue(clip.id)
  return toCompilationClip(clip)
})
