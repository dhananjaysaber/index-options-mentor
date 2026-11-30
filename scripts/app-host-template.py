#!/usr/bin/env python3
"""Install the app (screens and sign-in gateway) on our own server.

With no option it installs PRIVATELY: it listens on this server only and does not
change nginx, certificates or the trading, price or journal services.
Separate options, each run on its own, connect the web address and move the
journal export. Nothing here changes DNS or sends orders.
"""
import argparse,base64,getpass,hashlib,hmac,http.client,json,os,pwd,re,secrets,shutil,socket,ssl,subprocess,sys,tempfile,time,uuid,zlib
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
    ('FYERS_APP_ID','FYERS app the website uses (as set on Netlify): App ID',False),
    ('FYERS_APP_SECRET','FYERS app the website uses: Secret ID',False),
    ('JOURNAL_STORAGE','Journal storage as set on Netlify (type sqlite, or press Return if not set)',True),
    ('JOURNAL_WEB_APP_URL','Journal Google Sheet web address',False),
    ('JOURNAL_SHARED_SECRET','Journal shared secret',False),
)
API_HOST='api.optionsmentor.in'
NETLIFY='https://optionsmentor.netlify.app'
NGINX=Path('/etc/nginx')
WEBROOT=Path('/var/www/index-options-app-acme')
CERTIFICATES=Path('/etc/letsencrypt/live')
JOURNAL_CODE=Path('/opt/index-options-mentor/journal/service.py')
JOURNAL_SERVICE='index-options-journal.service'
# The one line the installed journal service needs changed. Nothing else is replaced.
OLD_RULE='    if not re.fullmatch(r"https://[a-z0-9-]+\\.netlify\\.app", url):\n'
NEW_RULE='    if url != "https://app.optionsmentor.in" and not re.fullmatch(r"https://[a-z0-9-]+\\.netlify\\.app", url):\n'
MARKER='# IOM_APP_ADDRESS_V1'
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


# ---- connecting the web address ----
def nginx_text(secure,ipv6):
    also=lambda port:f'\n    listen [::]:{port};' if ipv6 else ''
    challenge=f'''    location ^~ /.well-known/acme-challenge/ {{
        root {WEBROOT};
        default_type text/plain;
    }}
'''
    text=f'''{MARKER}
server {{
    listen 80;{also('80')}
    server_name {HOST};
{challenge}    location / {{ return 301 https://{HOST}$request_uri; }}
}}
'''
    if not secure:return text
    return text+f'''server {{
    listen 443 ssl;{also('443 ssl')}
    server_name {HOST};
    ssl_certificate {CERTIFICATES}/{HOST}/fullchain.pem;
    ssl_certificate_key {CERTIFICATES}/{HOST}/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    # Sign-in codes can appear in addresses, so requests are not logged.
    access_log off;
    client_max_body_size 320k;
    gzip on;
    gzip_vary on;
    gzip_proxied any;
    gzip_types text/css text/javascript application/json application/manifest+json image/svg+xml;
    location / {{
        proxy_pass http://127.0.0.1:{PORT};
        proxy_set_header Host $host;
        proxy_read_timeout 60s;
        proxy_buffer_size 16k;
        proxy_buffers 8 16k;
    }}
}}
'''


def addresses(name,family):
    try:return {item[4][0] for item in socket.getaddrinfo(name,443,family,socket.SOCK_STREAM)}
    except socket.gaierror:return set()


def check_dns():
    """The new name must point at this same server, and nowhere else."""
    wanted=addresses(API_HOST,socket.AF_INET);found=addresses(HOST,socket.AF_INET)
    if not wanted:raise RuntimeError('The existing server address could not be looked up. Nothing was changed.')
    if found!=wanted:raise RuntimeError(HOST+' does not point to this server yet. Add the DNS record, wait, then try again. Nothing was changed.')
    if addresses(HOST,socket.AF_INET6)-addresses(API_HOST,socket.AF_INET6):
        raise RuntimeError(HOST+' has an extra IPv6 (AAAA) record. Remove it, then try again. Nothing was changed.')


def https_local(name,path,body=None,headers=None,timeout=20):
    """Ask this server's own web server, checking its certificate for that name."""
    class Local(http.client.HTTPSConnection):
        def connect(self):
            raw=socket.create_connection(('127.0.0.1',443),self.timeout)
            self.sock=ssl.create_default_context().wrap_socket(raw,server_hostname=name)
    connection=Local(name,timeout=timeout)
    try:
        connection.request('POST' if body is not None else 'GET',path,body=body,headers={'Host':name,**(headers or {})})
        reply=connection.getresponse();return reply.status,reply.read(200000)
    finally:connection.close()


def check_address():
    for attempt in range(20):
        try:
            status,body=https_local(HOST,'/')
            if status==200 and b'<div id="root"' in body:break
        except OSError:pass
        if attempt==19:raise RuntimeError('The app did not open at the new address.')
        time.sleep(.5)
    for path in ('/api/orders/status','/api/journal','/api/auth/session'):
        if https_local(HOST,path)[0]!=401:raise RuntimeError('A private route was not locked at the new address.')


def api_answer():
    return https_local(API_HOST,'/monitor/orders/status')[0]


def other_nginx_files(own):
    for folder in ('sites-enabled','conf.d'):
        for p in sorted((NGINX/folder).glob('*')):
            if p.is_file() and p.resolve()!=own.resolve() and '.pre-' not in p.name:yield p


def reload_nginx():
    run(['nginx','-t']);run(['systemctl','reload','nginx'])


def connect_address():
    site=NGINX/'sites-available/optionsmentor-app';link=NGINX/'sites-enabled/optionsmentor-app'
    step('checking the app, the address and the web server')
    if not (UNIT_DIR/SERVICE).exists() or active(SERVICE)!='active':raise RuntimeError('Install the app privately first. Nothing was changed.')
    check(PORT);check_dns()
    if not shutil.which('certbot'):raise RuntimeError('Certbot was not found. Nothing was changed.')
    run(['nginx','-t'])
    no_links(site)
    if site.exists() and not site.read_text().startswith(MARKER):raise RuntimeError('An unknown web setup file exists for the app. Nothing was changed.')
    if link.exists() and not (link.is_symlink() and link.resolve()==site.resolve()):raise RuntimeError('An unknown web setup link exists for the app. Nothing was changed.')
    if any(HOST in p.read_text() for p in other_nginx_files(site)):raise RuntimeError('Another web setup file already uses '+HOST+'. Nothing was changed.')
    before=states();api_before=api_answer()
    # Listen on IPv6 only if this web server already does.
    ipv6=any('[::]:' in p.read_text() for p in other_nginx_files(site))
    previous=site.read_text() if site.exists() else None;had_link=link.is_symlink()
    certificate=CERTIFICATES/HOST/'fullchain.pem'
    try:
        if not certificate.exists():
            step('getting the certificate')
            WEBROOT.mkdir(parents=True,exist_ok=True);os.chmod(WEBROOT,0o755)
            site.write_text(nginx_text(False,ipv6));os.chmod(site,0o644)
            if not link.is_symlink():link.symlink_to(site)
            reload_nginx()
            run(['certbot','certonly','--webroot','-w',str(WEBROOT),'-d',HOST,'--cert-name',HOST,
                '--non-interactive','--keep-until-expiring','--deploy-hook','systemctl reload nginx'],timeout=300)
        step('switching on the secure address')
        site.write_text(nginx_text(True,ipv6));os.chmod(site,0o644)
        if not link.is_symlink():link.symlink_to(site)
        reload_nginx();check_address()
        if api_answer()!=api_before or states()!=before:raise RuntimeError('The existing server address or a service changed.')
    except Exception:
        if not had_link and link.is_symlink():link.unlink()
        if previous is None:
            if site.exists():site.unlink()
        else:site.write_text(previous)
        reload_nginx()
        raise RuntimeError('The address was not connected while '+STEP[0]+'. The earlier web setup was restored.')
    print(json.dumps({'ok':True,'stage':'APP_ADDRESS_CONNECTED','address':ADDRESS,'privateRoutesLocked':True,'existingApiUnchanged':True,
        'journalExportMoved':False,'ordersSent':0}))


def disconnect_address():
    site=NGINX/'sites-available/optionsmentor-app';link=NGINX/'sites-enabled/optionsmentor-app'
    step('closing the new address')
    if not site.exists() or not site.read_text().startswith(MARKER):raise RuntimeError('The new address is not connected by this setup. Nothing was changed.')
    if JOURNAL_SETTINGS.exists() and json.loads(JOURNAL_SETTINGS.read_text()).get('netlify')==ADDRESS:
        raise RuntimeError('Move the journal export back first (--journal-back). Nothing was changed.')
    text=site.read_text();had_link=link.is_symlink()
    if had_link:link.unlink()
    try:reload_nginx()
    except Exception:
        if had_link:link.symlink_to(site)
        raise
    site.unlink()
    print(json.dumps({'ok':True,'stage':'APP_ADDRESS_CLOSED','certificateKept':True}))


# ---- moving the journal export ----
def journal_headers(secret,path,body):
    stamp=str(int(time.time()*1000));nonce=uuid.uuid4().hex
    message='\n'.join([stamp,nonce,'POST',path,hashlib.sha256(body).hexdigest()])
    return {'content-type':'application/json','x-iom-time':stamp,'x-iom-nonce':nonce,
        'x-iom-signature':hmac.new(secret.encode(),message.encode(),hashlib.sha256).hexdigest()}


HEALTH=b'{"action":"health"}'
def export_health(secret):
    """Through the new address to the journal's Google Sheet. Reads only."""
    status,body=https_local(HOST,'/api/journal-maintenance',HEALTH,journal_headers(secret,'/api/journal-maintenance',HEALTH),timeout=60)
    if status!=200 or json.loads(body).get('ok') is not True:raise RuntimeError('The journal export did not answer through the new address.')


def bridge_health(secret):
    """The running journal service on this server. Reads only."""
    request=urllib.request.Request('http://127.0.0.1:9076/journal/bridge',HEALTH,journal_headers(secret,'/journal/bridge',HEALTH))
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request,timeout=10) as reply:
        if json.load(reply).get('ok') is not True:raise RuntimeError('The journal service did not answer.')


def wait_bridge(secret):
    for attempt in range(20):
        try:bridge_health(secret);return
        except Exception:
            if attempt==19:raise
            time.sleep(.5)


def move_journal(address):
    step('checking the journal service')
    for p in (JOURNAL_CODE,JOURNAL_SETTINGS):no_links(p)
    code=JOURNAL_CODE.read_text();settings_text=JOURNAL_SETTINGS.read_text();settings=json.loads(settings_text)
    secret=settings.get('secret','')
    if len(secret)<32:raise RuntimeError('The existing server key was not found. Nothing was changed.')
    if NEW_RULE not in code and code.count(OLD_RULE)!=1:
        raise RuntimeError('The installed journal service is different from what was expected. Nothing was changed.')
    if address==ADDRESS:export_health(secret)
    wait_bridge(secret);before=states()
    changed=code if NEW_RULE in code else code.replace(OLD_RULE,NEW_RULE)
    compile(changed,str(JOURNAL_CODE),'exec')
    try:
        # The running service checks the address on every request, so new code must be running first.
        if changed!=code:
            step('updating the journal service')
            JOURNAL_CODE.with_name('service.py.pre-app-address').write_text(code)
            JOURNAL_CODE.write_text(changed);run(['systemctl','restart',JOURNAL_SERVICE]);wait_bridge(secret)
        step('saving the journal export address')
        JOURNAL_SETTINGS.write_text(json.dumps({**settings,'netlify':address}))
        wait_bridge(secret)
        if states()!=before:raise RuntimeError('A service changed state.')
    except Exception:
        JOURNAL_SETTINGS.write_text(settings_text)
        if changed!=code:
            JOURNAL_CODE.write_text(code);subprocess.run(['systemctl','restart',JOURNAL_SERVICE],check=False)
        raise RuntimeError('The journal export was not moved. Its earlier setup was restored.')
    print(json.dumps({'ok':True,'stage':'JOURNAL_EXPORT_ADDRESS_SAVED','address':address,'journalServiceAnswering':True,
        'checkedThroughNewAddress':address==ADDRESS,'recordsChanged':0}))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    choice=parser.add_mutually_exclusive_group()
    choice.add_argument('--verify-only',action='store_true',help='Test the package with fake settings. Installs nothing.')
    choice.add_argument('--connect-address',action='store_true',help='Put the installed app on '+HOST+'. Add the DNS record first.')
    choice.add_argument('--disconnect-address',action='store_true',help='Take the app off '+HOST+' again.')
    choice.add_argument('--move-journal',action='store_true',help='Send the daily journal export through the new address.')
    choice.add_argument('--journal-back',action='store_true',help='Send the daily journal export through Netlify again.')
    args=parser.parse_args()
    if sys.version_info<(3,12):raise RuntimeError('Python 3.12 or later required.')
    step('checking the package');files=unpack();node=node_path()
    if args.verify_only:
        verify_only(files,node);print('PASS: the app package starts and stays locked. Nothing was installed.');return
    if os.geteuid()!=0:raise RuntimeError('Use sudo python3 from SSH.')
    if args.connect_address:return connect_address()
    if args.disconnect_address:return disconnect_address()
    if args.move_journal:return move_journal(ADDRESS)
    if args.journal_back:return move_journal(NETLIFY)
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
