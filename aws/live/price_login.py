"""Connect live prices: start the server's own market-data sign-in from the app.

The existing price service on this server already creates the FYERS sign-in link
(only for requests from this server itself) and receives FYERS's answer. This
module only asks it for the link and checks the link before passing it on. It
holds no secret, receives no sign-in code and can send no order.
"""
import json
import re
import urllib.error
import urllib.request
from urllib.parse import parse_qs, urlsplit
from account_connect import NoRedirect

LOCAL = 'http://127.0.0.1:3700/internal/fyers/login'
CALLBACK = 'https://api.optionsmentor.in/api/fyers/callback'
HOSTS = {'api-t1.fyers.in', 'api.fyers.in'}
INDEX = 'NSE:NIFTY50-INDEX'
UNKNOWN = 'PRICE_SIGN_IN_ANSWER_NOT_RECOGNISED'


def checked(link):
    """Only a plain FYERS sign-in link that returns to this server is allowed."""
    if not isinstance(link, str) or not 20 < len(link) <= 2000 or re.search(r'[\s<>"\'\\]', link):
        raise ValueError(UNKNOWN)
    parts = urlsplit(link)
    query = parse_qs(parts.query, keep_blank_values=True)
    if (parts.scheme != 'https' or parts.netloc not in HOSTS or parts.fragment or
            not re.fullmatch(r'/api/v\d/generate-authcode', parts.path) or
            set(query) - {'client_id', 'redirect_uri', 'response_type', 'state', 'nonce', 'scope'} or
            any(len(values) != 1 for values in query.values()) or
            query.get('redirect_uri') != [CALLBACK] or query.get('response_type') != ['code'] or
            not query.get('state', [''])[0] or
            not re.fullmatch(r'[A-Za-z0-9]{4,40}-\d{3}', query.get('client_id', [''])[0])):
        raise ValueError(UNKNOWN)
    return link


def link_in(status, location, body):
    """A redirect, a JSON answer or a bare link. Anything else is refused."""
    if status in (301, 302, 303, 307):
        return checked(location)
    if status != 200:
        raise ValueError('PRICE_SIGN_IN_SERVICE_REFUSED')
    text = body.decode('utf-8', 'replace').strip()
    if text.startswith('{'):
        try:
            data = json.loads(text)
        except ValueError:
            raise ValueError(UNKNOWN) from None
        found = [data[key] for key in ('loginUrl', 'url', 'login_url') if isinstance(data.get(key), str)]
        if len(found) != 1:
            raise ValueError(UNKNOWN)
        return checked(found[0])
    return checked(text)


class PriceSignIn:
    def __init__(self, feed, opener=None):
        self.feed = feed
        self.opener = opener or urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def start(self):
        try:
            try:
                response = self.opener.open(urllib.request.Request(LOCAL), timeout=8)
            except urllib.error.HTTPError as error:
                response = error  # A redirect is not followed; its address is read.
            with response:
                status, location, body = response.status, response.headers.get('Location'), response.read(20001)
        except (OSError, urllib.error.URLError):
            raise ValueError('PRICE_SIGN_IN_SERVICE_NOT_REACHABLE') from None
        if len(body) > 20000:
            raise ValueError(UNKNOWN)
        return {'priceLoginUrl': link_in(status, location, body)}

    def summary(self):
        """True only while a fresh NIFTY price is actually arriving."""
        try:
            return {'receiving': INDEX in self.feed._read()}
        except Exception:
            return {'receiving': False}
