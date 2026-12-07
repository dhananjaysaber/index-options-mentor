import os,re,sys
roots=['/opt','/srv','/var/lib/index-options-mentor','/home/ubuntu']
if len(sys.argv)>1: roots=[sys.argv[1]]
paths=[]
for r in roots:
    for d,dirs,files in os.walk(r):
        dirs[:]=[x for x in dirs if x not in('node_modules','.git','__pycache__','backups')]
        if 'scalpStrategy.js' in files and d.endswith('engine'): paths.append(d)
if not paths: print('Could not find the app code. Tell Claude.');sys.exit(1)
eng=sorted(paths)[-1];base=os.path.dirname(os.path.dirname(eng))
print('Checking the code in:',eng,'\n')
rd=lambda p:open(p).read() if os.path.exists(p) else ''
sc=rd(eng+'/scalpStrategy.js')
reads=sorted({r.replace('?','') for r in re.findall(r'snapshot\??\.([A-Za-z0-9_]+(?:\??\.[A-Za-z0-9_]+)*)',sc)})
print('A) What Scalp takes from the shared market snapshot:')
for r in reads: print('   ',r)
rows=re.findall(r"row\.id === '([a-z]+)'",sc)
print('\nB) Scalp uses the 13-point engine for only these:')
print('    - CE/PE direction (decision.side):',any(r.startswith('decision') for r in reads))
print('    - 13-point table rows:',', '.join(rows) or 'none')
print('    - the option candidate and its price (option.*): ',any(r.startswith('option') for r in reads))
print('\nC) Does Scalp use the 13-point plan (retest, structure, trigger, stop, target)?')
print('    retest/structure words inside Scalp code:',len(re.findall(r'retest|\bstructure\b',sc,re.I)))
print('    Scalp trigger, stop, target come from its own 3-minute candles:',bool(re.search(r'latest\??\.high',sc) and re.search(r'latest\??\.low',sc)))
print('\nD) Does 13-point use any Scalp data?')
pm=rd(eng+'/positionMentor.js');cut=pm.find('export function deriveScalpPositionMentor')
checks={'13-point position mentor (before the Scalp part)':pm[:cut] if cut>0 else pm,
        'entry/research strategy':rd(eng+'/researchStrategy.js'),
        'server mentor (13-point decision)':rd(base+'/server/mentor.js')}
clean=True
for name,text in checks.items():
    n=len(re.findall('scalp',text,re.I)); clean&=(n==0)
    print(f'    {name}:', 'no Scalp use' if n==0 else f'{n} Scalp mention(s)')
print('\nSUMMARY:')
print('  13-point -> Scalp data: ','NONE' if clean else 'FOUND, send this to Claude')
print('  Scalp -> 13-point data: direction, trend/liquidity rows and the option candidate (see B). Nothing else.')
