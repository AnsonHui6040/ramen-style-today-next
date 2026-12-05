import type { RefObject } from 'react'

import type { Translator } from '../i18n/messages.js'
import {
  currentSelection,
  isOptionDisabled,
  questionById,
  questionStep,
  type OptionId,
} from '../questionnaire.js'
import { canContinue, isLastQuestion, type QuizSession } from '../quiz-session.js'

export interface QuestionStepProps {
  readonly session: QuizSession
  readonly t: Translator
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  readonly onSelect: (optionId: OptionId) => void
  readonly onBack: () => void
  readonly onContinue: () => void
}

export function QuestionStep({
  session,
  t,
  headingRef,
  onSelect,
  onBack,
  onContinue,
}: QuestionStepProps) {
  const questionId = session.questionId
  const question = questionById(questionId)
  const form = session.flow.canonicalAnswers.form?.[0]
  const allowed = new Set(session.flow.allowedOptionIdsByQuestion[questionId] ?? [])
  const options = question.options.filter(({ id }) => allowed.has(id as OptionId))
  const selection = currentSelection(questionId, session.flow)
  const { stepNumber, totalSteps } = questionStep(questionId)
  const title = t(`question-${questionId}-title`, { form })
  const metaId = `selection-meta-${questionId}`
  const multiple = question.selection.type === 'multiple'

  return (
    <section className="rl-quiz-shell" aria-labelledby="question-title">
      <header className="rl-topbar">
        <p className="rl-step-label">{t('question-ui-step', {
          params: { current: stepNumber, total: totalSteps },
        })}</p>
      </header>
      <div className="rl-progress-track" aria-hidden="true">
        <span style={{ width: `${(stepNumber / totalSteps) * 100}%` }} />
      </div>
      <div className="rl-question-card">
        <div className="rl-question-heading">
          <span className="rl-question-number" aria-hidden="true">
            {String(stepNumber).padStart(2, '0')}
          </span>
          <div>
            <h2 id="question-title" ref={headingRef} tabIndex={-1}>{title}</h2>
            <p>{t(`question-${questionId}-description`, { form })}</p>
          </div>
        </div>
        <div
          className="rl-option-grid"
          role="group"
          aria-label={title}
          aria-describedby={metaId}
        >
          {options.map((option) => {
            const optionId = option.id as OptionId
            const selected = selection.includes(optionId)
            return (
              <button
                key={optionId}
                type="button"
                className={`rl-option${selected ? ' rl-option--selected' : ''}`}
                aria-pressed={selected}
                aria-describedby={metaId}
                disabled={isOptionDisabled(questionId, selection, optionId)}
                onClick={() => onSelect(optionId)}
              >
                <span className="rl-option__indicator" aria-hidden="true">{selected ? '✓' : ''}</span>
                <span className="rl-option__copy">
                  <span className="rl-option__label">
                    {t(`option-${questionId}-${optionId}-label`, { form })}
                  </span>
                  <span>{t(`option-${questionId}-${optionId}-description`, { form })}</span>
                </span>
              </button>
            )
          })}
        </div>
        <p id={metaId} className="rl-selection-hint" role="status" aria-live="polite">
          {multiple
            ? t('question-ui-multiple-meta', {
                params: { max: question.selection.max, current: selection.length },
              })
            : t('question-ui-single-meta')}
        </p>
        <footer className="rl-question-actions">
          <button className="rl-button rl-button--secondary" type="button" onClick={onBack}>
            {t('question-ui-back')}
          </button>
          <button
            className="rl-button rl-button--primary"
            type="button"
            disabled={!canContinue(session)}
            onClick={onContinue}
          >
            {isLastQuestion(session) ? t('question-ui-results') : t('question-ui-next')}
          </button>
        </footer>
      </div>
    </section>
  )
}
