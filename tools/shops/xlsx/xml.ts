// A small, non-validating XML parser for the SpreadsheetML parts of a
// workbook. It never resolves external entities and rejects DOCTYPE
// declarations, so untrusted workbooks cannot trigger entity expansion.

export interface XmlElement {
  /** Local name without namespace prefix. */
  readonly name: string
  readonly attributes: Readonly<Record<string, string>>
  readonly children: readonly XmlNode[]
}

export type XmlNode = XmlElement | string

const namedEntities: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

export function decodeXmlText(value: string) {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16))
    if (entity.startsWith('#')) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10))
    const named = namedEntities[entity]
    if (named === undefined) throw new Error(`unsupported XML entity ${match}`)
    return named
  })
}

export function escapeXmlText(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function localName(qualified: string) {
  const colon = qualified.indexOf(':')
  return colon === -1 ? qualified : qualified.slice(colon + 1)
}

const attributePattern = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g

interface MutableElement {
  name: string
  attributes: Record<string, string>
  children: XmlNode[]
}

export function parseXml(source: string): XmlElement {
  const root: MutableElement = { name: '#document', attributes: {}, children: [] }
  const stack: MutableElement[] = [root]
  let index = 0
  const text = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source

  while (index < text.length) {
    const open = text.indexOf('<', index)
    const current = stack[stack.length - 1]!
    if (open === -1) {
      const tail = text.slice(index)
      if (tail.trim()) current.children.push(decodeXmlText(tail))
      break
    }
    if (open > index) {
      const chunk = text.slice(index, open)
      if (stack.length > 1) current.children.push(decodeXmlText(chunk))
    }
    if (text.startsWith('<?', open)) {
      const end = text.indexOf('?>', open)
      if (end === -1) throw new Error('unterminated XML declaration')
      index = end + 2
    } else if (text.startsWith('<!--', open)) {
      const end = text.indexOf('-->', open)
      if (end === -1) throw new Error('unterminated XML comment')
      index = end + 3
    } else if (text.startsWith('<![CDATA[', open)) {
      const end = text.indexOf(']]>', open)
      if (end === -1) throw new Error('unterminated CDATA section')
      current.children.push(text.slice(open + 9, end))
      index = end + 3
    } else if (text.startsWith('<!', open)) {
      throw new Error('XML document type declarations are not allowed')
    } else if (text.startsWith('</', open)) {
      const end = text.indexOf('>', open)
      if (end === -1) throw new Error('unterminated closing tag')
      const name = localName(text.slice(open + 2, end).trim())
      const element = stack.pop()
      if (!element || element === root || element.name !== name) {
        throw new Error(`mismatched closing tag </${name}>`)
      }
      index = end + 1
    } else {
      const end = text.indexOf('>', open)
      if (end === -1) throw new Error('unterminated tag')
      let body = text.slice(open + 1, end)
      const selfClosing = body.endsWith('/')
      if (selfClosing) body = body.slice(0, -1)
      const nameMatch = /^[^\s/>]+/.exec(body)
      if (!nameMatch) throw new Error('XML tag without a name')
      const attributes: Record<string, string> = {}
      for (const match of body.slice(nameMatch[0].length).matchAll(attributePattern)) {
        attributes[match[1]!] = decodeXmlText(match[3] ?? match[4] ?? '')
      }
      const element: MutableElement = { name: localName(nameMatch[0]), attributes, children: [] }
      current.children.push(element)
      if (!selfClosing) stack.push(element)
      index = end + 1
    }
  }
  if (stack.length !== 1) throw new Error(`unclosed XML element <${stack[stack.length - 1]!.name}>`)
  const documentElement = root.children.find((child): child is XmlElement => typeof child !== 'string')
  if (!documentElement) throw new Error('XML document has no root element')
  return documentElement
}

export function childElements(element: XmlElement, name?: string): XmlElement[] {
  return element.children.filter((child): child is XmlElement => (
    typeof child !== 'string' && (name === undefined || child.name === name)
  ))
}

export function firstChild(element: XmlElement, name: string): XmlElement | undefined {
  return childElements(element, name)[0]
}

export function textContent(element: XmlElement): string {
  return element.children.map((child) => typeof child === 'string' ? child : textContent(child)).join('')
}

/** Attribute lookup that ignores the namespace prefix (e.g. r:id). */
export function attributeByLocalName(element: XmlElement, name: string): string | undefined {
  if (name in element.attributes) return element.attributes[name]
  for (const [key, value] of Object.entries(element.attributes)) {
    if (localName(key) === name) return value
  }
  return undefined
}
