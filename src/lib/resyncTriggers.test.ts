import { describe, it, expect, vi, afterEach } from 'vitest'
import { subscribeToResyncTriggers } from './resyncTriggers'

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('subscribeToResyncTriggers', () => {
  afterEach(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  })

  it('fires when the tab becomes visible', () => {
    const onResync = vi.fn()
    const unsubscribe = subscribeToResyncTriggers(onResync)

    setVisibility('visible')

    expect(onResync).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('does not fire when the tab becomes hidden', () => {
    const onResync = vi.fn()
    const unsubscribe = subscribeToResyncTriggers(onResync)

    setVisibility('hidden')

    expect(onResync).not.toHaveBeenCalled()
    unsubscribe()
  })

  it('fires when the browser comes back online', () => {
    const onResync = vi.fn()
    const unsubscribe = subscribeToResyncTriggers(onResync)

    window.dispatchEvent(new Event('online'))

    expect(onResync).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('fires when the page is restored from the back/forward cache', () => {
    const onResync = vi.fn()
    const unsubscribe = subscribeToResyncTriggers(onResync)

    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }))

    expect(onResync).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('stops firing after unsubscribe', () => {
    const onResync = vi.fn()
    const unsubscribe = subscribeToResyncTriggers(onResync)
    unsubscribe()

    setVisibility('visible')
    window.dispatchEvent(new Event('online'))

    expect(onResync).not.toHaveBeenCalled()
  })
})
