"""Accounts: passwords, sign-in sessions, the master admin and Google sign-in.

Passwords are stored as PBKDF2-SHA256 with a random salt (the same format as the original app). A sign-in gives the
browser a random token in an HttpOnly cookie; the database keeps only its SHA-256 hash.
"""

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import ssl
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import Settings
from .models import AuthSession, UserRow, now_ms

PBKDF2_ROUNDS = 390_000
USERNAME_RE = re.compile(r"^[a-zA-Z0-9_.-]{3,32}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
LEVELS = ("Beginner", "Intermediate", "Advanced", "Professional")
ADMIN_ID = "local"  # the master admin owns the data made before accounts existed (stored under "local")


class AccountError(ValueError):
    """A problem to show the person (wrong password, name taken...)."""


# ---------- passwords ----------
def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF2_ROUNDS)
    return f"pbkdf2_sha256${PBKDF2_ROUNDS}${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def check_password(password: str, stored: str | None) -> bool:
    try:
        algo, rounds, salt, want = (stored or "").split("$")
        if algo != "pbkdf2_sha256":
            return False
        dk = hashlib.pbkdf2_hmac("sha256", password.encode(), base64.b64decode(salt), int(rounds))
        return hmac.compare_digest(dk, base64.b64decode(want))
    except (ValueError, TypeError):
        return False


def password_problem(password: object) -> str | None:
    if not isinstance(password, str) or len(password) < 8:
        return "Password needs at least 8 characters."
    if len(password) > 200:
        return "Password is too long."
    return None


# ---------- too many wrong passwords ----------
class Throttle:
    """After `limit` wrong passwords for one name, or from one address, within `window` seconds: wait.
    In memory (one server); a shared store (Redis) when there are several."""

    def __init__(self, limit: int = 8, window: int = 900):
        self.limit, self.window = limit, window
        self.hits: dict[str, list[float]] = {}
        self.lock = threading.Lock()

    def _recent(self, key: str) -> list[float]:
        t = time.time()
        self.hits[key] = [x for x in self.hits.get(key, []) if t - x < self.window]
        return self.hits[key]

    def blocked(self, *keys: str) -> bool:
        with self.lock:
            return any(len(self._recent(k)) >= self.limit for k in keys)

    def fail(self, *keys: str) -> None:
        with self.lock:
            for k in keys:
                self._recent(k).append(time.time())

    def clear(self, *keys: str) -> None:
        with self.lock:
            for k in keys:
                self.hits.pop(k, None)


# ---------- finding and making users ----------
def find_by_login(db: Session, ident: str) -> UserRow | None:
    """By username (any case) or email."""
    ident = (ident or "").strip().lower()
    if not ident:
        return None
    return db.scalar(select(UserRow).where((UserRow.username_key == ident) | (UserRow.email == ident)))


def unique_username(db: Session, wanted: str) -> str:
    base = re.sub(r"[^a-zA-Z0-9_.-]", "", wanted or "")[:28] or "player"
    if len(base) < 3:
        base = (base + "player")[:8]
    name, n = base, 2
    while db.scalar(select(UserRow.id).where(UserRow.username_key == name.lower())):
        name = f"{base}{n}"
        n += 1
    return name


def clean_email(email: str | None) -> str | None:
    email = (email or "").strip().lower()
    if not email:
        return None
    if len(email) > 254 or not EMAIL_RE.match(email):
        raise AccountError("That email address doesn't look right.")
    return email


def register(db: Session, username: str, email: str | None, password: str, name: str = "") -> UserRow:
    username = (username or "").strip()
    if not USERNAME_RE.match(username):
        raise AccountError("Username: 3–32 letters, numbers, dots, dashes or underscores.")
    mail = clean_email(email)
    if problem := password_problem(password):
        raise AccountError(problem)
    if db.scalar(select(UserRow.id).where(UserRow.username_key == username.lower())):
        raise AccountError("That username is taken.")
    if mail and db.scalar(select(UserRow.id).where(UserRow.email == mail)):
        raise AccountError("An account with that email already exists. Log in instead.")
    u = UserRow(
        username=username, username_key=username.lower(), email=mail, name=(name or "").strip()[:80] or username,
        role="user", password_hash=hash_password(password), grants=[], profile={"instrument": "Classical guitar"},
        last_login=now_ms(),
    )  # fmt: skip
    db.add(u)
    db.commit()
    return u


def login(db: Session, throttle: Throttle, ident: str, password: str, address: str) -> UserRow:
    key = "u:" + (ident or "").strip().lower()
    if throttle.blocked(key, "ip:" + address):
        raise AccountError("Too many tries. Wait 15 minutes and try again.")
    u = find_by_login(db, ident)
    if not u or u.deleted_at or not check_password(password or "", u.password_hash):
        throttle.fail(key, "ip:" + address)
        if u and not u.password_hash and u.google_sub and not u.deleted_at:
            raise AccountError("This account signs in with Google.")
        raise AccountError("Wrong username or password.")
    if u.disabled:
        raise AccountError("This account is turned off. Ask the site admin.")
    throttle.clear(key)
    u.last_login = now_ms()
    db.commit()
    return u


def ensure_admin(db: Session, settings: Settings) -> str | None:
    """Make sure the master admin exists (id "local", so the data made before accounts is theirs).
    -> a note to print, or None."""
    if db.get(UserRow, ADMIN_ID):
        return None
    password = settings.admin_password or secrets.token_urlsafe(12)
    username = (
        "admin"
        if not db.scalar(select(UserRow.id).where(UserRow.username_key == "admin"))
        else "admin-" + secrets.token_hex(2)
    )
    db.add(UserRow(id=ADMIN_ID, username=username, username_key=username, email=None, name="Admin", role="admin",
                   password_hash=hash_password(password), grants=[],
                   profile={"instrument": "Classical guitar"}))  # fmt: skip
    db.commit()
    if settings.admin_password:
        return f"Created the master admin account (username: {username}, password from ROSETTE_ADMIN_PASSWORD)."
    path = Path(settings.data_dir) / "admin-password.txt"
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(
            f"Rosette master admin\nusername: {username}\npassword: {password}\n\n"
            "Change the password on your Profile page after you sign in, then delete this file.\n"
        )
    return f"Created the master admin account. Its sign-in details are in {path}"


# ---------- sessions ----------
def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def start_session(db: Session, user: UserRow, settings: Settings, user_agent: str = "") -> str:
    """-> the token to give the browser (only its hash is kept)."""
    token = secrets.token_urlsafe(32)
    t = now_ms()
    db.add(AuthSession(token_hash=_hash(token), user_id=user.id, created_at=t, last_seen=t,
                       expires_at=t + settings.session_days * 86_400_000, user_agent=user_agent[:200]))  # fmt: skip
    db.commit()
    return token


def user_for_token(db: Session, token: str | None) -> UserRow | None:
    if not token or len(token) > 200:
        return None
    s = db.get(AuthSession, _hash(token))
    t = now_ms()
    if not s or s.expires_at < t:
        return None
    u = db.get(UserRow, s.user_id)
    if not u or u.disabled or u.deleted_at:
        return None
    if t - s.last_seen > 3_600_000:  # note activity at most hourly (no write on every request)
        s.last_seen = t
        db.commit()
    return u


# ---------- media links ----------
# Audio players, PDF viewers and download links fetch files by address, so they can't send the app's token in a
# header. The app gets a media key instead: tied to its sign-in (it stops working when that ends), only good for
# reading files (see auth.MEDIA_PATH), and only for a day. It's signed with the server's secret.
MEDIA_KEY_HOURS = 24


def load_secret(settings: Settings) -> bytes:
    """The server's signing secret: ROSETTE_SECRET_KEY, or a random one kept in data_dir/secret-key."""
    if settings.secret_key:
        return settings.secret_key.encode()
    path = Path(settings.data_dir) / "secret-key"
    if not path.is_file():
        path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(secrets.token_urlsafe(48))
    return path.read_text().strip().encode()


def _sign(secret: bytes, msg: str) -> str:
    return base64.urlsafe_b64encode(hmac.new(secret, msg.encode(), hashlib.sha256).digest()[:24]).decode().rstrip("=")


def media_key(secret: bytes, token: str, hours: int = MEDIA_KEY_HOURS) -> str:
    """A signed, expiring key for the sign-in whose token this is."""
    msg = f"{_hash(token)}.{int(time.time()) + hours * 3600}"
    return f"{msg}.{_sign(secret, msg)}"


def user_for_media_key(db: Session, secret: bytes, key: str | None) -> UserRow | None:
    parts = (key or "").split(".")
    if len(parts) != 3 or len(key or "") > 200:
        return None
    session_hash, expires, sig = parts
    if not hmac.compare_digest(sig, _sign(secret, f"{session_hash}.{expires}")):
        return None
    if not expires.isdigit() or int(expires) < time.time():
        return None
    s = db.get(AuthSession, session_hash)
    if not s or s.expires_at < now_ms():
        return None
    u = db.get(UserRow, s.user_id)
    return None if not u or u.disabled or u.deleted_at else u


def end_session(db: Session, token: str | None) -> None:
    if token:
        s = db.get(AuthSession, _hash(token))
        if s:
            db.delete(s)
            db.commit()


def end_all_sessions(db: Session, user_id: str) -> None:
    for s in db.scalars(select(AuthSession).where(AuthSession.user_id == user_id)):
        db.delete(s)
    db.commit()


def count_admins(db: Session) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(UserRow)
            .where(UserRow.role == "admin", UserRow.disabled.is_(False), UserRow.deleted_at.is_(None))
        )
        or 0
    )


# ---------- Google sign-in (OAuth 2.0 authorization code + OpenID Connect) ----------
def google_config(settings: Settings) -> dict | None:
    """Client id and secret from settings, or the JSON file Google Cloud Console lets you download."""
    if settings.google_client_id and settings.google_client_secret:
        return {"client_id": settings.google_client_id, "client_secret": settings.google_client_secret}
    try:
        raw = json.loads((Path(settings.data_dir) / "google-oauth.json").read_text())
        raw = raw.get("web") or raw.get("installed") or raw
        if raw.get("client_id") and raw.get("client_secret"):
            return {"client_id": raw["client_id"], "client_secret": raw["client_secret"]}
    except (OSError, ValueError, AttributeError):
        pass
    return None


class PendingSignIns:
    """state -> what to do when Google sends the person back. In memory: a sign-in started before a restart just
    has to be started again."""

    def __init__(self):
        self.items: dict[str, dict] = {}
        self.lock = threading.Lock()

    def add(self, mode: str, user_id: str | None, next_url: str) -> str:
        state = secrets.token_urlsafe(24)
        t = time.time()
        with self.lock:
            for k in [k for k, v in self.items.items() if v["expires"] < t]:
                del self.items[k]
            self.items[state] = {"mode": mode, "uid": user_id, "next": next_url, "expires": t + 600}
        return state

    def take(self, state: str | None) -> dict | None:
        with self.lock:
            p = self.items.pop(state or "", None)
        return p if p and p["expires"] > time.time() else None


def google_auth_url(cfg: dict, redirect_uri: str, state: str) -> str:
    return "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode({
        "client_id": cfg["client_id"], "redirect_uri": redirect_uri, "response_type": "code",
        "scope": "openid email profile", "state": state, "prompt": "select_account",
    })  # fmt: skip


def _ssl_context() -> ssl.SSLContext:
    try:
        import certifi  # type: ignore[import-not-found]

        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def google_identity(cfg: dict, redirect_uri: str, code: str) -> dict:
    """Swap the code Google sent back for the person's verified identity -> {sub, email, name}."""
    body = urllib.parse.urlencode({
        "code": code, "client_id": cfg["client_id"], "client_secret": cfg["client_secret"],
        "redirect_uri": redirect_uri, "grant_type": "authorization_code",
    }).encode()  # fmt: skip
    try:
        req = urllib.request.Request("https://oauth2.googleapis.com/token", data=body,
                                     headers={"Content-Type": "application/x-www-form-urlencoded"})  # fmt: skip
        with urllib.request.urlopen(req, timeout=15, context=_ssl_context()) as r:
            tokens = json.load(r)
        # Google checks the ID token's signature and expiry at this endpoint
        q = urllib.parse.urlencode({"id_token": tokens["id_token"]})
        with urllib.request.urlopen(
            "https://oauth2.googleapis.com/tokeninfo?" + q, timeout=15, context=_ssl_context()
        ) as r:
            info = json.load(r)
    except Exception as e:  # network, bad code...
        raise AccountError(f"Google sign-in failed ({e.__class__.__name__}).") from None
    if info.get("aud") != cfg["client_id"] or info.get("iss") not in (
        "accounts.google.com",
        "https://accounts.google.com",
    ):
        raise AccountError("Google sign-in failed (the token was not for this app).")
    if str(info.get("email_verified")).lower() != "true":
        raise AccountError("Your Google email address isn't verified.")
    return {"sub": info["sub"], "email": (info.get("email") or "").lower(), "name": info.get("name") or ""}


def google_login(db: Session, ident: dict) -> UserRow:
    """Find or make the account for a Google identity."""
    u = db.scalar(select(UserRow).where(UserRow.google_sub == ident["sub"]))
    if u:
        if u.disabled or u.deleted_at:
            raise AccountError("This account is turned off. Ask the site admin.")
        u.last_login = now_ms()
        db.commit()
        return u
    # A password account with the same email is never joined automatically: anyone can type any email when
    # signing up. The owner signs in with their password and links Google on their profile.
    if ident["email"] and db.scalar(select(UserRow.id).where(UserRow.email == ident["email"])):
        raise AccountError(
            f"An account with {ident['email']} already exists. Sign in with your password, "
            "then use “Link Google” on your Profile page."
        )
    u = UserRow(username=(n := unique_username(db, ident["email"].split("@")[0])), username_key=n.lower(),
                email=ident["email"] or None, name=(ident["name"] or n)[:80], role="user", password_hash=None,
                google_sub=ident["sub"], grants=[], profile={"instrument": "Classical guitar"},
                last_login=now_ms())  # fmt: skip
    db.add(u)
    db.commit()
    return u


def google_link(db: Session, user_id: str, ident: dict) -> None:
    other = db.scalar(select(UserRow).where(UserRow.google_sub == ident["sub"]))
    if other and other.id != user_id:
        raise AccountError("That Google account is already used by another account here.")
    u = db.get(UserRow, user_id)
    if not u:
        raise AccountError("Sign in again, then link Google.")
    u.google_sub = ident["sub"]
    if not u.email and ident["email"] and not db.scalar(select(UserRow.id).where(UserRow.email == ident["email"])):
        u.email = ident["email"]
    db.commit()
