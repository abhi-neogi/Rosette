"""Pieces keep the user's fingering choices and settings

Revision ID: 0003
Revises: 0002
Create Date: 2026-11-13
"""

import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("pieces") as t:
        t.add_column(sa.Column("choices", sa.JSON, nullable=True))
        t.add_column(sa.Column("choices_at", sa.Integer, nullable=True))
        t.add_column(sa.Column("settings", sa.JSON, nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("pieces") as t:
        t.drop_column("settings")
        t.drop_column("choices_at")
        t.drop_column("choices")
