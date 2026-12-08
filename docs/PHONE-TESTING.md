# Testing on a phone

AudioWorklet and SharedArrayBuffer need a **secure context** (HTTPS) and **cross-origin isolation**. The dev server provides both.

## One-time setup (Android)

1. The dev certificate is made by **mkcert** and trusted on this computer. For your phone to trust it, install mkcert's root CA on the phone:
   - Find it with `mkcert -CAROOT`. The file is `rootCA.pem`.
   - Copy it to the phone (USB, cloud drive or email), then go to **Settings → Security → More security settings → Encryption & credentials → Install a certificate → CA certificate** (wording varies by phone) and pick the file.
2. If your LAN IP changes, regenerate the certificate:
   `mkcert -cert-file .certs/dev.pem -key-file .certs/dev-key.pem localhost 127.0.0.1 <your-LAN-IP>`

## Every time

```sh
npm run dev:lan
```

Then open `https://<your-LAN-IP>:5223/` on the phone, in Chrome. Lab pages:

| Page | Checkpoint |
|---|---|
| `/` | The app (H3, H4, H9, H10, H11) |
| `/experiments/A-chip/` | H1: the kit |
| `/experiments/D-latency/` | H2: finger drum |
| `/experiments/E-look/` | H5: the look |

**To check isolation is on:** the X-Ray view (Phase 3) reports the transport. Until then, open Chrome's remote devtools (`chrome://inspect` on the computer) and check that `crossOriginIsolated` is `true`.

## No certificate on the phone?

A tunnel gives a real certificate with no setup on the phone, e.g. `cloudflared tunnel --url https://localhost:5223 --no-tls-verify` (install cloudflared first). The site's COOP/COEP headers pass through.
