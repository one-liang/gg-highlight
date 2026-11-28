import path from 'node:path'
import { defineEventHandler, getRouterParam } from 'h3'
import { compilationDownloadName, getCompilationClipOr404, httpError, notFound } from '../../../lib/api'
import { compilationDir } from '../../../lib/config'
import { serveFile } from '../../../lib/http'
import { useServices } from '../../../lib/services'

/** The compilation clip's merged .srt as 「合集名稱_版型.srt」 (times from the clip start). */
export default defineEventHandler(async (event) => {
  if (event.method !== 'GET' && event.method !== 'HEAD') throw httpError(405, '不支援這個請求方法')
  const { config, repos } = useServices()
  const clip = getCompilationClipOr404(repos, getRouterParam(event, 'id'))
  if (!clip.srtFileName) throw notFound('這支合集剪輯的字幕檔還沒產生')
  const name = repos.compilations.get(clip.compilationId)?.name ?? '合集'
  try {
    return await serveFile(event, path.join(compilationDir(config, clip.compilationId), path.basename(clip.srtFileName)), {
      contentType: 'application/x-subrip; charset=utf-8',
      downloadName: compilationDownloadName(name, clip.layout, '.srt'),
    })
  }
  catch (err) {
    if ((err as { statusCode?: number }).statusCode === 404) throw notFound('找不到字幕檔，可能已被刪除')
    throw err
  }
})
