"""Build the self-contained journal server update from the committed sources."""
import base64, hashlib, json, subprocess, zlib
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
NAMES=('store.py','service.py')
files={n:(ROOT/'aws/journal'/n).read_bytes() for n in NAMES}
known={}
for n in NAMES:
    hashes=set()
    log=subprocess.check_output(['git','log','--format=%H','--','f'.replace('f','aws/journal/'+n)],cwd=ROOT,text=True).split()
    for commit in log:
        hashes.add(hashlib.sha256(subprocess.check_output(['git','show',commit+':aws/journal/'+n],cwd=ROOT)).hexdigest())
    hashes.discard(hashlib.sha256(files[n]).hexdigest())
    known[n]=sorted(hashes)
package={'format':1,'files':{n:base64.b64encode(v).decode() for n,v in files.items()},'sha256':{n:hashlib.sha256(v).hexdigest() for n,v in files.items()}}
raw=json.dumps(package,sort_keys=True,separators=(',',':')).encode()
code=(ROOT/'scripts/journal-update-template.py').read_text().replace('PAYLOAD_PLACEHOLDER',base64.b64encode(zlib.compress(raw,9)).decode()).replace('KNOWN_PLACEHOLDER',json.dumps(known,sort_keys=True))
file=ROOT/'public/iom-journal-update.py';file.write_text(code)
print(hashlib.sha256(code.encode()).hexdigest()+'  '+str(file))
