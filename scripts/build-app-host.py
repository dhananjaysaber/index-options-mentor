"""Package the built app and its gateway for our own server. No credentials.

Build the screens first, for the own address:
  VITE_FYERS_TIER=prime VITE_MAIN_ADDRESS=https://app.optionsmentor.in npm run build
"""
import base64,hashlib,json,os,zlib
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
CODE=['selfhost/server.mjs']
CODE+=[str(p.relative_to(ROOT)) for folder in ('netlify/functions','server','src/engine') for p in (ROOT/folder).rglob('*') if p.suffix in ('.js','.mjs')]


def main():
    # The screens decide their main address when they are built. A build made without the setting
    # treats Netlify as home and closes itself on our own address, so refuse to package one.
    if os.environ.get('VITE_MAIN_ADDRESS')!='https://app.optionsmentor.in':raise SystemExit('Set VITE_MAIN_ADDRESS=https://app.optionsmentor.in when you build the app, then run this again.')
    site=ROOT/'dist'
    if not (site/'index.html').is_file():raise SystemExit('Build the app first.')
    scripts=''.join(p.read_text() for p in site.glob('assets/*.js'))
    if 'https://app.optionsmentor.in' not in scripts:raise SystemExit('This build is not for the own address.')
    # The address text is in every build; what matters is that the setting was filled in. An unfilled build still reads the setting at run time.
    if 'VITE_MAIN_ADDRESS' in scripts:raise SystemExit('This build was made without VITE_MAIN_ADDRESS, so it would close itself on our own address. Rebuild with the setting, then run this again.')
    if 'wrong-address' in scripts and scripts.count('https://optionsmentor.netlify.app')>scripts.count('https://app.optionsmentor.in')+3:print('Warning: check the main address in this build.')
    files={name:(ROOT/name).read_bytes() for name in sorted(CODE)}
    # Server setup scripts belong on Netlify's old downloads, not inside the app.
    files.update({'site/'+p.relative_to(site).as_posix():p.read_bytes() for p in sorted(site.rglob('*')) if p.is_file() and p.suffix not in ('.py','.sh')})
    files['package.json']=b'{"type":"module"}\n'
    raw=json.dumps({'format':1,'files':{k:base64.b64encode(v).decode() for k,v in files.items()}},sort_keys=True,separators=(',',':')).encode()
    source=(ROOT/'scripts/app-host-template.py').read_text().replace('PAYLOAD_PLACEHOLDER',base64.b64encode(zlib.compress(raw,9)).decode()).replace('HASH_PLACEHOLDER',hashlib.sha256(raw).hexdigest())
    file=ROOT/'selfhost/iom-app-host.py';file.write_text(source)
    print(hashlib.sha256(source.encode()).hexdigest()+'  '+str(file))


if __name__=='__main__':main()
