# Testing on a phone

AudioWorklet and SharedArrayBuffer need a **secure context** (HTTPS) and **cross-origin isolation**. The server provides both, on port 5223. `npm run dev` stays on this computer; only the two commands below open it to your network, so use them on a network you trust.

## Every time

```sh
npm run dev:lan  # the live dev build
npm run phone    # the production build: use this for latency and performance checks (H2, H5, H11)
```

Then open the `Network:` address it prints, in Chrome on the phone: `https://<your-LAN-IP>:5223/`. Leaving off `https://` is fine; the server redirects.

The terminal logs each device: `[lan] 192.168.219.12 connected`. Lab pages:

| Page | Checkpoint |
|---|---|
| `/` | The app (H3, H4, H9, H10, H11) |
| `/experiments/A-chip/` | H1: the kit |
| `/experiments/D-latency/` | H2: finger drum |
| `/experiments/E-look/` | H5: the look |

**To check isolation is on:** open the X-Ray view, which reports the transport. Or use Chrome's remote devtools (`chrome://inspect` on the computer) and check that `crossOriginIsolated` is `true`.

## One-time setup

**1. Open the port permanently.** Otherwise a reboot or firewall reload closes it:

```sh
sudo firewall-cmd --permanent --add-port=5223/tcp && sudo firewall-cmd --reload
```

**2. Trust the certificate on the phone.** Without this, Chrome shows a warning you have to click through, and the service worker (offline mode, PWA install) won't work.

1. On the phone, open `http://<your-LAN-IP>:5223/ca.pem`. It downloads the certificate. This is the public half only; the private key never leaves the computer.
2. Go to **Settings → Security → More security settings → Encryption & credentials → Install a certificate → CA certificate** (wording varies by phone) and pick the file.
3. Close and reopen Chrome.

**If your LAN IP changes,** the server regenerates its certificate at startup (mkcert must be on the PATH). The phone doesn't need anything new, as it trusts the CA.

## If the phone gets no response

Watch the server's terminal while the phone tries to load the page.

| The terminal shows | Meaning | Fix |
|---|---|---|
| `[lan] <ip> doesn't trust the certificate` | The phone reached the server | Do step 2 above |
| `[lan] <ip> connected`, but the page fails | The connection works; the problem is in the page | Check `chrome://inspect` |
| **Nothing at all** | The phone's packets aren't arriving | See below |

When nothing arrives, the server isn't involved yet. Check in this order:

1. **Is the phone on the same network?** Its IP should start `192.168.219.`. Mobile data, a VPN or a guest Wi-Fi network all stop it reaching the computer. Turn off mobile data and any VPN for the test.
2. **Has the computer's IP changed?** Use the address the server just printed.
3. **Is the port open?** `firewall-cmd --list-ports` should include `5223/tcp`.
4. **Is the router isolating devices?** Look for "AP isolation" or "client isolation" in its settings, especially on a guest network.

## No certificate on the phone?

A tunnel gives a real certificate with no setup on the phone, e.g. `cloudflared tunnel --url https://localhost:5223 --no-tls-verify` (install cloudflared first). The site's COOP/COEP headers pass through. It also works when the network isolates devices, since traffic goes out through the internet.
