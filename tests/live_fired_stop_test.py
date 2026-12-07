"""Regression: a stop that fires shows in FYERS as a plain Limit order, filled, at the stop's limit price.

The app must still recognise it as its own stop and record the sale. Fake broker only.
"""
import sys
import tempfile
import unittest
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'aws/live'))
from orders import Orders


class Broker:
    def __init__(self): self.matches = []
    def account_id(self): return 'TESTOWNER'
    def place_order(self, body): return {'s': 'ok', 'id': 'order-' + str(body.get('side')) + str(body.get('type'))}
    def orders_by_tag(self, tag): return [m for m in self.matches if m['orderTag'] == tag]


class FiredStopTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.broker = Broker()
        self.orders = Orders(str(Path(self.temp.name) / 'o.sqlite3'), self.broker, 'TESTOWNER', max_quantity=65, enabled=True)
        self.entry, self.stop = str(uuid.uuid4()), str(uuid.uuid4())
        self.symbol = 'NSE:NIFTY26D0825700CE'
        self.orders.submit(self.entry, {'symbol': self.symbol, 'side': 1, 'qty': 65, 'type': 1, 'limitPrice': 182.1,
                                        'productType': 'INTRADAY', 'validity': 'DAY', 'offlineOrder': False})
        tag = '1:' + self.orders.get(self.entry)['tag']
        self.broker.matches = [{'id': 'order-11', 'orderTag': tag, 'symbol': self.symbol, 'side': 1, 'qty': 65, 'type': 1,
                                'status': 2, 'filledQty': 65, 'remainingQuantity': 0, 'tradedPrice': 182.1, 'productType': 'INTRADAY'}]
        self.orders.reconcile(self.entry)
        self.orders.submit_protection(self.stop, self.entry, 172.9, 172.85, 65)
        self.stop_tag = '1:' + self.orders.get(self.stop)['tag']
    def tearDown(self): self.temp.cleanup()

    def book(self, **changes):
        row = {'id': 'order--14', 'orderTag': self.stop_tag, 'symbol': self.symbol, 'side': -1, 'qty': 65, 'type': 4,
               'status': 6, 'filledQty': 0, 'remainingQuantity': 65, 'tradedPrice': 0, 'productType': 'INTRADAY',
               'limitPrice': 172.85}
        return {**row, **changes}

    def test_fired_stop_is_recorded_as_filled(self):
        self.broker.matches = [self.book()]
        self.assertEqual(self.orders.reconcile(self.stop)['state'], 'PENDING')
        self.broker.matches = [self.book(type=1, status=2, filledQty=65, remainingQuantity=0, tradedPrice=172.85)]
        row = self.orders.reconcile(self.stop)
        self.assertEqual((row['state'], row['filled_qty']), ('FILLED', 65))

    def test_a_different_limit_order_is_still_refused(self):
        self.broker.matches = [self.book(type=1, status=2, filledQty=65, remainingQuantity=0, tradedPrice=170, limitPrice=170)]
        with self.assertRaises(ValueError): self.orders.reconcile(self.stop)

    def test_an_unfilled_limit_order_is_still_refused(self):
        self.broker.matches = [self.book(type=1)]
        with self.assertRaises(ValueError): self.orders.reconcile(self.stop)

    def test_a_stop_the_app_moved_up_is_recognised_when_it_fires(self):
        with self.orders.transaction() as db:
            db.execute('CREATE TABLE IF NOT EXISTS live_stop_actions (id TEXT PRIMARY KEY, target TEXT NOT NULL, kind TEXT NOT NULL, request TEXT NOT NULL, state TEXT NOT NULL)')
            db.execute('INSERT INTO live_stop_actions VALUES (?,?,?,?,?)', ('a1', self.stop, 'MODIFY',
                       '{"id":"order--14","limitPrice":176.5,"qty":65,"stopPrice":176.55}', 'CONFIRMED'))
        self.broker.matches = [self.book(type=1, status=2, filledQty=65, remainingQuantity=0, tradedPrice=176.5, limitPrice=176.5)]
        row = self.orders.reconcile(self.stop)
        self.assertEqual((row['state'], row['filled_qty']), ('FILLED', 65))
        self.broker.matches = [self.book(type=1, status=2, filledQty=65, remainingQuantity=0, tradedPrice=170, limitPrice=170)]
        with self.assertRaises(ValueError): self.orders.reconcile(self.stop)

    def test_a_cancelled_stop_reporting_nothing_remaining_is_recorded_as_cancelled(self):
        self.broker.matches = [self.book(status=1, filledQty=0, remainingQuantity=0, tradedPrice=0)]
        row = self.orders.reconcile(self.stop)
        self.assertEqual((row['state'], row['filled_qty']), ('CANCELLED', 0))


if __name__ == '__main__':
    unittest.main()
