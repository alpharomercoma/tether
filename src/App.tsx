import { useState } from 'react'
import { useOfflinePairing } from './app/useOfflinePairing'
import { useTether } from './app/useTether'
import { ChatScreen } from './ui/ChatScreen'
import { OfflinePairScreen } from './ui/OfflinePairScreen'
import { PairScreen } from './ui/PairScreen'
import { SafetyCheck } from './ui/SafetyCheck'

export default function App() {
  const tether = useTether()
  const [offline, setOffline] = useState(false)

  const offlinePairing = useOfflinePairing({
    keys: tether.keys,
    publicKey: tether.publicKey,
    deviceName: tether.deviceName,
    onPaired: (peer, link, safetyCode) => {
      setOffline(false)
      tether.adoptOfflineLink(peer, link, safetyCode)
    },
  })

  if (tether.phase === 'loading') {
    return <div className="h-full" aria-busy="true" />
  }

  if (tether.phase === 'verifying' && tether.safetyCode) {
    return (
      <SafetyCheck
        safetyCode={tether.safetyCode}
        peerName={tether.peerName}
        onConfirm={tether.confirmPairing}
        onCancel={tether.cancelPairing}
      />
    )
  }

  if (tether.phase === 'ready' && tether.peer) {
    return <ChatScreen tether={tether} selfId={tether.selfId} />
  }

  if (offline) {
    return <OfflinePairScreen pairing={offlinePairing} onCancel={() => setOffline(false)} />
  }

  return (
    <PairScreen
      invite={tether.invite}
      deviceName={tether.deviceName}
      onPair={tether.beginPairing}
      onPairOffline={() => setOffline(true)}
    />
  )
}
