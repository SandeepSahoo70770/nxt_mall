"""Add checkout snapshots and idempotency to orders."""
from alembic import op
import sqlalchemy as sa

revision = "20261217_0003"
down_revision = "20261217_0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Nullable additions preserve every existing order without rewriting it.
    op.add_column("orders", sa.Column("subtotal", sa.Numeric(12, 2), nullable=True))
    op.add_column("orders", sa.Column("discount", sa.Numeric(12, 2), nullable=True))
    op.add_column("orders", sa.Column("shipping_fee", sa.Numeric(12, 2), nullable=True))
    op.add_column("orders", sa.Column("coupon_code", sa.String(64), nullable=True))
    op.add_column("orders", sa.Column("customer_name", sa.String(120), nullable=True))
    op.add_column("orders", sa.Column("customer_email", sa.String(254), nullable=True))
    op.add_column("orders", sa.Column("customer_phone", sa.String(20), nullable=True))
    op.add_column("orders", sa.Column("delivery_address", sa.Text(), nullable=True))
    op.add_column("orders", sa.Column("delivery_city", sa.String(100), nullable=True))
    op.add_column("orders", sa.Column("delivery_state", sa.String(100), nullable=True))
    op.add_column("orders", sa.Column("delivery_pincode", sa.String(10), nullable=True))
    op.add_column("orders", sa.Column("idempotency_key", sa.String(80), nullable=True))
    with op.batch_alter_table("orders") as batch:
        batch.create_unique_constraint("uq_orders_idempotency_key", ["idempotency_key"])


def downgrade() -> None:
    bind = op.get_bind()
    checkout_orders = bind.execute(
        sa.text("SELECT COUNT(*) FROM orders WHERE idempotency_key IS NOT NULL")
    ).scalar_one()
    if checkout_orders:
        raise RuntimeError("Refusing to remove checkout data; preserve order history and roll forward instead")
    with op.batch_alter_table("orders") as batch:
        batch.drop_constraint("uq_orders_idempotency_key", type_="unique")
        for column in (
            "idempotency_key", "delivery_pincode", "delivery_state", "delivery_city",
            "delivery_address", "customer_phone", "customer_email", "customer_name",
            "coupon_code", "shipping_fee", "discount", "subtotal",
        ):
            batch.drop_column(column)
