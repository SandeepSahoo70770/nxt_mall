import { useEffect, useState } from 'react'
import brandMark from './assets/nxt-mark.png'
import './OrderPages.css'

const apiBase = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'
type OrderItem = { id: number; product_id: number; product_name: string; product_image: string; quantity: number; unit_price: number; subtotal: number }
type Order = { id: number; status: string; payment_status: string; payment_method: string | null; total: number; subtotal: number; discount: number; shipping_fee: number; coupon_code: string | null; customer_name: string | null; customer_email: string | null; customer_phone: string | null; delivery_address: string | null; delivery_city: string | null; delivery_state: string | null; delivery_pincode: string | null; created_at: string | null; items: OrderItem[] }
type OrderPage = { items: Order[]; page: number; page_size: number; total: number; pages: number }

const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }).format(value)
const date = (value: string | null) => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'Date unavailable'
const imageUrl = (path: string) => path.startsWith('/uploads/') ? `${apiBase}${path}` : path

async function get<T>(path: string, token: string): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, { headers: { Authorization: `Bearer ${token}` } })
  const body = await response.json().catch(() => null) as { detail?: string } | null
  if (!response.ok) throw new Error(body?.detail || 'Could not load order information.')
  return body as T
}

function SignInPrompt() {
  return <main className="orders-shell"><header className="orders-header"><a href="/"><img src={brandMark} alt=""/><strong>NxT Mall</strong></a></header><section className="orders-empty"><h1>Sign in to view your orders</h1><p>Order history is available to the account used at checkout.</p><a className="orders-primary" href="/auth?next=/my-orders">Sign in</a></section></main>
}

export function MyOrdersPage() {
  const token = localStorage.getItem('nxtmall_access_token') || ''
  const [result, setResult] = useState<OrderPage | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!token) { setLoading(false); return }
    let active = true
    setLoading(true)
    void get<OrderPage>(`/api/orders?page=${page}&page_size=10`, token)
      .then(data => { if (active) { setResult(data); setError('') } })
      .catch(value => { if (active) setError(value instanceof Error ? value.message : 'Could not load your orders.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [page, token])

  if (!token) return <SignInPrompt />
  return <main className="orders-shell">
    <header className="orders-header"><a href="/"><img src={brandMark} alt=""/><strong>NxT Mall</strong></a><a className="orders-back" href="/">Continue shopping</a></header>
    <div className="orders-title"><div><p>YOUR ACCOUNT</p><h1>My Orders</h1><span>Track your purchases and view delivery details.</span></div><a href="/">Shop products</a></div>
    {error && <p className="orders-error" role="alert">{error}</p>}
    {loading ? <section className="orders-empty" role="status">Loading your orders…</section> : !result?.items.length ? <section className="orders-empty"><span className="orders-empty-icon">▤</span><h2>No orders yet</h2><p>Your orders will appear here after you place an order.</p><a className="orders-primary" href="/">Start shopping</a></section> : <>
      <section className="orders-list" aria-label="Your orders">{result.items.map(order => <article className="orders-card" key={order.id}>
        <div className="orders-card-top"><div><span>ORDER</span><strong>#{order.id}</strong></div><div><span>PLACED</span><strong>{date(order.created_at)}</strong></div><div><span>PAYMENT</span><strong className={`payment-pill ${order.payment_status}`}>{paymentLabel(order.payment_status)}</strong></div><div><span>STATUS</span><strong className={`status-pill ${order.status}`}>{statusLabel(order.status)}</strong></div></div>
        <div className="orders-card-bottom"><span>{order.items.length} {order.items.length === 1 ? 'product' : 'products'} <b>·</b> Total <strong>{money(order.total)}</strong></span><a href={`/orders/${order.id}`}>View order details <span aria-hidden="true">→</span></a></div>
      </article>)}</section>
      {result.pages > 1 && <nav className="orders-pagination" aria-label="Order history pages"><button disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button><span>Page {result.page} of {result.pages}</span><button disabled={page >= result.pages} onClick={() => setPage(value => value + 1)}>Next</button></nav>}
    </>}
  </main>
}

const paymentLabel = (status: string) => status === 'unpaid' ? 'Unpaid' : status === 'paid' ? 'Paid' : status === 'refunded' ? 'Refunded' : 'Not recorded'
const statusLabel = (status: string) => status.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase())

export function CustomerOrderDetailsPage({ orderId }: { orderId: string }) {
  const token = localStorage.getItem('nxtmall_access_token') || ''
  const [order, setOrder] = useState<Order | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!token) { window.location.replace(`/auth?next=${encodeURIComponent(window.location.pathname)}`); return }
    void get<Order>(`/api/orders/${encodeURIComponent(orderId)}`, token).then(setOrder).catch(value => setError(value instanceof Error ? value.message : 'Could not load order details.'))
  }, [orderId, token])

  if (!token) return <SignInPrompt />
  if (error) return <main className="orders-shell"><header className="orders-header"><a href="/my-orders">← My Orders</a></header><section className="orders-empty"><h1>Order unavailable</h1><p>{error}</p><a className="orders-primary" href="/my-orders">Return to My Orders</a></section></main>
  if (!order) return <main className="orders-shell"><section className="orders-empty" role="status">Loading order details…</section></main>

  const steps = ['pending', 'processing', 'shipped', 'delivered']
  const currentStep = steps.indexOf(order.status)
  return <main className="orders-shell">
    <header className="orders-header"><a href="/"><img src={brandMark} alt=""/><strong>NxT Mall</strong></a><a className="orders-back" href="/my-orders">← My Orders</a></header>
    <div className="orders-title"><div><p>ORDER DETAILS</p><h1>Order #{order.id}</h1><span>Placed {date(order.created_at)}</span></div><span className={`status-pill large ${order.status}`}>{statusLabel(order.status)}</span></div>
    <div className="order-detail-grid">
      <section className="orders-panel order-tracking"><div className="orders-panel-heading"><div><h2>Order status</h2><p>Latest status from the store</p></div><span className={`status-pill ${order.status}`}>{statusLabel(order.status)}</span></div>
        {order.status === 'cancelled' ? <p className="tracking-cancelled">This order was cancelled.</p> : <ol className="tracking-steps">{steps.map((step, index) => <li key={step} className={currentStep >= index ? 'complete' : ''}><span className="tracking-dot">{currentStep >= index ? '✓' : index + 1}</span><span>{statusLabel(step)}{index === 0 && <small>{date(order.created_at)}</small>}</span></li>)}</ol>}
      </section>
      <section className="orders-panel"><h2>Payment</h2><div className="order-info-row"><span>Status</span><strong className={`payment-pill ${order.payment_status}`}>{paymentLabel(order.payment_status)}</strong></div><div className="order-info-row"><span>Method</span><strong>{order.payment_method || 'No payment method recorded'}</strong></div><p className="payment-privacy">No card number, security code, or payment credentials are stored or displayed here.</p></section>
      <section className="orders-panel order-products"><h2>Purchased products</h2>{order.items.map(item => <div className="history-item" key={item.id}><img src={imageUrl(item.product_image)} alt=""/><span><strong>{item.product_name}</strong><small>Quantity: {item.quantity} · Unit price: {money(item.unit_price)}</small></span><b>{money(item.subtotal)}</b></div>)}<div className="history-totals"><p><span>Subtotal</span><b>{money(order.subtotal)}</b></p>{order.discount > 0 && <p><span>Discount{order.coupon_code ? ` (${order.coupon_code})` : ''}</span><b>−{money(order.discount)}</b></p>}<p><span>Shipping</span><b>{order.shipping_fee ? money(order.shipping_fee) : 'Free'}</b></p><p className="history-grand-total"><span>Total</span><b>{money(order.total)}</b></p></div></section>
      <section className="orders-panel"><h2>Delivery address</h2>{order.delivery_address ? <address><strong>{order.customer_name}</strong><br/>{order.delivery_address}<br/>{order.delivery_city}, {order.delivery_state} {order.delivery_pincode}<br/>Phone: {order.customer_phone}</address> : <p className="order-no-data">Delivery address was not recorded for this order.</p>}</section>
    </div>
  </main>
}
