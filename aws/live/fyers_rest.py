"""Fixed FYERS REST transport. No SDK installation, redirects, retries or token logs.

The caller must separately authorise broker writes; construction is read-only.
"""
import http.client
import json
import re
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from account_connect import APP, NoRedirect

API='https://api-t1.fyers.in/api/v3'
DATA='https://api-t1.fyers.in/data'


def _connect_ipv4(address, timeout=socket._GLOBAL_DEFAULT_TIMEOUT, source_address=None):
    """Open the connection over IPv4 only.

    FYERS accepts orders only from the whitelisted IPv4 address. Without this the
    server may choose its IPv6 address, and FYERS refuses the order (HTTP 400).
    """
    host, port = address
    failure = None
    for family, kind, proto, _name, target in socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM):
        sock = socket.socket(family, kind, proto)
        try:
            if timeout is not socket._GLOBAL_DEFAULT_TIMEOUT:sock.settimeout(timeout)
            if source_address:sock.bind(source_address)
            sock.connect(target)
            return sock
        except OSError as error:
            failure = error;sock.close()
    raise failure or OSError('NO_IPV4_ADDRESS')


class _IPv4Connection(http.client.HTTPSConnection):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._create_connection = _connect_ipv4


class _IPv4Https(urllib.request.HTTPSHandler):
    def https_open(self, request):
        return self.do_open(_IPv4Connection, request, context=self._context)


class FyersRest:
    def __init__(self, app, token, *, send_enabled=False, opener=None):
        if not APP.fullmatch(app) or not re.fullmatch(r'[A-Za-z0-9_.-]{20,16384}',token):raise ValueError('INVALID_TRADING_CREDENTIALS')
        self._auth=app+':'+token;self.send_enabled=send_enabled is True
        self._opener=opener or urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect(),_IPv4Https())
        self._lock=threading.RLock();self._cache={};self._last_write=0;self.last_detail=''
        self._seen=[];self._seen_lock=threading.Lock();self._reported=time.monotonic()
    def _tally(self,path,error=None):
        """Read-only bookkeeping: how many requests this server sent to FYERS in the last minute, and any 429 refusals.
        It only prints; it never changes what is sent. One summary line a minute: FYERS_REQUESTS."""
        try:
            now=time.monotonic()
            with self._seen_lock:
                if error is None:self._seen.append((now,path))
                self._seen=[x for x in self._seen if now-x[0]<60]
                due=error is None and now-self._reported>=60
                if due:
                    self._reported=now;counts={}
                    for _,name in self._seen:counts[name]=counts.get(name,0)+1
            if error==429:print('FYERS_429 %s'%path,flush=True)
            if error is None and due:print('FYERS_REQUESTS last 60s total=%d %s'%(sum(counts.values()),' '.join('%s=%d'%(k,v) for k,v in sorted(counts.items()))),flush=True)
        except Exception:pass
    def _request(self, method, path, data=None, params=None):
        reads={'/profile','/funds','/orders','/positions'}
        market={'/history','/quotes','/options-chain-v3','/marketStatus','/history/fno/expired/expiry-dates','/history/fno/expired/historical-data'}
        if method=='GET':
            if path not in reads|market:raise ValueError('BROKER_ROUTE_NOT_ALLOWED')
        elif method not in ('POST','PATCH','DELETE') or path!='/orders/sync' or self.send_enabled is not True:
            raise ValueError('FYERS_SEND_DISABLED')
        root=DATA if path in market else API
        url=root+path+('?' + urllib.parse.urlencode(params) if params else '')
        raw=None if data is None else json.dumps(data,allow_nan=False).encode()
        request=urllib.request.Request(url,raw,method=method,headers={'Authorization':self._auth,'Accept':'application/json','Content-Type':'application/json','version':'3','User-Agent':'IOM-owned-execution/1'})
        self._tally(path)
        try:
            with self._opener.open(request,timeout=8) as response:
                raw=response.read(2_000_001)
                if len(raw)>2_000_000:raise ValueError('BROKER_RESPONSE_TOO_LARGE')
                value=json.loads(raw)
        except (OSError,ValueError,urllib.error.URLError) as error:
            self._tally(path,getattr(error,'code',None))
            self.last_detail=''
            if path=='/orders/sync' or (method=='GET' and path in ('/history/fno/expired/expiry-dates','/history/fno/expired/historical-data')):
                # Keep FYERS's own short reason (no sign-in details) so a failed request can be understood. Read-only note; it never changes what is sent.
                try:
                    code=getattr(error,'code',None);body=error.read(400).decode('utf-8','replace') if hasattr(error,'read') else ''
                    message=str(json.loads(body).get('message',''))[:120] if body[:1]=='{' else ''
                    self.last_detail=re.sub(r'[^A-Za-z0-9 ,.:_/-]','',('HTTP %s %s'%(code,message) if code else type(error).__name__+' '+str(getattr(error,'reason',''))))[:160]
                except Exception:self.last_detail=type(error).__name__
            raise ValueError('BROKER_REQUEST_UNAVAILABLE_RECONCILE') from None
        if not isinstance(value,dict) or value.get('s')!='ok':raise ValueError('BROKER_REQUEST_REJECTED_RECONCILE')
        # FYERS sends two different numbers: `id` is the order id used by the order book, modify and cancel,
        # and `id_fyers` is a separate FYERS reference. Use `id`; fall back to `id_fyers` only when `id` is absent.
        if method!='GET':
            if not value.get('id') and isinstance(value.get('id_fyers'),str):value={**value,'id':value['id_fyers']}
        return value
    def _read(self,path,ttl=0):
        with self._lock:
            prior=self._cache.get(path)
            if prior and time.monotonic()-prior[0]<ttl:return prior[1]
            value=self._request('GET',path);self._cache[path]=(time.monotonic(),value);return value
    def get_profile(self):return self._read('/profile',15)
    def funds(self):return self._read('/funds',0)
    def orderbook(self):return self._read('/orders',.5)
    def positions(self):return self._read('/positions',.5)
    def market_status(self):return self._read('/marketStatus',5)
    def market(self,path,params):return self._request('GET',path,params=params)
    def _write(self,method,data):
        with self._lock:
            if self.send_enabled is not True:raise ValueError('FYERS_SEND_DISABLED')
            # Limit writes to about six per second across entries, stops and exits.
            delay=.15-(time.monotonic()-self._last_write)
            if delay>0:time.sleep(delay)
            self._last_write=time.monotonic();self._cache.clear()
            return self._request(method,'/orders/sync',data)
    def place_order(self,*,data):return self._write('POST',data)
    def cancel_order(self,*,data):return self._write('DELETE',data)
    def modify_order(self,*,data):return self._write('PATCH',data)
