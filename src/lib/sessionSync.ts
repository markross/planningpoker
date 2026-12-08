import type { Player } from '../types/player'
import type { Vote } from '../types/vote'
import type { Estimate } from '../constants/estimates'

export function findMyEstimate(
  players: readonly Player[],
  votes: ReadonlyMap<string, Vote>,
  userId: string,
): Estimate | null {
  const myPlayer = players.find((p) => p.userId === userId)
  if (!myPlayer) return null
  return votes.get(myPlayer.id)?.estimate ?? null
}

/**
 * A session reset deletes every player. If we were a player before a resync
 * and are not afterwards, we missed a reset while disconnected.
 */
export function wasRemovedFromSession(
  previousPlayers: readonly Player[],
  currentPlayers: readonly Player[],
  userId: string,
): boolean {
  const wasPlayer = previousPlayers.some((p) => p.userId === userId)
  const isPlayer = currentPlayers.some((p) => p.userId === userId)
  return wasPlayer && !isPlayer
}
