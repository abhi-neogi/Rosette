"""Practice log and personal settings

Revision ID: 0005
Revises: 0004
Create Date: 2026-11-13
"""

import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "practice_sessions",
        sa.Column("user_id", sa.String(64), primary_key=True),
        sa.Column("id", sa.String(48), primary_key=True),
        sa.Column("day", sa.String(10), nullable=False),
        sa.Column("item_id", sa.String(80), nullable=False),
        sa.Column("book", sa.String(64), nullable=False),
        sa.Column("piece_id", sa.String(32), nullable=True),
        sa.Column("seconds", sa.Integer, nullable=False, server_default="0"),
        sa.Column("data", sa.JSON, nullable=False),
        sa.Column("updated_at", sa.Integer, nullable=False),
    )
    op.create_index("ix_practice_user_day", "practice_sessions", ["user_id", "day"])
    op.create_table(
        "user_prefs",
        sa.Column("user_id", sa.String(64), primary_key=True),
        sa.Column("practice", sa.JSON, nullable=True),
    )


def downgrade() -> None:
    op.drop_table("user_prefs")
    op.drop_index("ix_practice_user_day", "practice_sessions")
    op.drop_table("practice_sessions")
