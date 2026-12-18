# NxT Mall API

FastAPI backend backed by MySQL. Products, categories, hero slides, cart items, wishlist selections, newsletter subscribers, JWT accounts, and order item snapshots are persisted in MySQL. Cart and wishlist rows remain scoped to a generated client session key.

## MySQL setup

1. Install and start MySQL Server. In a MySQL client, create the database and a local application user:

   ```sql
   CREATE DATABASE nxt_mall CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE USER 'nxtmall'@'127.0.0.1' IDENTIFIED BY 'choose-a-password';
   GRANT ALL PRIVILEGES ON nxt_mall.* TO 'nxtmall'@'127.0.0.1';
   FLUSH PRIVILEGES;
   ```

2. Copy `.env.example` to `.env`, set the MySQL password in `DATABASE_URL`, and replace `JWT_SECRET` with a long random value. `.env` is ignored by Git.
3. In this folder run `uv sync`.
4. For a new database, create the schema with `uv run alembic upgrade head`, then load categories and hero content with `uv run python -m app.seed`. Products are not seeded; add real products through Admin → Products.
5. For an existing database, take a fresh backup and verify its schema against `migrations/versions/20261217_0001_schema_baseline.py`. Only after confirming the baseline matches, run `uv run alembic stamp 20261217_0001`, then `uv run alembic upgrade head`. Stamping updates Alembic version tracking without executing baseline DDL.
6. Start the API with `uv run uvicorn app.main:app --reload` or `uv run fastapi dev main.py`. Both commands start the same API from `app.main`. The API no longer creates or alters tables at startup.
7. Set `Frontend/.env.local` to `VITE_API_BASE_URL=http://localhost:8000`, then start Vite from `Frontend/` with `npm run dev`.
8. Visit `http://localhost:8000/api/health` to confirm the API can reach MySQL and `/docs` to inspect endpoints.

## API

- `GET /api/categories`
- `GET /api/products?category=&q=&sort=featured|price_asc|top_rated&limit=&offset=`
- `GET /api/products/{product_id}`
- `GET /api/hero-slides`
- `GET /api/cart?session_key=...`; `POST /api/cart?session_key=...`; `DELETE /api/cart/{product_id}?session_key=...`
- `GET /api/wishlist?session_key=...`; `PUT /api/wishlist/{product_id}?session_key=...`
- `POST /api/newsletter`
- `GET /api/account/profile`, `PUT /api/account/profile`, and `PUT /api/account/password` (JWT required; self-only profile and verified-current-password updates)
- `GET|POST /api/account/addresses` and `PUT|DELETE /api/account/addresses/{address_id}` (JWT required; self-only saved delivery addresses)
- `POST /api/orders` (JWT required; prices and images come from the catalog, totals are server-calculated, and stock is reserved transactionally)
- `GET /api/checkout/quote?session_key=...&coupon_code=...` (JWT required; server-calculated checkout summary)
- `POST /api/checkout?session_key=...` (JWT required; send delivery details and an `Idempotency-Key` header)
- `GET /api/orders?page=1&page_size=10` and `GET /api/orders/{order_id}` (JWT required; customer-scoped paginated history and detail)
- `GET /api/admin/orders/{order_id}` (admin JWT required; complete order item details)

The schema is managed with Alembic; app startup, the seed script, and admin creation command do not create or alter tables. Order items retain product name, image, unit price, quantity, and subtotal snapshots. Checkout saves delivery details, calculates discounts and shipping from database values, reserves stock, and clears the cart in one transaction. Shipping is free at an item subtotal of ₹999 or more; otherwise it is ₹49. Active, unexpired coupons use the database coupon settings. Repeating the same idempotency key returns the original order. No payment gateway is connected. Stock is decremented when an order is created and restored on cancellation; reopening a cancelled order reserves stock again if available. Product deletion is restricted while referenced by order history; deactivate products instead. The order-items downgrade refuses to drop a populated table. Cart and wishlist are stored under a browser session key and are not linked to customer accounts. Never commit production credentials.

Checkout, payment-status, and delivery columns are nullable for legacy orders; no card or payment credentials are stored. Checkout orders begin with payment status `unpaid` until a payment integration records a later state. Customer phone and address-book schema is added by the `20261218_0005` migration; the legacy `users.address` field is preserved. Take a fresh backup and review pending revisions before `uv run alembic upgrade head`.
