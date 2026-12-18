import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import brandMark from './assets/nxt-mark.png'
import './CheckoutPage.css'

const apiBase = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'
type CartLine = { product: { id: number; name: string; image: string; price: number }; quantity: number }
type Quote = { items: Array<{ product_id: number; product_name: string; product_image: string; quantity: number; unit_price: number; subtotal: number }>; subtotal: number; discount: number; shipping_fee: number; total: number; coupon_code: string | null }
type Order = Quote & { id: number; status: string; created_at: string | null; customer_name: string; customer_email: string; customer_phone: string; delivery_address: string; delivery_city: string; delivery_state: string; delivery_pincode: string }
type FormValues = { customer_name: string; email: string; phone: string; address: string; city: string; state: string; pincode: string }
type SavedAddress = { id: number; label: string; address: string; city: string; state: string; pincode: string; is_default: boolean }

const currency = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(value)
const getSessionKey = () => {
  let key = localStorage.getItem('nxtmall_session_key')
  if (!key) { key = `nxtmall_${crypto.randomUUID()}`; localStorage.setItem('nxtmall_session_key', key) }
  return key
}
const imageUrl = (path: string) => path.startsWith('/uploads/') ? `${apiBase}${path}` : path

async function request<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init?.headers || {}) } })
  const body = await response.json().catch(() => null) as { detail?: string } | null
  if (!response.ok) throw new Error(body?.detail || 'Request failed. Please try again.')
  return body as T
}

export function CheckoutPage() {
  const token = localStorage.getItem('nxtmall_access_token') || ''
  const sessionKey = useMemo(getSessionKey, [])
  const [cart, setCart] = useState<CartLine[]>([])
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([])
  const [quote, setQuote] = useState<Quote | null>(null)
  const [form, setForm] = useState<FormValues>({ customer_name: '', email: '', phone: '', address: '', city: '', state: '', pincode: '' })
  const [selectedAddressId, setSelectedAddressId] = useState<number | null>(null)
  const [coupon, setCoupon] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!token) { setLoading(false); return }
    let active = true
    void Promise.all([
      request<{ items: CartLine[] }>(`/api/cart?session_key=${encodeURIComponent(sessionKey)}`, token),
      request<{ full_name?: string | null; email: string; address?: string | null; phone?: string | null }>('/api/account/profile', token),
      request<SavedAddress[]>('/api/account/addresses', token),
    ]).then(async ([cartResult, user, addresses]) => {
      if (!active) return
      setCart(cartResult.items)
      setSavedAddresses(addresses)
      const preferred = addresses.find(address => address.is_default) || addresses[0]
      setSelectedAddressId(preferred?.id || null)
      setForm(current => ({ ...current, customer_name: user.full_name || '', email: user.email, phone: user.phone || '', address: preferred?.address || user.address || '', city: preferred?.city || '', state: preferred?.state || '', pincode: preferred?.pincode || '' }))
      if (cartResult.items.length) {
        const result = await request<Quote>(`/api/checkout/quote?session_key=${encodeURIComponent(sessionKey)}`, token)
        if (active) setQuote(result)
      }
    }).catch(value => { if (active) setError(value instanceof Error ? value.message : 'Could not load checkout.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [sessionKey, token])

  const applyCoupon = async () => {
    setError('')
    setQuote(null)
    try {
      const query = new URLSearchParams({ session_key: sessionKey })
      if (coupon.trim()) query.set('coupon_code', coupon.trim())
      setQuote(await request<Quote>(`/api/checkout/quote?${query}`, token))
    } catch (value) { setError(value instanceof Error ? value.message : 'Coupon could not be applied.') }
  }

  const selectSavedAddress = (id: number | null) => {
    setSelectedAddressId(id)
    const saved = savedAddresses.find(address => address.id === id)
    if (saved) setForm(current => ({ ...current, address: saved.address, city: saved.city, state: saved.state, pincode: saved.pincode }))
  }

  const updateDelivery = (field: 'address' | 'city' | 'state' | 'pincode', value: string) => {
    setSelectedAddressId(null)
    setForm(current => ({ ...current, [field]: value }))
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!quote || !token) return
    setSaving(true)
    setError('')
    try {
      const keyName = `nxtmall_checkout_key:${sessionKey}`
      let idempotencyKey = sessionStorage.getItem(keyName)
      if (!idempotencyKey) { idempotencyKey = crypto.randomUUID(); sessionStorage.setItem(keyName, idempotencyKey) }
      const order = await request<Order>(`/api/checkout?session_key=${encodeURIComponent(sessionKey)}`, token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ ...form, address_id: selectedAddressId, coupon_code: coupon.trim() || null }),
      })
      sessionStorage.removeItem(keyName)
      window.location.assign(`/order-confirmation/${order.id}`)
    } catch (value) { setError(value instanceof Error ? value.message : 'Order could not be placed.') }
    finally { setSaving(false) }
  }

  if (!token) return <main className="checkout-shell"><section className="checkout-card checkout-message"><img src={brandMark} alt="NxT Mall"/><h1>Sign in to continue</h1><p>Your cart is saved. Sign in to enter delivery details and place your order.</p><a className="checkout-primary" href="/auth?next=/checkout">Sign in</a><a className="checkout-back" href="/">Return to shopping</a></section></main>

  return <main className="checkout-shell">
    <header className="checkout-header"><a href="/" aria-label="NxT Mall home"><img src={brandMark} alt=""/><strong>NxT Mall</strong></a><span>Secure checkout</span></header>
    <h1>Checkout</h1>
    {error && <p className="checkout-error" role="alert">{error}</p>}
    {loading ? <div className="checkout-card checkout-loading" role="status">Loading your cart…</div> : !cart.length ? <section className="checkout-card checkout-message"><h2>Your cart is empty</h2><p>Add products to your cart before checkout.</p><a className="checkout-primary" href="/">Continue shopping</a></section> : <form className="checkout-grid" onSubmit={(event) => void submit(event)}>
      <section className="checkout-card checkout-form-card">
        <h2>Delivery details</h2>
        <div className="checkout-fields">
          {savedAddresses.length > 0 && <label className="checkout-wide">Use a saved address<select value={selectedAddressId ?? ''} onChange={event => selectSavedAddress(event.target.value ? Number(event.target.value) : null)}><option value="">Enter a different address</option>{savedAddresses.map(address => <option value={address.id} key={address.id}>{address.label} — {address.city}, {address.state}</option>)}</select></label>}
          <label>Full name<input required minLength={2} maxLength={120} autoComplete="name" value={form.customer_name} onChange={event => setForm({ ...form, customer_name: event.target.value })}/></label>
          <label>Email address<input required type="email" maxLength={254} autoComplete="email" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })}/></label>
          <label>Phone number<input required type="tel" inputMode="numeric" pattern="[6-9][0-9]{9}" maxLength={10} autoComplete="tel-national" placeholder="10-digit Indian mobile number" value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value.replace(/\D/g, '').slice(0, 10) })}/></label>
          <label className="checkout-wide">Delivery address<textarea required minLength={5} maxLength={1000} autoComplete="street-address" rows={3} value={form.address} onChange={event => updateDelivery('address', event.target.value)}/></label>
          <label>City<input required minLength={2} maxLength={100} autoComplete="address-level2" value={form.city} onChange={event => updateDelivery('city', event.target.value)}/></label>
          <label>State<input required minLength={2} maxLength={100} autoComplete="address-level1" value={form.state} onChange={event => updateDelivery('state', event.target.value)}/></label>
          <label>PIN code<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="postal-code" value={form.pincode} onChange={event => updateDelivery('pincode', event.target.value.replace(/\D/g, '').slice(0, 6))}/></label>
        </div>
      </section>
      <aside className="checkout-card checkout-summary">
        <h2>Order summary</h2>
        <div className="checkout-lines">{(quote?.items || cart.map(line => ({ product_id: line.product.id, product_name: line.product.name, product_image: line.product.image, quantity: line.quantity, unit_price: line.product.price, subtotal: line.product.price * line.quantity }))).map(item => <div className="checkout-line" key={item.product_id}><img src={imageUrl(item.product_image)} alt=""/><span><strong>{item.product_name}</strong><small>{item.quantity} × {currency(item.unit_price)}</small></span><b>{currency(item.subtotal)}</b></div>)}</div>
        <div className="checkout-coupon"><label htmlFor="checkout-coupon">Coupon code</label><div><input id="checkout-coupon" maxLength={64} value={coupon} onChange={event => { setCoupon(event.target.value.toUpperCase()); setQuote(null) }} placeholder="Enter code"/><button type="button" onClick={() => void applyCoupon()} disabled={!cart.length}>Apply</button></div></div>
        {quote && <div className="checkout-totals"><p><span>Subtotal</span><b>{currency(quote.subtotal)}</b></p><p><span>Discount{quote.coupon_code ? ` (${quote.coupon_code})` : ''}</span><b>−{currency(quote.discount)}</b></p><p><span>Shipping</span><b>{quote.shipping_fee ? currency(quote.shipping_fee) : 'Free'}</b></p><p className="checkout-grand-total"><span>Total</span><b>{currency(quote.total)}</b></p></div>}
        <button className="checkout-primary" disabled={saving || !quote || loading}>{saving ? 'Placing order…' : 'Place order'}</button>
        <p className="checkout-secure">Your order and delivery details are saved securely.</p>
      </aside>
    </form>}
    <a className="checkout-back" href="/">← Continue shopping</a>
  </main>
}

export function OrderConfirmationPage({ orderId }: { orderId: string }) {
  const token = localStorage.getItem('nxtmall_access_token') || ''
  const [order, setOrder] = useState<Order | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!token) { window.location.replace('/auth?next=' + encodeURIComponent(window.location.pathname)); return }
    void request<Order>(`/api/orders/${encodeURIComponent(orderId)}`, token).then(setOrder).catch(value => setError(value instanceof Error ? value.message : 'Order could not be loaded.'))
  }, [orderId, token])
  return <main className="checkout-shell confirmation-shell"><header className="checkout-header"><a href="/"><img src={brandMark} alt=""/><strong>NxT Mall</strong></a></header>{error ? <section className="checkout-card checkout-message"><h1>Order unavailable</h1><p>{error}</p><a className="checkout-primary" href="/">Continue shopping</a></section> : !order ? <div className="checkout-card checkout-loading" role="status">Loading order…</div> : <section className="checkout-card confirmation-card"><div className="confirmation-check" aria-hidden="true">✓</div><p className="checkout-kicker">ORDER CONFIRMED</p><h1>Thank you, {order.customer_name}</h1><p>Your order <strong>#{order.id}</strong> has been placed.</p><div className="checkout-lines">{order.items.map(item => <div className="checkout-line" key={item.product_id}><img src={imageUrl(item.product_image)} alt=""/><span><strong>{item.product_name}</strong><small>{item.quantity} × {currency(item.unit_price)}</small></span><b>{currency(item.subtotal)}</b></div>)}</div><div className="checkout-totals"><p><span>Subtotal</span><b>{currency(order.subtotal)}</b></p><p><span>Discount</span><b>−{currency(order.discount)}</b></p><p><span>Shipping</span><b>{order.shipping_fee ? currency(order.shipping_fee) : 'Free'}</b></p><p className="checkout-grand-total"><span>Order total</span><b>{currency(order.total)}</b></p></div><p className="confirmation-address">Delivering to<br/><strong>{order.customer_name}</strong><br/>{order.delivery_address}, {order.delivery_city}, {order.delivery_state} {order.delivery_pincode}<br/>Phone: {order.customer_phone}</p><a className="checkout-primary" href="/">Continue shopping</a></section>}</main>
}
