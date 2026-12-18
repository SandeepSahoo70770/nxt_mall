"""Add customer phone and saved delivery addresses."""
from alembic import op
import sqlalchemy as sa

revision = "20261218_0005"
down_revision = "20261218_0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("phone", sa.String(20), nullable=True))
    op.create_table(
        "customer_addresses",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("label", sa.String(40), nullable=False),
        sa.Column("address", sa.Text(), nullable=False),
        sa.Column("city", sa.String(100), nullable=False),
        sa.Column("state", sa.String(100), nullable=False),
        sa.Column("pincode", sa.String(10), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
    )
    op.create_index("ix_customer_addresses_user_id", "customer_addresses", ["user_id"])


def downgrade() -> None:
    bind = op.get_bind()
    saved_addresses = bind.execute(sa.text("SELECT COUNT(*) FROM customer_addresses")).scalar_one()
    saved_phones = bind.execute(sa.text("SELECT COUNT(*) FROM users WHERE phone IS NOT NULL")).scalar_one()
    if saved_addresses or saved_phones:
        raise RuntimeError("Refusing to remove saved customer profile data; preserve it and roll forward instead")
    op.drop_index("ix_customer_addresses_user_id", table_name="customer_addresses")
    op.drop_table("customer_addresses")
    op.drop_column("users", "phone")
