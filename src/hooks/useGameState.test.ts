import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { buildSession } from '../test/factories/sessionFactory'
import { buildPlayer } from '../test/factories/playerFactory'
import { buildVote } from '../test/factories/voteFactory'
import type { Vote } from '../types/vote'

const sessionService = {
  loadSession: vi.fn(),
  joinSession: vi.fn(),
  resetSession: vi.fn(),
}
const voteService = {
  loadVotes: vi.fn(),
  submitVote: vi.fn(),
  revealVotes: vi.fn(),
  clearVotes: vi.fn(),
}
let capturedOnSubscribed: (() => Promise<void>) | undefined

vi.mock('../lib/supabase', () => ({ supabase: {} }))
vi.mock('../services/sessionService', () => ({ createSessionService: () => sessionService }))
vi.mock('../services/voteService', () => ({ createVoteService: () => voteService }))
vi.mock('./useSessionRealtime', () => ({
  useSessionRealtime: (params: { onSubscribed: () => Promise<void> }) => {
    capturedOnSubscribed = params.onSubscribed
    return { broadcastReveal: vi.fn(), broadcastClear: vi.fn(), broadcastReset: vi.fn() }
  },
}))

import { useGameState } from './useGameState'

const session = buildSession({ sessionCode: 'ABC123' })
const me = buildPlayer({ userId: 'me', sessionId: session.id })
const other = buildPlayer({ userId: 'other', sessionId: session.id })

function givenServerState(
  state: { isRevealed?: boolean; players?: readonly typeof me[]; votes?: readonly Vote[] },
): void {
  sessionService.loadSession.mockResolvedValue({
    session: { ...session, isRevealed: state.isRevealed ?? false },
    players: state.players ?? [me, other],
  })
  voteService.loadVotes.mockResolvedValue(
    new Map((state.votes ?? []).map((v) => [v.playerId, v])),
  )
}

async function renderLoadedGame(onSessionReset = vi.fn()) {
  const hook = renderHook(() =>
    useGameState({
      sessionCode: 'ABC123',
      userId: 'me',
      displayName: 'Me',
      authLoading: false,
      onSessionReset,
    }),
  )
  await waitFor(() => expect(hook.result.current.isLoading).toBe(false))
  return hook
}

describe('useGameState resync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    capturedOnSubscribed = undefined
  })

  it('refetches state when the realtime channel (re)subscribes', async () => {
    givenServerState({})
    const { result } = await renderLoadedGame()
    expect(result.current.votes.size).toBe(0)

    const otherVote = buildVote({ playerId: other.id, estimate: '5' })
    givenServerState({ isRevealed: true, votes: [otherVote] })
    await act(async () => { await capturedOnSubscribed?.() })

    await waitFor(() => expect(result.current.isRevealed).toBe(true))
    expect(result.current.votes.get(other.id)).toEqual(otherVote)
  })

  it('refetches state when the tab becomes visible again', async () => {
    givenServerState({})
    const { result } = await renderLoadedGame()

    givenServerState({ isRevealed: true })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })

    await waitFor(() => expect(result.current.isRevealed).toBe(true))
  })

  it('clears my selected card when votes were cleared while away', async () => {
    givenServerState({ votes: [buildVote({ playerId: me.id, estimate: '8' })] })
    const { result } = await renderLoadedGame()
    expect(result.current.myVote).toBe('8')

    givenServerState({})
    await act(async () => { await capturedOnSubscribed?.() })

    await waitFor(() => expect(result.current.myVote).toBeNull())
  })

  it('treats being removed from the session while away as a reset', async () => {
    givenServerState({})
    const onSessionReset = vi.fn()
    await renderLoadedGame(onSessionReset)

    givenServerState({ players: [] })
    await act(async () => { await capturedOnSubscribed?.() })

    await waitFor(() => expect(onSessionReset).toHaveBeenCalledTimes(1))
  })

  it('keeps the current state when a resync fetch fails', async () => {
    const myVote = buildVote({ playerId: me.id, estimate: '3' })
    givenServerState({ votes: [myVote] })
    const { result } = await renderLoadedGame()
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    sessionService.loadSession.mockRejectedValue(new Error('network down'))
    await act(async () => { await capturedOnSubscribed?.() })

    await waitFor(() => expect(console.warn).toHaveBeenCalled())
    expect(result.current.error).toBeNull()
    expect(result.current.myVote).toBe('3')
  })

  it('does not let a stale resync overwrite a vote made during the fetch', async () => {
    givenServerState({})
    const { result } = await renderLoadedGame()

    // First resync's votes query is held open; it returns pre-vote server state
    let releaseStaleFetch: () => void = () => {}
    voteService.loadVotes.mockImplementationOnce(
      () => new Promise((resolve) => {
        releaseStaleFetch = () => resolve(new Map())
      }),
    )
    const myVote = buildVote({ playerId: me.id, estimate: '13' })
    voteService.submitVote.mockResolvedValue(myVote)

    let resyncDone: Promise<void> | undefined
    act(() => { resyncDone = capturedOnSubscribed?.() })
    await waitFor(() => expect(voteService.loadVotes).toHaveBeenCalledTimes(2))
    await act(async () => { await result.current.selectEstimate('13') })

    // Server now has the vote; the stale snapshot must be discarded and refetched
    givenServerState({ votes: [myVote] })
    await act(async () => {
      releaseStaleFetch()
      await resyncDone
    })

    expect(result.current.myVote).toBe('13')
    expect(result.current.votes.get(me.id)).toEqual(myVote)
  })

  it('does not treat a join that lands during the fetch as a reset', async () => {
    // We have a name but haven't joined yet; hold our join open
    givenServerState({ players: [other] })
    let releaseJoin: () => void = () => {}
    sessionService.joinSession.mockImplementation(
      () => new Promise<void>((resolve) => { releaseJoin = resolve }),
    )
    const onSessionReset = vi.fn()
    await renderLoadedGame(onSessionReset)
    await waitFor(() => expect(sessionService.joinSession).toHaveBeenCalled())

    // Resync reads the server before our join commits
    let releaseStaleFetch: () => void = () => {}
    sessionService.loadSession.mockImplementationOnce(
      () => new Promise((resolve) => {
        releaseStaleFetch = () => resolve({ session, players: [other] })
      }),
    )
    let resyncDone: Promise<void> | undefined
    act(() => { resyncDone = capturedOnSubscribed?.() })

    // Join commits and we appear in the player list
    givenServerState({ players: [me, other] })
    await act(async () => { releaseJoin() })
    await waitFor(() => expect(sessionService.loadSession).toHaveBeenCalledTimes(3))

    await act(async () => {
      releaseStaleFetch()
      await resyncDone
    })

    expect(onSessionReset).not.toHaveBeenCalled()
  })
})
