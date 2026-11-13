"""Library: piece info, where it came from, reading again, removing (and restoring)

Revision ID: 0004
Revises: 0003
Create Date: 2026-11-13
"""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("pieces") as t:
        t.add_column(sa.Column("parts", sa.Integer, nullable=True))
        t.add_column(sa.Column("bars", sa.Integer, nullable=True))
        t.add_column(sa.Column("source", sa.JSON, nullable=True))
        t.add_column(sa.Column("extra", sa.JSON, nullable=True))
        t.add_column(sa.Column("rereading", sa.Boolean, nullable=False, server_default=sa.false()))
        t.add_column(sa.Column("deleted_at", sa.Integer, nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("pieces") as t:
        for c in ("deleted_at", "rereading", "extra", "source", "bars", "parts"):
            t.drop_column(c)
