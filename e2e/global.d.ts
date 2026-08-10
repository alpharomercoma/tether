import type { Harness } from '../src/harness/main'

declare global {
  interface Window {
    tether: Harness
  }
}

export {}
