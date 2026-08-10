# Tether

**Send files and messages straight between your own devices, over your own network.
No server, no database, no account required.**

Tether is a small web app you open on two devices — say a phone and a laptop — on the
same Wi-Fi or hotspot. They connect directly over WebRTC and everything you send travels
device to device. Nothing is uploaded anywhere. The only thing hosted is the page itself,
a static bundle on GitHub Pages.

> Status: **early development.** Nothing works end to end yet.

## How it works

Two browsers cannot find each other from a static page alone — WebRTC needs an
out-of-band exchange of connection details first. Tether does that two ways:

- **With internet:** the handshake goes through public [Nostr](https://nostr.com) relays
  via [Trystero](https://github.com/dmotz/trystero). The relays see only an encrypted
  blob; they never carry your data.
- **Without internet:** the handshake is encoded into a QR code you scan between the two
  devices. No third party is involved at any point. This is what makes Tether work on a
  phone hotspot with cellular data switched off.

Once connected, the peer connection is direct. On one LAN that means host-to-host at
local network speed, with no relay in the middle.

## Security

Every WebRTC data channel is DTLS-encrypted; that is mandatory and cannot be disabled.
But DTLS only proves you are talking to whoever the handshake introduced you to, so
Tether adds two things on top:

- **Pairing is out of band.** Devices exchange ECDH public keys via QR and derive a shared
  secret. That secret keys the relay room, so a hostile relay cannot substitute itself.
- **You verify the pairing.** Both devices show the same five emoji, derived from the
  shared secret. If they match, no one is in the middle. This is the same idea as Signal's
  safety numbers.

Payloads are additionally sealed with AES-GCM using a key derived from that pairing.

## Limitations

These are real and permanent, not bugs to be fixed later:

- **Your phone is reachable only while Tether is open and in the foreground.** iOS Safari
  suspends WebRTC within seconds of backgrounding; Android Chrome kills it within a minute
  or so of the screen going off. A browser tab cannot be a background daemon, so there is
  no offline delivery, no background sync, and no push. Presence means "the tab is open."
- **Same network only.** Tether targets one Wi-Fi or one hotspot. Connecting across the
  internet would need a TURN relay for the networks that block direct peer-to-peer, and
  that is deliberately out of scope.
- **Google sign-in authenticates nothing.** With no backend to verify the token, it only
  supplies a name and avatar. Security rests on QR pairing and the emoji check, not on
  being signed in. Tether works fully signed out.
- **Public relays are best-effort.** They can be slow, rate-limited, or blocked. QR
  pairing is always available as the fallback.
- **macOS and iOS ask once for Local Network access.** Denying it breaks discovery on the
  LAN.

## Develop

```sh
npm install
npm run dev -- --host
```

Dev runs over HTTPS with a self-signed certificate, because WebRTC and the QR scanner both
require a secure context and the phone reaches the dev server by LAN IP rather than
localhost. Accept the certificate warning once on each device.

```sh
npm test         # unit tests
npm run typecheck
npm run build
npm run icons    # regenerate PNGs after editing assets/*.svg
```

## License

Apache-2.0
