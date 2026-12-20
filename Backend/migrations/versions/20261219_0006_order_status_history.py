"""Add order status history without changing existing orders."""
from alembic import op
import sqlalchemy as sa


revision = "20261219_0006"
down_revision = "20261218_0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "order_status_history",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("order_id", sa.Integer(), nullable=False),
        sa.Column("old_status", sa.String(length=32), nullable=True),
        sa.Column("new_status", sa.String(length=32), nullable=False),
        sa.Column("changed_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["order_id"], ["orders.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["changed_by_id"], ["users.id"], ondelete="SET NULL"),
    )
    op.create_index("ix_order_status_history_order_created", "order_status_history", ["order_id", "created_at"])
    bind = op.get_bind()
    bind.execute(sa.text(
        "INSERT INTO order_status_history (order_id, old_status, new_status, changed_by_id, created_at) "
        "SELECT id, NULL, status, NULL, created_at FROM orders"
    ))


def downgrade() -> None:
    bind = op.get_bind()
    changed = bind.execute(sa.text(
        "SELECT COUNT(*) FROM order_status_history WHERE old_status IS NOT NULL OR changed_by_id IS NOT NULL"
    )).scalar_one()
    if changed:
        raise RuntimeError("Refusing to remove recorded order status changes; preserve them and roll forward instead")
    op.drop_index("ix_order_status_history_order_created", table_name="order_status_history")
    op.drop_table("order_status_history")
