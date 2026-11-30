# Running the app on our own server (app.optionsmentor.in)

Prepared in the safe copy only. Nothing here is installed, published or changed in DNS.
Every live step needs the owner's separate Yes. Do it outside market hours with no trade open.

## What is ready
- `server.mjs`: serves the app and runs the same gateway code as Netlify (same Google sign-in,
  signatures, one-use checks and main-address rule). It listens on the server itself only.
- `iom-app-host.py`: installs it PRIVATELY as its own user and service on port 9080, limited to
  400 MB of memory. It does not change nginx, DNS, certificates or any existing service.
  `--verify-only` tests the package with fake settings.
- The app and the order host accept exactly two addresses: the Netlify one (default) and the new one.

Rebuild after any app or gateway change:

    VITE_FYERS_TIER=prime VITE_MAIN_ADDRESS=https://app.optionsmentor.in npm run build
    python3 scripts/build-app-host.py

## Not written yet
Connecting the address (nginx entry and HTTPS certificate) and switching the journal export.
This needs one read-only look at how the certificate for api.optionsmentor.in is set up:

    sudo certbot certificates; sudo ls /etc/nginx/sites-enabled /etc/nginx/conf.d

Switching back, and the connection step itself, are untested until that is written.

## Order of the later steps
1. Back up anything held only on the phone. Phone records do not move to a new address.
2. Install privately with `iom-app-host.py`. The owner types settings on the server; never in a chat.
   The two sign-in secrets are made new, and the server key is copied from the journal settings.
3. Add the DNS record `app` pointing to the server's fixed address.
4. Connect the address and certificate (step still to be written).
5. Google Cloud: add `https://app.optionsmentor.in` as an authorised JavaScript origin.
6. FYERS dashboard: price app redirect `https://app.optionsmentor.in/api/fyers/callback`;
   trading app redirect `https://app.optionsmentor.in/trading-login`.
   Changing these stops FYERS sign-in on the old Netlify copy until they are changed back.
7. Run the new order-host update with `--app-address https://app.optionsmentor.in`.
8. Journal export: install the new `aws/journal/service.py` and set `netlify` in
   `/etc/index-options-journal.json` to the new address. Check the journal health and one export.
9. Check on the phone with real money off. Add the new home-screen icon.
10. Keep Netlify for a few days. Before switching back, check that no trade is open.

## Differences from Netlify
- The server becomes the single place for both the app and trading. If it stops, both stop;
  use the FYERS app for an open trade.
- "Sign out all devices" is recorded in a private folder on the server.
- App updates are installed on the server; publishing to Netlify no longer updates this copy.
