# Running the app on our own server (app.optionsmentor.in)

Prepared in the safe copy only. Nothing here is installed, published or changed in DNS.
Every live step needs the owner's separate Yes. Do it outside market hours with no trade open.

## What is ready
- `server.mjs`: serves the app and runs the same gateway code as Netlify (same Google sign-in,
  signatures, one-use checks and main-address rule). It listens on the server itself only.
- `iom-app-host.py`: installs it PRIVATELY as its own user and service on port 9080, limited to
  400 MB of memory. With no option it changes no nginx, DNS, certificates or existing service.
  `--verify-only` tests the package with fake settings.
- The app and the order host accept exactly two addresses: the Netlify one (default) and the new one.

Rebuild after any app or gateway change:

    VITE_FYERS_TIER=prime VITE_MAIN_ADDRESS=https://app.optionsmentor.in npm run build
    python3 scripts/build-app-host.py

## Separate options, each needing its own Yes
All use `sudo python3 iom-app-host.py <option>`.

| Option | What it does | If something fails |
|---|---|---|
| (none) | Private install | Removes what that run added |
| `--connect-address` | Checks DNS, gets the certificate (certbot, webroot), adds one new nginx file | Restores the earlier nginx setup. A certificate already issued is kept |
| `--disconnect-address` | Removes that nginx file. Refused until the journal export is moved back | Restores the link |
| `--move-journal` | Checks the export through the new address, changes ONE line of the installed journal service, restarts only that service, saves the address | Restores the line and address, restarts the journal |
| `--journal-back` | Saves the Netlify address again (not checked against Netlify) | Restores the earlier address |

The existing `api.optionsmentor.in` web setup file and certificate are not edited.
IPv6 is used only if the web server already listens on it.

Tested here with fake folders, and with real nginx 1.24, the packaged app, a self-signed
certificate and the real journal program on made-up data (no IPv6 available here).
NOT tested: certbot, a real certificate, real DNS, the owner's server, Google or FYERS.
`aws/readiness/release_check.py` still accepts only a netlify.app journal address.

## Order of the later steps
1. Back up anything held only on the phone. Phone records do not move to a new address.
2. Install privately. The owner types settings on the server; never in a chat.
   The two sign-in secrets are made new, and the server key is copied from the journal settings.
3. Add one DNS `A` record, name `app`, pointing to the same fixed address as `api`. No `AAAA` record.
4. `--connect-address`. Ports 80 and 443 must be open.
5. On the OLD app, use Connect trading account for today. The order-host update needs it.
6. Google Cloud: add `https://app.optionsmentor.in` as an authorised JavaScript origin.
7. FYERS dashboard: first see which app has which redirect address. Change only the ones that now
   point to Netlify: `/api/fyers/callback` and `/trading-login`, to the same paths on the new address.
   Do NOT change an `api.optionsmentor.in` address; the server's price sign-in uses it.
   FYERS sign-in on the old copy stops until these are changed back.
8. Run the new order-host update with `--app-address https://app.optionsmentor.in`.
9. `--move-journal`, then check one daily export.
10. Check on the phone with real money off. Add the new home-screen icon.
11. Keep Netlify for a few days. Before switching back, check that no trade is open.
    Switching back: FYERS addresses, order-host update with the Netlify address, `--journal-back`.

## Differences from Netlify
- The server becomes the single place for both the app and trading. If it stops, both stop;
  use the FYERS app for an open trade.
- "Sign out all devices" is recorded in a private folder on the server.
- App updates are installed on the server; publishing to Netlify no longer updates this copy.
