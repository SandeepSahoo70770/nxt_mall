"""Add account ownership to wishlists without removing guest rows."""
from alembic import op
import sqlalchemy as sa


revision = "20261219_0006"
down_revision = "20261218_0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("wishlist_items", sa.Column("user_id", sa.Integer(), nullable=True))
    op.alter_column("wishlist_items", "session_key", existing_type=sa.String(length=80), nullable=True)
    op.create_index("ix_wishlist_items_user_id", "wishlist_items", ["user_id"])
    op.create_foreign_key("fk_wishlist_items_user_id_users", "wishlist_items", "users", ["user_id"], ["id"], ondelete="CASCADE")
    op.create_unique_constraint("uq_wishlist_items_user_product", "wishlist_items", ["user_id", "product_id"])
    op.create_check_constraint(
        "ck_wishlist_items_single_owner",
        "wishlist_items",
        "(user_id IS NOT NULL AND session_key IS NULL) OR (user_id IS NULL AND session_key IS NOT NULL)",
    )


def downgrade() -> None:
    bind = op.get_bind()
    owned = bind.execute(sa.text("SELECT COUNT(*) FROM wishlist_items WHERE user_id IS NOT NULL")).scalar_one()
    if owned:
        raise RuntimeError("Refusing to remove account-owned wishlist data; preserve it and roll forward instead")
    op.drop_constraint("ck_wishlist_items_single_owner", "wishlist_items", type_="check")
    op.drop_constraint("uq_wishlist_items_user_product", "wishlist_items", type_="unique")
    op.drop_constraint("fk_wishlist_items_user_id_users", "wishlist_items", type_="foreignkey")
    op.drop_index("ix_wishlist_items_user_id", table_name="wishlist_items")
    op.alter_column("wishlist_items", "session_key", existing_type=sa.String(length=80), nullable=False)
    op.drop_column("wishlist_items", "user_id")
