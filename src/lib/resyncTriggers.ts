/**
 * Calls `onResync` whenever the page may have missed realtime events:
 * returning to a hidden/frozen tab (e.g. Edge sleeping tabs), regaining
 * network, or being restored from the back/forward cache. Realtime does not
 * replay events missed while disconnected, so callers should refetch state.
 *
 * Returns an unsubscribe function.
 */
export function subscribeToResyncTriggers(onResync: () => void): () => void {
  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') onResync()
  }
  const handlePageShow = (event: PageTransitionEvent) => {
    if (event.persisted) onResync()
  }

  document.addEventListener('visibilitychange', handleVisibilityChange)
  window.addEventListener('online', onResync)
  window.addEventListener('pageshow', handlePageShow)

  return () => {
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    window.removeEventListener('online', onResync)
    window.removeEventListener('pageshow', handlePageShow)
  }
}
