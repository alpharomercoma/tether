# Tether

**Send files and messages straight between your own devices, over your own network.
No server, no database, no account required.**

Tether is a small web app you open on two devices — say a phone and a laptop — on the
same Wi-Fi or hotspot. They connect directly over WebRTC and everything you send travels
device to device. Nothing is uploaded anywhere. The only thing hosted is the page itself,
a static bundle on GitHub Pages.

Measured on a MacBook and a Poco X8 Pro Max over home Wi-Fi: pairing to connected in
**1.6 s**, round trip **16 ms, direct**, and a 5 MB file across in **2.3 s** with matching
SHA-256 on both ends.

## What it does

- **Chat**, with history kept on each device and reconciled when they meet again.
- **Files**, either way, with progress and a choice of how to send them.
- **Clipboard**, one tap each way. Pasting a screenshot into the composer sends the image.

## How it connects

Two browsers cannot find each other from a static page alone — WebRTC needs an
out-of-band exchange of connection details first. Tether does that two ways:

- **With internet:** the handshake goes through public [Nostr](https://nostr.com) relays
  via [Trystero](https://github.com/dmotz/trystero). The relays see only an encrypted
  blob; they never carry your data.
- **Without internet:** the two devices show each other QR codes and connect with no
  third party involved at all. This is what makes Tether work on a phone hotspot with
  cellular data switched off. Two scans, because each code carries both halves at once —
  who the device is and how to reach it.

Once connected the peer connection is direct. On one LAN that means host to host at local
speed, with no relay in the middle.

## Security

Every WebRTC data channel is DTLS-encrypted; that is mandatory and cannot be disabled.
But DTLS only proves you are talking to whoever the handshake introduced you to, so
Tether adds three things on top:

- **Pairing is out of band.** Devices exchange ECDH P-256 public keys by QR and derive a
  shared secret. That secret keys the relay room, so a hostile relay cannot substitute
  itself into the handshake it is carrying.
- **You verify the pairing.** Both devices show the same five emoji, derived from the
  shared secret. If they match, no one is in the middle. Same idea as Signal's safety
  numbers.
- **Peers prove the pairing before they are admitted.** A device that cannot answer the
  challenge never becomes a peer at all — it is refused during the handshake rather than
  filtered out afterwards.

Payloads are additionally sealed with AES-GCM under a key derived from that pairing. Your
device's private key is stored non-extractable, so it survives a reload but script can
never read it back out.

## Limitations

These are real and permanent, not bugs to be fixed later:

- **Your phone is reachable only while Tether is open and in the foreground.** iOS Safari
  suspends WebRTC within seconds of backgrounding; Android Chrome kills it within a
  minute or so of the screen going off. A browser tab cannot be a background daemon, so
  there is no offline delivery, no background sync, and no push. Presence means "the tab
  is open", and the app says so rather than implying otherwise. When the other device
  goes away, this one notices in about seven seconds.
- **Messages written offline are not delivered until both devices are up again.** They
  are kept locally and reconciled on the next connection. Files need a live link and the
  attach button is disabled without one.
- **Same network only.** Tether targets one Wi-Fi or one hotspot. Reaching across the
  internet would need a TURN relay for the networks that block direct peer-to-peer, and
  that is deliberately out of scope.
- **Google sign-in authenticates nothing.** With no backend to verify the token, it only
  supplies a name and picture. Security rests on the pairing and the emoji check. Tether
  works fully signed out, and the option is hidden entirely unless configured.
- **Public relays are best-effort.** They can be slow, rate-limited, or blocked. QR
  pairing is always available as the fallback, and the written code as a fallback to that.
- **macOS and iOS ask once for Local Network access.** Denying it breaks LAN discovery.
- **Received files live in origin-private storage.** The browser may evict them under
  pressure; Tether says so instead of offering a download that produces nothing.

## Develop

```sh
npm install
npm run dev -- --host
```

Dev runs over HTTPS with a self-signed certificate, because WebRTC and the QR scanner
both require a secure context and the phone reaches the dev server by LAN IP rather than
localhost. Accept the certificate warning once on each device.

One consequence worth knowing: Chrome refuses to register a service worker on a page with
an untrusted certificate, so the PWA layer stays inert against the dev server. It works
normally on GitHub Pages.

```sh
npm test          # unit tests
npm run test:e2e  # two real browsers, pairing and transferring over public relays
npm run typecheck
npm run build
npm run format
npm run icons     # regenerate PNGs after editing assets/*.svg
```

### Checking against a real phone

With the phone on the same network and USB or wireless debugging on:

```sh
npm run build
npx vite preview --host 0.0.0.0 --port 4400
adb forward tcp:9222 localabstract:chrome_devtools_remote
# open https://<your-lan-ip>:4400/ on the phone and accept the certificate, then:
BASE=https://<your-lan-ip>:4400/ node scripts/device-check.mjs
```

That pairs the phone with a browser on this machine, checks the safety codes agree, sends
a 5 MB file, hashes what actually landed in storage on the phone, and confirms presence
goes honest when the other side disappears.

## Deploy

Pushing to `main` builds and publishes to GitHub Pages. The workflow typechecks and runs
the unit tests first. Set `GITHUB_PAGES=true` when building by hand, so asset paths are
prefixed with the repository name.

## Optional: Google sign-in

Skip this and everything still works — the option simply does not appear.

To enable it, create a Firebase project, turn on Google as a sign-in provider, add your
Pages domain to the authorised domains, and copy `.env.example` to `.env` with the values
from the project settings. These are not secrets; every Firebase web app ships them in
its bundle.

The Firebase SDK is loaded on demand, so a build without it configured never pays for the
download.

## License

Apache-2.0
