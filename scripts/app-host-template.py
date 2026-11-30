#!/usr/bin/env python3
"""Install the app (screens and sign-in gateway) on our own server, PRIVATELY.

It listens on this server only. It does not change nginx, DNS or certificates,
does not touch the trading, price or journal services, and sends no orders.
"""
import argparse,base64,getpass,hashlib,json,os,pwd,re,secrets,shutil,socket,subprocess,sys,tempfile,time,zlib
from pathlib import Path
import urllib.error,urllib.request
PAYLOAD='PAYLOAD_PLACEHOLDER'
DIGEST='HASH_PLACEHOLDER'
BASE=Path('/opt/index-options-app')
RECORDS=Path('/var/lib/index-options-app')
SETTINGS=Path('/etc/index-options-app.env')
JOURNAL_SETTINGS=Path('/etc/index-options-journal.json')
UNIT_DIR=Path('/etc/systemd/system')
SERVICE='index-options-app.service'
USER='iomapp'
PORT=9080
ADDRESS='https://app.optionsmentor.in'
HOST='app.optionsmentor.in'
WATCHED=('index-options-mentor.service','index-options-marketdata.service','index-options-journal.service','index-options-order-host.service')
# (name, question, may be left empty). Typed on this server only; typing is hidden.
QUESTIONS=(
    ('APP_GOOGLE_CLIENT_ID','Google web client ID',False),
    ('APP_ALLOWED_GOOGLE_EMAIL','Your approved Gmail address',False),
    ('APP_ALLOWED_GOOGLE_SUB','Permanent Google ID (press Return if you have not set one)',True),
    ('FYERS_APP_ID','FYERS price app: App ID',False),
    ('FYERS_APP_SECRET','FYERS price app: Secret ID',False),
    ('JOURNAL_STORAGE','Journal storage as set on Netlify (type sqlite, or press Return if not set)',True),
    ('JOURNAL_WEB_APP_URL','Journal Google Sheet web address',False),
    ('JOURNAL_SHARED_SECRET','Journal shared secret',False),
)
STEP=['starting']
def step(name):STEP[0]=name
def run(args,**kw):return subprocess.run(args,check=True,**kw)
def no_links(path):
    if any(p.is_symlink() for p in [path,*path.parents]):raise RuntimeError('Unsafe installation path.')
def active(name):return subprocess.check_output(['systemctl','show',name,'--property=ActiveState','--value'],text=True).strip()
def states():return {name:active(name) for name in WATCHED}


def unpack():
    raw=zlib.decompress(base64.b64decode(PAYLOAD,validate=True))
    if hashlib.sha256(raw).hexdigest()!=DIGEST:raise RuntimeError('Package checksum failed.')
    package=json.loads(raw)
    if package.get('format')!=1:raise RuntimeError('Invalid package format.')
    files={}
    for name,value in package['files'].items():
        p=Path(name)
        if p.is_absolute() or '..' in p.parts or not (name=='package.json' or name.startswith(('selfhost/','netlify/functions/','server/','src/engine/','site/'))):
            raise RuntimeError('Invalid source path.')
        files[name]=base64.b64decode(value,validate=True)
    return files


def write_files(folder,files):
    for name,value in files.items():
        p=folder/name;no_links(p)
        if p.exists() and p.read_bytes()!=value:raise RuntimeError('Existing release differs; refusing overwrite.')
        p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(value)


def env_line(name,value):
    if any(ord(c)<32 or ord(c)==127 for c in value):raise RuntimeError('A setting contains a line break or hidden character: '+name)
    return name+'="'+value.replace('\\','\\\\').replace('"','\\"')+'"\n'


def build_settings(answers,bridge_secret):
    """Values only the owner knows come from answers. The rest are made or copied here."""
    for name,_,optional in QUESTIONS:
        if not optional and not answers.get(name):raise RuntimeError('A required setting was left empty: '+name)
    if len(bridge_secret)<32:raise RuntimeError('The existing server key was not found.')
    if answers.get('JOURNAL_STORAGE') not in ('','sqlite',None):raise RuntimeError('Journal storage must be sqlite or empty.')
    if not answers['JOURNAL_WEB_APP_URL'].startswith('https://script.google.com/'):raise RuntimeError('The journal address must start with https://script.google.com/')
    values={name:answers.get(name,'') for name,_,_ in QUESTIONS}
    values.update({
        'APP_MAIN_ORIGIN':ADDRESS,
        'FYERS_REDIRECT_URI':ADDRESS+'/api/fyers/callback',
        # New random values: they only mean signing in again.
        'APP_SESSION_SECRET':secrets.token_urlsafe(48),
        'FYERS_SESSION_SECRET':secrets.token_urlsafe(48),
        'AWS_PAPER_SYNC_BASE':'https://api.optionsmentor.in',
        'AWS_PAPER_SYNC_SECRET':bridge_secret,
        'IOM_APP_PORT':str(PORT),
        'IOM_RECORD_DIR':str(RECORDS),
    })
    return ''.join(env_line(name,value) for name,value in values.items() if value!='')


def unit_text(release,node):
    return f'''[Unit]
Description=Index Options Mentor app and sign-in gateway (this server only)
After=network-online.target

[Service]
User={USER}
Group={USER}
WorkingDirectory={release}
EnvironmentFile={SETTINGS}
ExecStart={node} {release}/selfhost/server.mjs
Restart=on-failure
RestartSec=5
# Limits so the app can never crowd out the trading service.
MemoryMax=400M
CPUQuota=80%
Nice=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths={RECORDS}
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX

[Install]
WantedBy=multi-user.target
'''


def get(port,path,host):
    request=urllib.request.Request('http://127.0.0.1:'+str(port)+path,headers={'Host':host})
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request,timeout=5) as reply:return reply.status,reply.read(200000)
    except urllib.error.HTTPError as error:return error.code,error.read(2000)


def check(port):
    """The app opens, and private routes stay locked without a sign-in."""
    for attempt in range(40):
        try:status,body=get(port,'/',HOST);break
        except OSError:
            if attempt==39:raise RuntimeError('The app server did not start.')
            time.sleep(.5)
    if status!=200 or b'<div id="root"' not in body:raise RuntimeError('The app screen did not open.')
    # 401 = sign-in needed. 503 = the sign-in record cannot be checked, so locked.
    for path in ('/api/orders/status','/api/journal','/api/auth/session'):
        if get(port,path,HOST)[0]!=401:raise RuntimeError('A private route was not locked as expected.')
        if get(port,path,'other.example')[0]!=403:raise RuntimeError('A different address was not refused.')


def free_port():
    with socket.socket() as s:s.bind(('127.0.0.1',0));return s.getsockname()[1]


def port_in_use(port):
    with socket.socket() as s:
        s.settimeout(1);return s.connect_ex(('127.0.0.1',port))==0


def node_path():
    node=shutil.which('node')
    if not node:raise RuntimeError('Node was not found.')
    version=subprocess.check_output([node,'--version'],text=True).strip().lstrip('v')
    if int(version.split('.')[0])<20:raise RuntimeError('Node 20 or later is required.')
    return node


def verify_only(files,node):
    with tempfile.TemporaryDirectory(prefix='iom-app-check-') as temporary:
        folder=Path(temporary);write_files(folder,files);port=free_port()
        fake={'APP_MAIN_ORIGIN':ADDRESS,'APP_GOOGLE_CLIENT_ID':'fake-client','APP_ALLOWED_GOOGLE_EMAIL':'fake@gmail.com',
            'APP_SESSION_SECRET':'f'*48,'IOM_APP_PORT':str(port),'IOM_RECORD_DIR':str(folder/'records'),
            'PATH':os.environ.get('PATH','/usr/bin:/bin')}
        # Never run the app as the administrator, not even for this check.
        lower={}
        if os.geteuid()==0:
            for root,_,names in os.walk(folder):
                os.chmod(root,0o755)
                for name in names:os.chmod(Path(root)/name,0o644)
            lower={'user':65534,'group':65534,'extra_groups':[]}
        process=subprocess.Popen([node,str(folder/'selfhost/server.mjs')],cwd=folder,env=fake,stdout=subprocess.DEVNULL,**lower)
        try:check(port)
        finally:process.terminate();process.wait(timeout=10)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--verify-only',action='store_true',help='Test the package with fake settings. Installs nothing.')
    args=parser.parse_args()
    if sys.version_info<(3,12):raise RuntimeError('Python 3.12 or later required.')
    step('checking the package');files=unpack();node=node_path()
    if args.verify_only:
        verify_only(files,node);print('PASS: the app package starts and stays locked. Nothing was installed.');return
    if os.geteuid()!=0:raise RuntimeError('Use sudo python3 from SSH.')
    step('testing the package with fake settings');verify_only(files,node)
    step('checking the server');before=states()
    unit=UNIT_DIR/SERVICE
    for p in (BASE,RECORDS,SETTINGS,unit):no_links(p)
    if not unit.exists() and port_in_use(PORT):raise RuntimeError('Port '+str(PORT)+' is already in use. Nothing was changed.')
    new_settings=None
    if not SETTINGS.exists():
        step('reading your settings')
        bridge=json.loads(JOURNAL_SETTINGS.read_text()).get('secret','')
        print('Type or paste each value. Nothing shows as you type; that is normal. Never send these in a chat.')
        answers={name:getpass.getpass(question+': ').strip() for name,question,_ in QUESTIONS}
        new_settings=build_settings(answers,bridge)
    step('copying the app')
    try:account=pwd.getpwnam(USER)
    except KeyError:
        run(['useradd','--system','--user-group','--no-create-home','--shell','/usr/sbin/nologin',USER]);account=pwd.getpwnam(USER)
    release=BASE/'releases'/DIGEST[:20];no_links(release)
    release.mkdir(parents=True,exist_ok=True);write_files(release,files)
    for p in (BASE,BASE/'releases'):os.chmod(p,0o755)
    for root,_,names in os.walk(release):
        os.chmod(root,0o755)
        for name in names:os.chmod(Path(root)/name,0o644)
    RECORDS.mkdir(parents=True,exist_ok=True);os.chown(RECORDS,account.pw_uid,account.pw_gid);os.chmod(RECORDS,0o700)
    previous=unit.read_bytes() if unit.exists() else None
    was_active=active(SERVICE)=='active'
    created=False
    try:
        step('starting the app service')
        if new_settings is not None:
            handle=os.open(SETTINGS,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);created=True
            with os.fdopen(handle,'w') as stream:stream.write(new_settings)
        unit.write_text(unit_text(release,node));os.chmod(unit,0o644)
        run(['systemctl','daemon-reload']);run(['systemctl','enable',SERVICE]);run(['systemctl','restart',SERVICE])
        check(PORT)
        if states()!=before:raise RuntimeError('An existing service changed state.')
    except Exception:
        subprocess.run(['systemctl','stop',SERVICE],check=False)
        if previous is None:
            subprocess.run(['systemctl','disable',SERVICE],check=False)
            if unit.exists():unit.unlink()
        else:unit.write_bytes(previous)
        # Only a settings file made by this run is removed.
        if created and SETTINGS.exists():SETTINGS.unlink()
        run(['systemctl','daemon-reload'])
        if previous is not None and was_active:subprocess.run(['systemctl','start',SERVICE],check=False)
        raise RuntimeError('The app was not installed. The earlier setup was restored.')
    print(json.dumps({'ok':True,'stage':'APP_INSTALLED_PRIVATELY','reachableFromInternet':False,'nginxChanged':False,
        'dnsChanged':False,'ordersSent':0,'existingServices':before}))
    print('The app runs on this server only. It is not on '+HOST+' yet; that is a later step.')


if __name__=='__main__':
    try:main()
    except Exception as error:
        print('STOP: '+(str(error) if isinstance(error,RuntimeError) else 'Setup stopped safely while '+STEP[0]+'.'),file=sys.stderr);sys.exit(1)
