"""Who is making a request.

Accounts arrive in a later module. Until then every request belongs to one local user, but all data is
already stored per user, so adding real logins only changes this file (and adds the login endpoints).
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class User:
    id: str
    name: str


LOCAL_USER = User(id="local", name="Me")


def current_user() -> User:
    """FastAPI dependency: the user making this request."""
    return LOCAL_USER
