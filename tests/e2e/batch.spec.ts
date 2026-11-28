// 「加入影片」 with several Watch Folder files at once (issue #2): check them in one go, the file already
// in the Library cannot be checked, the pending list reads each file, the one without audio fails on
// its own row, 語言全部套用 and per-row language / audio track, then they are added oldest Video Date
// (file modification time) first, and the library rows show their Video Dates.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import type { Settings, SourceVideo } from '../../shared/types/domain'
import { NO_AUDIO_MESSAGE } from '../../app/utils/add-batch'
import { batchRow, chooseInBatch, FIXTURES_DIR, libraryRow, shot } from './helpers'

let folder = ''
let watchFoldersBefore: string[] | null = null

/** Copies a fixture into the test's own Watch Folder with the given modification time. */
function place(fixture: string, name: string, mtime: string): string {
  const file = path.join(folder, name)
  fs.copyFileSync(path.join(FIXTURES_DIR, fixture), file)
  const time = new Date(mtime)
  fs.utimesSync(file, time, time)
  return file
}

test.afterEach(async ({ request }) => {
  if (folder) {
    const videos = (await (await request.get('/api/videos')).json()) as SourceVideo[]
    for (const v of videos.filter(v => v.filePath?.startsWith(folder))) await request.delete(`/api/videos/${encodeURIComponent(v.id)}`)
  }
  if (watchFoldersBefore) {
    await request.put('/api/settings', { data: { watchFolders: watchFoldersBefore } })
    watchFoldersBefore = null
  }
  if (folder) fs.rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
  folder = ''
})

test('several Watch Folder files: checked at once, 已在影片庫 skipped, a failed row stays, added oldest first', async ({ page, request }, testInfo) => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-e2e-batch-'))
  place('sample-zh.mkv', 'batch-newer.mkv', '2026-11-20T21:00:00+08:00')
  place('sample-en.mp4', 'batch-older.mp4', '2026-11-18T21:00:00+08:00')
  place('noaudio.mp4', 'batch-silent.mp4', '2026-11-10T21:00:00+08:00')
  const already = place('vertical.mp4', 'batch-already.mp4', '2026-11-01T21:00:00+08:00')

  const settings = (await (await request.get('/api/settings')).json()) as Settings
  watchFoldersBefore = settings.watchFolders
  const put = await request.put('/api/settings', { data: { watchFolders: [...settings.watchFolders, folder] } })
  expect(put.ok(), await put.text()).toBe(true)
  // one of the files is in the Library already
  const pre = await request.post('/api/videos', { data: { sourceKind: 'watch-folder', filePath: already, language: 'zh', audioTrack: 0 } })
  expect(pre.ok(), await pre.text()).toBe(true)

  await page.goto('/')
  await page.getByRole('button', { name: '加入影片' }).first().click()
  const dialog = page.getByRole('dialog', { name: '加入影片' })
  await expect(dialog).toBeVisible()
  await dialog.getByPlaceholder('搜尋檔名或資料夾').fill('batch-')
  const alreadyItem = dialog.getByRole('listitem').filter({ hasText: 'batch-already.mp4' })
  await expect(alreadyItem).toContainText('已在影片庫')
  await expect(alreadyItem.getByRole('checkbox')).toBeDisabled()

  // 全選 checks the files of the search that can be added
  await dialog.getByRole('checkbox', { name: '全選', exact: true }).check()
  await expect(dialog.getByTestId('folder-selected-count')).toHaveText('已選 3 支')
  await dialog.getByRole('checkbox', { name: 'batch-silent.mp4' }).uncheck()
  await expect(dialog.getByTestId('folder-selected-count')).toHaveText('已選 2 支')
  await dialog.getByRole('checkbox', { name: 'batch-silent.mp4' }).check()
  await dialog.getByRole('button', { name: '下一步' }).click()

  // ---- the pending list ----
  const newer = batchRow(dialog, 'batch-newer.mkv')
  const older = batchRow(dialog, 'batch-older.mp4')
  const silent = batchRow(dialog, 'batch-silent.mp4')
  await expect(newer).toHaveAttribute('data-status', 'ready', { timeout: 60_000 })
  await expect(older).toHaveAttribute('data-status', 'ready', { timeout: 60_000 })
  await expect(silent).toHaveAttribute('data-status', 'failed', { timeout: 60_000 })
  await expect(silent.getByTestId('add-batch-row-error')).toHaveText(NO_AUDIO_MESSAGE)
  await expect(newer).toContainText('1280×720')
  await expect(newer).toContainText('影片日期 2026/11/20')
  await expect(older).toContainText('影片日期 2026/11/18')
  await expect(dialog.getByTestId('add-batch-summary')).toHaveText('共 3 支・2 支可以加入・1 支無法加入')
  // only the file with two audio tracks has a track to choose
  await expect(older.getByRole('combobox', { name: /分析用音軌/ })).toHaveCount(0)
  await expect(newer.getByRole('combobox', { name: /分析用音軌/ })).toBeVisible()

  await dialog.getByRole('button', { name: '語言全部套用：English' }).click()
  await expect(newer.getByRole('combobox', { name: '「batch-newer.mkv」的語言' })).toContainText('English')
  await expect(older.getByRole('combobox', { name: '「batch-older.mp4」的語言' })).toContainText('English')
  await chooseInBatch(dialog, page, 'batch-older.mp4', { language: '中文（含中英夾雜）' })
  await chooseInBatch(dialog, page, 'batch-newer.mkv', { language: 'English', track: 2 })
  await shot(page, testInfo, 'add-video-batch')

  // ---- 加入 2 支: the older file first ----
  const bodies: unknown[] = []
  page.on('request', (req) => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/videos') bodies.push(req.postDataJSON())
  })
  await dialog.getByRole('button', { name: '加入 2 支' }).click()
  await expect(older).toHaveAttribute('data-status', 'added')
  await expect(newer).toHaveAttribute('data-status', 'added')
  expect(bodies).toEqual([
    { sourceKind: 'watch-folder', filePath: path.join(folder, 'batch-older.mp4'), language: 'zh', audioTrack: 0 },
    { sourceKind: 'watch-folder', filePath: path.join(folder, 'batch-newer.mkv'), language: 'en', audioTrack: 1 },
  ])
  // the row without audio stays with its reason, so the dialog stays open
  await expect(silent).toHaveAttribute('data-status', 'failed')
  await expect(dialog.getByTestId('add-batch-summary')).toHaveText('已加入 2 支・1 支無法加入')
  await expect(dialog).toContainText('標紅的影片無法加入')
  await shot(page, testInfo, 'add-video-batch-done')
  // nothing was uploaded: closing does not ask
  await dialog.getByTestId('add-batch-close').click()
  await expect(dialog).toBeHidden()

  // ---- the library shows each Video Date; the older file was added (and queued) first ----
  await expect(libraryRow(page, 'batch-older').getByTestId('video-date')).toHaveText('影片日期 2026/11/18')
  await expect(libraryRow(page, 'batch-newer').getByTestId('video-date')).toHaveText('影片日期 2026/11/20')
  await expect(libraryRow(page, 'batch-already').getByTestId('video-date')).toHaveText('影片日期 2026/11/01')
  const videos = (await (await request.get('/api/videos')).json()) as SourceVideo[]
  const byTitle = Object.fromEntries(videos.map(v => [v.title, v]))
  expect(byTitle['batch-older']).toMatchObject({ language: 'zh', audioTrack: 0, videoDate: '2026-11-18T13:00:00.000Z' })
  expect(byTitle['batch-newer']).toMatchObject({ language: 'en', audioTrack: 1, videoDate: '2026-11-20T13:00:00.000Z' })
  expect(byTitle['batch-silent']).toBeUndefined()
  expect(Date.parse(byTitle['batch-older']!.createdAt)).toBeLessThanOrEqual(Date.parse(byTitle['batch-newer']!.createdAt))
})
