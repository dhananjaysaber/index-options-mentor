#!/usr/bin/env python3
"""Index Options Mentor: journal server update (lets the app page through ALL saved trades).

Changes only two files of the journal service (store.py, service.py) and restarts only the journal service.
It never touches the order host, real money, nginx, the journal data, the daily timer or any other service.
It refuses to run if the installed files are not versions it knows, tests the new code on a COPY of the journal first,
and puts the old files back if anything fails.
"""
import base64, hashlib, json, os, py_compile, shutil, sqlite3, subprocess, sys, tempfile, time, zlib
from pathlib import Path

PAYLOAD='PAYLOAD_PLACEHOLDER'
KNOWN=KNOWN_PLACEHOLDER
TEST=os.environ.get('IOM_JOURNAL_UPDATE_TEST')=='1'
TARGET=Path(os.environ.get('IOM_JOURNAL_TARGET','/opt/index-options-mentor/journal'))
DATA=Path(os.environ.get('IOM_JOURNAL_DATA','/var/lib/index-options-mentor/journal'))
SERVICE='index-options-journal.service'
NAMES=('store.py','service.py')

def sha(data):return hashlib.sha256(data).hexdigest()
def say(text):print(text,flush=True)
def fail(text):
    say('STOP: '+text);sys.exit(1)
def run(*cmd,**kw):return subprocess.run(cmd,check=True,**kw)
def health():
    if TEST:
        code='import sys;sys.path.insert(0,sys.argv[1]);import store;print(store.Journal(sys.argv[2]).health()["trades"])'
        out=subprocess.run([sys.executable,'-I','-c',code,str(TARGET),str(DATA/'journal.sqlite3')],capture_output=True,text=True,timeout=60)
    else:
        out=subprocess.run(['sudo','-u','mentor','/usr/bin/python3',str(TARGET/'service.py'),'health'],capture_output=True,text=True,timeout=60)
    if out.returncode:raise RuntimeError('health check failed: '+out.stderr.strip()[-200:])
    text=out.stdout.strip()
    if TEST:return int(text)
    data=json.loads(text)
    if not data.get('ok') or data.get('storage')!='sqlite':raise RuntimeError('journal did not report ok sqlite storage')
    return int(data['trades'])

def main():
    if not TEST and os.geteuid()!=0:fail('Run this with sudo.')
    package=json.loads(zlib.decompress(base64.b64decode(PAYLOAD)))
    new={n:base64.b64decode(package['files'][n]) for n in NAMES}
    for n in NAMES:
        if sha(new[n])!=package['sha256'][n]:fail('The package is damaged ('+n+'). Nothing was changed.')
    for n in NAMES:
        if not (TARGET/n).is_file():fail(n+' is not installed in '+str(TARGET)+'. Nothing was changed.')
    old={n:(TARGET/n).read_bytes() for n in NAMES}
    if all(sha(old[n])==sha(new[n]) for n in NAMES):
        say('Already up to date. Nothing was changed.');return
    for n in NAMES:
        if sha(old[n]) not in KNOWN[n] and sha(old[n])!=sha(new[n]):
            fail('The installed '+n+' is not a version I know, so I did not change anything.')
    db=DATA/'journal.sqlite3'
    if not db.is_file():fail('The journal database was not found. Nothing was changed.')
    if not TEST:
        if subprocess.run(['systemctl','is-active','--quiet',SERVICE]).returncode:fail('The journal service is not running. Nothing was changed.')
    before=health()
    say('Journal now holds '+str(before)+' trades.')

    # 1) Try the new code on a COPY of the real journal. The real one is only read.
    with tempfile.TemporaryDirectory(prefix='iom-journal-test-') as tmp:
        stage=Path(tmp)/'code';stage.mkdir()
        for n in NAMES:(stage/n).write_bytes(new[n]);py_compile.compile(str(stage/n),doraise=True,cfile=str(Path(tmp)/(n+'c')))
        copy=Path(tmp)/'copy.sqlite3'
        src=sqlite3.connect('file:'+str(db)+'?mode=ro',uri=True,timeout=30);dst=sqlite3.connect(copy)
        src.backup(dst);src.close();dst.close()
        probe='''
import sys,sqlite3
sys.path.insert(0,sys.argv[1]);import store
j=store.Journal(sys.argv[2])
closed=sqlite3.connect(sys.argv[2]).execute("SELECT COUNT(*) FROM trades WHERE closed=1").fetchone()[0]
first=j.list_trades(5,0)
assert first["ok"] and first["total"]==closed and first["offset"]==0 and len(first["trades"])==min(5,closed),"first page"
seen=[];offset=0
while True:
    page=j.list_trades(500,offset)
    assert page["total"]==closed,"total changed"
    if not page["trades"]:break
    seen+= [t.get("id") for t in page["trades"]];offset+=len(page["trades"])
assert len(seen)==closed and len(set(seen))==closed,"paging lost or repeated trades"
old=j.list_trades(1000)
assert len(old["trades"])==min(1000,closed),"old-style call"
print(closed)
'''
        out=subprocess.run([sys.executable,'-I','-c',probe,str(stage),str(copy)],capture_output=True,text=True,timeout=120)
        if out.returncode:fail('The new code failed its test on a copy of your journal, so nothing was changed. '+out.stderr.strip()[-300:])
        say('Test on a copy of your journal passed: all '+out.stdout.strip()+' closed trades paged with no gaps and no repeats.')

    # 2) Back up the two old files, install, restart only the journal service.
    backup=TARGET.parent/('journal-update-backup-'+time.strftime('%Y%m%d-%H%M%S'))
    backup.mkdir(mode=0o700)
    for n in NAMES:shutil.copy2(TARGET/n,backup/n)
    def put(files):
        for n in NAMES:
            tmpfile=TARGET/(n+'.new');tmpfile.write_bytes(files[n]);os.chmod(tmpfile,0o640)
            if not TEST:shutil.chown(tmpfile,'root','mentor')
            os.replace(tmpfile,TARGET/n)
    def restart():
        if not TEST:run('systemctl','restart',SERVICE)
    def settled():
        if TEST:return
        for _ in range(40):
            time.sleep(.5)
            if subprocess.run(['systemctl','is-active','--quiet',SERVICE]).returncode==0:
                time.sleep(3)
                if subprocess.run(['systemctl','is-active','--quiet',SERVICE]).returncode==0:return
        raise RuntimeError('journal service did not stay running')
    try:
        put(new);restart();settled()
        after=health()
        if after!=before:raise RuntimeError('trade count changed ('+str(before)+' -> '+str(after)+')')
    except Exception as error:
        say('Problem: '+str(error)+' - putting the old files back.')
        put(old);restart()
        try:settled();say('Old files restored and the journal service is running. Your trades were not touched.')
        except Exception as again:say('Old files restored, but the service check failed: '+str(again)+'. Tell Claude right away.')
        sys.exit(1)
    say('{"ok": true, "stage": "JOURNAL_PAGING_INSTALLED", "trades": '+str(after)+', "orderHostTouched": false, "realMoneyTouched": false, "journalDataChanged": false}')
    say('Old files are saved in '+str(backup))

if __name__=='__main__':main()
