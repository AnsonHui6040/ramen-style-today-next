import type { MouseEvent } from 'react'

import { languageTag, locales, type Locale } from '../i18n/locales.js'
import { translate, type Translator } from '../i18n/messages.js'

export interface AppHeaderProps {
  readonly locale: Locale
  readonly t: Translator
  readonly homePath: string
  readonly onHome: () => void
  readonly onLocaleChange: (locale: Locale) => void
}

const pills = ['app-pill-1', 'app-pill-2', 'app-pill-3'] as const

export function AppHeader({ locale, t, homePath, onHome, onLocaleChange }: AppHeaderProps) {
  const goHome = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    onHome()
  }
  return (
    <header className="rl-app-header">
      <div className="rl-app-header__copy">
        <a className="rl-brand" href={homePath} onClick={goHome}>
          <span className="rl-brand__stamp" aria-hidden="true">麵</span>
          <span className="rl-eyebrow">{t('app-brand-name')}</span>
        </a>
        <h1>{t('app-headline')}</h1>
        <p className="rl-app-header__lede">{t('app-lede')}</p>
      </div>
      <div className="rl-locale-switcher" role="group" aria-label={t('app-language')}>
        {locales.map((candidate) => (
          <button
            key={candidate}
            type="button"
            className={candidate === locale ? 'rl-locale-switcher__active' : ''}
            aria-pressed={candidate === locale}
            lang={languageTag(candidate)}
            onClick={() => onLocaleChange(candidate)}
          >
            {translate(candidate, 'locale-label')}
          </button>
        ))}
      </div>
      <div className="rl-pills">
        {pills.map((id) => <span key={id} className="rl-pill">{t(id)}</span>)}
      </div>
    </header>
  )
}
