import type { RefObject } from 'react'

export interface StatePanelProps {
  readonly title: string
  readonly message: string
  readonly actionLabel: string
  readonly headingRef: RefObject<HTMLHeadingElement | null>
  readonly onAction: () => void
}

export function StatePanel({ title, message, actionLabel, headingRef, onAction }: StatePanelProps) {
  return (
    <section className="rl-error-shell" aria-labelledby="state-title">
      <div className="rl-state-panel">
        <h2 id="state-title" ref={headingRef} tabIndex={-1}>{title}</h2>
        <p>{message}</p>
        <button className="rl-button rl-button--primary" type="button" onClick={onAction}>
          {actionLabel}
        </button>
      </div>
    </section>
  )
}
