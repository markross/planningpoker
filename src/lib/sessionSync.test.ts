import { describe, it, expect } from 'vitest'
import { findMyEstimate, wasRemovedFromSession } from './sessionSync'
import { buildPlayer } from '../test/factories/playerFactory'
import { buildVote } from '../test/factories/voteFactory'
import type { Vote } from '../types/vote'

describe('findMyEstimate', () => {
  it('returns the estimate of the player matching the user', () => {
    const me = buildPlayer({ userId: 'me' })
    const other = buildPlayer({ userId: 'other' })
    const votes = new Map<string, Vote>([
      [me.id, buildVote({ playerId: me.id, estimate: '8' })],
      [other.id, buildVote({ playerId: other.id, estimate: '3' })],
    ])

    expect(findMyEstimate([me, other], votes, 'me')).toBe('8')
  })

  it('returns null when the user has not voted', () => {
    const me = buildPlayer({ userId: 'me' })
    expect(findMyEstimate([me], new Map(), 'me')).toBeNull()
  })

  it('returns null when the user is not a player', () => {
    const other = buildPlayer({ userId: 'other' })
    const votes = new Map<string, Vote>([[other.id, buildVote({ playerId: other.id })]])
    expect(findMyEstimate([other], votes, 'me')).toBeNull()
  })
})

describe('wasRemovedFromSession', () => {
  it('is true when the user was a player before but not after', () => {
    const me = buildPlayer({ userId: 'me' })
    expect(wasRemovedFromSession([me], [], 'me')).toBe(true)
  })

  it('is false when the user is still a player', () => {
    const me = buildPlayer({ userId: 'me' })
    expect(wasRemovedFromSession([me], [me], 'me')).toBe(false)
  })

  it('is false when the user had not joined yet', () => {
    const other = buildPlayer({ userId: 'other' })
    expect(wasRemovedFromSession([other], [other], 'me')).toBe(false)
  })
})
