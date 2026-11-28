import { defineEventHandler } from 'h3'
import type { Compilation } from '../../../shared/types/domain'
import { defaultCompilationName } from '../../../shared/utils/compilation'
import { compilationWithItems, createCompilationSchema, parseWith, readJsonBody } from '../../lib/api'
import { useServices } from '../../lib/services'

/** A new, empty Compilation (order 依時間); without a name it is 「合集 YYYY-MM-DD」. */
export default defineEventHandler(async (event): Promise<Compilation> => {
  const { repos } = useServices()
  const body = parseWith(createCompilationSchema, (await readJsonBody(event)) ?? {})
  const compilation = repos.compilations.insert({ name: body.name || defaultCompilationName() })
  return compilationWithItems(repos, compilation)
})
