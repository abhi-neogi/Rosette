"""Who is making a request, and what they may use.

Accounts arrive in a later module. Until then every request belongs to one local user (the owner of this
machine, an admin), but all data is already stored per user, so adding real logins only changes this file
(and adds the login endpoints).

Special features are privileges: for now admins have them; later they can come with a plan or be granted.
"""

from dataclasses import dataclass, field
from typing import Annotated

from fastapi import Depends, HTTPException, status

FEATURES: dict[str, dict] = {
    "rate_pieces": {
        "name": "Rate pieces",
        "about": "Record a whole piece and have it rated against the score, bar by bar; save recordings.",
        "roles": {"admin"},
    },
}


@dataclass(frozen=True)
class User:
    id: str
    name: str
    role: str = "user"
    grants: frozenset[str] = field(default_factory=frozenset)

    def can(self, feature: str) -> bool:
        f = FEATURES.get(feature)
        return bool(f) and (self.role in f["roles"] or feature in self.grants)

    @property
    def features(self) -> list[str]:
        return sorted(f for f in FEATURES if self.can(f))


LOCAL_USER = User(id="local", name="Me", role="admin")


def current_user() -> User:
    """FastAPI dependency: the user making this request."""
    return LOCAL_USER


def require(feature: str):
    """FastAPI dependency: the user, if they have this feature (403 otherwise)."""

    def dep(me: Annotated[User, Depends(current_user)]) -> User:
        if not me.can(feature):
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"{FEATURES[feature]['name']} isn't on your account.")
        return me

    return dep
