"""The signed-in user: GET /api/me -> { id, name, role, features }."""

from typing import Annotated

from fastapi import APIRouter, Depends

from ..auth import User, current_user

router = APIRouter(tags=["me"])


@router.get("/api/me")
def me(user: Annotated[User, Depends(current_user)]) -> dict:
    return {"id": user.id, "name": user.name, "role": user.role, "features": user.features}
