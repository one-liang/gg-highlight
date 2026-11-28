import { defineEventHandler } from 'h3'
import type { CompilationSummary } from '../../../shared/types/domain'
import { useServices } from '../../lib/services'

/** Every Compilation, newest first. */
export default defineEventHandler((): CompilationSummary[] => {
  return useServices().repos.compilations.list()
})
