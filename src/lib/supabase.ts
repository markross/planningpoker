import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Missing Supabase env vars. Copy .env.example to .env.local and fill in values.',
  )
}

// Run the realtime heartbeat in a Web Worker: browsers throttle main-thread
// timers in background tabs, which lets the server time out the socket.
// realtime-js throws if enabled where Worker is unavailable (e.g. jsdom).
const canUseWorker = typeof window !== 'undefined' && 'Worker' in window

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  realtime: { worker: canUseWorker },
})
