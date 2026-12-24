"""Opt-in HTTPS access for a single disposable Render rehearsal, never a site login."""
import base64
import binascii
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import re

HOST_RE = re.compile(r'alegria-mailman-pr[1-9][0-9]{0,5}(?:-[a-z0-9]{1,24}){0,2}\.onrender\.com')
USER = 'recette'
MAX_LIFETIME = timedelta(hours=4)


@dataclass(frozen=True)
class Access:
    hostname: str
    expires: datetime
    verifier: str

    def allowed(self, host, forwarded_proto, authorization, now):
        if host != self.hostname or forwarded_proto != 'https' or now >= self.expires:
            return False
        if not isinstance(authorization, str) or authorization[:6].lower() != 'basic ' or len(authorization) > 220:
            return False
        try:
            user, password = base64.b64decode(authorization[6:], validate=True).split(b':', 1)
        except (binascii.Error, ValueError):
            return False
        return (user == USER.encode() and 32 <= len(password) <= 100 and
                hmac.compare_digest(hashlib.sha256(password).hexdigest(), self.verifier))


def from_env(env, now):
    keys = ('ALEGRIA_REHEARSAL_HOST', 'ALEGRIA_REHEARSAL_VERIFIER', 'ALEGRIA_REHEARSAL_EXPIRES_UTC')
    if not any(key in env for key in keys) and 'RENDER' not in env:
        return None
    hostname, verifier, expires = (env.get(key, '') for key in keys)
    if (not HOST_RE.fullmatch(hostname) or env.get('RENDER_EXTERNAL_HOSTNAME') != hostname
            or not re.fullmatch('[0-9a-f]{64}', verifier)
            or not re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ', expires)):
        raise ValueError('Hosted Mailman rehearsal has no proven target, verifier or expiry')
    stop = datetime.strptime(expires, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)
    if not now < stop <= now + MAX_LIFETIME:
        raise ValueError('Hosted Mailman rehearsal must expire in at most four hours')
    return Access(hostname, stop, verifier)
