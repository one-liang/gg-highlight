import { defineEventHandler, getRouterParam } from 'h3'
import { badRequest, conflict } from '../../lib/api'
import { isUploadId, removeUpload, resolveUpload } from '../../lib/library'
import { useServices } from '../../lib/services'

/**
 * Deletes an upload that was never added to the Library: 「加入影片」 calls it when a batch is cancelled
 * (closing the dialog or 上一步). 409 when a video already uses it; already gone is fine.
 */
export default defineEventHandler(async (event): Promise<{ ok: true, removed: boolean }> => {
  const { config, repos } = useServices()
  const uploadId = getRouterParam(event, 'id') ?? ''
  if (!isUploadId(uploadId)) throw badRequest('上傳編號不正確')
  const upload = await resolveUpload(config, uploadId)
  if (!upload) return { ok: true, removed: false }
  if (repos.videos.findByFilePath(upload.filePath)) throw conflict('這個上傳檔已經加入影片庫，不能單獨刪除')
  return { ok: true, removed: await removeUpload(config, uploadId) }
})
