import type { FinderShop } from './finder-data.js'

// Ported from ramen-style-today@eebf00b src/features/map/mapPopupContent.ts. Shop text is
// written with textContent so published data can never inject markup into the map popup.
function text(value: unknown) {
  return typeof value === 'string' ? value : ''
}

function appendLine(container: HTMLElement, value: string) {
  const line = document.createElement('div')
  line.textContent = value
  container.append(line)
}

export function createShopPopupContent(shop: FinderShop) {
  const content = document.createElement('div')
  const title = document.createElement('strong')
  title.textContent = text(shop.name)
  content.append(title)
  appendLine(content, [text(shop.style4char), text(shop.styleFamily)].filter(Boolean).join(' · '))
  appendLine(content, [text(shop.district), text(shop.areaTag)].filter(Boolean).join(' · '))
  return content
}
