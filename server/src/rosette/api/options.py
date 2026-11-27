"""Options: parts of the app that are on for everyone unless turned off, by an admin for the whole site or by
each person for themselves. An option is in use only when both leave it on.

(Special features, in auth.FEATURES, are the other way round: privileges that are off unless given.)

GET  /api/options          every option: { key: { name, about, site, mine, on } }
PUT  /api/options          { key: bool }  my own choice
PUT  /api/admin/options    { key: bool }  the choice for everyone (admins)
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import StrictBool
from sqlalchemy.orm import Session

from ..auth import User, current_row, require_admin
from ..models import SiteSetting, UserRow
from . import deps

OPTIONS: dict[str, dict[str, str]] = {
    "home_messages": {
        "name": "Encouragement on Home",
        "about": "A few words on the Home page drawn from your practice log: what is going well, and an idea for "
        "what to practise next.",
    },
}

router = APIRouter(tags=["options"])

Db = Annotated[Session, Depends(deps.db)]
Row = Annotated[UserRow, Depends(current_row)]
Admin = Annotated[User, Depends(require_admin)]

SITE_KEY = "options"


def site_options(db: Session) -> dict[str, bool]:
    row = db.get(SiteSetting, SITE_KEY)
    return dict(row.value) if row and row.value else {}


def options_for(db: Session, u: UserRow) -> dict[str, dict]:
    site, mine = site_options(db), u.options or {}
    out = {}
    for k, o in OPTIONS.items():
        s, m = site.get(k, True) is not False, mine.get(k, True) is not False
        out[k] = {"name": o["name"], "about": o["about"], "site": s, "mine": m, "on": s and m}
    return out


def _checked(body: dict[str, bool]) -> dict[str, bool]:
    unknown = [k for k in body if k not in OPTIONS]
    if unknown:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"No such option: {', '.join(unknown)}")
    return body


@router.get("/api/options")
def get_options(db: Db, me: Row) -> dict[str, dict]:
    return options_for(db, me)


@router.put("/api/options")
def set_my_options(body: dict[str, StrictBool], db: Db, me: Row) -> dict[str, dict]:
    me.options = {**(me.options or {}), **_checked(body)}
    db.commit()
    return options_for(db, me)


@router.put("/api/admin/options")
def set_site_options(body: dict[str, StrictBool], db: Db, _: Admin, me: Row) -> dict[str, dict]:
    row = db.get(SiteSetting, SITE_KEY) or SiteSetting(key=SITE_KEY, value={})
    row.value = {**(row.value or {}), **_checked(body)}
    db.merge(row)
    db.commit()
    return options_for(db, me)
