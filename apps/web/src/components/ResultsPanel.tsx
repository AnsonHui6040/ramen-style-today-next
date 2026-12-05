import { lazy, Suspense, type CSSProperties, type RefObject } from 'react'

import type { Locale } from '../i18n/locales.js'
import type { Translator } from '../i18n/messages.js'
import type {
  AlternativeView,
  ResultCardView,
  ResultsView,
} from '../results-presentation.js'

const FinderMap = lazy(() => import('../finder/FinderMap.js'))

export interface ResultsPanelProps {
  readonly view: ResultsView
  readonly locale: Locale
  readonly t: Translator
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  readonly onAdjust: () => void
  readonly onRestart: () => void
}

function accentStyle(accent: string) {
  return { '--rl-result-accent': accent } as CSSProperties
}

function ResultActions({ t, onAdjust, onRestart }: Pick<ResultsPanelProps, 't' | 'onAdjust' | 'onRestart'>) {
  return (
    <div className="rl-results-actions">
      <button type="button" className="rl-button rl-button--secondary" onClick={onAdjust}>
        {t('results-adjust')}
      </button>
      <button type="button" className="rl-button rl-button--primary" onClick={onRestart}>
        {t('results-restart')}
      </button>
    </div>
  )
}

function Alternatives({ alternatives, t }: { alternatives: readonly AlternativeView[]; t: Translator }) {
  if (!alternatives.length) return null
  return (
    <section className="rl-result-section rl-alternative-section" aria-labelledby="alternatives-title">
      <div className="rl-section-heading rl-section-heading--stacked">
        <p className="rl-eyebrow">{t('results-nearby-eyebrow')}</p>
        <h3 id="alternatives-title">{t('results-nearby-title')}</h3>
        <p>{t('results-nearby-body')}</p>
      </div>
      <div className="rl-alternative-list">
        {alternatives.map((alternative) => (
          <article
            key={alternative.styleId}
            className="rl-alternative-card"
            style={accentStyle(alternative.accent)}
          >
            <div>
              <h4>{alternative.label}</h4>
              <p>{alternative.descriptor}</p>
            </div>
            <span>{alternative.confidence}%</span>
          </article>
        ))}
      </div>
    </section>
  )
}

function ResultCard({ card, t }: { card: ResultCardView; t: Translator }) {
  const officialPage = t('results-official-page')
  return (
    <article className="rl-result-card" style={accentStyle(card.accent)}>
      <div className="rl-result-card__top">
        <span className="rl-rank-badge">#{card.rank}</span>
        <span className="rl-confidence-pill">{card.confidence}%</span>
      </div>
      <h3>{card.label}</h3>
      <p className="rl-result-card__descriptor">{card.descriptor}</p>
      <p className="rl-result-card__summary">{card.summary}</p>

      <div className="rl-support-list">
        {card.bonusReasons.length
          ? <p>{t('results-bonus')}: {card.bonusReasons.join(' / ')}</p>
          : null}
        {card.penaltyReasons.length
          ? <p>{t('results-penalty')}: {card.penaltyReasons.join(' / ')}</p>
          : null}
      </div>

      <div className="rl-catalog-block">
        <p className="rl-catalog-block__title">{t('results-catalog-title')}</p>
        {card.catalog.length ? (
          <ul className="rl-catalog-list">
            {card.catalog.map((store) => (
              <li key={store.storeId} className="rl-catalog-card">
                <div>
                  <div className="rl-catalog-card__headline">
                    <strong>{store.name}</strong>
                    {store.sourceUrl ? (
                      <a
                        href={store.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={t('app-opens-in-new-tab', { params: { label: officialPage } })}
                      >
                        {officialPage}
                      </a>
                    ) : null}
                  </div>
                  <p>{store.location}{' · '}{store.summary}</p>
                  <p>{store.matchReason}</p>
                </div>
                <ul className="rl-catalog-items">
                  {store.items.map((item) => (
                    <li key={item.id}>
                      <div className="rl-catalog-item__headline">
                        <span>{item.name}</span>
                        {item.price ? <span>{item.price}</span> : null}
                      </div>
                      <small>{item.summary}</small>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        ) : <p className="rl-catalog-empty">{t('results-catalog-empty')}</p>}
      </div>

      <details className="rl-breakdown" open={card.rank === 1}>
        <summary>{t('results-why')}</summary>
        <ul className="rl-breakdown-list">
          {card.breakdown.map((line) => (
            <li key={line.questionId} className={`rl-tier-${line.tier}`}>
              <span className="rl-breakdown-question">{line.question}</span>
              <span className="rl-breakdown-answer">{line.answer}</span>
              <span className="rl-breakdown-note">{line.note}</span>
              <span className="rl-breakdown-score">{line.score}</span>
            </li>
          ))}
        </ul>
      </details>
    </article>
  )
}

export function ResultsPanel({ view, locale, t, headingRef, onAdjust, onRestart }: ResultsPanelProps) {
  if (view.kind === 'no-results') {
    return (
      <section className="rl-results-shell" aria-labelledby="results-title">
        <div className="rl-warning rl-notice">
          <h2 id="results-title" ref={headingRef} tabIndex={-1}>{t('results-no-results-title')}</h2>
          <p>{t('results-no-results-body')}</p>
        </div>
        <Alternatives alternatives={view.alternatives} t={t} />
        <ResultActions t={t} onAdjust={onAdjust} onRestart={onRestart} />
      </section>
    )
  }

  const { lead } = view
  return (
    <section className="rl-results-shell" aria-labelledby="results-title">
      <header className="rl-results-hero">
        <div>
          <p className="rl-eyebrow">{t('results-top-match')}</p>
          <h2 id="results-title" ref={headingRef} tabIndex={-1}>
            {t('results-eat-today', { params: { style: lead.label } })}
          </h2>
          <p className="rl-results-summary">{lead.summary}</p>
        </div>
        <div className="rl-hero-metrics">
          <div className="rl-metric-card">
            <span className="rl-metric-label">{t('results-confidence')}</span>
            <strong>{lead.confidence}%</strong>
          </div>
          <div className="rl-metric-card">
            <span className="rl-metric-label">{t('results-descriptor')}</span>
            <strong>{lead.descriptor}</strong>
          </div>
        </div>
      </header>

      {view.lowConfidence ? (
        <div className="rl-warning rl-notice" data-testid="low-confidence-notice">
          <h3>{t('results-low-confidence-title')}</h3>
          <p>{t('results-low-confidence-body')}</p>
        </div>
      ) : null}

      {view.blockedLead ? (
        <div className="rl-blocked-lead rl-notice" data-testid="blocked-lead-notice">
          <h3>{t('results-blocked-title')}</h3>
          <p>{t('results-blocked-body', {
            params: { style: view.blockedLead.label, blocked: view.blockedLead.exclusions },
          })}</p>
        </div>
      ) : null}

      <ResultActions t={t} onAdjust={onAdjust} onRestart={onRestart} />

      <Suspense fallback={(
        <section className="rl-finder-section" aria-busy="true" aria-live="polite">
          <p>{t('map-loading')}</p>
        </section>
      )}>
        <FinderMap
          key={lead.styleId}
          leadStyleId={lead.styleId}
          heading={t('map-title')}
          body={t('map-body', { params: { style: lead.label } })}
          locale={locale}
          t={t}
        />
      </Suspense>

      <div className="rl-results-grid">
        {view.cards.map((card) => <ResultCard key={card.styleId} card={card} t={t} />)}
      </div>

      <Alternatives alternatives={view.alternatives} t={t} />
    </section>
  )
}
