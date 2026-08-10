import { useTether } from './app/useTether'
import { ChatScreen } from './ui/ChatScreen'
import { PairScreen } from './ui/PairScreen'
import { SafetyCheck } from './ui/SafetyCheck'

export default function App() {
  const tether = useTether()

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

  return (
    <PairScreen
      invite={tether.invite}
      deviceName={tether.deviceName}
      onPair={tether.beginPairing}
    />
  )
}
