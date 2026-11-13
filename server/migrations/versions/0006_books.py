"""Practice books

Revision ID: 0006
Revises: 0005
Create Date: 2026-11-13
"""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "books",
        sa.Column("user_id", sa.String(64), primary_key=True),
        sa.Column("id", sa.String(48), primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("short", sa.String(40), nullable=False),
        sa.Column("file_key", sa.String(400), nullable=False),
        sa.Column("size", sa.Integer, nullable=False),
        sa.Column("pages", sa.Integer, nullable=True),
        sa.Column("template", sa.String(32), nullable=True),
        sa.Column("exercises", sa.JSON, nullable=False),
        sa.Column("source", sa.JSON, nullable=True),
        sa.Column("created_at", sa.Integer, nullable=False),
        sa.Column("updated_at", sa.Integer, nullable=False),
        sa.Column("deleted_at", sa.Integer, nullable=True),
    )


def downgrade() -> None:
    op.drop_table("books")
