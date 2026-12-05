import { describe, expect, it } from 'vitest'

import { questionModel, styleModel } from '@ramen-style/classification-core'

import { renderCatalog } from '../scripts/generate-catalog.js'
import { allowedOptionIds, indexCatalog } from './catalog.js'
import { quizCatalog } from './generated/catalog.js'
import { readFileSync } from 'node:fs'

describe('quizCatalog', () => {
  it('matches the classification model it was generated from', () => {
    const generated = readFileSync(new URL('./generated/catalog.ts', import.meta.url), 'utf8')
    expect(generated).toBe(renderCatalog())
    expect(quizCatalog.questions.map(({ id }) => id)).toEqual(questionModel.questions.map(({ id }) => id))
    expect(quizCatalog.styles).toHaveLength(styleModel.styles.length)
  })

  it('exposes the 8 questions, 18 styles, 54 core types and 270 subtypes', () => {
    const index = indexCatalog(quizCatalog)
    expect(quizCatalog.questions).toHaveLength(8)
    expect(index.styles.size).toBe(18)
    expect(index.coreTypes.size).toBe(54)
    expect(index.subtypes.size).toBe(270)
    expect(quizCatalog.intensities).toEqual(['clean', 'standard', 'heavy'])
  })

  it('derives archetype options from the selected form', () => {
    const archetype = indexCatalog(quizCatalog).questions.get('archetype')!
    expect(allowedOptionIds(archetype, new Map([['form', ['soup']]]))).toEqual(['chintan', 'paitan'])
    expect(allowedOptionIds(archetype, new Map([['form', ['dry']]]))).toContain('aburasoba')
  })
})
