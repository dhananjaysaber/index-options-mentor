import hashlib, os, subprocess, sys, tempfile, unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INSTALLER = ROOT / 'public' / 'iom-journal-update.py'
sys.path.insert(0, str(ROOT / 'aws' / 'journal'))


def old_source(name):
    commits = subprocess.check_output(['git', 'log', '--format=%H', '--', 'aws/journal/' + name], cwd=ROOT, text=True).split()
    return subprocess.check_output(['git', 'show', commits[-1] + ':aws/journal/' + name], cwd=ROOT)


class JournalUpdateInstallerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.target = Path(self.tmp.name) / 'target'; self.data = Path(self.tmp.name) / 'data'
        self.target.mkdir(); self.data.mkdir()
        for name in ('store.py', 'service.py'):
            (self.target / name).write_bytes(old_source(name))
        import importlib, store
        importlib.reload(store)
        journal = store.Journal(self.data / 'journal.sqlite3')
        base = datetime.now(timezone.utc) - timedelta(days=30)
        for i in range(1100):
            ts = (base + timedelta(minutes=i)).isoformat()
            journal.event({'id': f'c{i}', 'type': 'TRADE_CLOSED', 'queuedAt': ts,
                'trade': {'id': f't{i}', 'entry': 100, 'exit': 101, 'quantity': 65, 'pnl': 65, 'closedAt': ts}})
        self.env = {**os.environ, 'IOM_JOURNAL_UPDATE_TEST': '1', 'IOM_JOURNAL_TARGET': str(self.target), 'IOM_JOURNAL_DATA': str(self.data)}

    def tearDown(self):
        self.tmp.cleanup()

    def run_installer(self):
        return subprocess.run([sys.executable, str(INSTALLER)], env=self.env, capture_output=True, text=True)

    def test_installs_once_then_reports_up_to_date(self):
        first = self.run_installer()
        self.assertEqual(first.returncode, 0, first.stdout + first.stderr)
        self.assertIn('JOURNAL_PAGING_INSTALLED', first.stdout)
        for name in ('store.py', 'service.py'):
            self.assertEqual((self.target / name).read_bytes(), (ROOT / 'aws' / 'journal' / name).read_bytes())
        second = self.run_installer()
        self.assertIn('Already up to date', second.stdout)

    def test_refuses_an_unknown_installed_file(self):
        (self.target / 'store.py').write_text('# someone edited this\n')
        before = (self.target / 'store.py').read_bytes()
        result = self.run_installer()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('not a version I know', result.stdout)
        self.assertEqual((self.target / 'store.py').read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
