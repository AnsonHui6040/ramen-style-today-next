import { styleModel } from '@ramen-style/classification-core'
import { describe, expect, test } from 'vitest'

import {
  finderCodesForStyle,
  finderStyleOptions,
  styleToFinderCodes,
  validateFinderBridge,
} from './finder-adapter.js'

describe('Finder style bridge', () => {
  test('maps every classification style to known Finder profiles', () => {
    expect(validateFinderBridge()).toEqual([])
    expect(Object.keys(styleToFinderCodes).sort())
      .toEqual(styleModel.styles.map(({ id }) => id).sort())
  })

  test('reports unknown styles, codes and empty mappings', () => {
    const codes = validateFinderBridge({ iekei: ['XXXX'], unknown: [] }, ['RWHT'])
      .map(({ code }) => code)
    expect(codes).toContain('FINDER_BRIDGE_STYLE_MISSING')
    expect(codes).toContain('FINDER_BRIDGE_STYLE_UNKNOWN')
    expect(codes).toContain('FINDER_BRIDGE_CODE_UNKNOWN')
    expect(codes).toContain('FINDER_BRIDGE_CODES_EMPTY')
  })

  test('keeps the legacy mapping and style select order', () => {
    expect(finderCodesForStyle('iekei')).toEqual(['RWLT', 'RWHF', 'RWHT'])
    expect(finderCodesForStyle('chicken-paitan'))
      .toEqual(['CWLF', 'CWLT', 'CWHF', 'CWHT', 'RWLF', 'RWLT'])
    expect(finderCodesForStyle('')).toEqual([])
    expect(finderCodesForStyle('toString')).toEqual([])
    expect(finderStyleOptions.map(({ styleId }) => styleId)).toEqual([
      'shoyu-chintan', 'shio-chintan', 'miso', 'tonkotsu', 'chicken-chintan',
      'chicken-paitan', 'duck-chintan', 'duck-paitan', 'gyokai', 'shellfish-dashi',
      'iekei', 'jiro', 'hakata', 'sapporo', 'konbusui-tsukemen', 'gyokai-tsukemen',
      'aburasoba', 'taiwan-mazesoba',
    ])
  })
})
