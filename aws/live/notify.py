"""Telegram alerts. Read-only: it only reads the ledger and never places or changes an order.

Setup file (made by the owner): /var/lib/index-options-mentor/order-host/telegram.json
    {"token": "<bot token>", "chatId": "<chat id>"}
Without that file, nothing is sent and nothing else changes.
"""
import json, sqlite3, time, urllib.request, urllib.parse
from pathlib import Path

TERMINAL = {'FILLED', 'CANCELLED', 'REJECTED', 'EXPIRED', 'BLOCKED'}


def rupees(value):
    return '₹{:,.2f}'.format(float(value))


def describe(row, entry):
    """Return a plain-English message for a ledger row, or None when nothing is worth saying."""
    payload = json.loads(row['payload'])
    symbol, qty, state = payload.get('symbol', ''), payload.get('qty', 0), row['state']
    filled, avg = row['filled_qty'] or 0, row['average_price']
    is_entry = row['parent_id'] is None
    is_stop = payload.get('type') == 4
    if is_entry:
        if state == 'FILLED':
            return f"✅ BOUGHT {filled} {symbol} @ {rupees(avg)}"
        if state == 'PARTIALLY_FILLED':
            return f"⏳ Buy partly filled: {filled} of {qty} {symbol} @ {rupees(avg)}"
        if state in ('REJECTED', 'EXPIRED', 'CANCELLED', 'BLOCKED'):
            extra = f" ({row['detail']})" if row['detail'] else ''
            return f"⚠️ Buy NOT completed: {symbol} {state}{extra}"
        return None
    # exit or stop (a child of the buy)
    if state == 'PENDING' and is_stop:
        return f"🛡 Stop placed: {symbol} at {rupees(payload.get('stopPrice', 0))}"
    if state in ('FILLED', 'PARTIALLY_FILLED') and filled:
        what = 'STOP HIT' if is_stop else 'SOLD'
        text = f"🔴 {what}: {filled} {symbol} @ {rupees(avg)}"
        if entry is not None and entry['average_price']:
            pnl = (float(avg) - float(entry['average_price'])) * filled
            text += f"\n{'Profit' if pnl >= 0 else 'Loss'} on this part: {rupees(abs(pnl))} (before charges)"
        return text
    if state in ('REJECTED', 'EXPIRED', 'BLOCKED'):
        extra = f" ({row['detail']})" if row['detail'] else ''
        return f"⚠️ Sell/stop order problem: {symbol} {state}{extra}. Check FYERS now."
    if state == 'CANCELLED' and is_stop:
        return f"ℹ️ Stop cancelled: {symbol}"
    return None


class Notifier:
    def __init__(self, ledger, data_dir, send=None):
        self.ledger, self.data = Path(ledger), Path(data_dir)
        self.config_path = self.data / 'telegram.json'
        self.state_path = self.data / 'telegram-seen.sqlite3'
        self.send = send or self._telegram
        self.last_error = ''

    def _config(self):
        try:
            c = json.loads(self.config_path.read_text())
            if isinstance(c.get('token'), str) and str(c.get('chatId', '')).strip():
                return c
        except Exception:
            pass
        return None

    def _telegram(self, config, text):
        data = urllib.parse.urlencode({'chat_id': str(config['chatId']), 'text': text}).encode()
        req = urllib.request.Request(f"https://api.telegram.org/bot{config['token']}/sendMessage", data=data)
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status == 200

    def _seen(self):
        db = sqlite3.connect(self.state_path)
        db.execute('CREATE TABLE IF NOT EXISTS seen (key TEXT PRIMARY KEY)')
        return db

    def scan(self):
        """One pass. Returns the number of messages sent."""
        config = self._config()
        if not config or not self.ledger.exists():
            return 0
        sent = 0
        led = sqlite3.connect(f'file:{self.ledger}?mode=ro', uri=True)
        led.row_factory = sqlite3.Row
        seen = self._seen()
        try:
            first_run = seen.execute("SELECT 1 FROM seen WHERE key='init'").fetchone() is None
            if first_run: seen.execute("INSERT INTO seen VALUES ('init')")
            rows = led.execute('SELECT * FROM live_intents ORDER BY rowid').fetchall()
            entries = {r['id']: r for r in rows if r['parent_id'] is None}
            items = []
            for r in rows:
                items.append((f"i:{r['id']}:{r['state']}:{r['filled_qty'] or 0}", describe(r, entries.get(r['parent_id']))))
            for r in led.execute('SELECT * FROM live_external_closes').fetchall():
                items.append((f"x:{r['entry_id']}:{r['quantity']}",
                              f"ℹ️ Sold OUTSIDE the app: {r['quantity']} units closed at FYERS. The app has recorded it."))
            for key, text in items:
                if seen.execute('SELECT 1 FROM seen WHERE key=?', (key,)).fetchone():
                    continue
                if first_run or text is None:
                    seen.execute('INSERT INTO seen VALUES (?)', (key,)); continue  # old history: stay quiet
                try:
                    self.send(config, text)
                except Exception as error:
                    self.last_error = type(error).__name__; break  # try again next pass
                seen.execute('INSERT INTO seen VALUES (?)', (key,)); sent += 1
            seen.commit()
        finally:
            led.close(); seen.close()
        return sent

    def hello(self):
        config = self._config()
        if config:
            try:
                self.send(config, '🔔 Index Options Mentor alerts are ON. You will get buys, stops, sells and problems here.')
            except Exception as error:
                self.last_error = type(error).__name__

    def run(self, stopped):
        self.hello()
        while not stopped.is_set():
            try:
                self.scan()
            except Exception as error:
                self.last_error = type(error).__name__
            stopped.wait(2)
