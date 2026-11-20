"""Lists (groups) of pieces in the library

Revision ID: 0010
Revises: 0009
Create Date: 2026-11-20
"""

import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "piece_lists",
        sa.Column("user_id", sa.String(64), primary_key=True),
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("position", sa.Integer, nullable=False),
        sa.Column("created_at", sa.Integer, nullable=False),
    )
    with op.batch_alter_table("pieces") as b:
        b.add_column(sa.Column("list_id", sa.String(32), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("pieces") as b:
        b.drop_column("list_id")
    op.drop_table("piece_lists")
