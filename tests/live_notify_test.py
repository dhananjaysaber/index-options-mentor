import json, sqlite3, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'aws/live'))
import notify


def make(tmp):
    db = sqlite3.connect(tmp / 'orders.sqlite3')
    db.executescript('''CREATE TABLE live_intents (id TEXT PRIMARY KEY, fingerprint TEXT, tag TEXT, payload TEXT, state TEXT, broker_id TEXT,
      filled_qty INTEGER DEFAULT 0, average_price REAL, detail TEXT DEFAULT '', parent_id TEXT);
      CREATE TABLE live_external_closes (entry_id TEXT PRIMARY KEY, quantity INTEGER, noticed_at TEXT);''')
    db.commit(); return db


def add(db, id, parent, payload, state, filled=0, avg=None, detail=''):
    db.execute('INSERT OR REPLACE INTO live_intents VALUES (?,?,?,?,?,?,?,?,?,?)', (id, 'f', id, json.dumps(payload), state, None, filled, avg, detail, parent))
    db.commit()


ENTRY = {'symbol': 'NSE:NIFTY26D0125700CE', 'qty': 65, 'side': 1, 'type': 1}
STOP = {'symbol': 'NSE:NIFTY26D0125700CE', 'qty': 65, 'side': -1, 'type': 4, 'stopPrice': 172.0}


class NotifyTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp()); self.db = make(self.tmp); self.out = []
        (self.tmp / 'telegram.json').write_text(json.dumps({'token': 't', 'chatId': '1'}))
        self.n = notify.Notifier(self.tmp / 'orders.sqlite3', self.tmp, send=lambda c, t: self.out.append(t))

    def test_old_history_is_quiet_then_new_events_send_once(self):
        add(self.db, 'e0', None, ENTRY, 'FILLED', 65, 100.0)
        self.assertEqual(self.n.scan(), 0)
        add(self.db, 'e1', None, ENTRY, 'FILLED', 65, 182.10)
        self.assertEqual(self.n.scan(), 1); self.assertEqual(self.n.scan(), 0)
        self.assertIn('BOUGHT 65', self.out[0])

    def test_first_event_after_empty_start_is_not_missed(self):
        self.assertEqual(self.n.scan(), 0)
        add(self.db, 'e1', None, ENTRY, 'FILLED', 65, 182.10)
        self.assertEqual(self.n.scan(), 1)

    def test_stop_hit_shows_loss_and_outside_sale(self):
        self.n.scan()
        add(self.db, 'e1', None, ENTRY, 'FILLED', 65, 182.10)
        add(self.db, 's1', 'e1', STOP, 'FILLED', 65, 172.85)
        self.n.scan()
        self.assertTrue(any('STOP HIT' in t and 'Loss' in t and '601.25' in t for t in self.out), self.out)
        self.db.execute("INSERT INTO live_external_closes VALUES ('e1',65,'now')"); self.db.commit()
        self.n.scan(); self.assertIn('OUTSIDE', self.out[-1])

    def test_rejected_buy_and_failed_send_retries(self):
        self.n.scan()
        add(self.db, 'e1', None, ENTRY, 'REJECTED', detail='NO_FUNDS')
        fail = [True]
        def send(c, t):
            if fail[0]: raise OSError('down')
            self.out.append(t)
        self.n.send = send
        self.assertEqual(self.n.scan(), 0)
        fail[0] = False
        self.assertEqual(self.n.scan(), 1); self.assertIn('NOT completed', self.out[0])

    def test_no_config_sends_nothing(self):
        (self.tmp / 'telegram.json').unlink(); add(self.db, 'e1', None, ENTRY, 'FILLED', 65, 1.0)
        self.assertEqual(self.n.scan(), 0)


if __name__ == '__main__':
    unittest.main()
