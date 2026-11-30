"""The own-server app installer against disposable folders only."""
from contextlib import ExitStack
import importlib.util
import json
import os
from pathlib import Path
import pwd
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1]
ANSWERS={'APP_GOOGLE_CLIENT_ID':'client','APP_ALLOWED_GOOGLE_EMAIL':'a@gmail.com','APP_ALLOWED_GOOGLE_SUB':'','FYERS_APP_ID':'APP-100',
    'FYERS_APP_SECRET':'typed-secret','JOURNAL_STORAGE':'sqlite','JOURNAL_WEB_APP_URL':'https://script.google.com/x','JOURNAL_SHARED_SECRET':'a"b\\c'}


class AppInstallerTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name).resolve()
        spec=importlib.util.spec_from_file_location('app_installer_test',ROOT/'selfhost/iom-app-host.py');self.mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(self.mod)
        self.units=self.root/'units';self.units.mkdir()
        journal=self.root/'journal.json';journal.write_text(json.dumps({'secret':'k'*40}))
        for name,value in (('BASE',self.root/'opt'),('RECORDS',self.root/'records'),('SETTINGS',self.root/'app.env'),('JOURNAL_SETTINGS',journal),('UNIT_DIR',self.units)):setattr(self.mod,name,value)
        self.calls=[]
    def tearDown(self):self.temp.cleanup()
    def install(self,fail=False,answers=ANSWERS):
        questions={q:n for n,q,_ in self.mod.QUESTIONS}
        def run(cmd,**kwargs):
            self.calls.append(cmd);return subprocess.CompletedProcess(cmd,0)
        def check(port):
            if fail and port==self.mod.PORT:raise RuntimeError('simulated')
        with ExitStack() as stack:
            for obj,name,value in [(sys,'argv',['iom-app-host.py']),(self.mod.os,'geteuid',lambda:0),(self.mod.os,'chown',lambda *a:None),
                    (self.mod.pwd,'getpwnam',lambda _:pwd.getpwuid(os.getuid())),(self.mod,'states',lambda:{'trading':'active'}),(self.mod,'active',lambda _:'inactive'),
                    (self.mod,'port_in_use',lambda _:False),(self.mod,'node_path',lambda:'/usr/bin/node'),(self.mod,'verify_only',lambda *a:None),(self.mod,'check',check),
                    (self.mod.subprocess,'run',run),(self.mod.getpass,'getpass',lambda prompt:answers[questions[prompt[:-2]]])]:
                stack.enter_context(patch.object(obj,name,value))
            self.mod.main()
    def test_installs_privately_without_touching_nginx_or_trading_services(self):
        self.install()
        settings=self.mod.SETTINGS.read_text()
        self.assertEqual(self.mod.SETTINGS.stat().st_mode&0o777,0o600)
        self.assertIn('APP_MAIN_ORIGIN="https://app.optionsmentor.in"',settings)
        self.assertIn('AWS_PAPER_SYNC_SECRET="'+'k'*40+'"',settings)
        self.assertIn('JOURNAL_SHARED_SECRET="a\\"b\\\\c"',settings)
        unit=(self.units/self.mod.SERVICE).read_text()
        self.assertIn('User=iomapp',unit);self.assertIn('MemoryMax=400M',unit);self.assertNotIn('typed-secret',unit)
        for command in self.calls:
            self.assertNotIn('nginx',' '.join(command))
            if command[0]=='systemctl':self.assertTrue(all(x==self.mod.SERVICE or not x.endswith(('.service','.timer')) for x in command[1:]),command)
    def test_a_second_run_keeps_the_saved_settings_and_asks_nothing(self):
        self.install();before=self.mod.SETTINGS.read_text()
        self.install(answers={})
        self.assertEqual(self.mod.SETTINGS.read_text(),before)
    def test_a_failed_start_removes_what_this_run_added(self):
        with self.assertRaisesRegex(RuntimeError,'restored'):self.install(fail=True)
        self.assertFalse(self.mod.SETTINGS.exists());self.assertEqual(list(self.units.iterdir()),[])
    def test_bad_or_missing_settings_stop_before_anything_is_added(self):
        for change in ({'FYERS_APP_SECRET':''},{'JOURNAL_STORAGE':'other'},{'JOURNAL_WEB_APP_URL':'https://evil.test'},{'FYERS_APP_ID':'a\nb'}):
            with self.assertRaises(RuntimeError):self.install(answers={**ANSWERS,**change})
            self.assertFalse(self.mod.SETTINGS.exists());self.assertEqual(self.calls,[])
    def test_the_package_matches_the_current_code_and_holds_no_server_scripts(self):
        files=self.mod.unpack()
        for name,value in files.items():
            if not name.startswith('site/') and name!='package.json':self.assertEqual(value,(ROOT/name).read_bytes(),name)
        self.assertIn('site/index.html',files);self.assertFalse([n for n in files if n.endswith(('.py','.sh','.env'))])


if __name__=='__main__':unittest.main()
