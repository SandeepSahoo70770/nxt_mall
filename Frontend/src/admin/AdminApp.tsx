import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import brandMark from '../assets/nxt-mark.png'
import './admin.css'

type Page = 'Dashboard' | 'Products' | 'Orders' | 'Customers' | 'Categories' | 'Coupons' | 'Reports' | 'Settings' | 'Profile'
type Product = { id: number; name: string; category: string; category_id: number; description: string; price: number; oldPrice: number; rating: string; reviews: string; discount?: string | null; image: string; images: string[]; stock: number; active: boolean }
type Category = { id: number; name: string; image: string; product_count: number }
type Customer = { id: number; email: string; full_name: string; address: string; is_active: boolean }
type Order = { id: number; customer: string; customer_name?: string | null; status: string; payment_status?: string; payment_method?: string | null; total: number; created_at: string | null; subtotal?: number | null; discount?: number | null; shipping_fee?: number | null; coupon_code?: string | null; customer_email?: string | null; customer_phone?: string | null; delivery_address?: string | null; delivery_city?: string | null; delivery_state?: string | null; delivery_pincode?: string | null }
type OrderItem = { id: number; product_id: number; product_name: string; product_image: string; quantity: number; unit_price: number; subtotal: number }
type OrderHistoryEvent = { id: number; old_status: string | null; new_status: string; changed_by: string; created_at: string | null }
type OrderDetail = Order & { items: OrderItem[]; status_history: OrderHistoryEvent[] }
type OrderStats = { total: number; pending: number; confirmed: number; processing: number; shipped: number; delivered: number; cancelled: number; order_value: number; paid: number }
type OrdersResponse = { items: Order[]; total: number; page: number; page_size: number; stats: OrderStats }
type OrderFilters = { q: string; status: string; payment_status: string; date_from: string; date_to: string }
type Coupon = { id: number; code: string; discount_type: string; discount_value: number; active: boolean; expires_at: string | null }
type Overview = { products: number; customers: number; orders: number; revenue: number; recent_orders: Order[] }
type Profile = { id: number; email: string; full_name: string | null; address: string | null }
type ProductForm = { name: string; category_id: string; description: string; price: string; old_price: string; image: string; images: string[]; stock: string; discount: string; active: boolean }
type CategoryForm = { name: string; image: string }
type CouponForm = { code: string; discount_type: 'percent' | 'amount'; discount_value: string; active: boolean; expires_at: string }

const apiBase = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'
const productImageUrl = (image: string, width = 120) => image.startsWith('/uploads/') ? `${apiBase}${image}` : image.startsWith('/') || image.startsWith('http') ? image : `https://images.unsplash.com/${image}?auto=format&fit=crop&w=${width}&q=75`
const nav: { label: Page; icon: string }[] = [
  { label: 'Dashboard', icon: '⌂' }, { label: 'Products', icon: '▣' }, { label: 'Orders', icon: '▤' },
  { label: 'Customers', icon: '♙' }, { label: 'Categories', icon: '◫' }, { label: 'Coupons', icon: '％' },
  { label: 'Reports', icon: '⌁' }, { label: 'Settings', icon: '⚙' }, { label: 'Profile', icon: '◎' },
]
const emptyProduct: ProductForm = { name: '', category_id: '', description: '', price: '', old_price: '', image: '', images: [], stock: '0', discount: '', active: true }

async function api<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData
  const response = await fetch(`${apiBase}${path}`, { ...init, headers: { ...(init?.body && !isFormData ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${token}`, ...init?.headers } })
  if (response.status === 401) {
    localStorage.removeItem('nxtmall_access_token')
    localStorage.removeItem('nxtmall_user')
    window.location.assign('/admin')
    throw new Error('Your session expired. Please sign in again.')
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { detail?: string }
    throw new Error(body.detail || `Request failed (${response.status})`)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

function money(value: number) { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value) }
function moneyExact(value: number) { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value) }

export default function AdminApp() {
  const [token, setToken] = useState(() => localStorage.getItem('nxtmall_access_token') || '')
  const [authReady, setAuthReady] = useState(false)
  const [authError, setAuthError] = useState('')
  const [adminEmail, setAdminEmail] = useState('')
  const [adminPassword, setAdminPassword] = useState('')
  const [authSubmitting, setAuthSubmitting] = useState(false)
  const [page, setPage] = useState<Page>('Dashboard')
  const [profile, setProfile] = useState<Profile | null>(null)
  const [overview, setOverview] = useState<Overview | null>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [orders, setOrders] = useState<Order[]>([])
  const [orderStats, setOrderStats] = useState<OrderStats | null>(null)
  const [ordersTotal, setOrdersTotal] = useState(0)
  const [ordersPage, setOrdersPage] = useState(1)
  const [orderFilters, setOrderFilters] = useState<OrderFilters>({ q: '', status: '', payment_status: '', date_from: '', date_to: '' })
  const [selectedOrder, setSelectedOrder] = useState<OrderDetail | null>(null)
  const [orderDetailLoading, setOrderDetailLoading] = useState(false)
  const [coupons, setCoupons] = useState<Coupon[]>([])
  const [settings, setSettings] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [productModal, setProductModal] = useState<{ item?: Product; form: ProductForm } | null>(null)
  const [productImageFiles, setProductImageFiles] = useState<File[]>([])
  const [savingProduct, setSavingProduct] = useState(false)
  const [productImagePreviews, setProductImagePreviews] = useState<string[]>([])
  const [imageDropActive, setImageDropActive] = useState(false)
  const productImageInput = useRef<HTMLInputElement>(null)
  const [categoryModal, setCategoryModal] = useState<{ item?: Category; form: CategoryForm } | null>(null)
  const [couponModal, setCouponModal] = useState(false)
  const [couponForm, setCouponForm] = useState<CouponForm>({ code: '', discount_type: 'percent', discount_value: '', active: true, expires_at: '' })
  const [profileForm, setProfileForm] = useState({ full_name: '', address: '' })

  useEffect(() => {
    const previewUrls = productImageFiles.map(file => URL.createObjectURL(file))
    setProductImagePreviews(previewUrls)
    return () => previewUrls.forEach(url => URL.revokeObjectURL(url))
  }, [productImageFiles])

  const load = useCallback(async (selected: Page, authToken: string) => {
    setLoading(true); setError('')
    try {
      if (selected === 'Dashboard' || selected === 'Reports') {
        const result = await Promise.all([api<Overview>('/api/admin/overview', authToken), api<OrdersResponse>('/api/admin/orders?page_size=6', authToken)])
        setOverview({ ...result[0], recent_orders: result[1].items }); setOrders(result[1].items); setOrderStats(result[1].stats)
      }
      if (selected === 'Products') { const [p, c] = await Promise.all([api<Product[]>('/api/admin/products', authToken), api<Category[]>('/api/admin/categories', authToken)]); setProducts(p); setCategories(c) }
      if (selected === 'Categories') setCategories(await api<Category[]>('/api/admin/categories', authToken))
      if (selected === 'Customers') setCustomers(await api<Customer[]>('/api/admin/customers', authToken))
      if (selected === 'Orders') {
        const query = new URLSearchParams({ page: '1', page_size: '20' })
        const result = await api<OrdersResponse>(`/api/admin/orders?${query}`, authToken)
        setOrders(result.items); setOrdersTotal(result.total); setOrdersPage(1); setOrderStats(result.stats)
      }
      if (selected === 'Coupons') setCoupons(await api<Coupon[]>('/api/admin/coupons', authToken))
      if (selected === 'Settings') setSettings(await api<Record<string, string>>('/api/admin/settings', authToken))
      if (selected === 'Profile') { const data = await api<Profile>('/api/admin/auth/me', authToken); setProfile(data); setProfileForm({ full_name: data.full_name || '', address: data.address || '' }) }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load this section.') }
    finally { setLoading(false) }
  }, [])

  useEffect(() => {
    if (!token) { setAuthReady(true); setLoading(false); return }
    let active = true
    api<Profile>('/api/admin/auth/me', token).then((data) => { if (active) { setProfile(data); setAuthReady(true); void load(page, token) } }).catch((e: unknown) => { if (active) { localStorage.removeItem('nxtmall_access_token'); localStorage.removeItem('nxtmall_user'); setToken(''); setAuthReady(true); setLoading(false); setAuthError(e instanceof Error ? e.message : 'Sign in with an administrator account.') } })
    return () => { active = false }
  }, [token, load])

  const signInAdmin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setAuthError(''); setAuthSubmitting(true)
    try {
      const response = await fetch(`${apiBase}/api/admin/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: adminEmail, password: adminPassword }) })
      const result = await response.json() as { access_token?: string; user?: Profile; detail?: string }
      if (!response.ok || !result.access_token) throw new Error(result.detail || 'Admin email or password is incorrect.')
      localStorage.setItem('nxtmall_access_token', result.access_token)
      if (result.user) localStorage.setItem('nxtmall_user', JSON.stringify(result.user))
      setAdminPassword(''); setProfile(result.user || null); setToken(result.access_token)
    } catch (e) { setAuthError(e instanceof Error ? e.message : 'Could not sign in.') }
    finally { setAuthSubmitting(false) }
  }

  const changePage = (next: Page) => { setPage(next); setSearch(''); void load(next, token) }
  const logout = () => { localStorage.removeItem('nxtmall_access_token'); localStorage.removeItem('nxtmall_user'); setProfile(null); setToken(''); setAuthReady(true) }
  const viewOrder = async (id: number) => {
    setSelectedOrder(null); setOrderDetailLoading(true); setError('')
    try { setSelectedOrder(await api<OrderDetail>(`/api/admin/orders/${id}`, token)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not load order details.') }
    finally { setOrderDetailLoading(false) }
  }
  const action = async (work: () => Promise<unknown>, message: string, reloadPage = page): Promise<boolean> => {
    setError(''); setNotice('')
    try { await work(); setNotice(message); await load(reloadPage, token); return true }
    catch (e) { setError(e instanceof Error ? e.message : 'The change could not be saved.'); return false }
  }

  const filteredProducts = useMemo(() => products.filter(p => `${p.name} ${p.category}`.toLowerCase().includes(search.toLowerCase())), [products, search])
  const filteredCustomers = useMemo(() => customers.filter(c => `${c.full_name} ${c.email}`.toLowerCase().includes(search.toLowerCase())), [customers, search])
  const loadOrderResults = async (filters: OrderFilters, nextPage: number) => {
    setLoading(true); setError('')
    try {
      const query = new URLSearchParams({ page: String(nextPage), page_size: '20' })
      Object.entries(filters).forEach(([key, value]) => { if (value.trim()) query.set(key, value.trim()) })
      const result = await api<OrdersResponse>(`/api/admin/orders?${query}`, token)
      setOrders(result.items); setOrdersTotal(result.total); setOrdersPage(result.page); setOrderStats(result.stats)
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load orders.') }
    finally { setLoading(false) }
  }
  const changeOrderStatus = async (id: number, status: string) => {
    setError(''); setNotice('')
    try {
      await api(`/api/admin/orders/${id}/status`, token, { method: 'PATCH', body: JSON.stringify({ status }) })
      setNotice('Order status updated.'); await loadOrderResults(orderFilters, ordersPage)
    } catch (e) { setError(e instanceof Error ? e.message : 'Order status could not be updated.') }
  }

  const saveProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!productModal) return
    const f = productModal.form
    const path = productModal.item ? `/api/admin/products/${productModal.item.id}` : '/api/admin/products'
    setSavingProduct(true)
    let saved = false
    try {
      saved = await action(async () => {
        let images = [...f.images]
        if (productImageFiles.length) {
          const formData = new FormData()
          productImageFiles.forEach(file => formData.append('files', file))
          const uploaded = await api<{ images: string[] }>('/api/admin/uploads/products', token, { method: 'POST', body: formData })
          images.push(...uploaded.images)
        }
        if (!images.length && f.image.trim()) images.push(f.image.trim())
        images = [...new Set(images.filter(Boolean))]
        if (!images.length) throw new Error('Add at least one product image.')
        const payload = { name: f.name, category_id: Number(f.category_id), description: f.description, price: Number(f.price), old_price: Number(f.old_price), image: images[0], images, stock: Number(f.stock), discount: f.discount || null, active: f.active }
        return api(path, token, { method: productModal.item ? 'PUT' : 'POST', body: JSON.stringify(payload) })
      }, productModal.item ? 'Product updated.' : 'Product added.', 'Products')
    } finally { setSavingProduct(false) }
    if (saved) { setProductImageFiles([]); setProductModal(null) }
  }
  const chooseProductImages = (selectedFiles: FileList | File[]) => {
    const incoming = Array.from(selectedFiles)
    if (!incoming.length) return
    if (incoming.some(file => !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type))) { setError('Choose PNG, JPG, WebP, or GIF images.'); return }
    if (incoming.some(file => file.size > 8 * 1024 * 1024)) { setError('Each image must be 8 MB or smaller.'); return }
    if (productModal && productModal.form.images.length + productImageFiles.length + incoming.length > 8) { setError('A product can have up to 8 images.'); return }
    setError(''); setProductImageFiles(previous => [...previous, ...incoming])
  }
  const saveCategory = async (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (!categoryModal) return; const path = categoryModal.item ? `/api/admin/categories/${categoryModal.item.id}` : '/api/admin/categories'; await action(() => api(path, token, { method: categoryModal.item ? 'PUT' : 'POST', body: JSON.stringify(categoryModal.form) }), categoryModal.item ? 'Category updated.' : 'Category added.', 'Categories'); setCategoryModal(null) }
  const saveCoupon = async (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); const payload = { ...couponForm, discount_value: Number(couponForm.discount_value), expires_at: couponForm.expires_at || null }; await action(() => api('/api/admin/coupons', token, { method: 'POST', body: JSON.stringify(payload) }), 'Coupon added.', 'Coupons'); setCouponModal(false); setCouponForm({ code: '', discount_type: 'percent', discount_value: '', active: true, expires_at: '' }) }

  const metricCards = overview ? [
    { name: 'Products', value: overview.products.toLocaleString(), note: 'Current catalog', icon: '▣', tint: 'violet' },
    { name: 'Customers', value: overview.customers.toLocaleString(), note: 'Registered accounts', icon: '♙', tint: 'orange' },
    { name: 'Orders', value: overview.orders.toLocaleString(), note: 'Recorded orders', icon: '▤', tint: 'green' },
    { name: 'Revenue', value: money(overview.revenue), note: 'From recorded orders', icon: '₹', tint: 'rose' },
  ] : []

  if (!authReady) return <div className="admin-auth-loading">Checking administrator access…</div>
  if (!token) return <main className="admin-login-page"><section className="admin-login-card"><a className="admin-login-brand" href="/"><img src={brandMark} alt=""/><span><b>NxT Mall</b><small>ADMIN WORKSPACE</small></span></a><p className="admin-eyebrow">SECURE ADMIN ACCESS</p><h1>Sign in to Admin</h1><p className="admin-login-subtitle">Use the separate administrator credential created for this store.</p>{authError && <div className="admin-alert error" role="alert">{authError}</div>}<form className="admin-form" onSubmit={signInAdmin}><label>Admin email<input type="email" autoComplete="username" required value={adminEmail} onChange={e => setAdminEmail(e.target.value)} placeholder="admin@example.com"/></label><label>Password<input type="password" autoComplete="current-password" required value={adminPassword} onChange={e => setAdminPassword(e.target.value)} placeholder="Enter admin password"/></label><button className="primary-button" disabled={authSubmitting}>{authSubmitting ? 'Signing in…' : 'Sign in securely'}</button></form><a className="admin-login-store" href="/">← Return to NxT Mall</a></section></main>

  return <div className="admin-shell">
    <aside className="admin-sidebar"><a className="admin-brand" href="/"><img src={brandMark} alt=""/><span><b>NxT Mall</b><small>ADMIN WORKSPACE</small></span></a><div className="admin-nav-caption">WORKSPACE</div><nav aria-label="Admin navigation">{nav.map(item => <button key={item.label} className={page === item.label ? 'active' : ''} onClick={() => changePage(item.label)}><span className="admin-nav-icon">{item.icon}</span>{item.label}{item.label === 'Orders' && overview?.orders ? <i>{overview.orders}</i> : null}</button>)}</nav><div className="sidebar-bottom"><div className="sidebar-note"><span>✦</span><strong>Store health</strong><small>Live database connection</small><div><i /></div></div><button className="admin-logout" onClick={logout}>↪ <span>Log out</span></button></div></aside>
    <main className="admin-main"><header className="admin-topbar"><div className="admin-breadcrumb"><span>Workspace</span><b>/</b><strong>{page}</strong></div><div className="admin-top-actions"><label className="admin-search"><span>⌕</span><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search this section" aria-label="Search this section"/></label><a className="store-link" href="/" title="Open storefront">↗<span>View store</span></a><button className="admin-avatar" title={profile?.email || 'Account'} onClick={() => changePage('Profile')}>{(profile?.full_name || profile?.email || 'N').slice(0,1).toUpperCase()}</button></div></header>
      <div className="admin-content"><div className="admin-page-heading"><div><p className="admin-eyebrow">NXT MALL / MANAGEMENT</p><h1>{page === 'Dashboard' ? 'Store overview' : page}</h1><p className="admin-subtitle">{page === 'Dashboard' ? 'A live view of your store, powered by your database.' : page === 'Products' ? 'Manage your live catalog and stock.' : page === 'Orders' ? 'Review orders currently recorded in your database.' : page === 'Customers' ? 'Customer accounts registered with NxT Mall.' : page === 'Categories' ? 'Organize the categories in your catalog.' : page === 'Coupons' ? 'Manage saved discount codes.' : page === 'Reports' ? 'Revenue and activity based on recorded orders.' : page === 'Settings' ? 'Store settings saved in your database.' : 'Your account details and delivery profile.'}</p></div><div className="heading-right"><span className="live-pill"><i/> Database live</span><button className="admin-refresh" onClick={() => void load(page, token)}>↻ <span>Refresh</span></button></div></div>
        {(error || notice) && <div className={error ? 'admin-alert error' : 'admin-alert success'} role="status">{error || notice}<button onClick={() => { setError(''); setNotice('') }} aria-label="Dismiss">×</button></div>}
        {loading ? <div className="admin-empty loading">Loading {page.toLowerCase()} from MySQL…</div> : <>
          {page === 'Dashboard' && <>
            <div className="metric-grid">{metricCards.map(card => <article className="metric-card" key={card.name}><div className="metric-top"><span>{card.name}</span><i className={card.tint}>{card.icon}</i></div><strong>{card.value}</strong><small>{card.note}</small><div className="metric-foot"><span className="metric-dot"/> Updated from MySQL</div></article>)}</div>
            <div className="dashboard-grid"><section className="admin-panel revenue-panel"><div className="panel-heading"><div><h2>Revenue activity</h2><p>Based on completed database records</p></div><span className="panel-period">All recorded orders</span></div>{orders.length ? <div className="revenue-bars">{orders.slice(0, 10).reverse().map(order => <div className="revenue-bar" key={order.id} title={`Order #${order.id}: ${money(order.total)}`}><div style={{ height: `${Math.max(6, Math.min(100, overview?.revenue ? order.total / overview.revenue * 100 : 6))}%` }}/><small>#{order.id}</small></div>)}</div> : <div className="chart-empty"><span>⌁</span><strong>No order data yet</strong><p>Revenue activity will appear here when real orders are recorded.</p></div>}</section>
              <section className="admin-panel status-panel"><div className="panel-heading"><div><h2>Order status</h2><p>Current distribution</p></div><span className="panel-icon">◷</span></div>{orders.length ? <div className="status-list">{['pending','processing','shipped','delivered','cancelled'].map(status => <div key={status}><span><i className={`status-dot ${status}`}/>{status}</span><strong>{orders.filter(o => o.status === status).length}</strong></div>)}</div> : <div className="chart-empty compact"><strong>No orders yet</strong><p>This summary will populate from live order records.</p></div>}</section></div>
            <section className="admin-panel data-panel"><div className="panel-heading"><div><h2>Recent orders</h2><p>Latest orders saved in MySQL</p></div><button className="text-link" onClick={() => changePage('Orders')}>View all →</button></div><OrderTable rows={overview?.recent_orders || []} onStatus={changeOrderStatus}/></section>
          </>}
          {page === 'Products' && <section className="admin-panel data-panel"><PanelHeading title="Product catalog" detail={`${products.length} records`} action="Add product" onAction={() => { setProductImageFiles([]); setProductModal({ form: { ...emptyProduct, category_id: categories[0] ? String(categories[0].id) : '' } }) }}/><div className="table-scroll"><table><thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Stock</th><th>Visibility</th><th>Actions</th></tr></thead><tbody>{filteredProducts.map(p => <tr key={p.id}><td><div className="product-cell"><img src={productImageUrl(p.image)} alt=""/><span><b>{p.name}</b><small>ID {p.id}</small></span></div></td><td>{p.category}</td><td><b>{money(p.price)}</b><small className="table-muted"> / {money(p.oldPrice)}</small></td><td><span className={p.stock < 5 ? 'stock low' : 'stock'}>{p.stock} in stock</span></td><td><span className={`visibility ${p.active ? 'shown' : 'hidden'}`}>{p.active ? 'Active' : 'Hidden'}</span></td><td><div className="row-actions"><button onClick={() => { setProductImageFiles([]); setProductModal({ item: p, form: { name: p.name, category_id: String(p.category_id), description: p.description, price: String(p.price), old_price: String(p.oldPrice), image: p.image, images: p.images?.length ? p.images : [p.image], stock: String(p.stock), discount: p.discount || '', active: p.active } }) }}>Edit</button><button className="danger-action" onClick={() => { if (confirm(`Delete ${p.name}?`)) void action(() => api(`/api/admin/products/${p.id}`, token, { method: 'DELETE' }), 'Product deleted.') }}>Delete</button></div></td></tr>)}</tbody></table>{!filteredProducts.length && <Empty title="No products found" body="The product list is read from your live catalog. Add a product or adjust the search."/>}</div></section>}
          {page === 'Categories' && <section className="admin-panel data-panel"><PanelHeading title="Categories" detail={`${categories.length} records`} action="Add category" onAction={() => setCategoryModal({ form: { name: '', image: '' } })}/><div className="table-scroll"><table><thead><tr><th>Category</th><th>Image asset</th><th>Products</th><th>Actions</th></tr></thead><tbody>{categories.filter(c => `${c.name} ${c.image}`.toLowerCase().includes(search.toLowerCase())).map(c => <tr key={c.id}><td><b>{c.name}</b><small className="table-muted">ID {c.id}</small></td><td>{c.image}</td><td>{c.product_count}</td><td><div className="row-actions"><button onClick={() => setCategoryModal({ item: c, form: { name: c.name, image: c.image } })}>Edit</button><button className="danger-action" onClick={() => { if (confirm(`Delete category ${c.name}?`)) void action(() => api(`/api/admin/categories/${c.id}`, token, { method: 'DELETE' }), 'Category deleted.', 'Categories') }}>Delete</button></div></td></tr>)}</tbody></table>{!categories.length && <Empty title="No categories found" body="No category records exist in the database yet."/>}</div></section>}
          {page === 'Customers' && <section className="admin-panel data-panel"><PanelHeading title="Customer accounts" detail={`${customers.length} records`}/><div className="table-scroll"><table><thead><tr><th>Customer</th><th>Email</th><th>Delivery address</th><th>Account</th></tr></thead><tbody>{filteredCustomers.map(c => <tr key={c.id}><td><b>{c.full_name || 'Name not provided'}</b><small className="table-muted">Customer #{c.id}</small></td><td>{c.email}</td><td className="address-cell">{c.address || 'No address saved'}</td><td><span className={`visibility ${c.is_active ? 'shown' : 'hidden'}`}>{c.is_active ? 'Active' : 'Disabled'}</span></td></tr>)}</tbody></table>{!filteredCustomers.length && <Empty title="No customers found" body="Customer rows appear here after people register."/>}</div></section>}
          {page === 'Orders' && <>
            <div className="metric-grid order-metrics">{([
              ['All orders', orderStats?.total ?? 0], ['Awaiting action', orderStats?.pending ?? 0], ['In fulfillment', (orderStats?.confirmed ?? 0) + (orderStats?.processing ?? 0) + (orderStats?.shipped ?? 0)], ['Delivered', orderStats?.delivered ?? 0], ['Paid orders', orderStats?.paid ?? 0], ['Order value', money(orderStats?.order_value ?? 0)],
            ] as [string, string | number][]).map(([label, value]) => <article className="metric-card" key={label}><span>{label}</span><strong>{value}</strong><small>Live order records</small></article>)}</div>
            <section className="admin-panel order-filter-panel"><form className="order-filters" onSubmit={e => { e.preventDefault(); void loadOrderResults(orderFilters, 1) }}>
              <label>Search orders<input value={orderFilters.q} onChange={e => setOrderFilters({ ...orderFilters, q: e.target.value })} placeholder="Order ID, customer name or email"/></label>
              <label>Order status<select value={orderFilters.status} onChange={e => setOrderFilters({ ...orderFilters, status: e.target.value })}><option value="">All statuses</option>{['pending','confirmed','processing','shipped','delivered','cancelled'].map(value => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}</select></label>
              <label>Payment status<select value={orderFilters.payment_status} onChange={e => setOrderFilters({ ...orderFilters, payment_status: e.target.value })}><option value="">All payment statuses</option>{['unpaid','paid','failed','refunded','not_recorded'].map(value => <option key={value} value={value}>{value.replace('_', ' ')}</option>)}</select></label>
              <label>From date<input type="date" value={orderFilters.date_from} onChange={e => setOrderFilters({ ...orderFilters, date_from: e.target.value })}/></label>
              <label>To date<input type="date" value={orderFilters.date_to} onChange={e => setOrderFilters({ ...orderFilters, date_to: e.target.value })}/></label>
              <div className="order-filter-actions"><button className="primary-button">Apply filters</button><button type="button" className="secondary-button" onClick={() => { const empty = { q: '', status: '', payment_status: '', date_from: '', date_to: '' }; setOrderFilters(empty); void loadOrderResults(empty, 1) }}>Clear</button></div>
            </form></section>
            <section className="admin-panel data-panel"><PanelHeading title="Customer orders" detail={`${ordersTotal.toLocaleString()} matching orders · page ${ordersPage}`}/><OrderTable rows={orders} onView={id => void viewOrder(id)} onStatus={changeOrderStatus}/>
              {ordersTotal > 20 && <div className="orders-pagination"><span>Showing {(ordersPage - 1) * 20 + 1}–{Math.min(ordersPage * 20, ordersTotal)} of {ordersTotal}</span><div><button className="secondary-button" disabled={ordersPage <= 1} onClick={() => void loadOrderResults(orderFilters, ordersPage - 1)}>Previous</button><button className="secondary-button" disabled={ordersPage * 20 >= ordersTotal} onClick={() => void loadOrderResults(orderFilters, ordersPage + 1)}>Next</button></div></div>}
            </section>
          </>}
          {page === 'Coupons' && <section className="admin-panel data-panel"><PanelHeading title="Coupons & offers" detail={`${coupons.length} records`} action="Create coupon" onAction={() => setCouponModal(true)}/><div className="table-scroll"><table><thead><tr><th>Code</th><th>Discount</th><th>Expires</th><th>Status</th><th/></tr></thead><tbody>{coupons.filter(c => c.code.toLowerCase().includes(search.toLowerCase())).map(c => <tr key={c.id}><td><b className="coupon-code">{c.code}</b></td><td>{c.discount_type === 'percent' ? `${c.discount_value}%` : money(c.discount_value)}</td><td>{c.expires_at ? new Date(c.expires_at).toLocaleDateString() : 'No expiry'}</td><td><span className={`visibility ${c.active ? 'shown' : 'hidden'}`}>{c.active ? 'Active' : 'Inactive'}</span></td><td><button className="danger-action" onClick={() => { if (confirm(`Delete coupon ${c.code}?`)) void action(() => api(`/api/admin/coupons/${c.id}`, token, { method: 'DELETE' }), 'Coupon deleted.') }}>Delete</button></td></tr>)}</tbody></table>{!coupons.length && <Empty title="No coupons yet" body="Create a coupon to save it to the database."/>}</div></section>}
          {page === 'Reports' && <><div className="metric-grid report-metrics"><article className="metric-card"><span>Recorded revenue</span><strong>{money(overview?.revenue || 0)}</strong><small>Sum of saved order totals</small></article><article className="metric-card"><span>Recorded orders</span><strong>{overview?.orders || 0}</strong><small>All order records</small></article><article className="metric-card"><span>Catalog items</span><strong>{overview?.products || 0}</strong><small>All product records</small></article><article className="metric-card"><span>Customers</span><strong>{overview?.customers || 0}</strong><small>Registered accounts</small></article></div><section className="admin-panel data-panel"><PanelHeading title="Order ledger" detail="Revenue figures are computed from database orders"/><OrderTable rows={orders}/></section></>}
          {page === 'Settings' && <section className="admin-panel form-panel"><div className="panel-heading"><div><h2>Store configuration</h2><p>Only saved values are shown. Empty values remain empty.</p></div></div><form className="admin-form settings-form" onSubmit={e => { e.preventDefault(); void action(() => api('/api/admin/settings', token, { method: 'PUT', body: JSON.stringify({ values: settings }) }), 'Settings saved.') }}><label>Store name<input value={settings.store_name || ''} onChange={e => setSettings({ ...settings, store_name: e.target.value })} placeholder="Enter store name"/></label><label>Support email<input type="email" value={settings.support_email || ''} onChange={e => setSettings({ ...settings, support_email: e.target.value })} placeholder="Enter support email"/></label><label>Shipping threshold (₹)<input type="number" min="0" value={settings.shipping_threshold || ''} onChange={e => setSettings({ ...settings, shipping_threshold: e.target.value })} placeholder="Enter threshold"/></label><button className="primary-button">Save settings</button></form></section>}
          {page === 'Profile' && <section className="admin-panel form-panel profile-panel"><div className="panel-heading"><div><h2>Administrator profile</h2><p>Your existing JWT account profile</p></div></div><div className="profile-email"><span className="profile-avatar">{profile?.full_name?.slice(0,1).toUpperCase() || 'N'}</span><span><b>{profile?.full_name || 'NxT Mall account'}</b><small>{profile?.email}</small></span><span className="visibility shown">Signed in</span></div><form className="admin-form" onSubmit={e => { e.preventDefault(); void action(async () => { const updated = await api<Profile>('/api/admin/profile', token, { method: 'PUT', body: JSON.stringify(profileForm) }); setProfile(updated) }, 'Profile saved.', 'Profile') }}><label>Full name<input required minLength={2} value={profileForm.full_name} onChange={e => setProfileForm({ ...profileForm, full_name: e.target.value })}/></label><label>Delivery address<textarea required minLength={5} value={profileForm.address} onChange={e => setProfileForm({ ...profileForm, address: e.target.value })}/></label><button className="primary-button">Save profile</button></form></section>}
        </>}</div>
    </main>
    {productModal && <Modal title={productModal.item ? 'Edit product' : 'Add product'} onClose={() => { if (!savingProduct) { setProductImageFiles([]); setError(''); setProductModal(null) } }}>
      <form className="admin-form modal-form" onSubmit={saveProduct}>
        {error && <div className="admin-alert error" role="alert">{error}</div>}
        <label>Product name<input required minLength={2} value={productModal.form.name} onChange={e => setProductModal({ ...productModal, form: { ...productModal.form, name: e.target.value } })}/></label>
        <label>Category<select required value={productModal.form.category_id} onChange={e => setProductModal({ ...productModal, form: { ...productModal.form, category_id: e.target.value } })}><option value="">Select category</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>Description<input value={productModal.form.description} onChange={e => setProductModal({ ...productModal, form: { ...productModal.form, description: e.target.value } })}/></label>
        <div className="form-row"><label>Price (₹)<input required type="number" min="1" step="0.01" value={productModal.form.price} onChange={e => setProductModal({ ...productModal, form: { ...productModal.form, price: e.target.value } })}/></label><label>Original price (₹)<input required type="number" min="1" step="0.01" value={productModal.form.old_price} onChange={e => setProductModal({ ...productModal, form: { ...productModal.form, old_price: e.target.value } })}/></label></div>
        <div className="form-row"><label>Stock<input required type="number" min="0" value={productModal.form.stock} onChange={e => setProductModal({ ...productModal, form: { ...productModal.form, stock: e.target.value } })}/></label><label>Discount label<input value={productModal.form.discount} onChange={e => setProductModal({ ...productModal, form: { ...productModal.form, discount: e.target.value } })} placeholder="Optional"/></label></div>
        <div className={`product-image-dropzone ${imageDropActive ? 'is-dragging' : ''} ${productImagePreviews.length || productModal.form.images.length ? 'has-preview' : ''}`} role="button" tabIndex={0} aria-label="Choose or drop product images" onClick={() => productImageInput.current?.click()} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); productImageInput.current?.click() } }} onDragOver={e => { e.preventDefault(); setImageDropActive(true) }} onDragLeave={e => { e.preventDefault(); setImageDropActive(false) }} onDrop={e => { e.preventDefault(); setImageDropActive(false); chooseProductImages(e.dataTransfer.files) }}>
          <input ref={productImageInput} className="image-file-input" type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif" onClick={e => e.stopPropagation()} onChange={e => { if (e.currentTarget.files) chooseProductImages(e.currentTarget.files); e.currentTarget.value = '' }}/>
          {productImagePreviews[0] || productModal.form.images[0] ? <img className="product-image-preview" src={productImagePreviews[0] || productImageUrl(productModal.form.images[0], 500)} alt="Product image preview"/> : <span className="image-upload-icon" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none"><rect x="5" y="7" width="38" height="34" rx="7"/><circle cx="18" cy="19" r="4"/><path d="m8 36 11-10 7 6 6-5 8 8"/><path d="M24 3v13m-5-5 5-5 5 5"/></svg></span>}
          <strong>{productImageFiles.length ? `${productImageFiles.length} new image${productImageFiles.length === 1 ? '' : 's'} selected` : productModal.form.images.length ? `${productModal.form.images.length} image${productModal.form.images.length === 1 ? '' : 's'} selected` : 'Drop product images here'}</strong><span className="image-upload-caption">Drag and drop multiple images, or click to browse</span><span className="image-upload-action">Add images</span><small>PNG, JPG, WebP, or GIF · Up to 8 images · 8 MB each</small>
        </div>
        <div className="product-image-gallery">{productModal.form.images.map((image, index) => <div className="product-image-thumb" key={`saved-${image}-${index}`}><img src={productImageUrl(image, 180)} alt={`Product image ${index + 1}`}/><button type="button" aria-label={`Remove image ${index + 1}`} onClick={() => { const images = productModal.form.images.filter((_, i) => i !== index); setProductModal({ ...productModal, form: { ...productModal.form, images, image: images[0] || '' } }) }}>×</button><small>{index === 0 ? 'Main image' : `Image ${index + 1}`}</small></div>)}{productImagePreviews.map((preview, index) => <div className="product-image-thumb" key={`new-${index}`}><img src={preview} alt={`New product image ${index + 1}`}/><button type="button" aria-label={`Remove new image ${index + 1}`} onClick={() => setProductImageFiles(files => files.filter((_, i) => i !== index))}>×</button><small>{productModal.form.images.length + index === 0 ? 'Main image' : `Image ${productModal.form.images.length + index + 1}`}</small></div>)}</div>
        <label>Or use image URL / asset path<input value={productModal.form.image} onChange={e => { const image = e.target.value; const remaining = productModal.form.images.filter(path => path !== productModal.form.image); setProductModal({ ...productModal, form: { ...productModal.form, image, images: image ? [image, ...remaining] : remaining } }) }} placeholder="Optional when uploading images"/></label>
        <label className="check-label"><input type="checkbox" checked={productModal.form.active} onChange={e => setProductModal({ ...productModal, form: { ...productModal.form, active: e.target.checked } })}/> Visible in storefront</label>
        <div className="modal-actions"><button type="button" className="secondary-button" disabled={savingProduct} onClick={() => { setProductImageFiles([]); setError(''); setProductModal(null) }}>Cancel</button><button className="primary-button" disabled={savingProduct}>{savingProduct ? 'Saving product…' : 'Save product to database'}</button></div>
      </form>
    </Modal>}
    {(orderDetailLoading || selectedOrder) && <Modal title={selectedOrder ? `Order #${selectedOrder.id}` : 'Order details'} eyebrow="ORDERS" onClose={() => { if (!orderDetailLoading) setSelectedOrder(null) }}>
      {orderDetailLoading ? <div className="order-detail-loading" role="status">Loading order details…</div> : selectedOrder && <div className="order-detail">
        <div className="order-detail-meta"><span>Customer<strong>{selectedOrder.customer || 'Customer record unavailable'}</strong></span><span>Status<strong className={`order-status ${selectedOrder.status}`}>{selectedOrder.status}</strong></span><span>Placed<strong>{selectedOrder.created_at ? new Date(selectedOrder.created_at).toLocaleString() : '—'}</strong></span></div>
        <div className="order-detail-meta"><span>Payment status<strong>{(selectedOrder.payment_status || 'not_recorded').replace('_', ' ')}</strong></span><span>Payment method<strong>{selectedOrder.payment_method || 'Not recorded'}</strong></span><span>Order total<strong>{moneyExact(selectedOrder.total)}</strong></span></div>
        {selectedOrder.delivery_address && <div className="order-detail-meta"><span>Delivery<strong>{selectedOrder.customer_name}<small>{selectedOrder.delivery_address}, {selectedOrder.delivery_city}, {selectedOrder.delivery_state} {selectedOrder.delivery_pincode}</small></strong></span><span>Contact<strong>{selectedOrder.customer_email}<small>{selectedOrder.customer_phone}</small></strong></span></div>}
        <h3>Purchased products</h3>
        {selectedOrder.items.length ? <div className="order-items-list">{selectedOrder.items.map(item => <div className="order-item-row" key={item.id}>
          <img src={productImageUrl(item.product_image, 180)} alt="" />
          <span className="order-item-name">{item.product_name}<small>Qty {item.quantity}</small></span>
          <span className="order-item-price"><small>Unit price</small>{moneyExact(item.unit_price)}</span>
          <strong className="order-item-subtotal">{moneyExact(item.subtotal)}</strong>
        </div>)}</div> : <Empty title="No line items" body="This order has no saved product snapshots."/>}
        <div className="order-detail-total"><span>Subtotal {selectedOrder.subtotal != null && <>· {moneyExact(selectedOrder.subtotal)} <small>Discount {moneyExact(selectedOrder.discount || 0)} · Shipping {selectedOrder.shipping_fee ? moneyExact(selectedOrder.shipping_fee) : 'Free'}</small></>}</span><strong>Order total {moneyExact(selectedOrder.total)}</strong></div>
        <h3>Status history</h3>
        {selectedOrder.status_history.length ? <ol className="order-history">{selectedOrder.status_history.map(event => <li key={event.id}><span className={`order-status ${event.new_status}`}>{event.new_status}</span><span>{event.old_status ? `${event.old_status} → ${event.new_status}` : `Status recorded: ${event.new_status}`}</span><small>{event.changed_by} · {event.created_at ? new Date(event.created_at).toLocaleString() : 'Date unavailable'}</small></li>)}</ol> : <Empty title="No status history" body="Status changes will be recorded here."/>}
      </div>}
    </Modal>}
    {categoryModal && <Modal title={categoryModal.item ? 'Edit category' : 'Add category'} onClose={() => setCategoryModal(null)}><form className="admin-form modal-form" onSubmit={saveCategory}><label>Category name<input required value={categoryModal.form.name} onChange={e => setCategoryModal({ ...categoryModal, form: { ...categoryModal.form, name: e.target.value } })}/></label><label>Image asset name<input required value={categoryModal.form.image} onChange={e => setCategoryModal({ ...categoryModal, form: { ...categoryModal.form, image: e.target.value } })} placeholder="Enter an existing or uploaded image path"/></label><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setCategoryModal(null)}>Cancel</button><button className="primary-button">Save category</button></div></form></Modal>}
    {couponModal && <Modal title="Create coupon" onClose={() => setCouponModal(false)}><form className="admin-form modal-form" onSubmit={saveCoupon}><label>Coupon code<input required value={couponForm.code} onChange={e => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })}/></label><div className="form-row"><label>Discount type<select value={couponForm.discount_type} onChange={e => setCouponForm({ ...couponForm, discount_type: e.target.value as CouponForm['discount_type'] })}><option value="percent">Percent</option><option value="amount">Fixed amount</option></select></label><label>Discount value<input required type="number" min="0.01" step="0.01" value={couponForm.discount_value} onChange={e => setCouponForm({ ...couponForm, discount_value: e.target.value })}/></label></div><label>Expiry (optional)<input type="date" value={couponForm.expires_at} onChange={e => setCouponForm({ ...couponForm, expires_at: e.target.value ? `${e.target.value}T23:59:59` : '' })}/></label><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => setCouponModal(false)}>Cancel</button><button className="primary-button">Save coupon</button></div></form></Modal>}
  </div>
}

function PanelHeading({ title, detail, action, onAction }: { title: string; detail: string; action?: string; onAction?: () => void }) { return <div className="panel-heading"><div><h2>{title}</h2><p>{detail}</p></div>{action && <button className="primary-button" onClick={onAction}>＋ {action}</button>}</div> }
function Empty({ title, body }: { title: string; body: string }) { return <div className="table-empty"><span>⌁</span><strong>{title}</strong><p>{body}</p></div> }
function OrderTable({ rows, onStatus, onView }: { rows: Order[]; onStatus?: (id: number, status: string) => void; onView?: (id: number) => void }) { return <div className="table-scroll"><table><thead><tr><th>Order</th><th>Customer</th><th>Date</th><th>Total</th><th>Payment</th><th>Status</th>{onView && <th>Details</th>}</tr></thead><tbody>{rows.map(order => <tr key={order.id}><td><b>#{order.id}</b></td><td>{order.customer || 'Customer record unavailable'}</td><td>{order.created_at ? new Date(order.created_at).toLocaleDateString() : '—'}</td><td><b>{money(order.total)}</b></td><td><span className={`payment-status ${(order.payment_status || 'not_recorded')}`}>{(order.payment_status || 'not_recorded').replace('_', ' ')}</span></td><td>{onStatus ? <select className={`status-select ${order.status}`} aria-label={`Status for order ${order.id}`} value={order.status} onChange={e => onStatus(order.id, e.target.value)}>{['pending','confirmed','processing','shipped','delivered','cancelled'].map(status => <option key={status} value={status}>{status}</option>)}</select> : <span className={`order-status ${order.status}`}>{order.status}</span>}</td>{onView && <td><button className="order-view-button" onClick={() => onView(order.id)}>View details</button></td>}</tr>)}</tbody></table>{!rows.length && <Empty title="No orders found" body="Change the search or filters, or check again when orders have been placed."/>}</div> }
function Modal({ title, eyebrow = 'NXT MALL / CATALOG', onClose, children }: { title: string; eyebrow?: string; onClose: () => void; children: ReactNode }) { return <div className="admin-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><section className="admin-modal" role="dialog" aria-modal="true" aria-label={title}><div className="modal-heading"><div><span className="admin-eyebrow">{eyebrow}</span><h2>{title}</h2></div><button onClick={onClose} aria-label="Close dialog">×</button></div>{children}</section></div> }
