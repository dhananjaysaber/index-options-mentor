"""Paper variants: the same setup, tried under each filter version, on pretend money.

Each variant is its own Practice object with its own pretend book and its own database, so
several can hold a trade at the same time. None of them can send a real order: they are built
from the same Practice class, which is given prices, contracts and the journal only.

Off by default. While off, no variant opens anything; a trade already open is still watched
and closed. They never touch the real runtime, the Paper/Real switch or the real order book.
"""
import json
import threading
from decimal import Decimal
from pathlib import Path

from practice import Practice

# key, plain name, strategy, the filter (or the filters, all of which must pass) this variant has switched on (None = standard)
# The versions that run today.
RUNNING_VARIANTS = (
    ('scalp-standard', 'Scalp · standard', 'SCALP', None),
    ('scalp-stop', 'Scalp · bigger stop', 'SCALP', 'filterScalpStop'),
    ('scalp-volume', 'Scalp · volume spike', 'SCALP', 'filterScalpVolume'),
    ('scalp-retest', 'Scalp · retest first', 'SCALP', 'filterScalpRetest'),
    ('scalp-loose', 'Scalp · looser profit rule', 'SCALP', None),
    ('scalp-minstop', 'Scalp · minimum stop', 'SCALP', 'filterScalpMinStop'),
    ('scalp-cutoff', 'Scalp · late-day cutoff', 'SCALP', 'filterScalpCutoff'),
    ('scalp-earlylock', 'Scalp · early profit lock', 'SCALP', None),
    ('scalp-full', 'Scalp · full stack', 'SCALP', ('filterScalpCutoff', 'filterScalpMinStop', 'filterScalpRetest', 'filterScalpVolume')),
    ('scalp-widegap', 'Scalp · wider stop gap', 'SCALP', None),
    ('scalp-quickexit', 'Scalp · quicker stop fallback', 'SCALP', None),
    ('scalp-widequick', 'Scalp · wider gap + quicker fallback', 'SCALP', None),
)
# Stopped on 20 Dec 2026 to lighten the server (each running version costs CPU every half second). Their old trades stay in the journal.
# To run one again, move its line up into RUNNING_VARIANTS (and add it back to the guide).
RETIRED_VARIANTS = (
    ('scalp-candle', 'Scalp · strong candle', 'SCALP', 'filterScalpCandle'),
    ('scalp-every', 'Scalp · every setup', 'SCALP', None),
    ('scalp-light', 'Scalp · light stack', 'SCALP', ('filterScalpCutoff', 'filterScalpMinStop')),
    ('core-standard', '13-point · standard', 'CORE', None),
    ('core-room', '13-point · room check', 'CORE', 'filterCoreRoom'),
    ('core-time', '13-point · time blocks', 'CORE', 'filterCoreTime'),
    ('core-volume', '13-point · volume spike', 'CORE', 'filterCoreVolume'),
    ('core-all', '13-point · all filters', 'CORE', ('filterCoreRoom', 'filterCoreTime', 'filterCoreVolume')),
)
VARIANTS = RUNNING_VARIANTS + RETIRED_VARIANTS   # every definition; tests use it
from filters import KEYS as FILTERS
AUTO = {'CORE': 'mentorAutoOpen', 'SCALP': 'scalpAutoOpen'}


class Variants:
    def __init__(self, folder, shared, parts, market, retired=False, **clocks):
        self.folder, self.lock = Path(folder), threading.Lock()
        self.folder.mkdir(parents=True, exist_ok=True)
        self.flag = self.folder / 'enabled.json'
        self.members = []
        for key, label, strategy, switch in (VARIANTS if retired else RUNNING_VARIANTS):
            try:
                member = Practice(self.folder / (key + '.sqlite3'), market=market, feed=shared.view('variant-' + key),
                                  journal=parts['journal'], max_amount=parts['max_amount'], fee_reserve=parts['fee_reserve'],
                                  max_quantity=parts['max_quantity'], lot_limit=parts['lot_limit'],
                                  account='SERVER-PRACTICE-' + key, variant=label, **clocks)
            except Exception:
                continue  # One variant that cannot start never stops the others or real trading.
            if key in ('scalp-every', 'scalp-light', 'scalp-full'):
                member.runtime.analysis_scalp = True  # Pretend money only: this version never reaches the real runtime.
            if key == 'scalp-loose':
                member.runtime.loose_trail = True  # Pretend money only: later trail start, more profit kept.
            if key == 'scalp-earlylock':
                member.runtime.early_lock = True  # Pretend money only: lock a small profit early.
            # Pretend money only: tests of how a stop is placed and how soon the fallback sale starts.
            if key in ('scalp-widegap', 'scalp-widequick'):
                member.runtime.manager.stop_gap_pct = Decimal('0.02')
            if key in ('scalp-quickexit', 'scalp-widequick'):
                member.runtime.manager.stop_wait = 1
            self.members.append({'key': key, 'label': label, 'strategy': strategy, 'switch': switch,
                                 'practice': member, 'applied': None})

    def enabled(self):
        try:
            return json.loads(self.flag.read_text()).get('enabled') is True
        except (OSError, ValueError, AttributeError):
            return False

    def set_enabled(self, value):
        if type(value) is not bool:
            raise ValueError('INVALID_SETTINGS')
        with self.lock:
            self.flag.write_text(json.dumps({'enabled': value}))

    def owner(self, entry_id):
        for item in self.members:
            runtime = item['practice'].runtime
            if runtime.manager.get(entry_id):
                return item['practice']
        return None

    def _apply(self, item, main):
        """Keeps each variant's switches as designed. Only changes what is different."""
        on, amount = self.enabled(), main.runtime.settings()['tradeAmount']
        wanted = (on, amount)
        if item['applied'] == wanted:
            return
        runtime = item['practice'].runtime
        settings = {key: False for key in FILTERS}
        for name in (item['switch'] if isinstance(item['switch'], tuple) else (item['switch'],) if item['switch'] else ()):
            settings[name] = True
        settings.update({AUTO['CORE']: False, AUTO['SCALP']: False, AUTO[item['strategy']]: on, 'tradeAmount': float(amount)})
        runtime.set_settings(settings)
        item['applied'] = wanted

    def cycle(self, main):
        for item in self.members:
            try:
                self._apply(item, main)
                item['practice'].cycle()
            except Exception:
                item['practice'].runtime.last_error = 'PRACTICE_REQUIRES_ATTENTION'

    def status(self):
        rows = []
        for item in self.members:
            try:
                shown = item['practice'].status()
                rows.append({'key': item['key'], 'name': item['label'], 'strategy': item['strategy'],
                             'positions': shown['positions'], 'closedToday': shown['closedToday'],
                             'attentionRequired': shown['attentionRequired']})
            except Exception:
                rows.append({'key': item['key'], 'name': item['label'], 'strategy': item['strategy'],
                             'positions': [], 'closedToday': [], 'attentionRequired': 'NOT_READABLE'})
        return rows
