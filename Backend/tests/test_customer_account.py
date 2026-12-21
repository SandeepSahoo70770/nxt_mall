import unittest
from fastapi import Depends
from sqlalchemy.orm import Session

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.main import Base, User, app, auth_rate_limiter, get_db, password_hasher, require_user


class CustomerAccountTests(unittest.TestCase):
    def setUp(self):
        auth_rate_limiter.clear()
        self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)

        @event.listens_for(self.engine, "connect")
        def enable_foreign_keys(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")

        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(bind=self.engine, expire_on_commit=False)
        self.initial_hash = password_hasher.hash("CurrentPassword123!")
        with self.sessions.begin() as db:
            db.add_all([
                User(id=1, email="first@example.com", password_hash=self.initial_hash, full_name="First Customer", address="Legacy address", role="customer"),
                User(id=2, email="second@example.com", password_hash=password_hasher.hash("OtherPassword123!"), full_name="Second Customer", address="Other address", role="customer"),
            ])

        self.user_id = 1

        def override_db():
            db = self.sessions()
            try:
                yield db
            finally:
                db.close()

        def override_user(db: Session = Depends(get_db)):
            return db.get(User, self.user_id)

        self.previous_overrides = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[require_user] = override_user
        self.client = TestClient(app)

    def tearDown(self):
        auth_rate_limiter.clear()
        self.client.close()
        app.dependency_overrides.clear()
        app.dependency_overrides.update(self.previous_overrides)
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def test_profile_read_and_update_are_scoped_and_never_return_password_hash(self):
        initial = self.client.get("/api/account/profile")
        self.assertEqual(initial.status_code, 200)
        self.assertEqual(initial.json()["email"], "first@example.com")
        self.assertNotIn("password_hash", initial.json())

        updated = self.client.put("/api/account/profile", json={"full_name": "Updated Customer", "phone": "9876543210"})
        self.assertEqual(updated.status_code, 200, updated.text)
        self.assertEqual(updated.json()["full_name"], "Updated Customer")
        self.assertEqual(updated.json()["phone"], "9876543210")
        with self.sessions() as db:
            other = db.get(User, 2)
            self.assertEqual(other.full_name, "Second Customer")
            self.assertIsNone(other.phone)

    def test_saved_address_crud_default_switch_and_owner_isolation(self):
        first = self.client.post("/api/account/addresses", json={
            "label": "Home", "address": "10 First Street", "city": "Pune", "state": "Maharashtra", "pincode": "411001",
        })
        self.assertEqual(first.status_code, 201, first.text)
        first_address = first.json()
        self.assertTrue(first_address["is_default"])
        second = self.client.post("/api/account/addresses", json={
            "label": "Work", "address": "20 Office Road", "city": "Mumbai", "state": "Maharashtra", "pincode": "400001",
        })
        self.assertEqual(second.status_code, 201, second.text)
        second_address = second.json()
        self.assertFalse(second_address["is_default"])

        switched = self.client.put(f"/api/account/addresses/{second_address['id']}", json={
            "label": second_address["label"], "address": second_address["address"], "city": second_address["city"], "state": second_address["state"], "pincode": second_address["pincode"], "is_default": True,
        })
        self.assertTrue(switched.json()["is_default"])
        saved = self.client.get("/api/account/addresses").json()
        self.assertEqual(len(saved), 2)
        self.assertEqual(saved[0]["id"], second_address["id"])
        self.assertFalse(next(address for address in saved if address["id"] == first_address["id"])["is_default"])

        self.user_id = 2
        self.assertEqual(self.client.get("/api/account/addresses").json(), [])
        self.assertEqual(self.client.put(f"/api/account/addresses/{first_address['id']}", json={"label": first_address["label"], "address": first_address["address"], "city": first_address["city"], "state": first_address["state"], "pincode": first_address["pincode"], "is_default": True}).status_code, 404)
        self.assertEqual(self.client.delete(f"/api/account/addresses/{first_address['id']}").status_code, 404)

        self.user_id = 1
        self.assertEqual(self.client.delete(f"/api/account/addresses/{second_address['id']}").status_code, 204)
        remaining = self.client.get("/api/account/addresses").json()
        self.assertEqual(len(remaining), 1)
        self.assertTrue(remaining[0]["is_default"])

    def test_password_change_verifies_current_password_and_stores_only_hash(self):
        wrong = self.client.put("/api/account/password", json={"current_password": "WrongPassword123!", "new_password": "NewPassword123!"})
        self.assertEqual(wrong.status_code, 400)
        changed = self.client.put("/api/account/password", json={"current_password": "CurrentPassword123!", "new_password": "NewPassword123!"})
        self.assertEqual(changed.status_code, 200, changed.text)
        self.assertEqual(changed.json(), {"updated": True})
        self.assertNotIn("password_hash", changed.json())
        with self.sessions() as db:
            user = db.get(User, 1)
            self.assertNotEqual(user.password_hash, self.initial_hash)
            self.assertTrue(password_hasher.verify("NewPassword123!", user.password_hash))
            self.assertFalse(password_hasher.verify("CurrentPassword123!", user.password_hash))

    def test_backend_rejects_invalid_profile_address_and_password_inputs(self):
        invalid_profile = self.client.put("/api/account/profile", json={"full_name": "A", "phone": "123"})
        invalid_address = self.client.post("/api/account/addresses", json={
            "label": "H", "address": "x", "city": "P", "state": "M", "pincode": "12",
        })
        same_password = self.client.put("/api/account/password", json={"current_password": "CurrentPassword123!", "new_password": "CurrentPassword123!"})
        self.assertEqual(invalid_profile.status_code, 422)
        self.assertEqual(invalid_address.status_code, 422)
        self.assertEqual(same_password.status_code, 422)
        self.assertEqual(self.client.get("/api/account/addresses").json(), [])

    def test_unauthenticated_account_access_is_rejected(self):
        app.dependency_overrides.pop(require_user, None)
        self.assertEqual(self.client.get("/api/account/profile").status_code, 401)

    def test_customer_cannot_access_admin_endpoint(self):
        self.assertEqual(self.client.get("/api/admin/overview").status_code, 403)

    def test_login_is_rate_limited_per_client(self):
        for _ in range(10):
            response = self.client.post("/api/auth/login", json={"email": "first@example.com", "password": "WrongPassword123!"})
            self.assertEqual(response.status_code, 401)
        limited = self.client.post("/api/auth/login", json={"email": "first@example.com", "password": "WrongPassword123!"})
        self.assertEqual(limited.status_code, 429)
        self.assertIn("Retry-After", limited.headers)

    def test_signup_is_rate_limited_per_client(self):
        for index in range(5):
            response = self.client.post("/api/auth/signup", json={
                "email": f"new{index}@example.com",
                "password": "NewCustomerPassword123!",
                "full_name": "New Customer",
                "address": "10 New Street",
            })
            self.assertEqual(response.status_code, 201, response.text)
        limited = self.client.post("/api/auth/signup", json={
            "email": "new5@example.com",
            "password": "NewCustomerPassword123!",
            "full_name": "New Customer",
            "address": "10 New Street",
        })
        self.assertEqual(limited.status_code, 429)
        self.assertIn("Retry-After", limited.headers)

    def test_validation_errors_do_not_echo_submitted_secrets(self):
        submitted_secret = "NeverEchoThisPassword123!"
        response = self.client.post("/api/auth/signup", json={
            "email": "not-an-email",
            "password": submitted_secret,
            "full_name": "Test Customer",
            "address": "10 Test Street",
        })
        self.assertEqual(response.status_code, 422)
        self.assertNotIn(submitted_secret, response.text)
        self.assertNotIn('"input"', response.text)


if __name__ == "__main__":
    unittest.main()
