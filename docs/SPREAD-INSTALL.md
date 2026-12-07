# Spread, new look and new tabs: how to install (practice only)

Nothing here is published or installed yet. The work is on the branch `design-strategies-spread`.
Real money stays off. Spread never sends a real order: it has no Real switch at all.

## What changed
- Bottom bar: Trade, Scalp, Strategies, Positions, Settings. Trade Journal, Analysis and Trade Archive are under the menu icon.
- New Strategies tab with Spread (bull call spread when bias is up, bear put spread when bias is down, no trade when sideways).
- Spread also appears in: Positions (third tab, one grouped card, one SELL BOTH LEGS button), Trade Journal (Spread filter and cards), Analysis (its own group), Settings (practice-only Spread auto-buy switch), exit wording, and Google Sheet columns. It is NOT in Trade Archive.
- Practice and Real now keep separate Minimum lots, Maximum lots and Amount per trade.
- New dark and gold look on all screens. The Basic/Advanced switch is unchanged.

## Order to follow (each step is reversible; stop if a check fails)
1. **Server first.** Run the new `public/iom-order-host.py` the same way you ran the last one (see `aws/live/ORDER-HOST.md`). Run it with `--verify-only` first. It checks itself and restarts the order host. It keeps your real-money switch off and keeps your saved limits.
   - Spread auto-buy starts OFF. Nothing opens until you turn it on in Settings.
   - The separate Practice lot limit starts from its defaults; check Settings > Lots and amount once.
2. **Google Sheet script.** Paste the updated `apps-script/IndexOptionsMentorJournal.gs` into your Apps Script project and deploy a new version. It adds 12 `spread_*` columns at the end of the Trades sheet; existing columns do not move.
3. **App.** Merge the branch to main only when you are happy. Netlify then publishes the new app. Do the server first so the app finds the Spread data it asks for. If the app is updated before the server, the Spread parts just say the server needs the update; nothing breaks.
4. **Check on a market day, practice only:**
   - Strategies tab shows the four rules and the live status.
   - Turn on Spread auto-buy in Settings. When all rules pass, one Spread appears in Positions > Spread with a combined result and two leg results.
   - Tap SELL BOTH LEGS. A closed Spread record appears in Journal > Spread and in the Sheet.

## Rules I proposed that you should confirm
- Target: close at 60% of the most the spread can make.
- Stop: close when half of the net cost is lost.
- Also closes if NIFTY crosses the setup's stop level, and at 15:18.
- One Spread open at a time; the same setup (same side and level) is not re-entered the same day.
- If call/put open-interest change is missing from the data, the veto fails safe: no trade.
