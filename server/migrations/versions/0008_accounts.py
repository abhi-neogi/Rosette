"""Accounts: users, sign-in sessions, the shared book library

Revision ID: 0008
Revises: 0007
Create Date: 2026-11-13
"""

import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("username", sa.String(32), nullable=False),
        sa.Column("username_key", sa.String(32), nullable=False, unique=True),
        sa.Column("email", sa.String(254), nullable=True, unique=True),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("password_hash", sa.String(200), nullable=True),
        sa.Column("google_sub", sa.String(64), nullable=True, unique=True),
        sa.Column("profile", sa.JSON, nullable=True),
        sa.Column("grants", sa.JSON, nullable=False),
        sa.Column("plan", sa.String(32), nullable=True),
        sa.Column("plan_ends", sa.Integer, nullable=True),
        sa.Column("disabled", sa.Boolean, nullable=False),
        sa.Column("created_at", sa.Integer, nullable=False),
        sa.Column("last_login", sa.Integer, nullable=True),
        sa.Column("deleted_at", sa.Integer, nullable=True),
    )
    op.create_table(
        "auth_sessions",
        sa.Column("token_hash", sa.String(64), primary_key=True),
        sa.Column("user_id", sa.String(32), nullable=False, index=True),
        sa.Column("created_at", sa.Integer, nullable=False),
        sa.Column("expires_at", sa.Integer, nullable=False),
        sa.Column("last_seen", sa.Integer, nullable=False),
        sa.Column("user_agent", sa.String(200), nullable=False),
    )
    op.create_table(
        "shared_books",
        sa.Column("id", sa.String(48), primary_key=True),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("short", sa.String(40), nullable=False),
        sa.Column("file_key", sa.String(400), nullable=False),
        sa.Column("size", sa.Integer, nullable=False),
        sa.Column("pages", sa.Integer, nullable=True),
        sa.Column("template", sa.String(32), nullable=True),
        sa.Column("exercises", sa.JSON, nullable=False),
        sa.Column("from_user", sa.String(32), nullable=False),
        sa.Column("from_book", sa.String(48), nullable=False),
        sa.Column("shared_by", sa.String(32), nullable=False),
        sa.Column("shared_at", sa.Integer, nullable=False),
        sa.Column("rights_confirmed", sa.Boolean, nullable=False),
    )


def downgrade() -> None:
    op.drop_table("shared_books")
    op.drop_table("auth_sessions")
    op.drop_table("users")
