"""Lists of pieces: the library's groups (a book split into pieces, a recital programme...).

GET    /api/lists           my lists, in their order
POST   /api/lists           a new list {name}; the same name again gives the list already there
PATCH  /api/lists/{id}      rename it {name}
PUT    /api/lists/order     put the lists in this order [ids]
DELETE /api/lists/{id}      remove the list; its pieces stay in the library, outside any list

A piece is put in a list (or taken out) with PATCH /api/pieces/{id} {listId}.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import Field
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..auth import User, current_user
from ..models import Piece, PieceGroup, new_id
from . import deps
from .pieces import CamelModel

router = APIRouter(prefix="/api/lists", tags=["lists"])

Db = Annotated[Session, Depends(deps.db)]
Me = Annotated[User, Depends(current_user)]
MAX_LISTS = 500


class ListOut(CamelModel):
    id: str
    name: str
    position: int
    created_at: int


class ListIn(CamelModel):
    name: str = Field(min_length=1, max_length=120)


def get_list(db: Session, me: User, list_id: str) -> PieceGroup:
    g = db.get(PieceGroup, (me.id, list_id))
    if not g:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "List not found")
    return g


def _mine(db: Session, me: User) -> list[PieceGroup]:
    return list(
        db.scalars(
            select(PieceGroup).where(PieceGroup.user_id == me.id).order_by(PieceGroup.position, PieceGroup.created_at)
        )
    )


def _clean(name: str) -> str:
    name = " ".join(name.split())
    if not name:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Give the list a name.")
    return name


@router.get("", response_model=list[ListOut])
def list_lists(db: Db, me: Me) -> list[ListOut]:
    return [ListOut.model_validate(g) for g in _mine(db, me)]


@router.post("", response_model=ListOut, status_code=status.HTTP_201_CREATED)
def create_list(body: ListIn, response: Response, db: Db, me: Me) -> ListOut:
    name = _clean(body.name)
    mine = _mine(db, me)
    same = next((g for g in mine if g.name.casefold() == name.casefold()), None)
    if same:
        response.status_code = status.HTTP_200_OK
        return ListOut.model_validate(same)
    if len(mine) >= MAX_LISTS:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Up to {MAX_LISTS} lists.")
    top = db.scalar(select(func.max(PieceGroup.position)).where(PieceGroup.user_id == me.id))
    g = PieceGroup(user_id=me.id, id=new_id(), name=name, position=(top if top is not None else -1) + 1)
    db.add(g)
    db.commit()
    return ListOut.model_validate(g)


@router.put("/order", response_model=list[ListOut])
def order_lists(ids: list[str], db: Db, me: Me) -> list[ListOut]:
    mine = _mine(db, me)
    rank = {i: n for n, i in enumerate(dict.fromkeys(ids))}
    # lists not named keep their order, after the named ones
    for n, g in enumerate(sorted(mine, key=lambda g: (rank.get(g.id, len(rank)), g.position))):
        g.position = n
    db.commit()
    return [ListOut.model_validate(g) for g in _mine(db, me)]


@router.patch("/{list_id}", response_model=ListOut)
def rename_list(list_id: str, body: ListIn, db: Db, me: Me) -> ListOut:
    g = get_list(db, me, list_id)
    g.name = _clean(body.name)
    db.commit()
    return ListOut.model_validate(g)


@router.delete("/{list_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_list(list_id: str, db: Db, me: Me) -> None:
    g = get_list(db, me, list_id)
    db.execute(update(Piece).where(Piece.user_id == me.id, Piece.list_id == g.id).values(list_id=None))
    db.delete(g)
    db.commit()
