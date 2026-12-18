"""Record non-sensitive payment status on orders."""
from alembic import op
import sqlalchemy as sa

revision = "20261218_0004"
down_revision = "20261217_0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("orders", sa.Column("payment_status", sa.String(20), nullable=True))
    op.add_column("orders", sa.Column("payment_method", sa.String(40), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    recorded_payments = bind.execute(
        sa.text("SELECT COUNT(*) FROM orders WHERE payment_status IS NOT NULL OR payment_method IS NOT NULL")
    ).scalar_one()
    if recorded_payments:
        raise RuntimeError("Refusing to remove recorded payment status; preserve order records and roll forward instead")
    with op.batch_alter_table("orders") as batch:
        batch.drop_column("payment_method")
        batch.drop_column("payment_status")
