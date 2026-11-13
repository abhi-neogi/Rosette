"""Signing in and out, and your own account.

    GET    /api/auth/options                   { google, signup }: what the sign-in page offers
    POST   /api/auth/register                  { username, email, password, name }   -> signed in
    POST   /api/auth/login                     { username (or email), password }      -> signed in
    POST   /api/auth/logout
    GET    /api/auth/google/start?mode=login|link&next=/path   -> Google
    GET    /api/auth/google/callback           <- Google; signs in (or links) and goes back to the app
    GET    /api/me                             who is signed in (401 if nobody)
    PATCH  /api/me                             { name, email, profile: { instrument, level, bio, favourites } }
    POST   /api/me/password                    { current, new }: signs out everywhere else
    POST   /api/me/unlink-google

Sign-in sets an HttpOnly, SameSite=Lax cookie (Secure over https). The server keeps only a hash of its token.

The phone apps send `X-Rosette-Client: app`: sign-in then also returns the token (`token`), which they keep and send
as `Authorization: Bearer`, and /api/me returns a `mediaKey` for the files they open by address.
"""

import urllib.parse
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import accounts
from ..accounts import AccountError
from ..auth import FEATURES, SESSION_COOKIE, User, current_row, request_token
from ..config import Settings
from ..models import UserRow
from . import deps

router = APIRouter(tags=["account"])

Db = Annotated[Session, Depends(deps.db)]
Cfg = Annotated[Settings, Depends(deps.settings)]
Row = Annotated[UserRow, Depends(current_row)]


def public_user(u: UserRow) -> dict[str, Any]:
    """What the app may see about an account."""
    me = User.of(u)
    return {
        "id": u.id, "username": u.username, "email": u.email or "", "name": u.name or u.username, "role": u.role,
        "hasPassword": bool(u.password_hash), "google": bool(u.google_sub), "profile": u.profile or {},
        "features": me.features, "grants": sorted(u.grants or []), "plan": u.plan if me.plan_active() else None,
        "created": u.created_at, "lastLogin": u.last_login, "disabled": u.disabled,
    }  # fmt: skip


def base_url(request: Request, settings: Settings) -> str:
    return (settings.public_url or str(request.base_url)).rstrip("/")


def set_cookie(response: Response, token: str, request: Request, settings: Settings) -> None:
    response.set_cookie(
        SESSION_COOKIE, token, max_age=settings.session_days * 86400, httponly=True, samesite="lax", path="/",
        secure=base_url(request, settings).startswith("https://"),
    )  # fmt: skip


def is_app(request: Request) -> bool:
    return request.headers.get("x-rosette-client") == "app"


def sign_in(db: Session, u: UserRow, request: Request, response: Response, settings: Settings) -> dict:
    """Starts a session. -> the signed-in user, plus the token and a media key for the apps."""
    token = accounts.start_session(db, u, settings, request.headers.get("user-agent", ""))
    if is_app(request):
        return {**public_user(u), "token": token, "mediaKey": accounts.media_key(request.app.state.secret, token)}
    set_cookie(response, token, request, settings)
    return public_user(u)


def address(request: Request) -> str:
    return request.client.host if request.client else "?"


def safe_next(path: str | None) -> str:
    """Only a path on this site (never //evil.example or https://...)."""
    path = path or "/"
    return path if path.startswith("/") and not path.startswith("//") and "\\" not in path else "/"


def throttle(request: Request) -> accounts.Throttle:
    return request.app.state.throttle


class RegisterIn(BaseModel):
    username: str = Field(max_length=64)
    email: str = Field("", max_length=254)
    password: str = Field(max_length=400)
    name: str = Field("", max_length=200)


class LoginIn(BaseModel):
    username: str = Field(max_length=254)
    password: str = Field(max_length=400)


class ProfileIn(BaseModel):
    instrument: str | None = Field(None, max_length=60)
    level: str | None = Field(None, max_length=20)
    bio: str | None = Field(None, max_length=600)
    favourites: str | None = Field(None, max_length=200)


class MeIn(BaseModel):
    name: str | None = Field(None, max_length=80)
    email: str | None = Field(None, max_length=254)
    profile: ProfileIn | None = None


class PasswordIn(BaseModel):
    current: str = Field("", max_length=400)
    new: str = Field(max_length=400)


def problem(e: AccountError) -> HTTPException:
    return HTTPException(status.HTTP_400_BAD_REQUEST, str(e))


@router.get("/api/auth/options")
def options(settings: Cfg) -> dict:
    return {"google": accounts.google_config(settings) is not None, "signup": settings.allow_signup}


@router.post("/api/auth/register")
def register(body: RegisterIn, request: Request, response: Response, db: Db, settings: Cfg) -> dict:
    if not settings.allow_signup:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "New accounts can't be made here. Ask the site admin.")
    try:
        u = accounts.register(db, body.username, body.email, body.password, body.name)
    except AccountError as e:
        raise problem(e) from None
    return sign_in(db, u, request, response, settings)


@router.post("/api/auth/login")
def login(body: LoginIn, request: Request, response: Response, db: Db, settings: Cfg) -> dict:
    try:
        u = accounts.login(db, throttle(request), body.username, body.password, address(request))
    except AccountError as e:
        raise problem(e) from None
    return sign_in(db, u, request, response, settings)


@router.post("/api/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, response: Response, db: Db) -> None:
    accounts.end_session(db, request_token(request))
    response.delete_cookie(SESSION_COOKIE, path="/")


@router.get("/api/me")
def me(u: Row, request: Request) -> dict:
    token = request_token(request)
    if is_app(request) and token:
        return {**public_user(u), "mediaKey": accounts.media_key(request.app.state.secret, token)}
    return public_user(u)


@router.patch("/api/me")
def update_me(body: MeIn, u: Row, db: Db) -> dict:
    if body.name is not None:
        u.name = body.name.strip()[:80] or u.username
    if body.email is not None:
        try:
            mail = accounts.clean_email(body.email)
        except AccountError as e:
            raise problem(e) from None
        if mail and db.scalar(select(UserRow.id).where(UserRow.email == mail, UserRow.id != u.id)):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Another account uses that email.")
        u.email = mail
    if body.profile is not None:
        p = dict(u.profile or {})
        for k, v in body.profile.model_dump(exclude_unset=True).items():
            p[k] = (v or "").strip()
        if p.get("level") and p["level"] not in accounts.LEVELS:
            p["level"] = ""
        u.profile = p
    db.commit()
    return public_user(u)


@router.post("/api/me/password")
def change_password(body: PasswordIn, request: Request, response: Response, u: Row, db: Db, settings: Cfg) -> dict:
    if u.password_hash and not accounts.check_password(body.current, u.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Your current password is wrong.")
    if p := accounts.password_problem(body.new):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, p)
    u.password_hash = accounts.hash_password(body.new)
    db.commit()
    accounts.end_all_sessions(db, u.id)  # signed out everywhere else...
    return sign_in(db, u, request, response, settings)  # ...but still here (the app gets a new token)


@router.post("/api/me/unlink-google")
def unlink_google(u: Row, db: Db) -> dict:
    if not u.password_hash:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Set a password first, or you won't be able to sign in.")
    u.google_sub = None
    db.commit()
    return public_user(u)


# ---------- Google ----------
def pending(request: Request) -> accounts.PendingSignIns:
    return request.app.state.google_pending


def redirect_uri(request: Request, settings: Settings) -> str:
    return base_url(request, settings) + "/api/auth/google/callback"


def back_to(path: str, **q: str) -> RedirectResponse:
    return RedirectResponse(path + ("?" + urllib.parse.urlencode(q) if q else ""), status.HTTP_303_SEE_OTHER)


@router.get("/api/auth/google/start")
def google_start(
    request: Request, db: Db, settings: Cfg, mode: Annotated[str, Query(max_length=8)] = "login",
    next: Annotated[str, Query(max_length=300)] = "/",
) -> RedirectResponse:  # fmt: skip
    cfg = accounts.google_config(settings)
    if not cfg:
        return back_to("/login", error="Google sign-in isn't set up on this server yet.")
    u = accounts.user_for_token(db, request_token(request)) if mode == "link" else None
    if mode == "link" and not u:
        return back_to("/login", next="/profile")
    state = pending(request).add("link" if u else "login", u.id if u else None, safe_next(next))
    return RedirectResponse(
        accounts.google_auth_url(cfg, redirect_uri(request, settings), state), status.HTTP_303_SEE_OTHER
    )


@router.get("/api/auth/google/callback")
def google_callback(
    request: Request, db: Db, settings: Cfg, state: str = "", code: str = "", error: str = ""
) -> RedirectResponse:
    p = pending(request).take(state)
    back = "/profile" if p and p["mode"] == "link" else "/login"
    if not p:
        return back_to(back, error="Google sign-in expired. Please try again.")
    if error or not code:
        return back_to(back, error="Google sign-in was cancelled.")
    cfg = accounts.google_config(settings)
    try:
        if not cfg:
            raise AccountError("Google sign-in isn't set up on this server yet.")
        ident = accounts.google_identity(cfg, redirect_uri(request, settings), code)
        if p["mode"] == "link":
            accounts.google_link(db, p["uid"], ident)
            return back_to("/profile", linked="1")
        u = accounts.google_login(db, ident)
    except AccountError as e:
        return back_to(back, error=str(e))
    r = back_to(p["next"])
    sign_in(db, u, request, r, settings)
    return r


@router.get("/api/features")
def features() -> dict:
    """The special features there are (for the admin page)."""
    return {k: {"name": f["name"], "about": f["about"], "roles": sorted(f["roles"])} for k, f in FEATURES.items()}
