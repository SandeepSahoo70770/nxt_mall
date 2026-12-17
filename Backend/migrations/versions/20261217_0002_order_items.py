"""Add immutable order line snapshots and stock reservation support."""
from alembic import op
import sqlalchemy as sa

revision = "20261217_0002"
down_revision = "20261217_0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "order_items",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("order_id", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Integer(), nullable=False),
        sa.Column("product_name", sa.String(180), nullable=False),
        sa.Column("product_image", sa.String(500), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("unit_price", sa.Numeric(12, 2), nullable=False),
        sa.Column("subtotal", sa.Numeric(12, 2), nullable=False),
        sa.CheckConstraint("quantity > 0", name="ck_order_items_quantity_positive"),
        sa.CheckConstraint("unit_price >= 0", name="ck_order_items_unit_price_nonnegative"),
        sa.CheckConstraint("subtotal >= 0", name="ck_order_items_subtotal_nonnegative"),
        sa.UniqueConstraint("order_id", "product_id", name="uq_order_items_order_product"),
        sa.ForeignKeyConstraint(["order_id"], ["orders.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"], ondelete="RESTRICT"),
    )


def downgrade() -> None:
    bind = op.get_bind()
    item_count = bind.execute(sa.text("SELECT COUNT(*) FROM order_items")).scalar_one()
    if item_count:
        raise RuntimeError("Refusing to drop non-empty order_items; preserve order history and roll forward instead")
    op.drop_table("order_items")
