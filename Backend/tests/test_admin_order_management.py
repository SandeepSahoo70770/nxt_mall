import unittest
from datetime import datetime
from decimal import Decimal
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from types import SimpleNamespace

from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.main import Base, Category, Order, Product, User, app, get_db, require_admin


class AdminOrderManagementTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)

        @event.listens_for(self.engine, "connect")
        def enable_foreign_keys(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")

        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(bind=self.engine, expire_on_commit=False)
        with self.sessions.begin() as db:
            db.add_all([
                User(id=1, email="admin@example.test", password_hash="unused", full_name="Admin", address="Admin address", role="admin"),
                User(id=2, email="customer@example.test", password_hash="unused", full_name="A Customer", address="Customer address", role="customer"),
            ])
            category = Category(name="Orders", image="orders.png")
            db.add(category)
            db.flush()
            db.add(Product(id=1, name="Order product", category_id=category.id, description="Test", price=Decimal("25.00"), old_price=Decimal("30.00"), rating="0", reviews="0", image="/order.png", stock=8, active=True))
            db.add_all([
                Order(id=1, user_id=2, status="pending", total=Decimal("25.00"), payment_status="unpaid", customer_name="A Customer", customer_email="customer@example.test", created_at=datetime(2026, 12, 1, 10)),
                Order(id=2, user_id=2, status="delivered", total=Decimal("50.00"), payment_status="paid", customer_name="A Customer", customer_email="customer@example.test", created_at=datetime(2026, 12, 5, 10)),
                Order(id=3, user_id=2, status="processing", total=Decimal("75.00"), payment_status="unpaid", customer_name="A Customer", customer_email="customer@example.test", created_at=datetime(2026, 12, 9, 10)),
            ])

        self.admin = SimpleNamespace(id=1, email="admin@example.test", role="admin", full_name="Admin")

        def override_db():
            db = self.sessions()
            try:
                yield db
            finally:
                db.close()

        self.previous_overrides = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[require_admin] = lambda: self.admin
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        app.dependency_overrides.clear()
        app.dependency_overrides.update(self.previous_overrides)
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def test_order_search_status_payment_date_filters_and_pagination(self):
        response = self.client.get("/api/admin/orders", params={"q": "customer@example.test", "status": "pending", "payment_status": "unpaid", "date_from": "2026-12-01", "date_to": "2026-12-05", "page": 1, "page_size": 1})
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertEqual(payload["total"], 1)
        self.assertEqual(payload["items"][0]["id"], 1)
        self.assertEqual(payload["stats"]["total"], 3)
        self.assertEqual(payload["stats"]["paid"], 1)
        second = self.client.get("/api/admin/orders", params={"date_from": "2026-12-01", "date_to": "2026-12-09", "page": 2, "page_size": 2}).json()
        self.assertEqual(second["items"][0]["id"], 1)

    def test_status_transitions_are_authorized_and_recorded(self):
        for status in ("confirmed", "processing", "shipped", "delivered"):
            response = self.client.patch("/api/admin/orders/1/status", json={"status": status})
            self.assertEqual(response.status_code, 200, response.text)
        invalid = self.client.patch("/api/admin/orders/1/status", json={"status": "cancelled"})
        self.assertEqual(invalid.status_code, 409)
        detail = self.client.get("/api/admin/orders/1")
        self.assertEqual(detail.status_code, 200, detail.text)
        self.assertEqual([event["new_status"] for event in detail.json()["status_history"]], ["confirmed", "processing", "shipped", "delivered"])
        self.assertTrue(all(event["changed_by"] == "Admin" for event in detail.json()["status_history"]))

    def test_unauthenticated_admin_order_access_is_rejected(self):
        app.dependency_overrides.pop(require_admin, None)
        self.assertEqual(self.client.get("/api/admin/orders").status_code, 401)
        self.assertEqual(self.client.patch("/api/admin/orders/1/status", json={"status": "confirmed"}).status_code, 401)

    def test_invalid_filters_and_status_payload_are_rejected(self):
        self.assertEqual(self.client.get("/api/admin/orders", params={"page": 0}).status_code, 422)
        self.assertEqual(self.client.get("/api/admin/orders", params={"status": "unknown"}).status_code, 422)
        self.assertEqual(self.client.get("/api/admin/orders", params={"date_from": "2026-12-10", "date_to": "2026-12-01"}).status_code, 422)
        self.assertEqual(self.client.patch("/api/admin/orders/1/status", json={"status": "unknown"}).status_code, 422)


class OrderStatusMigrationTests(unittest.TestCase):
    def test_migration_adds_only_history_and_copies_current_status_snapshot(self):
        engine = create_engine("sqlite://")
        with engine.begin() as connection:
            connection.execute(text("CREATE TABLE users (id INTEGER PRIMARY KEY)"))
            connection.execute(text("CREATE TABLE orders (id INTEGER PRIMARY KEY, status VARCHAR(32) NOT NULL, created_at DATETIME NOT NULL)"))
            connection.execute(text("INSERT INTO users (id) VALUES (7)"))
            connection.execute(text("INSERT INTO orders (id, status, created_at) VALUES (42, 'processing', '2026-12-10 10:00:00')"))
            migration_path = Path(__file__).parents[1] / "migrations" / "versions" / "20261219_0006_order_status_history.py"
            spec = spec_from_file_location("order_status_migration", migration_path)
            migration = module_from_spec(spec)
            assert spec and spec.loader
            spec.loader.exec_module(migration)
            with Operations.context(MigrationContext.configure(connection)):
                migration.upgrade()
            history = connection.execute(text("SELECT order_id, old_status, new_status, changed_by_id FROM order_status_history")).one()
            self.assertEqual(tuple(history), (42, None, "processing", None))
            self.assertEqual(connection.execute(text("SELECT COUNT(*) FROM orders")).scalar_one(), 1)
            self.assertEqual(connection.execute(text("SELECT COUNT(*) FROM users")).scalar_one(), 1)
        engine.dispose()


if __name__ == "__main__":
    unittest.main()
