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


class AddressTests(unittest.TestCase):
    """Connecting the address and moving the journal export, on fake folders."""
    def setUp(self):
        AppInstallerTests.setUp(self)
        self.nginx=self.root/'nginx'
        for folder in ('sites-available','sites-enabled','conf.d'):(self.nginx/folder).mkdir(parents=True)
        (self.nginx/'sites-enabled/optionsmentor-api').write_text('server { server_name api.optionsmentor.in; }')
        for name,value in (('NGINX',self.nginx),('WEBROOT',self.root/'acme'),('CERTIFICATES',self.root/'certs'),('JOURNAL_CODE',self.root/'service.py')):setattr(self.mod,name,value)
        (self.units/self.mod.SERVICE).write_text('unit')
        self.site=self.nginx/'sites-available/optionsmentor-app';self.link=self.nginx/'sites-enabled/optionsmentor-app'
        self.installed='def check(url):\n    import re\n'+self.mod.OLD_RULE+'        raise RuntimeError("X")\n    return "kept private change"\n'
        self.mod.JOURNAL_CODE.write_text(self.installed)
        self.original=json.dumps({'secret':'k'*40,'netlify':self.mod.NETLIFY})
        self.mod.JOURNAL_SETTINGS.write_text(self.original);self.written=[]
    tearDown=AppInstallerTests.tearDown
    def go(self,flag,*,fail=None,dns=None,api=(403,403)):
        answers=iter(api)
        def run(cmd,**kwargs):
            self.calls.append(cmd)
            if cmd[0]=='certbot':
                self.written.append(self.site.read_text())
                if fail=='certbot':raise subprocess.CalledProcessError(1,cmd)
                folder=self.mod.CERTIFICATES/self.mod.HOST;folder.mkdir(parents=True);(folder/'fullchain.pem').write_text('c')
            return subprocess.CompletedProcess(cmd,0)
        def check_address():
            if fail=='address':raise RuntimeError('x')
        def export(secret):
            if fail=='export':raise RuntimeError('no export')
        def bridge(secret):
            if fail=='bridge' and json.loads(self.mod.JOURNAL_SETTINGS.read_text())['netlify']==self.mod.ADDRESS:raise RuntimeError('x')
        names={self.mod.API_HOST:{'1.2.3.4'},self.mod.HOST:{'1.2.3.4'} if dns is None else dns}
        with ExitStack() as stack:
            for obj,name,value in [(sys,'argv',['iom-app-host.py',flag]),(self.mod.os,'geteuid',lambda:0),(self.mod,'node_path',lambda:'/usr/bin/node'),
                    (self.mod,'verify_only',lambda *a:None),(self.mod,'check',lambda port:None),(self.mod,'check_address',check_address),
                    (self.mod,'api_answer',lambda:next(answers)),(self.mod,'states',lambda:{'trading':'active'}),(self.mod,'active',lambda _:'active'),
                    (self.mod,'addresses',lambda name,family:names[name] if family==self.mod.socket.AF_INET else set()),
                    (self.mod.shutil,'which',lambda _:'/usr/bin/certbot'),(self.mod.subprocess,'run',run),(self.mod,'export_health',export),(self.mod,'bridge_health',bridge),
                    (self.mod.time,'sleep',lambda _:None)]:
                stack.enter_context(patch.object(obj,name,value))
            self.mod.main()
    def test_connect_gets_a_certificate_first_then_serves_securely(self):
        self.go('--connect-address')
        self.assertNotIn('listen 443',self.written[0]);self.assertIn('listen 443 ssl',self.site.read_text())
        self.assertIn('access_log off',self.site.read_text());self.assertTrue(self.link.is_symlink())
        self.assertNotIn('api.optionsmentor.in',self.site.read_text())
        self.assertEqual((self.nginx/'sites-enabled/optionsmentor-api').read_text(),'server { server_name api.optionsmentor.in; }')
        self.go('--connect-address')
        self.assertEqual(sum(c[0]=='certbot' for c in self.calls),1)
        self.assertNotIn('[::]',self.site.read_text())
        (self.nginx/'sites-enabled/default').write_text('server { listen [::]:80 default_server; }')
        self.go('--connect-address')
        self.assertIn('listen [::]:443 ssl;',self.site.read_text())
    def test_a_missing_dns_record_changes_nothing(self):
        for dns in (set(),{'9.9.9.9'},{'1.2.3.4','9.9.9.9'}):
            with self.assertRaisesRegex(RuntimeError,'Nothing was changed'):self.go('--connect-address',dns=dns)
        self.assertFalse(self.site.exists());self.assertEqual(self.calls,[])
    def test_any_failure_removes_the_new_web_setup(self):
        for fail,api in (('certbot',(403,403)),('address',(403,403)),(None,(403,502))):
            with self.assertRaisesRegex(RuntimeError,'restored'):self.go('--connect-address',fail=fail,api=api)
            self.assertFalse(self.site.exists());self.assertFalse(self.link.is_symlink())
    def test_another_file_using_the_name_stops_it(self):
        (self.nginx/'conf.d/other.conf').write_text('server_name app.optionsmentor.in;')
        with self.assertRaisesRegex(RuntimeError,'already uses'):self.go('--connect-address')
        self.assertFalse(self.site.exists())
    def test_disconnect_waits_until_the_journal_is_moved_back(self):
        self.go('--connect-address');self.go('--move-journal')
        with self.assertRaisesRegex(RuntimeError,'journal export back'):self.go('--disconnect-address')
        self.go('--journal-back');self.go('--disconnect-address')
        self.assertFalse(self.site.exists());self.assertFalse(self.link.is_symlink())
    def test_journal_move_changes_one_line_and_restarts_only_the_journal(self):
        self.go('--move-journal')
        self.assertEqual(self.mod.JOURNAL_CODE.read_text(),self.installed.replace(self.mod.OLD_RULE,self.mod.NEW_RULE))
        self.assertEqual(json.loads(self.mod.JOURNAL_SETTINGS.read_text()),{'secret':'k'*40,'netlify':self.mod.ADDRESS})
        self.assertEqual([c for c in self.calls if 'restart' in c],[['systemctl','restart',self.mod.JOURNAL_SERVICE]])
        self.go('--journal-back')
        self.assertEqual(json.loads(self.mod.JOURNAL_SETTINGS.read_text())['netlify'],self.mod.NETLIFY)
        self.assertEqual(sum('restart' in c for c in self.calls),1)
    def test_journal_move_stops_or_restores_on_any_problem(self):
        with self.assertRaisesRegex(RuntimeError,'no export'):self.go('--move-journal',fail='export')
        self.assertEqual(self.calls,[])
        with self.assertRaisesRegex(RuntimeError,'restored'):self.go('--move-journal',fail='bridge')
        self.assertEqual(self.mod.JOURNAL_CODE.read_text(),self.installed);self.assertEqual(self.mod.JOURNAL_SETTINGS.read_text(),self.original)
        self.mod.JOURNAL_CODE.write_text('something else')
        with self.assertRaisesRegex(RuntimeError,'different'):self.go('--move-journal')
        self.assertEqual(self.mod.JOURNAL_SETTINGS.read_text(),self.original)
    def test_the_one_line_rule_matches_the_journal_service_in_this_project(self):
        self.assertEqual((ROOT/'aws/journal/service.py').read_text().count(self.mod.NEW_RULE),1)


if __name__=='__main__':unittest.main()
