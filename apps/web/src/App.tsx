import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { createWebTracker, quizCompletedPayload } from './analytics.js'
import { AppHeader } from './components/AppHeader.js'
import { IntroPanel } from './components/IntroPanel.js'
import { QuestionStep } from './components/QuestionStep.js'
import { ResultsPanel } from './components/ResultsPanel.js'
import { StatePanel } from './components/StatePanel.js'
import { languageTag, type Locale } from './i18n/locales.js'
import { createTranslator, type Translator } from './i18n/messages.js'
import { answeredQuestionCount, type OptionId } from './questionnaire.js'
import {
  adjustAnswers,
  continueSession,
  goBack,
  restart,
  selectOption,
  setLocale,
  showIntro,
  showResults,
  startQuestions,
  type Phase,
  type QuizSession,
} from './quiz-session.js'
import { presentResults, styleLabel, type ResultsView } from './results-presentation.js'
import { pageFromPath, pathFor, type NavigablePage, type Page } from './routes.js'
import { composeRuntimeResult } from './runtime.js'
import {
  browserStorage,
  restoreWebState,
  saveWebState,
  type StorageLike,
} from './web-persistence.js'

const FinderMap = lazy(() => import('./finder/FinderMap.js'))

type View = 'phase' | 'finder' | 'not-found'

const phasePages: Readonly<Record<Phase, NavigablePage>> = {
  intro: 'home',
  questions: 'quiz',
  results: 'results',
}

interface RouteState {
  readonly session: QuizSession
  readonly view: View
  readonly replacePath: string | null
}

// Maps a visited page onto the restored session. The root URL reopens the stored phase like
// the single-page legacy app; deep links open their page when the session allows it.
export function routeSession(session: QuizSession, page: Page): RouteState {
  switch (page) {
    case 'home':
      return {
        session,
        view: 'phase',
        replacePath: session.phase === 'intro' ? null : pathFor(phasePages[session.phase]),
      }
    case 'quiz':
      return { session: startQuestions(session), view: 'phase', replacePath: null }
    case 'results': {
      const next = showResults(session)
      return next.phase === 'results'
        ? { session: next, view: 'phase', replacePath: null }
        : { session: showIntro(session), view: 'phase', replacePath: pathFor('home') }
    }
    case 'finder':
      return { session, view: 'finder', replacePath: null }
    case 'not-found':
      return { session, view: 'not-found', replacePath: null }
  }
}

function resultsView(session: QuizSession, t: Translator): ResultsView | null {
  if (session.phase !== 'results') return null
  const runtime = composeRuntimeResult(session.draft)
  if (!runtime.ok) return { kind: 'no-results', alternatives: [] }
  return presentResults(
    runtime.eligibility,
    runtime.flow.completedAnswers,
    session.answerOrder,
    t,
  )
}

function finderLead(session: QuizSession) {
  const runtime = composeRuntimeResult(session.draft)
  return runtime.ok ? runtime.eligibility.selectedPrimaryResults[0]?.styleId ?? '' : ''
}

export interface AppProps {
  readonly storage?: StorageLike | null
}

export function App({ storage: providedStorage }: AppProps = {}) {
  const storage = useMemo(
    () => (providedStorage === undefined ? browserStorage() : providedStorage),
    [providedStorage],
  )
  const [initial] = useState(() => routeSession(
    restoreWebState(storage).session,
    pageFromPath(window.location.pathname),
  ))
  const [session, setSession] = useState(initial.session)
  const [view, setView] = useState<View>(initial.view)
  const [storageAvailable, setStorageAvailable] = useState(true)
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const moveFocus = useRef(false)
  const t = useMemo(() => createTranslator(session.locale), [session.locale])

  useEffect(() => {
    if (initial.replacePath) window.history.replaceState({}, '', initial.replacePath)
  }, [initial.replacePath])

  useEffect(() => {
    setStorageAvailable(saveWebState(storage, session))
  }, [session, storage])

  const tracker = useMemo(() => createWebTracker(session.locale), [session.locale])
  const quizRunId = useRef<string | null>(null)
  const trackedPhase = useRef(session.phase)

  useEffect(() => {
    const previous = trackedPhase.current
    trackedPhase.current = session.phase
    if (!tracker.enabled || previous === session.phase) return
    if (session.phase === 'questions') {
      quizRunId.current = null
      void tracker.startQuizRun(previous === 'results' ? 'retake' : 'home')
        .then((id) => { quizRunId.current = id })
    } else if (session.phase === 'results' && quizRunId.current) {
      const payload = quizCompletedPayload(session)
      if (payload) void tracker.quizCompleted(quizRunId.current, payload)
    }
  }, [session, tracker])

  useEffect(() => {
    document.documentElement.lang = languageTag(session.locale)
    document.title = t('app-document-title', { params: { headline: t('app-headline') } })
  }, [session.locale, t])

  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    headingRef.current?.focus()
  }, [session.phase, session.questionId, view])

  useEffect(() => {
    const onPopState = () => {
      const routed = routeSession(session, pageFromPath(window.location.pathname))
      if (routed.replacePath) window.history.replaceState({}, '', routed.replacePath)
      moveFocus.current = true
      setSession(routed.session)
      setView(routed.view)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [session])

  const transition = (update: (current: QuizSession) => QuizSession) => {
    const next = update(session)
    const path = pathFor(phasePages[next.phase])
    if (window.location.pathname !== path) window.history.pushState({}, '', path)
    moveFocus.current = true
    setSession(next)
    setView('phase')
  }

  const select = useCallback((optionId: OptionId) => {
    setSession((current) => selectOption(current, optionId))
  }, [])
  const changeLocale = useCallback((locale: Locale) => {
    setSession((current) => setLocale(current, locale))
  }, [])

  const results = useMemo(() => resultsView(session, t), [session, t])
  const answeredCount = answeredQuestionCount(session.flow)

  let content
  if (view === 'not-found') {
    content = (
      <StatePanel
        title={t('app-not-found-title')}
        message={t('app-not-found-body')}
        actionLabel={t('app-not-found-action')}
        headingRef={headingRef}
        onAction={() => transition(showIntro)}
      />
    )
  } else if (view === 'finder') {
    const leadStyleId = finderLead(session)
    content = (
      <div className="rl-finder-shell">
        <Suspense fallback={<p>{t('map-loading')}</p>}>
          <FinderMap
            key={leadStyleId}
            leadStyleId={leadStyleId}
            heading={t('map-title')}
            body={leadStyleId
              ? t('map-body', { params: { style: styleLabel(leadStyleId, t) } })
              : t('map-body-all-styles')}
            locale={session.locale}
            t={t}
          />
        </Suspense>
      </div>
    )
  } else if (session.phase === 'questions') {
    content = (
      <QuestionStep
        session={session}
        t={t}
        headingRef={headingRef}
        onSelect={select}
        onBack={() => transition(goBack)}
        onContinue={() => transition(continueSession)}
      />
    )
  } else if (session.phase === 'results' && results) {
    content = (
      <ResultsPanel
        view={results}
        locale={session.locale}
        t={t}
        headingRef={headingRef}
        onAdjust={() => transition(adjustAnswers)}
        onRestart={() => transition(restart)}
      />
    )
  } else {
    content = (
      <IntroPanel
        t={t}
        answeredCount={answeredCount}
        headingRef={headingRef}
        onStart={() => transition(startQuestions)}
        onClear={() => transition(restart)}
      />
    )
  }

  return (
    <div className="rl-shell">
      <a className="rl-skip-link" href="#main-content">{t('app-skip-to-content')}</a>
      <AppHeader
        locale={session.locale}
        t={t}
        homePath={pathFor('home')}
        onHome={() => transition(showIntro)}
        onLocaleChange={changeLocale}
      />
      <main id="main-content" className="rl-main" tabIndex={-1}>
        {storageAvailable ? null : (
          <p className="rl-storage-notice" role="status">{t('app-storage-unavailable')}</p>
        )}
        {content}
      </main>
    </div>
  )
}
