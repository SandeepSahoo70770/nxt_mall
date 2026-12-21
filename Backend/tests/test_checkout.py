import unittest
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select, func
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.main import Base, CartItem, Category, Coupon, CustomerAddress, Order, OrderItem, Product, ProductImage, User, app, get_db, require_user


class CheckoutIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)

        @event.listens_for(self.engine, "connect")
        def enable_foreign_keys(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")

        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(bind=self.engine, expire_on_commit=False)
        self.session_key = "nxtmall_123e4567-e89b-42d3-a456-426614174000"
        with self.sessions.begin() as db:
            db.add_all([
                User(id=1, email="customer@example.test", password_hash="unused", full_name="Test Customer", address="Existing address", role="customer"),
                User(id=2, email="other@example.test", password_hash="unused", full_name="Other Customer", address="Other address", role="customer"),
            ])
            category = Category(name="Checkout", image="checkout.png")
            db.add(category)
            db.flush()
            db.add(Product(id=1, name="Checkout product", category_id=category.id, description="Real catalog row", price=Decimal("500.00"), old_price=Decimal("550.00"), rating="0.0", reviews="0", image="/checkout.png", stock=5, active=True))
            db.add(Coupon(code="SAVE10", discount_type="percent", discount_value=Decimal("10.00"), active=True, expires_at=datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=1)))
            db.add(CartItem(session_key=self.session_key, product_id=1, quantity=2))

        self.user = SimpleNamespace(id=1, email="customer@example.test", role="customer")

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

    def db_scalar(self, statement):
        with self.sessions() as db:
            return db.scalar(statement)

    def payload(self, **updates):
        body = {
            "customer_name": "Test Customer",
            "email": "delivery@example.com",
            "phone": "9876543210",
            "address": "12 Test Street",
            "city": "Bengaluru",
            "state": "Karnataka",
            "pincode": "560001",
            "coupon_code": None,
        }
        return {**body, **updates}

    def post_checkout(self, key=None, body=None):
        return self.client.post(
            f"/api/checkout?session_key={self.session_key}",
            json=body or self.payload(),
            headers={"Idempotency-Key": key or str(uuid4())},
        )

    def test_quote_is_server_calculated_with_coupon_and_shipping(self):
        response = self.client.get(
            f"/api/checkout/quote?session_key={self.session_key}&coupon_code=save10"
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["subtotal"], 1000.0)
        self.assertEqual(response.json()["discount"], 100.0)
        self.assertEqual(response.json()["shipping_fee"], 0.0)
        self.assertEqual(response.json()["total"], 900.0)

    def test_checkout_persists_address_totals_items_and_clears_cart_atomically(self):
        key = str(uuid4())
        response = self.post_checkout(key, self.payload(coupon_code="SAVE10"))
        self.assertEqual(response.status_code, 201, response.text)
        order = response.json()
        self.assertEqual(order["subtotal"], 1000.0)
        self.assertEqual(order["discount"], 100.0)
        self.assertEqual(order["shipping_fee"], 0.0)
        self.assertEqual(order["total"], 900.0)
        self.assertEqual(order["customer_email"], "delivery@example.com")
        self.assertEqual(order["delivery_pincode"], "560001")
        self.assertEqual(order["items"][0]["product_name"], "Checkout product")
        self.assertEqual(order["items"][0]["quantity"], 2)
        self.assertEqual(self.db_scalar(select(Product.stock).where(Product.id == 1)), 3)
        self.assertEqual(self.db_scalar(select(func.count()).select_from(CartItem)), 0)
        self.assertEqual(self.db_scalar(select(func.count()).select_from(OrderItem)), 1)

    def test_repeated_submission_with_same_key_returns_same_order(self):
        key = str(uuid4())
        first = self.post_checkout(key)
        second = self.post_checkout(key)
        self.assertEqual(first.status_code, 201, first.text)
        self.assertEqual(second.status_code, 201, second.text)
        self.assertEqual(first.json()["id"], second.json()["id"])
        self.assertEqual(self.db_scalar(select(func.count()).select_from(Order)), 1)
        self.assertEqual(self.db_scalar(select(Product.stock).where(Product.id == 1)), 3)

    def test_invalid_stock_or_coupon_keeps_cart_and_creates_no_order(self):
        with self.sessions.begin() as db:
            db.get(Product, 1).stock = 1
        response = self.post_checkout()
        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(self.db_scalar(select(func.count()).select_from(Order)), 0)
        self.assertEqual(self.db_scalar(select(func.count()).select_from(CartItem)), 1)

        with self.sessions.begin() as db:
            db.get(Product, 1).stock = 5
        bad_coupon = self.post_checkout(body=self.payload(coupon_code="DOESNOTEXIST"))
        self.assertEqual(bad_coupon.status_code, 422, bad_coupon.text)
        self.assertEqual(self.db_scalar(select(func.count()).select_from(Order)), 0)
        self.assertEqual(self.db_scalar(select(func.count()).select_from(CartItem)), 1)

    def test_invalid_contact_fields_are_rejected_before_database_changes(self):
        response = self.post_checkout(body=self.payload(phone="123", pincode="bad"))
        self.assertEqual(response.status_code, 422)
        self.assertEqual(self.db_scalar(select(func.count()).select_from(Order)), 0)
        self.assertEqual(self.db_scalar(select(func.count()).select_from(CartItem)), 1)

        spoofed = self.post_checkout(body={**self.payload(), "total": 0, "items": []})
        self.assertEqual(spoofed.status_code, 422)
        self.assertEqual(self.db_scalar(select(func.count()).select_from(Order)), 0)
        self.assertEqual(self.db_scalar(select(func.count()).select_from(CartItem)), 1)

    def test_cart_session_key_must_match_storefront_uuid_format(self):
        response = self.client.get("/api/cart?session_key=test_session_12345678")
        self.assertEqual(response.status_code, 422)
        accepted = self.client.get(f"/api/cart?session_key={self.session_key}")
        self.assertEqual(accepted.status_code, 200, accepted.text)

    def test_product_detail_gallery_to_cart_quantity_workflow(self):
        fallback_detail = self.client.get("/api/products/1")
        self.assertEqual(fallback_detail.status_code, 200, fallback_detail.text)
        self.assertEqual(fallback_detail.json()["images"], ["/checkout.png"])
        with self.sessions.begin() as db:
            db.add(ProductImage(product_id=1, image="/uploads/checkout-detail.png", sort_order=1))

        detail = self.client.get("/api/products/1")
        self.assertEqual(detail.status_code, 200, detail.text)
        self.assertEqual(detail.json()["name"], "Checkout product")
        self.assertEqual(detail.json()["images"], ["/uploads/checkout-detail.png"])
        self.assertEqual(detail.json()["stock"], 5)

        detail_session = "nxtmall_223e4567-e89b-42d3-a456-426614174000"
        added = self.client.post(
            f"/api/cart?session_key={detail_session}",
            json={"product_id": detail.json()["id"], "quantity": 3},
        )
        self.assertEqual(added.status_code, 201, added.text)
        self.assertEqual(added.json()["count"], 3)
        self.assertEqual(added.json()["items"][0]["product"]["name"], detail.json()["name"])
        self.assertEqual(added.json()["items"][0]["quantity"], 3)
        self.assertEqual(
            self.db_scalar(select(CartItem.quantity).where(CartItem.session_key == detail_session, CartItem.product_id == 1)),
            3,
        )

    def test_unavailable_product_detail_returns_404(self):
        self.assertEqual(self.client.get("/api/products/999").status_code, 404)
        with self.sessions.begin() as db:
            db.get(Product, 1).active = False
        self.assertEqual(self.client.get("/api/products/1").status_code, 404)

    def test_checkout_uses_saved_address_snapshot_and_rejects_other_users_address(self):
        with self.sessions.begin() as db:
            own_address = CustomerAddress(user_id=1, label="Home", address="Saved Street 1", city="Pune", state="Maharashtra", pincode="411001", is_default=True)
            other_address = CustomerAddress(user_id=2, label="Other", address="Private Street 2", city="Delhi", state="Delhi", pincode="110001", is_default=True)
            db.add_all([own_address, other_address])
            db.flush()
            own_id, other_id = own_address.id, other_address.id

        own_order = self.post_checkout(body=self.payload(address_id=own_id))
        self.assertEqual(own_order.status_code, 201, own_order.text)
        self.assertEqual(own_order.json()["delivery_address"], "Saved Street 1")
        self.assertEqual(own_order.json()["delivery_city"], "Pune")

        # The cart was cleared by the first successful order; add it back only to test a rejected foreign address.
        with self.sessions.begin() as db:
            db.add(CartItem(session_key=self.session_key, product_id=1, quantity=1))
        foreign_order = self.post_checkout(body=self.payload(address_id=other_id))
        self.assertEqual(foreign_order.status_code, 404)
        self.assertEqual(self.db_scalar(select(func.count()).select_from(Order)), 1)
        self.assertEqual(self.db_scalar(select(func.count()).select_from(CartItem)), 1)


if __name__ == "__main__":
    unittest.main()
