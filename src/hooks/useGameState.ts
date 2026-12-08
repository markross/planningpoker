import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { useSessionRealtime } from './useSessionRealtime'
import { createSessionService } from '../services/sessionService'
import { createVoteService } from '../services/voteService'
import { supabase } from '../lib/supabase'
import { subscribeToResyncTriggers } from '../lib/resyncTriggers'
import { findMyEstimate, wasRemovedFromSession } from '../lib/sessionSync'
import { derivePhase } from '../types/gamePhase'
import type { GamePhase } from '../types/gamePhase'
import type { Session } from '../types/session'
import type { Player } from '../types/player'
import type { Vote } from '../types/vote'
import type { Estimate } from '../constants/estimates'

// Bounded so a busy session (constant realtime traffic) can't loop forever;
// the next trigger will try again.
const MAX_RESYNC_ATTEMPTS = 3

interface UseGameStateParams {
  readonly sessionCode: string | undefined
  readonly userId: string | null
  readonly displayName: string
  readonly authLoading: boolean
  readonly onSessionReset?: () => void
}

interface UseGameStateResult {
  readonly session: Session | null
  readonly players: readonly Player[]
  readonly votes: ReadonlyMap<string, Vote>
  readonly myVote: Estimate | null
  readonly gamePhase: GamePhase
  readonly isRevealed: boolean
  readonly isLoading: boolean
  readonly error: string | null
  readonly selectEstimate: (estimate: Estimate) => Promise<void>
  readonly reveal: () => Promise<void>
  readonly clear: () => Promise<void>
  readonly resetSession: () => Promise<void>
}

export function useGameState({
  sessionCode,
  userId,
  displayName,
  authLoading,
  onSessionReset,
}: UseGameStateParams): UseGameStateResult {
  const [session, setSession] = useState<Session | null>(null)
  const [players, setPlayers] = useState<readonly Player[]>([])
  const [votes, setVotes] = useState<ReadonlyMap<string, Vote>>(new Map())
  const [selectedEstimate, setSelectedEstimate] = useState<Estimate | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const sessionService = useMemo(() => createSessionService(supabase), [])
  const voteService = useMemo(() => createVoteService(supabase), [])

  // Latest players for resync comparison, without re-creating the resync callback
  const playersRef = useRef(players)
  useEffect(() => { playersRef.current = players }, [players])
  // Only the most recent resync may apply its result (responses can arrive out of order)
  const resyncSeqRef = useRef(0)
  // Bumped on every local or realtime state change. A resync whose fetch
  // overlapped a change may hold stale data, so it refetches instead.
  const stateEpochRef = useRef(0)
  const markStateChanged = useCallback(() => { stateEpochRef.current += 1 }, [])

  const currentPlayer = players.find((p) => p.userId === userId)
  const gamePhase = derivePhase(votes.size, session?.isRevealed ?? false)

  // Realtime callbacks
  const handleVoteChange = useCallback((vote: Vote) => {
    markStateChanged()
    setVotes((prev) => new Map([...prev, [vote.playerId, vote]]))
  }, [markStateChanged])

  const handlePlayerJoin = useCallback((player: Player) => {
    markStateChanged()
    setPlayers((prev) => {
      if (prev.some((p) => p.id === player.id)) return prev
      return [...prev, player]
    })
  }, [markStateChanged])

  const handleRemoteReveal = useCallback(() => {
    markStateChanged()
    setSession((prev) => (prev ? { ...prev, isRevealed: true } : prev))
  }, [markStateChanged])

  const handleRemoteClear = useCallback(() => {
    markStateChanged()
    setSession((prev) => (prev ? { ...prev, isRevealed: false } : prev))
    setVotes(new Map())
    setSelectedEstimate(null)
  }, [markStateChanged])

  const handleRemoteReset = useCallback(() => {
    markStateChanged()
    setPlayers([])
    setVotes(new Map())
    setSelectedEstimate(null)
    setSession((prev) => (prev ? { ...prev, isRevealed: false } : prev))
    onSessionReset?.()
  }, [onSessionReset, markStateChanged])

  const fetchSnapshot = useCallback(
    async (code: string) => {
      const result = await sessionService.loadSession(code)
      if (!result) return null
      const voteMap = await voteService.loadVotes(result.session.id)
      return { session: result.session, players: result.players, votes: voteMap }
    },
    [sessionService, voteService],
  )

  // Realtime does not replay events missed while disconnected, so after a
  // reconnect or returning to the tab we replace local state with the server's.
  const resync = useCallback(async () => {
    if (!sessionCode || !userId) return
    const seq = ++resyncSeqRef.current
    try {
      for (let attempt = 0; attempt < MAX_RESYNC_ATTEMPTS; attempt++) {
        const epochAtStart = stateEpochRef.current
        const playersAtStart = playersRef.current
        const snapshot = await fetchSnapshot(sessionCode)
        if (seq !== resyncSeqRef.current) return
        if (stateEpochRef.current !== epochAtStart) continue
        if (!snapshot) return

        const removed = wasRemovedFromSession(playersAtStart, snapshot.players, userId)
        setSession(snapshot.session)
        setPlayers(snapshot.players)
        setVotes(snapshot.votes)
        setSelectedEstimate(findMyEstimate(snapshot.players, snapshot.votes, userId))
        setError(null)
        if (removed) onSessionReset?.()
        return
      }
    } catch (err) {
      // Transient (e.g. still offline); keep current state, next trigger retries
      console.warn('Session resync failed', err)
    }
  }, [sessionCode, userId, fetchSnapshot, onSessionReset])

  const { broadcastReveal, broadcastClear, broadcastReset } = useSessionRealtime({
    sessionId: session?.id ?? null,
    sessionCode,
    userId,
    displayName,
    onVoteChange: handleVoteChange,
    onPlayerJoin: handlePlayerJoin,
    onReveal: handleRemoteReveal,
    onClear: handleRemoteClear,
    onReset: handleRemoteReset,
    onSubscribed: resync,
  })

  useEffect(() => {
    if (isLoading) return
    return subscribeToResyncTriggers(() => { void resync() })
  }, [isLoading, resync])

  // Load session data
  useEffect(() => {
    if (!sessionCode || !userId || authLoading) return

    let cancelled = false
    // Invalidate any resync still in flight for a previous session/user
    resyncSeqRef.current += 1
    const load = async () => {
      try {
        const snapshot = await fetchSnapshot(sessionCode)
        if (cancelled) return
        if (!snapshot) {
          setError('Session not found')
          return
        }
        setSession(snapshot.session)
        setPlayers(snapshot.players)
        setVotes(snapshot.votes)
        setSelectedEstimate(findMyEstimate(snapshot.players, snapshot.votes, userId))
      } catch (err) {
        if (cancelled) return
        setError(err instanceof Error ? err.message : 'Failed to load session')
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    load()
    return () => { cancelled = true }
  }, [sessionCode, userId, authLoading, fetchSnapshot])

  // Auto-join session when name is set. Depends on the session id, not the
  // session object, so a resync replacing the object doesn't re-trigger a join.
  const sessionId = session?.id
  useEffect(() => {
    if (!sessionId || !sessionCode || !userId || !displayName || currentPlayer) return

    const join = async () => {
      await sessionService.joinSession(sessionId, userId, displayName)
      const result = await sessionService.loadSession(sessionCode)
      if (!result) return
      markStateChanged()
      setPlayers(result.players)
    }

    join()
  }, [sessionId, sessionCode, userId, displayName, currentPlayer, sessionService, markStateChanged])

  const selectEstimate = useCallback(
    async (estimate: Estimate) => {
      if (!session || !currentPlayer) return
      markStateChanged()
      setSelectedEstimate(estimate)

      try {
        const vote = await voteService.submitVote(session.id, currentPlayer.id, estimate)
        markStateChanged()
        setVotes((prev) => new Map([...prev, [currentPlayer.id, vote]]))
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to submit vote')
      }
    },
    [session, currentPlayer, voteService, markStateChanged],
  )

  const reveal = useCallback(async () => {
    if (!session) return
    try {
      await voteService.revealVotes(session.id)
      markStateChanged()
      setSession((prev) => (prev ? { ...prev, isRevealed: true } : prev))
      broadcastReveal()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reveal votes')
    }
  }, [session, broadcastReveal, voteService, markStateChanged])

  const clear = useCallback(async () => {
    if (!session) return
    try {
      await voteService.clearVotes(session.id)
      markStateChanged()
      setSession((prev) => (prev ? { ...prev, isRevealed: false } : prev))
      setVotes(new Map())
      setSelectedEstimate(null)
      broadcastClear()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear votes')
    }
  }, [session, broadcastClear, voteService, markStateChanged])

  const resetSession = useCallback(async () => {
    if (!session) return
    try {
      await sessionService.resetSession(session.id)
      broadcastReset()
      markStateChanged()
      setPlayers([])
      setVotes(new Map())
      setSelectedEstimate(null)
      setSession((prev) => (prev ? { ...prev, isRevealed: false } : prev))
      onSessionReset?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset session')
    }
  }, [session, broadcastReset, sessionService, onSessionReset, markStateChanged])

  return {
    session,
    players,
    votes,
    myVote: selectedEstimate,
    gamePhase,
    isRevealed: session?.isRevealed ?? false,
    isLoading,
    error,
    selectEstimate,
    reveal,
    clear,
    resetSession,
  }
}
