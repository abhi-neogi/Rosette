"""Recordings (takes saved from Record & rate)

Revision ID: 0007
Revises: 0006
Create Date: 2026-11-13
"""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "recordings",
        sa.Column("user_id", sa.String(64), primary_key=True),
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("piece_id", sa.String(32), nullable=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("audio_key", sa.String(400), nullable=False),
        sa.Column("size", sa.Integer, nullable=False),
        sa.Column("duration", sa.Integer, nullable=True),
        sa.Column("overall", sa.Integer, nullable=True),
        sa.Column("meta", sa.JSON, nullable=False),
        sa.Column("created_at", sa.Integer, nullable=False),
        sa.Column("deleted_at", sa.Integer, nullable=True),
    )
    op.create_index("ix_recordings_user_piece", "recordings", ["user_id", "piece_id"])


def downgrade() -> None:
    op.drop_index("ix_recordings_user_piece", "recordings")
    op.drop_table("recordings")
