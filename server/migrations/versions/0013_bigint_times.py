"""Changes to accomodate Postgres timestamp

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-14 13:35:29.220672
"""

import sqlalchemy as sa
from alembic import op

revision = "0013"
down_revision = "0012"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("pieces") as p:
        p.alter_column("original_size", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)
        p.alter_column("created_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)
        p.alter_column("updated_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)
        p.alter_column("opened_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=True)
        p.alter_column("choices_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=True)
        p.alter_column("deleted_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=True)

    with op.batch_alter_table("piece_lists") as p:
        p.alter_column("created_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)

    with op.batch_alter_table("practice_sessions") as p:
        p.alter_column("updated_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)

    with op.batch_alter_table("learning_log") as p:
        p.alter_column("created_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)

    with op.batch_alter_table("books") as p:
        p.alter_column("size", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)
        p.alter_column("created_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)
        p.alter_column("updated_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)
        p.alter_column("deleted_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=True)

    with op.batch_alter_table("recordings") as p:
        p.alter_column("size", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)
        p.alter_column("created_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)
        p.alter_column("deleted_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=True)

    with op.batch_alter_table("users") as p:
        p.alter_column("plan_ends", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=True)
        p.alter_column("created_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)
        p.alter_column("last_login", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=True)
        p.alter_column("deleted_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=True)

    with op.batch_alter_table("auth_sessions") as p:
        p.alter_column("created_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)
        p.alter_column("expires_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)
        p.alter_column("last_seen", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)

    with op.batch_alter_table("shared_books") as p:
        p.alter_column("size", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)
        p.alter_column("shared_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)

    with op.batch_alter_table("site_settings") as p:
        p.alter_column("updated_at", type_=sa.BigInteger(), existing_type=sa.Integer(), existing_nullable=False)


def downgrade() -> None:
    # On Postgres this fails once real ms timestamps exist (they don't fit INTEGER); the failure rolls back.
    with op.batch_alter_table("pieces") as p:
        p.alter_column("original_size", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)
        p.alter_column("created_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)
        p.alter_column("updated_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)
        p.alter_column("opened_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=True)
        p.alter_column("choices_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=True)
        p.alter_column("deleted_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=True)

    with op.batch_alter_table("piece_lists") as p:
        p.alter_column("created_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)

    with op.batch_alter_table("practice_sessions") as p:
        p.alter_column("updated_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)

    with op.batch_alter_table("learning_log") as p:
        p.alter_column("created_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)

    with op.batch_alter_table("books") as p:
        p.alter_column("size", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)
        p.alter_column("created_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)
        p.alter_column("updated_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)
        p.alter_column("deleted_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=True)

    with op.batch_alter_table("recordings") as p:
        p.alter_column("size", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)
        p.alter_column("created_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)
        p.alter_column("deleted_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=True)

    with op.batch_alter_table("users") as p:
        p.alter_column("plan_ends", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=True)
        p.alter_column("created_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)
        p.alter_column("last_login", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=True)
        p.alter_column("deleted_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=True)

    with op.batch_alter_table("auth_sessions") as p:
        p.alter_column("created_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)
        p.alter_column("expires_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)
        p.alter_column("last_seen", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)

    with op.batch_alter_table("shared_books") as p:
        p.alter_column("size", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)
        p.alter_column("shared_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)

    with op.batch_alter_table("site_settings") as p:
        p.alter_column("updated_at", type_=sa.Integer(), existing_type=sa.BigInteger(), existing_nullable=False)
