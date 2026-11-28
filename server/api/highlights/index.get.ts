import { defineEventHandler, getQuery } from 'h3'
import type { LibraryHighlight } from '../../../shared/types/domain'
import { badRequest } from '../../lib/api'
import { useServices } from '../../lib/services'

/** The compilation picker: every selected Highlight of the Library (?status=selected), newest Video Date first. */
export default defineEventHandler((event): LibraryHighlight[] => {
  if (getQuery(event).status !== 'selected') throw badRequest('目前只能列出選用的精華片段（status=selected）')
  return useServices().repos.highlights.listSelectedWithVideo()
})
