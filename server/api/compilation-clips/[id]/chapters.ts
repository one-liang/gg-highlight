import { defineEventHandler, getRouterParam, setResponseHeader } from 'h3'
import { chaptersDownloadName, getCompilationClipOr404, httpError } from '../../../lib/api'
import { contentDisposition } from '../../../lib/http'
import { useServices } from '../../../lib/services'

/** The YouTube chapter list made when the Export was requested, as 「合集名稱_章節.txt」. */
export default defineEventHandler((event) => {
  if (event.method !== 'GET' && event.method !== 'HEAD') throw httpError(405, '不支援這個請求方法')
  const { repos } = useServices()
  const clip = getCompilationClipOr404(repos, getRouterParam(event, 'id'))
  const name = repos.compilations.get(clip.compilationId)?.name ?? '合集'
  setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8')
  setResponseHeader(event, 'Content-Disposition', contentDisposition(chaptersDownloadName(name), true))
  return clip.chapters
})
