import unittest
from decimal import Decimal
from types import SimpleNamespace

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.main import Base, Category, Order, OrderItem, Product, User, app, get_db, require_user


class OrderHistoryAuthorizationTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)

        @event.listens_for(self.engine, "connect")
        def enable_foreign_keys(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")

        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(bind=self.engine, expire_on_commit=False)
        with self.sessions.begin() as db:
            db.add_all([
                User(id=1, email="first@example.com", password_hash="unused", full_name="First Customer", address="1 First Street", role="customer"),
                User(id=2, email="second@example.com", password_hash="unused", full_name="Second Customer", address="2 Second Street", role="customer"),
            ])
            category = Category(name="History", image="history.png")
            db.add(category)
            db.flush()
            product = Product(id=1, name="History product", category_id=category.id, description="Stored line item", price=Decimal("24.50"), old_price=Decimal("30.00"), rating="0.0", reviews="0", image="/history.png", stock=4, active=True)
            db.add(product)
            db.flush()
            for order_id in (11, 12, 13):
                order = Order(id=order_id, user_id=1, status="shipped", total=Decimal("24.50"), subtotal=Decimal("24.50"), discount=Decimal("0.00"), shipping_fee=Decimal("0.00"), payment_status="unpaid", payment_method="4111111111111111", customer_name="First Customer", customer_email="delivery@example.com", delivery_address="1 First Street", delivery_city="Pune", delivery_state="Maharashtra", delivery_pincode="411001")
                order.items.append(OrderItem(product_id=1, product_name="History product", product_image="/history.png", quantity=1, unit_price=Decimal("24.50"), subtotal=Decimal("24.50")))
                db.add(order)
            db.add(Order(id=20, user_id=2, status="delivered", total=Decimal("999.00"), payment_status="paid"))

        self.user = SimpleNamespace(id=1, email="first@example.com", role="customer")

        def override_db():
            db = self.sessions()
            try:
                yield db
            finally:
                db.close()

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

    def test_order_history_is_customer_scoped_and_paginated(self):
        first_page = self.client.get("/api/orders?page=1&page_size=2").json()
        self.assertEqual(first_page["total"], 3)
        self.assertEqual(first_page["pages"], 2)
        self.assertEqual([order["id"] for order in first_page["items"]], [13, 12])
        self.assertTrue(all(order["payment_status"] == "unpaid" for order in first_page["items"]))
        self.assertNotIn(20, [order["id"] for order in first_page["items"]])
        second_page = self.client.get("/api/orders?page=2&page_size=2").json()
        self.assertEqual([order["id"] for order in second_page["items"]], [11])

    def test_customer_can_read_own_order_details_but_not_another_customers(self):
        own = self.client.get("/api/orders/11")
        self.assertEqual(own.status_code, 200, own.text)
        self.assertEqual(own.json()["items"][0]["quantity"], 1)
        self.assertEqual(own.json()["delivery_address"], "1 First Street")
        self.assertEqual(own.json()["payment_status"], "unpaid")
        self.assertIsNone(own.json()["payment_method"])
        self.assertNotIn("card_number", own.json())
        self.assertNotIn("payment_token", own.json())
        self.assertEqual(self.client.get("/api/orders/20").status_code, 404)

    def test_unauthenticated_history_is_rejected(self):
        app.dependency_overrides.pop(require_user, None)
        response = self.client.get("/api/orders")
        self.assertEqual(response.status_code, 401)

    def test_pagination_bounds_are_validated(self):
        self.assertEqual(self.client.get("/api/orders?page=0").status_code, 422)
        self.assertEqual(self.client.get("/api/orders?page_size=100").status_code, 422)


if __name__ == "__main__":
    unittest.main()
