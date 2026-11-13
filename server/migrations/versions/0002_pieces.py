"""Pieces: the music each user has added

Revision ID: 0002
Revises: 0001
Create Date: 2026-11-13
"""

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "pieces",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("user_id", sa.String(64), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("composer", sa.String(200), nullable=False, server_default=""),
        sa.Column("original_name", sa.String(255), nullable=False),
        sa.Column("original_size", sa.Integer, nullable=False),
        sa.Column("original_key", sa.String(400), nullable=False),
        sa.Column("score_key", sa.String(400), nullable=True),
        sa.Column("reading_keys", sa.JSON, nullable=False),
        sa.Column("from_omr", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("movements", sa.Integer, nullable=False, server_default="1"),
        sa.Column("status", sa.String(16), nullable=False, server_default="ready"),
        sa.Column("error", sa.Text, nullable=True),
        sa.Column("created_at", sa.Integer, nullable=False),
        sa.Column("updated_at", sa.Integer, nullable=False),
        sa.Column("opened_at", sa.Integer, nullable=True),
    )
    op.create_index("ix_pieces_user_id", "pieces", ["user_id"])
    op.create_index("ix_pieces_user_created", "pieces", ["user_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_pieces_user_created", "pieces")
    op.drop_index("ix_pieces_user_id", "pieces")
    op.drop_table("pieces")
