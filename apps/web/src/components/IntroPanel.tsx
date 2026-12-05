import type { RefObject } from 'react'

import type { Translator } from '../i18n/messages.js'

export interface IntroPanelProps {
  readonly t: Translator
  readonly answeredCount: number
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  readonly onStart: () => void
  readonly onClear: () => void
}

const implementedItems = [
  'app-implemented-1',
  'app-implemented-2',
  'app-implemented-3',
  'app-implemented-4',
] as const

export function IntroPanel({ t, answeredCount, headingRef, onStart, onClear }: IntroPanelProps) {
  return (
    <section className="rl-home-shell" aria-labelledby="intro-title">
      <div className="rl-noren">
        <div className="rl-noren__copy">
          <h2 id="intro-title" ref={headingRef} tabIndex={-1}>{t('app-intro-title')}</h2>
          <p>{t('app-intro-body')}</p>
        </div>
        <div className="rl-intro-stats">
          <div>
            <strong>{t('app-stat-steps-value')}</strong>
            <span>{t('app-stat-steps')}</span>
          </div>
          <div>
            <strong data-testid="answered-count">{answeredCount}</strong>
            <span>{t('app-stat-saved')}</span>
          </div>
          <div>
            <strong>{t('app-stat-weight-value')}</strong>
            <span>{t('app-stat-weight')}</span>
          </div>
        </div>
      </div>
      <aside className="rl-home-action">
        <div className="rl-bowl-orbit" aria-hidden="true" />
        <div className="rl-home-action__copy">
          <h3>{t('app-implemented-title')}</h3>
          <ul className="rl-implemented-list">
            {implementedItems.map((id) => <li key={id}>{t(id)}</li>)}
          </ul>
        </div>
        <div className="rl-home-action__buttons">
          <button type="button" className="rl-button rl-button--primary" onClick={onStart}>
            {answeredCount > 0 ? t('app-continue') : t('app-start')}
          </button>
          {answeredCount > 0 ? (
            <button type="button" className="rl-button rl-button--secondary" onClick={onClear}>
              {t('app-clear')}
            </button>
          ) : null}
        </div>
      </aside>
    </section>
  )
}
