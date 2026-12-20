import unittest
from decimal import Decimal
from types import SimpleNamespace

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.main import (
    Base,
    Category,
    Order,
    OrderItem,
    Product,
    User,
    app,
    get_db,
    require_user,
)


class OrderItemsIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )

        @event.listens_for(self.engine, "connect")
        def enable_foreign_keys(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")

        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(bind=self.engine, expire_on_commit=False)
        with self.sessions.begin() as db:
            db.add(User(id=1, email="customer@example.test", password_hash="unused", full_name="Customer", address="Test address", role="customer"))
            category = Category(name="Test", image="test.png")
            db.add(category)
            db.flush()
            db.add_all([
                Product(id=1, name="Snapshot item", category_id=category.id, description="A test item", price=Decimal("12.34"), old_price=Decimal("15.00"), rating="0.0", reviews="0", image="/first.png", stock=5, active=True),
                Product(id=2, name="Limited item", category_id=category.id, description="Only one", price=Decimal("2.50"), old_price=Decimal("2.50"), rating="0.0", reviews="0", image="/second.png", stock=1, active=True),
                Product(id=3, name="Hidden item", category_id=category.id, description="Inactive", price=Decimal("1.00"), old_price=Decimal("1.00"), rating="0.0", reviews="0", image="/hidden.png", stock=10, active=False),
            ])

        self.user = SimpleNamespace(id=1, email="customer@example.test", role="customer")

        def override_db():
            db = self.sessions()
            try:
                yield db
            finally:
                db.close()

        self.override_db = override_db
        self.previous_overrides = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[require_user] = lambda: self.user
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        app.dependency_overrides.clear()
        app.dependency_overrides.update(self.previous_overrides)
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def db_scalar(self, statement):
        with self.sessions() as db:
            return db.scalar(statement)

    def test_order_total_stock_and_historical_snapshots(self):
        response = self.client.post("/api/orders", json={"items": [{"product_id": 1, "quantity": 2}]})
        self.assertEqual(response.status_code, 201, response.text)
        created = response.json()
        self.assertEqual(created["total"], 24.68)
        self.assertEqual(created["items"][0]["unit_price"], 12.34)
        self.assertEqual(created["items"][0]["subtotal"], 24.68)
        self.assertEqual(self.db_scalar(select(Product.stock).where(Product.id == 1)), 3)

        with self.sessions.begin() as db:
            product = db.get(Product, 1)
            product.name = "Changed name"
            product.image = "/changed.png"
            product.price = Decimal("99.99")

        self.user = SimpleNamespace(id=1, email="admin@example.test", role="admin")
        detail = self.client.get(f"/api/admin/orders/{created['id']}")
        self.assertEqual(detail.status_code, 200, detail.text)
        line = detail.json()["items"][0]
        self.assertEqual(line["product_name"], "Snapshot item")
        self.assertEqual(line["product_image"], "/first.png")
        self.assertEqual(line["unit_price"], 12.34)
        self.assertEqual(detail.json()["total"], 24.68)

    def test_invalid_or_unavailable_items_do_not_create_orders_or_change_stock(self):
        for payload, expected in [
            ({"items": [{"product_id": 1, "quantity": 0}]}, 422),
            ({"items": [{"product_id": 1, "quantity": -1}]}, 422),
            ({"items": [{"product_id": 1, "quantity": 1}, {"product_id": 1, "quantity": 1}]}, 422),
            ({"items": [{"product_id": 3, "quantity": 1}]}, 409),
            ({"items": [{"product_id": 2, "quantity": 2}]}, 409),
        ]:
            response = self.client.post("/api/orders", json=payload)
            self.assertEqual(response.status_code, expected, response.text)
        self.assertEqual(self.db_scalar(select(Order.id)), None)
        self.assertEqual(self.db_scalar(select(Product.stock).where(Product.id == 1)), 5)
        self.assertEqual(self.db_scalar(select(Product.stock).where(Product.id == 2)), 1)

    def test_multi_item_failure_rolls_back_all_lines_and_stock(self):
        response = self.client.post("/api/orders", json={"items": [{"product_id": 1, "quantity": 2}, {"product_id": 2, "quantity": 2}]})
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.db_scalar(select(Order.id)), None)
        self.assertEqual(self.db_scalar(select(Product.stock).where(Product.id == 1)), 5)
        self.assertEqual(self.db_scalar(select(Product.stock).where(Product.id == 2)), 1)

    def test_cancel_restores_stock_once_and_order_details_remain_readable(self):
        created = self.client.post("/api/orders", json={"items": [{"product_id": 1, "quantity": 2}]}).json()
        self.user = SimpleNamespace(id=1, email="admin@example.test", role="admin")
        first = self.client.patch(f"/api/admin/orders/{created['id']}/status", json={"status": "cancelled"})
        second = self.client.patch(f"/api/admin/orders/{created['id']}/status", json={"status": "cancelled"})
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual(second.status_code, 200, second.text)
        self.assertEqual(self.db_scalar(select(Product.stock).where(Product.id == 1)), 5)
        self.assertEqual(self.client.get(f"/api/admin/orders/{created['id']}").json()["items"][0]["product_name"], "Snapshot item")
        history = self.client.get(f"/api/admin/orders/{created['id']}").json()["status_history"]
        self.assertEqual([(event["old_status"], event["new_status"]) for event in history], [("pending", "cancelled")])

    def test_database_rejects_negative_line_amounts_and_product_deletion(self):
        order = Order(user_id=1, status="pending", total=Decimal("0.00"))
        with self.sessions.begin() as db:
            db.add(order)
        with self.sessions.begin() as db:
            db.add(OrderItem(order_id=order.id, product_id=1, product_name="Snapshot", product_image="/x", quantity=1, unit_price=Decimal("1.00"), subtotal=Decimal("1.00")))
        with self.sessions() as db:
            db.add(OrderItem(order_id=order.id, product_id=2, product_name="Invalid", product_image="/x", quantity=1, unit_price=Decimal("-1.00"), subtotal=Decimal("-1.00")))
            with self.assertRaises(IntegrityError):
                db.commit()
            db.rollback()
        with self.sessions() as db:
            db.delete(db.get(Product, 1))
            with self.assertRaises(IntegrityError):
                db.commit()
            db.rollback()


if __name__ == "__main__":
    unittest.main()
