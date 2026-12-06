export type Page = 'home' | 'quiz' | 'results' | 'finder' | 'not-found'
export type NavigablePage = Exclude<Page, 'not-found'>

const deploymentBasePath = import.meta.env.BASE_URL

function normalizedBasePath(basePath: string) {
  const normalized = `/${basePath.replace(/^\/+|\/+$/g, '')}`
  return normalized === '/' ? '/' : `${normalized}/`
}

export function pageFromPath(path: string, basePath = deploymentBasePath): Page {
  const base = normalizedBasePath(basePath)
  const baseWithoutTrailingSlash = base === '/' ? '/' : base.slice(0, -1)
  const relativePath = base === '/'
    ? path
    : path === baseWithoutTrailingSlash || path === base
      ? '/'
      : path.startsWith(base)
        ? `/${path.slice(base.length)}`
        : undefined
  if (relativePath === undefined) return 'not-found'
  const normalized = relativePath.replace(/\/+$/, '') || '/'
  if (normalized === '/') return 'home'
  if (normalized === '/questionnaire') return 'quiz'
  if (normalized === '/results') return 'results'
  if (normalized === '/finder') return 'finder'
  return 'not-found'
}

export function pathFor(page: NavigablePage, basePath = deploymentBasePath) {
  const base = normalizedBasePath(basePath)
  const route = ({ home: '', quiz: 'questionnaire', results: 'results', finder: 'finder' })[page]
  if (!route) return base
  return base === '/' ? `/${route}` : `${base}${route}/`
}
