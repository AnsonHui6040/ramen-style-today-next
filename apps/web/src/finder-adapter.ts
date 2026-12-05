import { styleModel, type StyleId } from '@ramen-style/classification-core'

// Migrated from ramen-style-today@eebf00b src/features/map/RamenFinderMap.tsx
// (CURRENT_STYLE_TO_FINDER_CODES). The Finder data uses 16 broth/richness/noodle profile codes
// from public/ramen-map/data/type-profiles.json; each classification style maps to the broader
// profiles a shop may serve. This adapter never influences classification scoring.

export const finderProfileCodes = [
  'CKLF', 'CKLT', 'CKHF', 'CKHT',
  'CWLF', 'CWLT', 'CWHF', 'CWHT',
  'RKLF', 'RKLT', 'RKHF', 'RKHT',
  'RWLF', 'RWLT', 'RWHF', 'RWHT',
] as const

export type FinderProfileCode = (typeof finderProfileCodes)[number]

export const styleToFinderCodes: Readonly<Record<string, readonly FinderProfileCode[]>> = {
  'shoyu-chintan': ['CKLF', 'CKLT', 'CKHF', 'CKHT'],
  'shio-chintan': ['CKLF', 'CKLT', 'CKHF', 'CKHT'],
  miso: ['CWLT', 'CWHT', 'RWLT', 'RWHT'],
  tonkotsu: ['RWLF', 'RWLT', 'RWHF', 'RWHT'],
  'chicken-chintan': ['CKLF', 'CKLT', 'CKHF', 'CKHT'],
  'chicken-paitan': ['CWLF', 'CWLT', 'CWHF', 'CWHT', 'RWLF', 'RWLT'],
  'duck-chintan': ['CKLF', 'CKLT', 'CKHF', 'CKHT', 'RKHF'],
  'duck-paitan': ['CWLF', 'CWLT', 'CWHF', 'CWHT', 'RWHF', 'RWHT'],
  gyokai: ['RKLF', 'RKLT', 'RKHF', 'RKHT'],
  'shellfish-dashi': ['RKLF', 'RKLT', 'CKHF', 'CKHT'],
  iekei: ['RWLT', 'RWHF', 'RWHT'],
  jiro: ['RWLT', 'RWHT'],
  hakata: ['RWLF', 'RWHF', 'RWHT'],
  sapporo: ['CWLT', 'CWHT', 'RWLT', 'RWHT'],
  'konbusui-tsukemen': ['CKLT', 'CKHT', 'RKLT'],
  'gyokai-tsukemen': ['RKLT', 'RKHT', 'RWLT', 'RWHT'],
  aburasoba: ['RKLT', 'RKHT', 'RWLT'],
  'taiwan-mazesoba': ['RWLT', 'RWHT', 'RKHT'],
}

export interface FinderBridgeDiagnostic {
  readonly code:
    | 'FINDER_BRIDGE_STYLE_MISSING'
    | 'FINDER_BRIDGE_STYLE_UNKNOWN'
    | 'FINDER_BRIDGE_CODE_UNKNOWN'
    | 'FINDER_BRIDGE_CODES_EMPTY'
  readonly entityId: string
  readonly path: string
  readonly message: string
}

export function validateFinderBridge(
  bridge: Readonly<Record<string, readonly string[]>> = styleToFinderCodes,
  profileCodes: readonly string[] = finderProfileCodes,
): readonly FinderBridgeDiagnostic[] {
  const diagnostics: FinderBridgeDiagnostic[] = []
  const styleIds = new Set<string>(styleModel.styles.map(({ id }) => id))
  for (const styleId of styleIds) {
    if (!Object.prototype.hasOwnProperty.call(bridge, styleId)) {
      diagnostics.push({
        code: 'FINDER_BRIDGE_STYLE_MISSING',
        entityId: styleId,
        path: `/${styleId}`,
        message: `style ${styleId} has no Finder profile mapping`,
      })
    }
  }
  for (const [styleId, codes] of Object.entries(bridge)) {
    if (!styleIds.has(styleId)) {
      diagnostics.push({
        code: 'FINDER_BRIDGE_STYLE_UNKNOWN',
        entityId: styleId,
        path: `/${styleId}`,
        message: `Finder mapping references unknown style ${styleId}`,
      })
    }
    if (codes.length === 0) {
      diagnostics.push({
        code: 'FINDER_BRIDGE_CODES_EMPTY',
        entityId: styleId,
        path: `/${styleId}`,
        message: `style ${styleId} maps to no Finder profile`,
      })
    }
    codes.forEach((code, index) => {
      if (!profileCodes.includes(code)) {
        diagnostics.push({
          code: 'FINDER_BRIDGE_CODE_UNKNOWN',
          entityId: styleId,
          path: `/${styleId}/${index}`,
          message: `style ${styleId} maps to unknown Finder profile ${code}`,
        })
      }
    })
  }
  return diagnostics
}

const bridgeDiagnostics = validateFinderBridge()
if (bridgeDiagnostics.length > 0) {
  throw new Error(`Finder style bridge is invalid: ${bridgeDiagnostics
    .map(({ code, entityId }) => `${code} ${entityId}`).join(', ')}`)
}

export function finderCodesForStyle(styleId: string): readonly FinderProfileCode[] {
  return Object.prototype.hasOwnProperty.call(styleToFinderCodes, styleId)
    ? styleToFinderCodes[styleId] ?? []
    : []
}

// Styles offered in the Finder style select, in the model's display order.
export const finderStyleOptions: readonly { readonly styleId: StyleId; readonly labelMessageId: string }[] = [
  ...styleModel.styles,
]
  .sort((left, right) => left.displayPriority - right.displayPriority)
  .map((style) => ({ styleId: style.id, labelMessageId: style.messageIds.label }))
