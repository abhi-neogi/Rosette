"""Who is making a request, and what they may use.

A request is signed in by the `rosette_session` cookie (the web app) or an `Authorization: Bearer` token (the phone
apps). Files the apps open by address (audio, PDFs) carry a signed media key instead (`?mk=`, see accounts).
Every endpoint that touches someone's data depends on `current_user`, and every query is scoped to that user's id.

Special features are privileges: admins have them, an admin can grant one to anyone, and later a plan can include
them (billing then only sets the plan).
"""

import re
import time
from dataclasses import dataclass, field
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from . import accounts
from .api import deps
from .models import UserRow

SESSION_COOKIE = "rosette_session"

FEATURES: dict[str, dict] = {
    "split_book": {
        "name": "Split a book",
        "about": "Upload a book of pieces and add each piece to the library separately.",
        "roles": {"admin"},
        "plans": set(),
    },
    "rate_pieces": {
        "name": "Rate pieces",
        "about": "Record a whole piece and have it rated against the score, bar by bar; save recordings.",
        "roles": {"admin"},
        "plans": set(),
    },
    "learning_mode": {
        "name": "Learning mode",
        "about": "Play a few bars of a piece several times in one recording and get an analysis of the whole session.",
        "roles": {"admin"},
        "plans": set(),
    },
}


@dataclass(frozen=True)
class User:
    id: str
    name: str
    role: str = "user"
    grants: frozenset[str] = field(default_factory=frozenset)
    plan: str | None = None
    plan_ends: int | None = None

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"

    def plan_active(self) -> bool:
        return bool(self.plan) and (not self.plan_ends or self.plan_ends > time.time() * 1000)

    def can(self, feature: str) -> bool:
        f = FEATURES.get(feature)
        if not f:
            return False
        return self.role in f["roles"] or feature in self.grants or (self.plan_active() and self.plan in f["plans"])

    @property
    def features(self) -> list[str]:
        return sorted(f for f in FEATURES if self.can(f))

    @classmethod
    def of(cls, u: UserRow) -> "User":
        return cls(id=u.id, name=u.name or u.username, role=u.role, grants=frozenset(u.grants or []), plan=u.plan,
                   plan_ends=u.plan_ends)  # fmt: skip


def request_token(request: Request) -> str | None:
    auth = request.headers.get("authorization") or ""
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return request.cookies.get(SESSION_COOKIE)


# The only addresses a media key opens: reading a file (never data, never a change)
MEDIA_PATH = re.compile(
    r"^/api/(recordings/[^/]+/audio|books/[^/]+/file|shared-books/[^/]+/file|pieces/[^/]+/(score|readings/\d+))$"
)


def current_row(request: Request, db: Annotated[Session, Depends(deps.db)]) -> UserRow:
    """FastAPI dependency: the signed-in account (401 if nobody is signed in)."""
    u = accounts.user_for_token(db, request_token(request))
    key = request.query_params.get("mk")
    if not u and key and request.method in ("GET", "HEAD") and MEDIA_PATH.match(request.url.path):
        u = accounts.user_for_media_key(db, request.app.state.secret, key)
    if not u:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Please sign in.")
    return u


def current_user(row: Annotated[UserRow, Depends(current_row)]) -> User:
    """FastAPI dependency: the user making this request."""
    return User.of(row)


def require(feature: str):
    """FastAPI dependency: the user, if they have this feature (403 otherwise)."""

    def dep(me: Annotated[User, Depends(current_user)]) -> User:
        if not me.can(feature):
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"{FEATURES[feature]['name']} isn't on your account.")
        return me

    return dep


def require_admin(me: Annotated[User, Depends(current_user)]) -> User:
    if not me.is_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only admins can do that.")
    return me
