"""NxT Mall API. Persistent commerce data is stored in MySQL."""
from datetime import datetime, timedelta, timezone
from collections import deque
from decimal import Decimal
import logging
from math import ceil
import os
import secrets
from pathlib import Path
from threading import Lock
from time import monotonic
from typing import Generator
from typing import Annotated
from uuid import uuid4
from urllib.parse import urlsplit
from app.product_search import search_conditions

from dotenv import load_dotenv
import jwt
from pwdlib import PasswordHash
from fastapi import Depends, FastAPI, File, Header, HTTPException, Query, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import OAuth2PasswordBearer
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator
from sqlalchemy import Boolean, CheckConstraint, DateTime, Float, ForeignKey, Integer, Numeric, String, Text, UniqueConstraint, cast, create_engine, func, or_, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, selectinload, sessionmaker


load_dotenv()
logger = logging.getLogger(__name__)

def required_setting(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value:
        raise RuntimeError(f"Required environment variable {name} is missing")
    return value


DATABASE_URL = required_setting("DATABASE_URL")
try:
    database_url = make_url(DATABASE_URL)
except Exception as exc:
    raise RuntimeError("DATABASE_URL must be a valid MySQL/PyMySQL URL") from exc
if database_url.drivername != "mysql+pymysql" or not all((database_url.username, database_url.password, database_url.host, database_url.database)):
    raise RuntimeError("DATABASE_URL must include MySQL/PyMySQL, username, password, host, and database")
engine = create_engine(DATABASE_URL, pool_pre_ping=True, pool_recycle=1800, hide_parameters=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


class Category(Base):
    __tablename__ = "categories"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100), unique=True, index=True)
    image: Mapped[str] = mapped_column(String(255))
    products: Mapped[list["Product"]] = relationship(back_populates="category")


class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(180), index=True)
    category_id: Mapped[int] = mapped_column(ForeignKey("categories.id"))
    description: Mapped[str] = mapped_column(String(500))
    price: Mapped[float] = mapped_column(Numeric(12, 2))
    old_price: Mapped[float] = mapped_column(Numeric(12, 2))
    rating: Mapped[str] = mapped_column(String(8), default="0.0")
    reviews: Mapped[str] = mapped_column(String(24), default="0")
    discount: Mapped[str | None] = mapped_column(String(16), nullable=True)
    image: Mapped[str] = mapped_column(String(500))
    stock: Mapped[int] = mapped_column(Integer, default=0)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    category: Mapped[Category] = relationship(back_populates="products")
    gallery: Mapped[list["ProductImage"]] = relationship(back_populates="product", cascade="all, delete-orphan", order_by="ProductImage.sort_order")


class ProductImage(Base):
    __tablename__ = "product_images"
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    image: Mapped[str] = mapped_column(String(500))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    product: Mapped[Product] = relationship(back_populates="gallery")


class CartItem(Base):
    __tablename__ = "cart_items"
    __table_args__ = (UniqueConstraint("session_key", "product_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    session_key: Mapped[str] = mapped_column(String(80), index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"))
    quantity: Mapped[int] = mapped_column(Integer, default=1)
    product: Mapped[Product] = relationship()


class WishlistItem(Base):
    __tablename__ = "wishlist_items"
    __table_args__ = (
        UniqueConstraint("session_key", "product_id"),
        UniqueConstraint("user_id", "product_id", name="uq_wishlist_items_user_product"),
        CheckConstraint("(user_id IS NOT NULL AND session_key IS NULL) OR (user_id IS NULL AND session_key IS NOT NULL)", name="ck_wishlist_items_single_owner"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    session_key: Mapped[str | None] = mapped_column(String(80), index=True, nullable=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"))


class Subscriber(Base):
    __tablename__ = "newsletter_subscribers"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True)


class HeroSlide(Base):
    __tablename__ = "hero_slides"
    id: Mapped[int] = mapped_column(primary_key=True)
    eyebrow: Mapped[str] = mapped_column(String(160))
    line_one: Mapped[str] = mapped_column(String(160))
    line_two: Mapped[str] = mapped_column(String(160), default="")
    highlight: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(String(300))
    image: Mapped[str] = mapped_column(String(500))
    alt: Mapped[str] = mapped_column(String(300))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True)
    full_name: Mapped[str | None] = mapped_column(String(120), default="", nullable=True)
    address: Mapped[str | None] = mapped_column(Text, nullable=True)
    phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    role: Mapped[str] = mapped_column(String(20), default="customer", server_default="customer", nullable=False, index=True)
    addresses: Mapped[list["CustomerAddress"]] = relationship(back_populates="user", cascade="all, delete-orphan", passive_deletes=True)


class CustomerAddress(Base):
    __tablename__ = "customer_addresses"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    label: Mapped[str] = mapped_column(String(40))
    address: Mapped[str] = mapped_column(Text)
    city: Mapped[str] = mapped_column(String(100))
    state: Mapped[str] = mapped_column(String(100))
    pincode: Mapped[str] = mapped_column(String(10))
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    user: Mapped[User] = relationship(back_populates="addresses")


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (UniqueConstraint("idempotency_key", name="uq_orders_idempotency_key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    status: Mapped[str] = mapped_column(String(32), default="pending", index=True)
    total: Mapped[float] = mapped_column(Numeric(12, 2), default=0)
    subtotal: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    discount: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    shipping_fee: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    coupon_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    payment_status: Mapped[str | None] = mapped_column(String(20), nullable=True)
    payment_method: Mapped[str | None] = mapped_column(String(40), nullable=True)
    customer_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    customer_email: Mapped[str | None] = mapped_column(String(254), nullable=True)
    customer_phone: Mapped[str | None] = mapped_column(String(20), nullable=True)
    delivery_address: Mapped[str | None] = mapped_column(Text, nullable=True)
    delivery_city: Mapped[str | None] = mapped_column(String(100), nullable=True)
    delivery_state: Mapped[str | None] = mapped_column(String(100), nullable=True)
    delivery_pincode: Mapped[str | None] = mapped_column(String(10), nullable=True)
    idempotency_key: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), index=True)
    items: Mapped[list["OrderItem"]] = relationship(back_populates="order", cascade="all, delete-orphan", passive_deletes=True, order_by="OrderItem.id")


class OrderItem(Base):
    __tablename__ = "order_items"
    __table_args__ = (
        UniqueConstraint("order_id", "product_id", name="uq_order_items_order_product"),
        CheckConstraint("quantity > 0", name="ck_order_items_quantity_positive"),
        CheckConstraint("unit_price >= 0", name="ck_order_items_unit_price_nonnegative"),
        CheckConstraint("subtotal >= 0", name="ck_order_items_subtotal_nonnegative"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"))
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="RESTRICT"))
    product_name: Mapped[str] = mapped_column(String(180))
    product_image: Mapped[str] = mapped_column(String(500))
    quantity: Mapped[int] = mapped_column(Integer)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    order: Mapped[Order] = relationship(back_populates="items")
    product: Mapped[Product] = relationship()


class Coupon(Base):
    __tablename__ = "coupons"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    discount_type: Mapped[str] = mapped_column(String(16))
    discount_value: Mapped[float] = mapped_column(Numeric(10, 2))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class StoreSetting(Base):
    __tablename__ = "store_settings"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(100), unique=True)
    value: Mapped[str] = mapped_column(Text)


def get_db() -> Generator[Session, None, None]:
    with SessionLocal() as db:
        yield db


app = FastAPI(title="NxT Mall API", version="1.0.0")


class AuthRateLimiter:
    def __init__(self, max_buckets: int = 10_000):
        self._events: dict[tuple[str, str], tuple[int, deque[float]]] = {}
        self._lock = Lock()
        self._max_buckets = max_buckets
        self._checks = 0

    def _prune(self, now: float) -> None:
        for key, (window, events) in list(self._events.items()):
            while events and events[0] + window <= now:
                events.popleft()
            if not events:
                del self._events[key]

    def retry_after(self, key: tuple[str, str], limit: int, window: int) -> int:
        now = monotonic()
        with self._lock:
            events_entry = self._events.get(key)
            if events_entry is None:
                if len(self._events) >= self._max_buckets:
                    self._prune(now)
                if len(self._events) >= self._max_buckets:
                    return window
                events = deque()
                self._events[key] = (window, events)
            else:
                _, events = events_entry

            while events and events[0] + window <= now:
                events.popleft()
            if len(events) >= limit:
                return max(1, ceil(events[0] + window - now))
            events.append(now)
            self._checks += 1
            if self._checks % 128 == 0:
                self._prune(now)
            return 0

    def clear(self) -> None:
        with self._lock:
            self._events.clear()
            self._checks = 0


auth_rate_limiter = AuthRateLimiter()


def enforce_auth_rate_limit(request: Request, action: str, limit: int, window: int) -> None:
    source = request.client.host if request.client else "unknown"
    retry_after = auth_rate_limiter.retry_after((action, source), limit, window)
    if retry_after:
        raise HTTPException(429, "Too many attempts. Try again later.", headers={"Retry-After": str(retry_after)})


cors_origins = [origin.strip().rstrip("/") for origin in required_setting("CORS_ORIGINS").split(",") if origin.strip()]
for origin in cors_origins:
    parsed_origin = urlsplit(origin)
    if "*" in origin or parsed_origin.scheme not in {"http", "https"} or not parsed_origin.netloc or parsed_origin.path or parsed_origin.query or parsed_origin.fragment:
        raise RuntimeError("CORS_ORIGINS must be comma-separated HTTP(S) origins without paths or wildcards")
if not cors_origins:
    raise RuntimeError("CORS_ORIGINS must contain at least one allowed origin")
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(dict.fromkeys(cors_origins)),
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
)
UPLOAD_ROOT = Path(__file__).resolve().parents[1] / "uploads"
PRODUCT_UPLOAD_DIR = UPLOAD_ROOT / "products"
PRODUCT_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=UPLOAD_ROOT), name="uploads")


@app.exception_handler(RequestValidationError)
async def sanitized_validation_error(_: Request, exc: RequestValidationError):
    details = [
        {"loc": list(error.get("loc", ())), "msg": error.get("msg", "Invalid value"), "type": error.get("type", "value_error")}
        for error in exc.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": details})

JWT_SECRET = required_setting("JWT_SECRET")
if JWT_SECRET == "development-only-change-this-secret" or len(JWT_SECRET.encode("utf-8")) < 32:
    raise RuntimeError("JWT_SECRET must be a non-placeholder value of at least 32 bytes")
try:
    JWT_EXPIRE_MINUTES = int(required_setting("JWT_EXPIRE_MINUTES"))
except ValueError as exc:
    raise RuntimeError("JWT_EXPIRE_MINUTES must be an integer") from exc
if not 1 <= JWT_EXPIRE_MINUTES <= 1440:
    raise RuntimeError("JWT_EXPIRE_MINUTES must be between 1 and 1440")
password_hasher = PasswordHash.recommended()
bearer_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")
optional_bearer_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login", auto_error=False)


class Credentials(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class SignupCredentials(Credentials):
    full_name: str = Field(min_length=2, max_length=120)
    address: str = Field(min_length=5, max_length=1000)


SessionKey = Annotated[str, Query(pattern=r"^nxtmall_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")]


def issue_token(user: User) -> str:
    now = datetime.now(timezone.utc)
    claims = {"sub": str(user.id), "email": user.email, "iat": now, "exp": now + timedelta(minutes=JWT_EXPIRE_MINUTES), "jti": secrets.token_urlsafe(12)}
    return jwt.encode(claims, JWT_SECRET, algorithm="HS256")


def require_user(token: str = Depends(bearer_scheme), db: Session = Depends(get_db)) -> User:
    try:
        claims = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
        user = db.get(User, int(claims["sub"]))
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError):
        raise HTTPException(401, "Invalid or expired token", headers={"WWW-Authenticate": "Bearer"})
    if user is None or not user.is_active:
        raise HTTPException(401, "User is unavailable", headers={"WWW-Authenticate": "Bearer"})
    return user


def optional_user(token: str | None = Depends(optional_bearer_scheme), db: Session = Depends(get_db)) -> User | None:
    if token is None:
        return None
    try:
        claims = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
        user = db.get(User, int(claims["sub"]))
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError):
        raise HTTPException(401, "Invalid or expired token", headers={"WWW-Authenticate": "Bearer"})
    if user is None or not user.is_active:
        raise HTTPException(401, "User is unavailable", headers={"WWW-Authenticate": "Bearer"})
    return user


def require_admin(user: User = Depends(require_user)) -> User:
    if user.role != "admin":
        raise HTTPException(403, "Administrator access is required")
    return user


@app.post("/api/auth/signup", status_code=201, tags=["authentication"])
def signup(payload: SignupCredentials, request: Request, db: Session = Depends(get_db)):
    enforce_auth_rate_limit(request, "signup", 5, 600)
    email = str(payload.email).lower()
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, "An account with this email already exists")
    user = User(email=email, full_name=payload.full_name.strip(), address=payload.address.strip(), password_hash=password_hasher.hash(payload.password))
    db.add(user)
    db.commit()
    db.refresh(user)
    return {"access_token": issue_token(user), "token_type": "bearer", "expires_in": JWT_EXPIRE_MINUTES * 60, "user": {"id": user.id, "email": user.email, "full_name": user.full_name}}


@app.post("/api/auth/login", tags=["authentication"])
def login(payload: Credentials, request: Request, db: Session = Depends(get_db)):
    enforce_auth_rate_limit(request, "login", 10, 60)
    user = db.scalar(select(User).where(User.email == str(payload.email).lower()))
    if not user or not password_hasher.verify(payload.password, user.password_hash):
        raise HTTPException(401, "Email or password is incorrect", headers={"WWW-Authenticate": "Bearer"})
    if not user.is_active:
        raise HTTPException(403, "Account is disabled")
    return {"access_token": issue_token(user), "token_type": "bearer", "expires_in": JWT_EXPIRE_MINUTES * 60, "user": {"id": user.id, "email": user.email, "full_name": user.full_name}}


@app.post("/api/admin/auth/login", tags=["admin authentication"])
def admin_login(payload: Credentials, request: Request, db: Session = Depends(get_db)):
    enforce_auth_rate_limit(request, "login", 10, 60)
    user = db.scalar(select(User).where(User.email == str(payload.email).lower()))
    if not user or user.role != "admin" or not password_hasher.verify(payload.password, user.password_hash):
        raise HTTPException(401, "Admin email or password is incorrect", headers={"WWW-Authenticate": "Bearer"})
    if not user.is_active:
        raise HTTPException(403, "Admin account is disabled")
    return {"access_token": issue_token(user), "token_type": "bearer", "expires_in": JWT_EXPIRE_MINUTES * 60, "user": {"id": user.id, "email": user.email, "full_name": user.full_name}}


@app.get("/api/admin/auth/me", tags=["admin authentication"])
def admin_current_user(user: User = Depends(require_admin)):
    return {"id": user.id, "email": user.email, "full_name": user.full_name, "address": user.address}


@app.get("/api/auth/me", tags=["authentication"])
def current_user(user: User = Depends(require_user)):
    return {"id": user.id, "email": user.email, "full_name": user.full_name, "address": user.address, "phone": user.phone}


def customer_profile_json(user: User) -> dict:
    return {"id": user.id, "email": user.email, "full_name": user.full_name, "phone": user.phone, "address": user.address}


def customer_address_json(address: CustomerAddress) -> dict:
    return {"id": address.id, "label": address.label, "address": address.address, "city": address.city, "state": address.state, "pincode": address.pincode, "is_default": address.is_default}


class CustomerProfileInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    full_name: str = Field(min_length=2, max_length=120)
    phone: str | None = Field(default=None, pattern=r"^[6-9][0-9]{9}$")


class CustomerAddressInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    label: str = Field(min_length=2, max_length=40)
    address: str = Field(min_length=5, max_length=1000)
    city: str = Field(min_length=2, max_length=100)
    state: str = Field(min_length=2, max_length=100)
    pincode: str = Field(pattern=r"^[0-9]{6}$")
    is_default: bool = False


class CustomerPasswordInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    current_password: str = Field(min_length=8, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)

    @model_validator(mode="after")
    def password_must_change(self):
        if self.current_password == self.new_password:
            raise ValueError("New password must differ from the current password")
        return self


@app.get("/api/account/profile", tags=["customer account"])
def get_customer_profile(user: User = Depends(require_user)):
    return customer_profile_json(user)


@app.put("/api/account/profile", tags=["customer account"])
def update_customer_profile(payload: CustomerProfileInput, user: User = Depends(require_user), db: Session = Depends(get_db)):
    user.full_name = payload.full_name
    user.phone = payload.phone
    db.commit()
    return customer_profile_json(user)


@app.get("/api/account/addresses", tags=["customer account"])
def list_customer_addresses(user: User = Depends(require_user), db: Session = Depends(get_db)):
    addresses = db.scalars(
        select(CustomerAddress)
        .where(CustomerAddress.user_id == user.id)
        .order_by(CustomerAddress.is_default.desc(), CustomerAddress.id.desc())
    ).all()
    return [customer_address_json(address) for address in addresses]


@app.post("/api/account/addresses", status_code=201, tags=["customer account"])
def create_customer_address(payload: CustomerAddressInput, user: User = Depends(require_user), db: Session = Depends(get_db)):
    existing = db.scalars(select(CustomerAddress).where(CustomerAddress.user_id == user.id)).all()
    make_default = payload.is_default or not existing
    if make_default:
        for address in existing:
            address.is_default = False
    address = CustomerAddress(user_id=user.id, **{**payload.model_dump(), "is_default": make_default})
    db.add(address)
    try:
        db.commit()
        db.refresh(address)
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(500, "Address could not be saved") from exc
    return customer_address_json(address)


@app.put("/api/account/addresses/{address_id}", tags=["customer account"])
def update_customer_address(address_id: int, payload: CustomerAddressInput, user: User = Depends(require_user), db: Session = Depends(get_db)):
    address = db.scalar(select(CustomerAddress).where(CustomerAddress.id == address_id, CustomerAddress.user_id == user.id))
    if not address:
        raise HTTPException(404, "Address not found")
    if payload.is_default:
        for other in db.scalars(select(CustomerAddress).where(CustomerAddress.user_id == user.id, CustomerAddress.id != address.id)).all():
            other.is_default = False
    for key, value in payload.model_dump().items():
        setattr(address, key, value)
    db.commit()
    return customer_address_json(address)


@app.delete("/api/account/addresses/{address_id}", status_code=204, tags=["customer account"])
def delete_customer_address(address_id: int, user: User = Depends(require_user), db: Session = Depends(get_db)):
    address = db.scalar(select(CustomerAddress).where(CustomerAddress.id == address_id, CustomerAddress.user_id == user.id))
    if not address:
        raise HTTPException(404, "Address not found")
    was_default = address.is_default
    db.delete(address)
    if was_default:
        replacement = db.scalar(
            select(CustomerAddress).where(CustomerAddress.user_id == user.id, CustomerAddress.id != address_id).order_by(CustomerAddress.id.desc()).limit(1)
        )
        if replacement:
            replacement.is_default = True
    db.commit()


@app.put("/api/account/password", tags=["customer account"])
def update_customer_password(payload: CustomerPasswordInput, user: User = Depends(require_user), db: Session = Depends(get_db)):
    if not password_hasher.verify(payload.current_password, user.password_hash):
        raise HTTPException(400, "Current password is incorrect")
    user.password_hash = password_hasher.hash(payload.new_password)
    db.commit()
    return {"updated": True}


class CartRequest(BaseModel):
    product_id: int
    quantity: int = Field(default=1, ge=1, le=99)


class OrderItemRequest(BaseModel):
    product_id: int = Field(gt=0, strict=True)
    quantity: int = Field(ge=1, le=99, strict=True)


class OrderCreateRequest(BaseModel):
    items: list[OrderItemRequest] = Field(min_length=1, max_length=50)

    @model_validator(mode="after")
    def unique_products(self):
        product_ids = [item.product_id for item in self.items]
        if len(product_ids) != len(set(product_ids)):
            raise ValueError("Each product may appear only once in an order")
        return self


class CheckoutRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    customer_name: str = Field(min_length=2, max_length=120)
    email: EmailStr = Field(max_length=254)
    phone: str = Field(pattern=r"^[6-9][0-9]{9}$")
    address: str = Field(min_length=5, max_length=1000)
    city: str = Field(min_length=2, max_length=100)
    state: str = Field(min_length=2, max_length=100)
    pincode: str = Field(pattern=r"^[0-9]{6}$")
    coupon_code: str | None = Field(default=None, max_length=64)
    address_id: int | None = Field(default=None, gt=0)


class SubscribeRequest(BaseModel):
    email: EmailStr


class AdminProductInput(BaseModel):
    name: str = Field(min_length=2, max_length=180)
    category_id: int
    description: str = Field(max_length=500)
    price: float = Field(gt=0)
    old_price: float = Field(gt=0)
    image: str | None = Field(default=None, max_length=500)
    images: list[str] = Field(default_factory=list, max_length=8)
    stock: int = Field(ge=0)
    discount: str | None = Field(default=None, max_length=16)
    active: bool = True


def order_json(order: Order, customer: str = "") -> dict:
    safe_payment_method = order.payment_method if order.payment_method in {"cash_on_delivery", "card", "upi", "netbanking", "wallet"} else None
    return {
        "id": order.id,
        "customer": customer,
        "status": order.status,
        "total": float(order.total),
        "subtotal": float(order.subtotal or 0),
        "discount": float(order.discount or 0),
        "shipping_fee": float(order.shipping_fee or 0),
        "coupon_code": order.coupon_code,
        "payment_status": order.payment_status or "not_recorded",
        "payment_method": safe_payment_method,
        "customer_name": order.customer_name,
        "customer_email": order.customer_email,
        "customer_phone": order.customer_phone,
        "delivery_address": order.delivery_address,
        "delivery_city": order.delivery_city,
        "delivery_state": order.delivery_state,
        "delivery_pincode": order.delivery_pincode,
        "created_at": order.created_at.isoformat() if order.created_at else None,
        "items": [
            {
                "id": item.id,
                "product_id": item.product_id,
                "product_name": item.product_name,
                "product_image": item.product_image,
                "quantity": item.quantity,
                "unit_price": float(item.unit_price),
                "subtotal": float(item.subtotal),
            }
            for item in order.items
        ],
    }


class AdminCategoryInput(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    image: str = Field(min_length=1, max_length=255)


class AdminCouponInput(BaseModel):
    code: str = Field(min_length=2, max_length=64)
    discount_type: str = Field(pattern="^(percent|amount)$")
    discount_value: float = Field(gt=0)
    active: bool = True
    expires_at: datetime | None = None


class AdminProfileInput(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    address: str = Field(min_length=5, max_length=1000)


class AdminSettingInput(BaseModel):
    values: dict[str, str]


def product_json(product: Product) -> dict:
    images = [image.image for image in product.gallery] or [product.image]
    return {"id": product.id, "name": product.name, "category": product.category.name, "description": product.description, "price": float(product.price), "oldPrice": float(product.old_price), "rating": product.rating, "reviews": product.reviews, "discount": product.discount, "image": images[0], "images": images, "stock": product.stock}


FREE_SHIPPING_THRESHOLD = Decimal("999.00")
STANDARD_SHIPPING_FEE = Decimal("49.00")


def checkout_quote(db: Session, session_key: str, coupon_code: str | None, *, lock: bool = False) -> dict:
    cart_query = select(CartItem).where(CartItem.session_key == session_key).order_by(CartItem.product_id)
    if lock:
        cart_query = cart_query.with_for_update()
    cart_items = db.scalars(cart_query).all()
    if not cart_items:
        raise HTTPException(409, "Your cart is empty")

    quantities = {item.product_id: item.quantity for item in cart_items}
    product_query = (
        select(Product)
        .options(selectinload(Product.gallery))
        .where(Product.id.in_(quantities))
        .order_by(Product.id)
    )
    if lock:
        product_query = product_query.with_for_update()
    products = {product.id: product for product in db.scalars(product_query).all()}
    missing = set(quantities) - products.keys()
    if missing:
        raise HTTPException(409, "Your cart contains a product that is no longer available")

    lines = []
    subtotal = Decimal("0.00")
    for product_id, quantity in quantities.items():
        product = products[product_id]
        if not product.active:
            raise HTTPException(409, f"{product.name} is unavailable")
        if quantity < 1 or product.stock < quantity:
            raise HTTPException(409, f"Not enough stock for {product.name}")
        unit_price = Decimal(product.price)
        if unit_price < 0:
            raise HTTPException(409, f"Invalid price for {product.name}")
        line_subtotal = (unit_price * quantity).quantize(Decimal("0.01"))
        subtotal += line_subtotal
        images = product.gallery
        lines.append({
            "product": product,
            "quantity": quantity,
            "unit_price": unit_price,
            "subtotal": line_subtotal,
            "product_image": images[0].image if images else product.image,
        })

    coupon = None
    discount = Decimal("0.00")
    normalized_code = coupon_code.strip().upper() if coupon_code and coupon_code.strip() else None
    if normalized_code:
        coupon = db.scalar(select(Coupon).where(Coupon.code == normalized_code).with_for_update() if lock else select(Coupon).where(Coupon.code == normalized_code))
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        if not coupon or not coupon.active or (coupon.expires_at and coupon.expires_at <= now):
            raise HTTPException(422, "This coupon is invalid or expired")
        value = Decimal(coupon.discount_value)
        discount = subtotal * value / Decimal("100") if coupon.discount_type == "percent" else value
        discount = min(discount, subtotal).quantize(Decimal("0.01"))

    shipping_fee = Decimal("0.00") if subtotal >= FREE_SHIPPING_THRESHOLD else STANDARD_SHIPPING_FEE
    total = (subtotal - discount + shipping_fee).quantize(Decimal("0.01"))
    return {
        "cart_items": cart_items,
        "lines": lines,
        "subtotal": subtotal.quantize(Decimal("0.01")),
        "discount": discount,
        "shipping_fee": shipping_fee,
        "total": total,
        "coupon_code": normalized_code if coupon else None,
        "items": [{
            "product_id": line["product"].id,
            "product_name": line["product"].name,
            "product_image": line["product_image"],
            "quantity": line["quantity"],
            "unit_price": float(line["unit_price"]),
            "subtotal": float(line["subtotal"]),
        } for line in lines],
    }


@app.get("/", tags=["health"])
def health():
    return {"service": "NxT Mall API", "status": "ok", "docs": "/docs"}


@app.get("/api/health", tags=["health"])
def db_health(db: Session = Depends(get_db)):
    db.execute(select(1))
    return {"status": "ok", "database": "mysql"}


@app.get("/api/checkout/quote")
def get_checkout_quote(
    session_key: SessionKey,
    coupon_code: str | None = Query(default=None, max_length=64),
    _: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    quote = checkout_quote(db, session_key, coupon_code)
    return {key: value for key, value in quote.items() if key in {"items", "subtotal", "discount", "shipping_fee", "total", "coupon_code"}}


@app.post("/api/checkout", status_code=201)
def checkout(
    payload: CheckoutRequest,
    session_key: SessionKey,
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=16, max_length=80, pattern=r"^[A-Za-z0-9._:-]+$"),
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    existing = db.scalar(
        select(Order).options(selectinload(Order.items)).where(Order.idempotency_key == idempotency_key)
    )
    if existing:
        if existing.user_id != user.id:
            raise HTTPException(409, "This checkout request key has already been used")
        return order_json(existing, existing.customer_email or user.email)

    try:
        quote = checkout_quote(db, session_key, payload.coupon_code, lock=True)
        delivery = {
            "address": payload.address,
            "city": payload.city,
            "state": payload.state,
            "pincode": payload.pincode,
        }
        if payload.address_id is not None:
            saved_address = db.scalar(
                select(CustomerAddress)
                .where(CustomerAddress.id == payload.address_id, CustomerAddress.user_id == user.id)
                .with_for_update()
            )
            if not saved_address:
                raise HTTPException(404, "Saved address not found")
            delivery = {
                "address": saved_address.address,
                "city": saved_address.city,
                "state": saved_address.state,
                "pincode": saved_address.pincode,
            }
        order = Order(
            user_id=user.id,
            status="pending",
            subtotal=quote["subtotal"],
            discount=quote["discount"],
            shipping_fee=quote["shipping_fee"],
            total=quote["total"],
            coupon_code=quote["coupon_code"],
            payment_status="unpaid",
            customer_name=payload.customer_name,
            customer_email=str(payload.email),
            customer_phone=payload.phone,
            delivery_address=delivery["address"],
            delivery_city=delivery["city"],
            delivery_state=delivery["state"],
            delivery_pincode=delivery["pincode"],
            idempotency_key=idempotency_key,
        )
        db.add(order)
        db.flush()
        for line in quote["lines"]:
            product = line["product"]
            product.stock -= line["quantity"]
            order.items.append(OrderItem(
                product_id=product.id,
                product_name=product.name,
                product_image=line["product_image"],
                quantity=line["quantity"],
                unit_price=line["unit_price"],
                subtotal=line["subtotal"],
            ))
        for cart_item in quote["cart_items"]:
            db.delete(cart_item)
        db.commit()
        db.refresh(order)
        return order_json(order, str(payload.email))
    except IntegrityError:
        db.rollback()
        existing = db.scalar(
            select(Order).options(selectinload(Order.items)).where(Order.idempotency_key == idempotency_key)
        )
        if existing and existing.user_id == user.id:
            return order_json(existing, existing.customer_email or user.email)
        raise HTTPException(409, "Checkout could not be completed because the cart changed. Refresh and try again")
    except HTTPException:
        db.rollback()
        existing = db.scalar(
            select(Order).options(selectinload(Order.items)).where(Order.idempotency_key == idempotency_key)
        )
        if existing and existing.user_id == user.id:
            return order_json(existing, existing.customer_email or user.email)
        raise
    except Exception:
        db.rollback()
        raise


@app.get("/api/categories")
def list_categories(db: Session = Depends(get_db)):
    return [{"id": c.id, "name": c.name, "image": c.image} for c in db.scalars(select(Category).order_by(Category.id))]


@app.get("/api/products")
def list_products(
    response: Response,
    category: str | None = Query(default=None, max_length=100),
    q: str | None = Query(default=None, max_length=180),
    sort: str = Query(default="featured", pattern="^(featured|price_asc|price_desc|top_rated|newest)$"),
    min_price: Decimal | None = Query(default=None, ge=0),
    max_price: Decimal | None = Query(default=None, ge=0),
    available: bool | None = None,
    discounted: bool | None = None,
    min_discount: int | None = Query(default=None, ge=1, le=100),
    ids: list[int] | None = Query(default=None),
    limit: int = Query(24, ge=1, le=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    if min_price is not None and max_price is not None and min_price > max_price:
        raise HTTPException(422, "Minimum price cannot exceed maximum price")
    stmt = select(Product).join(Category).where(Product.active.is_(True))
    if category:
        stmt = stmt.where(Category.name == category)
    if ids is not None:
        stmt = stmt.where(Product.id.in_(ids)) if ids else stmt.where(Product.id == -1)
    relevance = None
    if q:
        condition, relevance = search_conditions(q, Product, Category)
        if condition is not None:
            stmt = stmt.where(condition)
    if min_price is not None:
        stmt = stmt.where(Product.price >= min_price)
    if max_price is not None:
        stmt = stmt.where(Product.price <= max_price)
    if available is True:
        stmt = stmt.where(Product.stock > 0)
    elif available is False:
        stmt = stmt.where(Product.stock <= 0)
    discount_percent = (Product.old_price - Product.price) * 100 / func.nullif(Product.old_price, 0)
    has_discount = Product.old_price.is_not(None) & Product.price.is_not(None) & (Product.old_price > 0) & (Product.price < Product.old_price)
    if discounted is True:
        stmt = stmt.where(has_discount)
    elif discounted is False:
        stmt = stmt.where(or_(Product.old_price.is_(None), Product.price.is_(None), Product.old_price <= 0, Product.price >= Product.old_price))
    if min_discount is not None:
        stmt = stmt.where(has_discount, discount_percent >= min_discount)
    total = db.scalar(select(func.count(Product.id)).select_from(Product).join(Category).where(*stmt._where_criteria)) or 0
    if sort == "price_asc":
        stmt = stmt.order_by(Product.price.asc(), Product.id.asc())
    elif sort == "price_desc":
        stmt = stmt.order_by(Product.price.desc(), Product.id.desc())
    elif sort == "top_rated":
        stmt = stmt.order_by(cast(Product.rating, Float).desc(), Product.id.desc())
    elif sort == "newest":
        stmt = stmt.order_by(Product.id.desc())
    else:
        stmt = stmt.order_by(*([relevance.asc()] if relevance is not None else []), Product.id.asc())
    response.headers["X-Total-Count"] = str(total)
    response.headers["Access-Control-Expose-Headers"] = "X-Total-Count"
    return [product_json(p) for p in db.scalars(stmt.offset(offset).limit(limit)).all()]


@app.get("/api/products/suggestions")
def product_suggestions(q: str = Query(min_length=2, max_length=100), limit: int = Query(default=8, ge=1, le=12), db: Session = Depends(get_db)):
    condition, relevance = search_conditions(q, Product, Category)
    if condition is None:
        return []
    matches = db.execute(
        select(Product.name, Category.name.label("category"))
        .join(Category)
        .where(Product.active.is_(True), condition)
        .order_by(relevance.asc(), Product.name.asc())
        .limit(limit * 4)
    ).all()
    suggestions: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for name, category_name in matches:
        for label, kind in ((name, "product"), (category_name, "category")):
            key = (kind, label.casefold())
            if key not in seen:
                seen.add(key)
                suggestions.append({"label": label, "type": kind})
                if len(suggestions) == limit:
                    return suggestions
    return suggestions


@app.get("/api/products/{product_id}")
def get_product(product_id: int, db: Session = Depends(get_db)):
    product = db.get(Product, product_id)
    if not product or not product.active:
        raise HTTPException(404, "Product not found")
    return product_json(product)


@app.get("/api/hero-slides")
def list_hero_slides(db: Session = Depends(get_db)):
    return [{"eyebrow": h.eyebrow, "lineOne": h.line_one, "lineTwo": h.line_two, "highlight": h.highlight, "description": h.description, "image": h.image, "alt": h.alt} for h in db.scalars(select(HeroSlide).order_by(HeroSlide.sort_order))]


@app.post("/api/orders", status_code=201)
def create_order(payload: OrderCreateRequest, user: User = Depends(require_user), db: Session = Depends(get_db)):
    requested = {item.product_id: item.quantity for item in payload.items}
    try:
        products = db.scalars(
            select(Product)
            .options(selectinload(Product.gallery))
            .where(Product.id.in_(requested))
            .order_by(Product.id)
            .with_for_update()
        ).all()
        by_id = {product.id: product for product in products}
        missing = set(requested) - by_id.keys()
        if missing:
            raise HTTPException(404, "One or more products could not be found")

        total = Decimal("0.00")
        lines: list[tuple[Product, int, Decimal, Decimal, str]] = []
        for product_id, quantity in requested.items():
            product = by_id[product_id]
            if not product.active:
                raise HTTPException(409, f"{product.name} is unavailable")
            if product.stock < quantity:
                raise HTTPException(409, f"Not enough stock for {product.name}")
            unit_price = Decimal(product.price)
            if unit_price < 0:
                raise HTTPException(409, f"Invalid price for {product.name}")
            subtotal = (unit_price * quantity).quantize(Decimal("0.01"))
            image = product.gallery[0].image if product.gallery else product.image
            lines.append((product, quantity, unit_price, subtotal, image))
            total += subtotal

        order = Order(user_id=user.id, status="pending", total=total, subtotal=total)
        db.add(order)
        db.flush()
        for product, quantity, unit_price, subtotal, image in lines:
            product.stock -= quantity
            order.items.append(OrderItem(
                product_id=product.id,
                product_name=product.name,
                product_image=image,
                quantity=quantity,
                unit_price=unit_price,
                subtotal=subtotal,
            ))
        db.commit()
        db.refresh(order)
        return order_json(order, user.email)
    except Exception:
        db.rollback()
        raise


@app.get("/api/orders")
def customer_orders(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=50),
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    owned_orders = Order.user_id == user.id
    total = db.scalar(select(func.count(Order.id)).where(owned_orders)) or 0
    orders = db.scalars(
        select(Order)
        .options(selectinload(Order.items))
        .where(owned_orders)
        .order_by(Order.created_at.desc(), Order.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return {
        "items": [order_json(order, order.customer_email or user.email) for order in orders],
        "page": page,
        "page_size": page_size,
        "total": total,
        "pages": (total + page_size - 1) // page_size,
    }


@app.get("/api/orders/{order_id}")
def customer_order_detail(order_id: int, user: User = Depends(require_user), db: Session = Depends(get_db)):
    order = db.scalar(
        select(Order)
        .options(selectinload(Order.items))
        .where(Order.id == order_id, Order.user_id == user.id)
    )
    if not order:
        raise HTTPException(404, "Order not found")
    return order_json(order, user.email)


@app.get("/api/cart")
def get_cart(session_key: SessionKey, db: Session = Depends(get_db)):
    items = db.scalars(select(CartItem).where(CartItem.session_key == session_key)).all()
    return {"items": [{"product": product_json(i.product), "quantity": i.quantity} for i in items], "count": sum(i.quantity for i in items)}


@app.post("/api/cart", status_code=201)
def add_cart_item(payload: CartRequest, session_key: SessionKey, db: Session = Depends(get_db)):
    if not db.get(Product, payload.product_id):
        raise HTTPException(404, "Product not found")
    item = db.scalar(select(CartItem).where(CartItem.session_key == session_key, CartItem.product_id == payload.product_id))
    if item:
        item.quantity = min(item.quantity + payload.quantity, 99)
    else:
        db.add(CartItem(session_key=session_key, product_id=payload.product_id, quantity=payload.quantity))
    db.commit()
    return get_cart(session_key, db)


@app.delete("/api/cart/{product_id}")
def remove_cart_item(product_id: int, session_key: SessionKey, db: Session = Depends(get_db)):
    item = db.scalar(select(CartItem).where(CartItem.session_key == session_key, CartItem.product_id == product_id))
    if item:
        db.delete(item)
        db.commit()
    return get_cart(session_key, db)


def wishlist_owner_filter(session_key: str, user: User | None):
    if user is not None:
        return WishlistItem.user_id == user.id
    return WishlistItem.user_id.is_(None) & (WishlistItem.session_key == session_key)


@app.get("/api/wishlist")
def get_wishlist(session_key: SessionKey, user: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    ids = db.scalars(select(WishlistItem.product_id).where(wishlist_owner_filter(session_key, user))).all()
    if not ids:
        return {"productIds": [], "unavailableProductIds": []}
    available = set(db.scalars(select(Product.id).where(Product.id.in_(ids), Product.active.is_(True))).all())
    return {"productIds": ids, "unavailableProductIds": [product_id for product_id in ids if product_id not in available]}


@app.put("/api/wishlist/{product_id}")
def toggle_wishlist(product_id: int, session_key: SessionKey, user: User | None = Depends(optional_user), db: Session = Depends(get_db)):
    product = db.scalar(select(Product).where(Product.id == product_id).with_for_update())
    item = db.scalar(select(WishlistItem).where(wishlist_owner_filter(session_key, user), WishlistItem.product_id == product_id).with_for_update())
    if item:
        db.delete(item)
        saved = False
    else:
        if not product or not product.active:
            raise HTTPException(404, "Product is unavailable")
        db.add(WishlistItem(session_key=session_key if user is None else None, user_id=user.id if user else None, product_id=product_id))
        saved = True
    db.commit()
    return {"productId": product_id, "saved": saved}


@app.post("/api/wishlist/sync")
def sync_guest_wishlist(session_key: SessionKey, user: User = Depends(require_user), db: Session = Depends(get_db)):
    try:
        db.scalar(select(User).where(User.id == user.id).with_for_update())
        guest_items = db.scalars(select(WishlistItem).where(WishlistItem.user_id.is_(None), WishlistItem.session_key == session_key).order_by(WishlistItem.product_id).with_for_update()).all()
        account_ids = set(db.scalars(select(WishlistItem.product_id).where(WishlistItem.user_id == user.id).with_for_update()).all())
        for item in guest_items:
            if item.product_id in account_ids:
                db.delete(item)
            else:
                item.user_id = user.id
                item.session_key = None
                account_ids.add(item.product_id)
        db.commit()
        return get_wishlist(session_key, user, db)
    except Exception:
        db.rollback()
        raise

@app.post("/api/newsletter", status_code=201)
def subscribe(payload: SubscribeRequest, db: Session = Depends(get_db)):
    email = str(payload.email).lower()
    if db.scalar(select(Subscriber).where(Subscriber.email == email)):
        return {"message": "Already subscribed"}
    db.add(Subscriber(email=email))
    db.commit()
    return {"message": "Subscription saved"}


def admin_product_json(product: Product) -> dict:
    return {**product_json(product), "category_id": product.category_id, "active": product.active}


@app.get("/api/admin/overview")
def admin_overview(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    latest = db.scalars(select(Order).order_by(Order.created_at.desc(), Order.id.desc()).limit(6)).all()
    return {
        "products": db.scalar(select(func.count(Product.id))) or 0,
        "customers": db.scalar(select(func.count(User.id)).where(User.role == "customer")) or 0,
        "orders": db.scalar(select(func.count(Order.id))) or 0,
        "revenue": float(db.scalar(select(func.coalesce(func.sum(Order.total), 0))) or 0),
        "recent_orders": [{"id": o.id, "customer": db.get(User, o.user_id).email if o.user_id and db.get(User, o.user_id) else "", "status": o.status, "total": float(o.total), "created_at": o.created_at.isoformat() if o.created_at else None} for o in latest],
    }


@app.get("/api/admin/products")
def admin_products(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    return [admin_product_json(p) for p in db.scalars(select(Product).order_by(Product.id.desc())).all()]


@app.post("/api/admin/uploads/products", tags=["admin products"])
async def admin_upload_product_images(files: list[UploadFile] = File(...), _: User = Depends(require_admin)):
    if not files or len(files) > 8:
        raise HTTPException(400, "Upload between 1 and 8 product images")

    signatures = {
        "png": lambda data: data.startswith(b"\x89PNG\r\n\x1a\n"),
        "jpg": lambda data: data.startswith(b"\xff\xd8\xff"),
        "webp": lambda data: data.startswith(b"RIFF") and data[8:12] == b"WEBP",
        "gif": lambda data: data.startswith((b"GIF87a", b"GIF89a")),
    }
    validated: list[tuple[bytes, str]] = []
    total_bytes = 0
    for file in files:
        contents = await file.read(8 * 1024 * 1024 + 1)
        if not contents:
            raise HTTPException(400, "An uploaded image is empty")
        if len(contents) > 8 * 1024 * 1024:
            raise HTTPException(413, "Each image must be 8 MB or smaller")
        total_bytes += len(contents)
        if total_bytes > 32 * 1024 * 1024:
            raise HTTPException(413, "The combined upload must be 32 MB or smaller")
        extension = next((ext for ext, valid in signatures.items() if valid(contents)), None)
        if not extension:
            raise HTTPException(415, "Upload valid PNG, JPG, WebP, or GIF images")
        validated.append((contents, extension))

    image_paths = []
    for contents, extension in validated:
        filename = f"{uuid4().hex}.{extension}"
        (PRODUCT_UPLOAD_DIR / filename).write_bytes(contents)
        image_paths.append(f"/uploads/products/{filename}")
    return {"images": image_paths}


@app.post("/api/admin/products", status_code=201)
def admin_create_product(payload: AdminProductInput, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    if not db.get(Category, payload.category_id):
        raise HTTPException(404, "Category not found")
    image_paths = list(dict.fromkeys([*payload.images, *([payload.image] if payload.image else [])]))
    if not image_paths:
        raise HTTPException(422, "Upload at least one product image")
    product = Product(**payload.model_dump(exclude={"image", "images"}), image=image_paths[0])
    product.gallery = [ProductImage(image=image, sort_order=index) for index, image in enumerate(image_paths)]
    db.add(product)
    try:
        db.commit()
        db.refresh(product)
    except IntegrityError as exc:
        db.rollback()
        logger.exception("Integrity error while creating product")
        raise HTTPException(409, "Product could not be saved. Check the selected category and product data, then try again.") from exc
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Database error while creating product")
        raise HTTPException(500, "MySQL could not save this product. Check the Backend terminal for the database error.") from exc
    return admin_product_json(product)


@app.put("/api/admin/products/{product_id}")
def admin_update_product(product_id: int, payload: AdminProductInput, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    product = db.get(Product, product_id)
    if not product:
        raise HTTPException(404, "Product not found")
    if not db.get(Category, payload.category_id):
        raise HTTPException(404, "Category not found")
    image_paths = list(dict.fromkeys([*payload.images, *([payload.image] if payload.image else [])]))
    if not image_paths:
        raise HTTPException(422, "Keep or upload at least one product image")
    for key, value in payload.model_dump(exclude={"image", "images"}).items():
        setattr(product, key, value)
    product.image = image_paths[0]
    product.gallery = [ProductImage(image=image, sort_order=index) for index, image in enumerate(image_paths)]
    try:
        db.commit()
        db.refresh(product)
    except IntegrityError as exc:
        db.rollback()
        logger.exception("Integrity error while updating product %s", product_id)
        raise HTTPException(409, "Product could not be updated. Check the selected category and product data, then try again.") from exc
    except SQLAlchemyError as exc:
        db.rollback()
        logger.exception("Database error while updating product %s", product_id)
        raise HTTPException(500, "MySQL could not update this product. Check the Backend terminal for the database error.") from exc
    return admin_product_json(product)


@app.delete("/api/admin/products/{product_id}", status_code=204)
def admin_delete_product(product_id: int, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    product = db.get(Product, product_id)
    if not product:
        raise HTTPException(404, "Product not found")
    db.delete(product)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "This product is referenced by order history and cannot be deleted. Hide it from the storefront instead.") from exc


@app.get("/api/admin/categories")
def admin_categories(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    return [{"id": c.id, "name": c.name, "image": c.image, "product_count": db.scalar(select(func.count(Product.id)).where(Product.category_id == c.id)) or 0} for c in db.scalars(select(Category).order_by(Category.name)).all()]


@app.post("/api/admin/categories", status_code=201)
def admin_create_category(payload: AdminCategoryInput, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    category = Category(name=payload.name.strip(), image=payload.image.strip())
    db.add(category)
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise HTTPException(409, "A category with this name already exists")
    db.refresh(category)
    return {"id": category.id, "name": category.name, "image": category.image, "product_count": 0}


@app.put("/api/admin/categories/{category_id}")
def admin_update_category(category_id: int, payload: AdminCategoryInput, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    category = db.get(Category, category_id)
    if not category:
        raise HTTPException(404, "Category not found")
    category.name = payload.name.strip()
    category.image = payload.image.strip()
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise HTTPException(409, "A category with this name already exists")
    db.refresh(category)
    return {"id": category.id, "name": category.name, "image": category.image, "product_count": db.scalar(select(func.count(Product.id)).where(Product.category_id == category.id)) or 0}


@app.delete("/api/admin/categories/{category_id}", status_code=204)
def admin_delete_category(category_id: int, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    category = db.get(Category, category_id)
    if not category:
        raise HTTPException(404, "Category not found")
    if db.scalar(select(func.count(Product.id)).where(Product.category_id == category_id)):
        raise HTTPException(409, "Move or delete this category's products before deleting it")
    db.delete(category)
    db.commit()


@app.get("/api/admin/customers")
def admin_customers(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    return [{"id": u.id, "email": u.email, "full_name": u.full_name or "", "address": u.address or "", "is_active": u.is_active} for u in db.scalars(select(User).where(User.role == "customer").order_by(User.id.desc())).all()]


@app.get("/api/admin/orders")
def admin_orders(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    return [{"id": o.id, "customer": db.get(User, o.user_id).email if o.user_id and db.get(User, o.user_id) else "", "status": o.status, "total": float(o.total), "created_at": o.created_at.isoformat() if o.created_at else None} for o in db.scalars(select(Order).order_by(Order.id.desc())).all()]


@app.get("/api/admin/orders/{order_id}")
def admin_order_detail(order_id: int, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    order = db.scalar(select(Order).options(selectinload(Order.items)).where(Order.id == order_id))
    if not order:
        raise HTTPException(404, "Order not found")
    customer = db.get(User, order.user_id) if order.user_id else None
    return order_json(order, customer.email if customer else "")


@app.patch("/api/admin/orders/{order_id}/status")
def admin_update_order_status(order_id: int, status: str = Query(pattern="^(pending|processing|shipped|delivered|cancelled)$"), _: User = Depends(require_admin), db: Session = Depends(get_db)):
    order = db.scalar(select(Order).options(selectinload(Order.items)).where(Order.id == order_id).with_for_update())
    if not order:
        raise HTTPException(404, "Order not found")
    if order.status == status:
        return {"id": order.id, "status": order.status}
    try:
        if order.status == "cancelled" or status == "cancelled":
            product_ids = [item.product_id for item in order.items]
            products = db.scalars(select(Product).where(Product.id.in_(product_ids)).order_by(Product.id).with_for_update()).all() if product_ids else []
            by_id = {product.id: product for product in products}
            if status == "cancelled":
                for item in order.items:
                    by_id[item.product_id].stock += item.quantity
            else:
                for item in order.items:
                    product = by_id[item.product_id]
                    if product.stock < item.quantity:
                        raise HTTPException(409, f"Not enough stock to reopen order for {product.name}")
                for item in order.items:
                    by_id[item.product_id].stock -= item.quantity
        order.status = status
        db.commit()
    except Exception:
        db.rollback()
        raise
    return {"id": order.id, "status": order.status}


@app.get("/api/admin/coupons")
def admin_coupons(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    return [{"id": c.id, "code": c.code, "discount_type": c.discount_type, "discount_value": float(c.discount_value), "active": c.active, "expires_at": c.expires_at.isoformat() if c.expires_at else None} for c in db.scalars(select(Coupon).order_by(Coupon.id.desc())).all()]


@app.post("/api/admin/coupons", status_code=201)
def admin_create_coupon(payload: AdminCouponInput, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    coupon = Coupon(**{**payload.model_dump(), "code": payload.code.strip().upper()})
    db.add(coupon)
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise HTTPException(409, "A coupon with this code already exists")
    db.refresh(coupon)
    return {"id": coupon.id, "code": coupon.code, "discount_type": coupon.discount_type, "discount_value": float(coupon.discount_value), "active": coupon.active, "expires_at": coupon.expires_at.isoformat() if coupon.expires_at else None}


@app.delete("/api/admin/coupons/{coupon_id}", status_code=204)
def admin_delete_coupon(coupon_id: int, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    coupon = db.get(Coupon, coupon_id)
    if not coupon:
        raise HTTPException(404, "Coupon not found")
    db.delete(coupon)
    db.commit()


@app.get("/api/admin/settings")
def admin_settings(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    return {setting.key: setting.value for setting in db.scalars(select(StoreSetting)).all()}


@app.put("/api/admin/settings")
def admin_update_settings(payload: AdminSettingInput, _: User = Depends(require_admin), db: Session = Depends(get_db)):
    for key, value in payload.values.items():
        setting = db.scalar(select(StoreSetting).where(StoreSetting.key == key))
        if setting:
            setting.value = value
        else:
            db.add(StoreSetting(key=key, value=value))
    db.commit()
    return {setting.key: setting.value for setting in db.scalars(select(StoreSetting)).all()}


@app.put("/api/admin/profile")
def admin_update_profile(payload: AdminProfileInput, user: User = Depends(require_admin), db: Session = Depends(get_db)):
    user.full_name = payload.full_name.strip()
    user.address = payload.address.strip()
    db.commit()
    return {"id": user.id, "email": user.email, "full_name": user.full_name, "address": user.address}
