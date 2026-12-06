import { describe, expect, it } from 'vitest'

import { eventToCsvRecord } from '@ramen-style/quiz-events'
import { completedEvent } from '@ramen-style/quiz-events/testing'

import { convertItems, filterSince, PAGE_BUFFER_BYTES, scanTable, type AwsRunner } from './export-dynamodb-events.js'

function marshall(value: unknown): Record<string, unknown> {
  if (value === null) return { NULL: true }
  if (typeof value === 'string') return { S: value }
  if (typeof value === 'number') return { N: String(value) }
  if (typeof value === 'boolean') return { BOOL: value }
  if (Array.isArray(value)) return { L: value.map(marshall) }
  return { M: Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, marshall(item)])) }
}

function item(value: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, marshall(entry)]))
}

describe('DynamoDB export', () => {
  it('follows NextToken page by page instead of buffering the whole table', async () => {
    const calls: (readonly string[])[] = []
    const pages = [
      { Items: [item({ eventId: 'a', schemaVersion: 1 })], NextToken: 'token-1' },
      { Items: [item({ eventId: 'b', schemaVersion: 1 })], NextToken: 'token-2' },
      { Items: [] },
    ]
    const run: AwsRunner = async (args) => {
      calls.push(args)
      return JSON.stringify(pages[calls.length - 1])
    }
    const result = await scanTable({ table: 'Events', region: 'ap-east-2', pageSize: 2 }, run)
    expect(result.pages).toBe(3)
    expect(result.items).toHaveLength(2)
    expect(calls[0]).toContain('--max-items')
    expect(calls[0]).not.toContain('--starting-token')
    expect(calls[1]!.slice(-2)).toEqual(['--starting-token', 'token-1'])
    expect(calls[2]!.slice(-2)).toEqual(['--starting-token', 'token-2'])
    expect(PAGE_BUFFER_BYTES).toBeGreaterThan(1024 * 1024)
  })

  it('keeps valid v2 events, skips archived v1 items and reports invalid ones', () => {
    const event = completedEvent()
    const items = [
      item({ ...event, payload: JSON.stringify(event.payload) }),
      item({ ...completedEvent(), payload: event.payload }),
      item({ eventId: 'legacy', eventType: 'answer_snapshot', quizRunId: 'r1' }),
      item({ ...event, eventId: 'not-a-uuid' }),
    ]
    const result = convertItems(items)
    expect(result.events.map(eventToCsvRecord)[0]).toEqual(eventToCsvRecord(event))
    expect(result.events).toHaveLength(2)
    expect(result.legacy).toBe(1)
    expect(result.invalid).toEqual([{ eventId: 'not-a-uuid', codes: ['EVENT_INVALID_FIELD'] }])
    expect(filterSince(result.events, '2027-01-01T00:00:00.000Z')).toEqual([])
  })
})
