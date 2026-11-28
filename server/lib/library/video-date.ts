// Video Date (GLOSSARY「影片日期」) of videos added before it existed (schema version 4).
import fs from 'node:fs/promises'
import { videoDateFromMtime, videoDateFromUploadDate } from '../../../shared/utils/video-date'
import type { Repositories, VideoRecord } from '../db'

/** What a video added before the Video Date gets: YouTube upload date, a Watch Folder file's mtime, else when it was added. */
async function backfilledDate(video: VideoRecord): Promise<string> {
  if (video.sourceKind === 'youtube') return videoDateFromUploadDate(video.youtube?.uploadDate) ?? video.createdAt
  // an upload's copy was written when it was uploaded: its mtime says nothing the added time does not
  if (video.sourceKind === 'watch-folder' && video.filePath) {
    try {
      const stat = await fs.stat(video.filePath)
      return videoDateFromMtime(stat.mtime) ?? video.createdAt
    }
    catch {
      // moved or deleted: fall through
    }
  }
  return video.createdAt
}

/** Fills videos.video_date where it is NULL (once, at startup). Returns how many videos were filled. */
export async function backfillVideoDates(repos: Repositories): Promise<number> {
  let filled = 0
  for (const video of repos.videos.listMissingVideoDate()) {
    if (repos.videos.update(video.id, { videoDate: await backfilledDate(video) })) filled++
  }
  return filled
}
