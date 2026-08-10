import { webcrypto } from 'node:crypto'
import 'fake-indexeddb/auto'

// jsdom ships a `crypto` without `subtle`, and everything in crypto/ depends on
// SubtleCrypto. Node's implementation is the same WebCrypto API the browser exposes.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
    writable: true,
  })
}
