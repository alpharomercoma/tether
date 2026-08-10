import { useState } from 'react'
import { Composer } from './Composer'
import { MessageList } from './MessageList'
import { PresenceHeader } from './PresenceHeader'
import { SendFileSheet } from './SendFileSheet'
import { SettingsSheet } from './SettingsSheet'
import type { TetherApi } from '../app/useTether'

export interface ChatScreenProps {
  tether: TetherApi
  selfId: string
}

export function ChatScreen({ tether, selfId }: ChatScreenProps) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [attached, setAttached] = useState<File | null>(null)
  const peerName = tether.peer?.name ?? 'the other device'

  return (
    <div className="flex h-full flex-col">
      <PresenceHeader
        selfName={tether.deviceName}
        peerName={peerName}
        state={tether.linkState}
        rtt={tether.rtt}
        lastSeenAt={tether.lastSeenAt}
        busy={tether.busy}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <MessageList
        messages={tether.messages}
        selfId={selfId}
        transfers={tether.transfers}
        ephemeralBlobs={tether.ephemeralBlobs}
        onForget={tether.forget}
      />

      {tether.linkState !== 'connected' && (
        <p className="border-t border-hull-850 px-4 py-2 text-center text-[11px] text-hull-500">
          {peerName} is not reachable. Messages will send once both devices have Tether
          open.
        </p>
      )}

      <Composer
        onSend={tether.sendText}
        onAttach={setAttached}
        onSendClip={tether.sendClip}
        canAttach={tether.linkState === 'connected'}
      />

      {attached && (
        <SendFileSheet
          file={attached}
          onCancel={() => setAttached(null)}
          onSend={async (mode, options) => {
            await tether.send(attached, mode, options)
            setAttached(null)
          }}
        />
      )}

      {settingsOpen && (
        <SettingsSheet
          peerName={peerName}
          deviceName={tether.deviceName}
          onRename={tether.renameDevice}
          onClose={() => setSettingsOpen(false)}
          onClearHistory={tether.clearHistory}
          onUnpair={tether.unpair}
        />
      )}
    </div>
  )
}
