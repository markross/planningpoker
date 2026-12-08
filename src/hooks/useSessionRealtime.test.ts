import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'

type SubscribeCallback = (status: string) => void | Promise<void>

const fakeChannel = {
  on: vi.fn(),
  subscribe: vi.fn(),
  track: vi.fn(),
  send: vi.fn(),
}

vi.mock('../lib/supabase', () => ({
  supabase: {
    channel: vi.fn(() => fakeChannel),
    removeChannel: vi.fn(),
  },
}))

import { useSessionRealtime } from './useSessionRealtime'

function renderRealtime(onSubscribed: () => void) {
  return renderHook(() =>
    useSessionRealtime({
      sessionId: 'session-1',
      sessionCode: 'ABC123',
      userId: 'user-1',
      displayName: 'Alice',
      onVoteChange: vi.fn(),
      onPlayerJoin: vi.fn(),
      onReveal: vi.fn(),
      onClear: vi.fn(),
      onReset: vi.fn(),
      onSubscribed,
    }),
  )
}

function capturedSubscribeCallback(): SubscribeCallback {
  return fakeChannel.subscribe.mock.calls[0][0] as SubscribeCallback
}

describe('useSessionRealtime subscription handling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fakeChannel.on.mockReturnValue(fakeChannel)
    fakeChannel.track.mockResolvedValue('ok')
  })

  it('calls onSubscribed on the first subscription', async () => {
    const onSubscribed = vi.fn()
    renderRealtime(onSubscribed)

    await capturedSubscribeCallback()('SUBSCRIBED')

    expect(onSubscribed).toHaveBeenCalledTimes(1)
  })

  it('calls onSubscribed again when the channel rejoins after a drop', async () => {
    const onSubscribed = vi.fn()
    renderRealtime(onSubscribed)
    const callback = capturedSubscribeCallback()
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    await callback('SUBSCRIBED')
    await callback('CHANNEL_ERROR')
    await callback('SUBSCRIBED')

    expect(onSubscribed).toHaveBeenCalledTimes(2)
  })

  it('re-tracks presence on every successful subscription', async () => {
    renderRealtime(vi.fn())
    const callback = capturedSubscribeCallback()

    await callback('SUBSCRIBED')
    await callback('SUBSCRIBED')

    expect(fakeChannel.track).toHaveBeenCalledTimes(2)
  })
})
