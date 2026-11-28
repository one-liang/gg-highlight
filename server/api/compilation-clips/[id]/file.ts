import path from 'node:path'
import { defineEventHandler, getQuery, getRouterParam } from 'h3'
import { compilationDownloadName, getCompilationClipOr404, httpError, notFound } from '../../../lib/api'
import { compilationDir } from '../../../lib/config'
import { serveFile } from '../../../lib/http'
import { useServices } from '../../../lib/services'

/** The compilation clip mp4 (Range supported); ?download=1 sends it as 「合集名稱_版型.mp4」. */
export default defineEventHandler(async (event) => {
  if (event.method !== 'GET' && event.method !== 'HEAD') throw httpError(405, '不支援這個請求方法')
  const { config, repos } = useServices()
  const clip = getCompilationClipOr404(repos, getRouterParam(event, 'id'))
  if (!clip.fileName) throw notFound('這支合集剪輯還沒輸出完成')
  const query = getQuery(event)
  const download = query.download === '1' || query.download === 'true'
  const name = repos.compilations.get(clip.compilationId)?.name ?? '合集'
  try {
    return await serveFile(event, path.join(compilationDir(config, clip.compilationId), path.basename(clip.fileName)), {
      contentType: 'video/mp4',
      downloadName: download ? compilationDownloadName(name, clip.layout, '.mp4') : undefined,
    })
  }
  catch (err) {
    if ((err as { statusCode?: number }).statusCode === 404) throw notFound('找不到合集剪輯檔，可能已被刪除')
    throw err
  }
})
