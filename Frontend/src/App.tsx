import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import brandMark from './assets/nxt-mark.png'
import AuthPage from './AuthPage'
import AdminApp from './admin/AdminApp'
import { CheckoutPage, OrderConfirmationPage } from './CheckoutPage'
import { CustomerOrderDetailsPage, MyOrdersPage } from './OrderPages'
import AccountPage from './AccountPage'
import './App.css'

type Product = {
  id: number
  name: string
  category: string
  description: string
  price: number
  oldPrice: number
  rating: string
  reviews: string
  discount?: string
  image: string
  images?: string[]
}

type Category = { id: number; name: string; image: string }
type HeroSlide = { eyebrow: string; lineOne: string; lineTwo: string; highlight: string; description: string; image: string; alt: string }
type CartLine = { product: Product; quantity: number }
type ProductSuggestion = { label: string; type: 'product' | 'category' }

function ProductDetailPage({ productId }: { productId: string }) {
  const [product, setProduct] = useState<(Product & { stock: number }) | null>(null)
  const [related, setRelated] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const [error, setError] = useState('')
  const [imageIndex, setImageIndex] = useState(0)
  const [quantity, setQuantity] = useState(1)
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true
    const load = async () => {
      setLoading(true)
      setUnavailable(false)
      setError('')
      try {
        const response = await fetch(`${apiBase}/api/products/${encodeURIComponent(productId)}`)
        if (response.status === 404) {
          if (active) setUnavailable(true)
          return
        }
        if (!response.ok) throw new Error('Product details could not be loaded. Try again.')
        const data = await response.json() as Product & { stock: number }
        if (!active) return
        setProduct(data)
        const [wishlistResult, relatedResult] = await Promise.allSettled([
          fetch(`${apiBase}/api/wishlist?${sessionQuery()}`, { headers: authHeaders() }),
          data.category ? fetch(`${apiBase}/api/products?category=${encodeURIComponent(data.category)}&limit=8`) : Promise.resolve(null),
        ])
        const wishlistResponse = wishlistResult.status === 'fulfilled' ? wishlistResult.value : null
        const relatedResponse = relatedResult.status === 'fulfilled' ? relatedResult.value : null
        if (active && wishlistResponse?.ok) {
          const wishlistData = await wishlistResponse.json() as { productIds: number[] }
          setSaved(wishlistData.productIds.includes(data.id))
        }
        if (active && relatedResponse?.ok) {
          const relatedData = await relatedResponse.json() as Product[]
          setRelated(relatedData.filter((item) => item.id !== data.id))
        }
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Product details could not be loaded.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [productId])

  const images = product?.images?.length ? product.images : product?.image ? [product.image] : []
  const addToCart = async () => {
    if (!product || product.stock < 1 || quantity > product.stock) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const response = await fetch(`${apiBase}/api/cart?${sessionQuery()}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product_id: product.id, quantity }),
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { detail?: string } | null
        throw new Error(body?.detail || 'Could not add this product to your cart.')
      }
      setNotice(`${quantity} ${quantity === 1 ? 'item' : 'items'} added to your cart.`)
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Could not update your cart.')
    } finally {
      setBusy(false)
    }
  }

  const toggleWishlist = async () => {
    if (!product) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const response = await fetch(`${apiBase}/api/wishlist/${product.id}?${sessionQuery()}`, { method: 'PUT', headers: authHeaders() })
      if (!response.ok) throw new Error('Wishlist could not be updated. Try again.')
      const result = await response.json() as { saved: boolean }
      setSaved(result.saved)
      setNotice(result.saved ? 'Added to your wishlist.' : 'Removed from your wishlist.')
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Wishlist could not be updated.')
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <main className="product-detail-state page-container" role="status">Loading product details…</main>
  if (unavailable) return <main className="product-detail-state page-container"><span className="eyebrow">PRODUCT UNAVAILABLE</span><h1>This product is unavailable.</h1><p>It may have been removed or is no longer listed.</p><a className="product-detail-back" href="/">Back to shopping</a></main>
  if (error && !product) return <main className="product-detail-state page-container" role="alert"><span className="eyebrow">COULD NOT LOAD PRODUCT</span><h1>Product details are unavailable.</h1><p>{error}</p><a className="product-detail-back" href="/">Back to shopping</a></main>
  if (!product) return null

  const hasRating = Number(product.rating) > 0 && Boolean(product.reviews?.trim() && product.reviews !== '0')
  return <main className="product-detail page-container">
    <nav className="product-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">/</span><span>{product.category}</span><span aria-hidden="true">/</span><span aria-current="page">{product.name}</span></nav>
    <section className="product-detail-layout" aria-labelledby="product-detail-title">
      <div className="product-detail-gallery">
        <div className="product-detail-main-image">
          {images.length ? <img src={productImageUrl(images[Math.min(imageIndex, images.length - 1)])} alt={`${product.name} — image ${imageIndex + 1} of ${images.length}`} /> : <div className="product-detail-no-image">Image unavailable</div>}
          {product.discount && <span className="discount-badge">{product.discount}</span>}
        </div>
        {images.length > 1 && <div className="product-detail-thumbnails" aria-label="Product images">{images.map((image, index) => <button key={`${image}-${index}`} className={index === imageIndex ? 'selected' : ''} type="button" onClick={() => setImageIndex(index)} aria-label={`Show image ${index + 1}`} aria-pressed={index === imageIndex}><img src={productImageUrl(image, 180)} alt="" /></button>)}</div>}
      </div>
      <div className="product-detail-copy">
        <p className="product-detail-category">{product.category}</p>
        <h1 id="product-detail-title">{product.name}</h1>
        {hasRating && <p className="product-detail-rating" aria-label={`Rated ${product.rating} out of 5, ${product.reviews} reviews`}><span aria-hidden="true">★</span> <strong>{product.rating}</strong> <span>({product.reviews})</span></p>}
        <div className="product-detail-prices"><strong>{formatINR(product.price)}</strong>{product.oldPrice > product.price && <del>{formatINR(product.oldPrice)}</del>}{product.discount && <span>{product.discount} off</span>}</div>
        <p className="product-detail-description">{product.description || 'No description is available for this product.'}</p>
        <p className={product.stock > 0 ? 'product-detail-stock available' : 'product-detail-stock unavailable'} role="status">{product.stock > 0 ? `${product.stock} in stock` : 'Out of stock'}</p>
        <div className="product-detail-actions">
          <label className="product-quantity">Quantity <span><button type="button" onClick={() => setQuantity((value) => Math.max(1, value - 1))} disabled={quantity <= 1} aria-label="Decrease quantity">−</button><input type="number" min="1" max={Math.max(1, product.stock)} value={quantity} onChange={(event) => setQuantity(Math.min(Math.max(1, Number(event.target.value) || 1), Math.max(1, product.stock)))} aria-label="Quantity" /><button type="button" onClick={() => setQuantity((value) => Math.min(value + 1, Math.max(1, product.stock)))} disabled={quantity >= product.stock} aria-label="Increase quantity">+</button></span></label>
          <button className="product-detail-add" type="button" onClick={() => void addToCart()} disabled={busy || product.stock < 1}><Icon name="cart" />{busy ? 'Please wait…' : product.stock < 1 ? 'Out of stock' : 'Add to Cart'}</button>
          <button className={saved ? 'product-detail-wishlist saved' : 'product-detail-wishlist'} type="button" onClick={() => void toggleWishlist()} disabled={busy} aria-pressed={saved}><Icon name="heart" />{saved ? 'In Wishlist' : 'Add to Wishlist'}</button>
        </div>
        {error && <p className="product-detail-message error" role="alert">{error}</p>}
        {notice && <p className="product-detail-message success" role="status">{notice}</p>}
      </div>
    </section>
    {related.length > 0 && <section className="product-related" aria-labelledby="related-products-title"><div className="eyebrow">MORE TO EXPLORE</div><h2 id="related-products-title">Related products</h2><div className="product-related-grid">{related.slice(0, 4).map((item) => <a className="product-related-card" href={`/products/${item.id}`} key={item.id}><img src={productImageUrl(item.image, 360)} alt={item.name} loading="lazy" /><span>{item.name}</span><strong>{formatINR(item.price)}</strong></a>)}</div></section>}
  </main>
}

const apiBase = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'
const getSessionKey = () => {
  let key = localStorage.getItem('nxtmall_session_key')
  if (!key) {
    key = `nxtmall_${crypto.randomUUID()}`
    localStorage.setItem('nxtmall_session_key', key)
  }
  return key
}
const sessionQuery = () => `session_key=${encodeURIComponent(getSessionKey())}`
const authHeaders = (): Record<string, string> => {
  const token = localStorage.getItem('nxtmall_access_token')
  return token ? { Authorization: `Bearer ${token}` } : {}
}

const imageUrl = (id: string, width = 600) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${width}&q=85`
const productImageUrl = (path: string, width = 800) => path.startsWith('/uploads/') ? `${apiBase}${path}` : path.startsWith('/') || path.startsWith('http') ? path : imageUrl(path, width)
const formatINR = (amount: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount)

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const }
  if (name === 'search') return <svg {...common}><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></svg>
  if (name === 'user') return <svg {...common}><circle cx="12" cy="8" r="3.5" /><path d="M4.8 20c.7-3.6 3.2-5.5 7.2-5.5s6.5 1.9 7.2 5.5" /></svg>
  if (name === 'cart') return <svg {...common}><path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.4a2 2 0 0 0 1.9-1.4L21 8H6" /><circle cx="10" cy="20" r="1" /><circle cx="18" cy="20" r="1" /></svg>
  if (name === 'heart') return <svg {...common}><path d="M20.8 8.8c0 5.4-8.8 10.3-8.8 10.3S3.2 14.2 3.2 8.8a4.5 4.5 0 0 1 8.8-1.3 4.5 4.5 0 0 1 8.8 1.3Z" /></svg>
  if (name === 'truck') return <svg {...common}><path d="M2.5 6h12v11h-12zM14.5 10h4l3 3v4h-7z" /><circle cx="7" cy="19" r="1.7" /><circle cx="18" cy="19" r="1.7" /></svg>
  if (name === 'shield') return <svg {...common}><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" /><path d="m9 12 2 2 4-4" /></svg>
  if (name === 'return') return <svg {...common}><path d="M3 11a9 9 0 0 1 15.4-6.4L21 7" /><path d="M21 3v4h-4M21 13a9 9 0 0 1-15.4 6.4L3 17" /><path d="M3 21v-4h4" /></svg>
  if (name === 'headset') return <svg {...common}><path d="M3 13v-1a9 9 0 0 1 18 0v1" /><path d="M5 13h3v7H6a3 3 0 0 1-3-3v-1a3 3 0 0 1 2-3ZM19 13h-3v7h2a3 3 0 0 0 3-3v-1a3 3 0 0 0-2-3Z" /><path d="M16 20c-.8 1.2-2 1.8-4 1.8" /></svg>
  if (name === 'menu') return <svg {...common}><path d="M4 7h16M4 12h16M4 17h16" /></svg>
  if (name === 'close') return <svg {...common}><path d="m6 6 12 12M18 6 6 18" /></svg>
  if (name === 'arrow') return <svg {...common}><path d="M5 12h14M13 5l7 7-7 7" /></svg>
  return <svg {...common}><path d="m7 10 5 5 5-5" /></svg>
}

function Storefront() {
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [heroSlides, setHeroSlides] = useState<HeroSlide[]>([])
  const [cart, setCart] = useState<CartLine[]>([])
  const [currentUser, setCurrentUser] = useState<{ id: number; email: string; full_name?: string | null; address?: string | null } | null>(() => {
    try {
      return JSON.parse(localStorage.getItem('nxtmall_user') || 'null') as { id: number; email: string } | null
    } catch {
      return null
    }
  })
  const [profileOpen, setProfileOpen] = useState(false)
  const [catalogLoading, setCatalogLoading] = useState(true)
  const [catalogError, setCatalogError] = useState('')
  const [activeCategory, setActiveCategory] = useState('All products')
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [suggestions, setSuggestions] = useState<ProductSuggestion[]>([])
  const [suggestionsOpen, setSuggestionsOpen] = useState(false)
  const [minPrice, setMinPrice] = useState('')
  const [maxPrice, setMaxPrice] = useState('')
  const [availability, setAvailability] = useState<'all' | 'available' | 'unavailable'>('all')
  const [discountedOnly, setDiscountedOnly] = useState(false)
  const [page, setPage] = useState(1)
  const [pageSize] = useState(12)
  const [resultCount, setResultCount] = useState(0)
  const [cartOpen, setCartOpen] = useState(false)
  const [mobileNav, setMobileNav] = useState(false)
  const [moreCategoriesOpen, setMoreCategoriesOpen] = useState(false)
  const [subscribed, setSubscribed] = useState(false)
  const [sort, setSort] = useState('Featured')
  const [heroIndex, setHeroIndex] = useState(0)
  const [showAllProducts, setShowAllProducts] = useState(false)
  const [wishlist, setWishlist] = useState<Set<number>>(new Set())
  const [unavailableWishlistCount, setUnavailableWishlistCount] = useState(0)
  const [wishlistView, setWishlistView] = useState(false)
  const [productGalleryIndexes, setProductGalleryIndexes] = useState<Record<number, number>>({})

  useEffect(() => {
    let active = true
    const load = async () => {
      const [categoryData, slideData, cartData, wishlistData] = await Promise.all([
        fetch(`${apiBase}/api/categories`).then(async (response) => response.ok ? await response.json() as Category[] : []).catch(() => [] as Category[]),
        fetch(`${apiBase}/api/hero-slides`).then(async (response) => response.ok ? await response.json() as HeroSlide[] : []).catch(() => [] as HeroSlide[]),
        fetch(`${apiBase}/api/cart?${sessionQuery()}`).then(async (response) => response.ok ? await response.json() as { items: CartLine[] } : { items: [] }).catch(() => ({ items: [] })),
        fetch(`${apiBase}/api/wishlist?${sessionQuery()}`, { headers: authHeaders() }).then(async (response) => response.ok ? await response.json() as { productIds: number[]; unavailableProductIds?: number[] } : { productIds: [], unavailableProductIds: [] }).catch(() => ({ productIds: [], unavailableProductIds: [] })),
      ])
      if (!active) return
      setCategories(categoryData)
      setHeroSlides(slideData)
      setCart(cartData.items)
      setWishlist(new Set(wishlistData.productIds))
      setUnavailableWishlistCount(wishlistData.unavailableProductIds?.length || 0)
      setCatalogLoading(false)
    }
    void load()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 280)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    let active = true
    const params = new URLSearchParams({ limit: String(pageSize), offset: String((page - 1) * pageSize), sort: sort === 'Price: low to high' ? 'price_asc' : sort === 'Price: high to low' ? 'price_desc' : sort === 'Top rated' ? 'top_rated' : sort === 'Newest' ? 'newest' : 'featured' })
    if (activeCategory !== 'All products') params.set('category', activeCategory)
    if (debouncedQuery) params.set('q', debouncedQuery)
    if (minPrice) params.set('min_price', minPrice)
    if (maxPrice) params.set('max_price', maxPrice)
    if (availability !== 'all') params.set('available', availability === 'available' ? 'true' : 'false')
    if (discountedOnly) params.set('discounted', 'true')
    if (wishlistView) (wishlist.size ? [...wishlist] : [0]).forEach((id) => params.append('ids', String(id)))
    const timer = window.setTimeout(() => {
      if (!active) return
      setCatalogLoading(true)
      setCatalogError('')
      void fetch(`${apiBase}/api/products?${params}`)
        .then(async (response) => {
          if (!response.ok) {
            const body = await response.json().catch(() => null) as { detail?: string } | null
            throw new Error(body?.detail || 'Products could not be loaded.')
          }
          const data = await response.json() as Product[]
          if (!active) return
          setProducts(data)
          setResultCount(Number(response.headers.get('X-Total-Count') || data.length))
        })
        .catch((error: unknown) => { if (active) { setProducts([]); setResultCount(0); setCatalogError(error instanceof Error ? error.message : 'Products could not be loaded.') } })
        .finally(() => { if (active) setCatalogLoading(false) })
    }, 0)
    return () => { active = false; window.clearTimeout(timer) }
  }, [activeCategory, availability, debouncedQuery, discountedOnly, maxPrice, minPrice, page, pageSize, sort, wishlist, wishlistView])

  useEffect(() => {
    let active = true
    if (debouncedQuery.length < 2) return () => { active = false }
    void fetch(`${apiBase}/api/products/suggestions?q=${encodeURIComponent(debouncedQuery)}`)
      .then(async (response) => response.ok ? await response.json() as ProductSuggestion[] : [])
      .then((data) => { if (active) setSuggestions(data) })
      .catch(() => { if (active) setSuggestions([]) })
    return () => { active = false }
  }, [debouncedQuery])

  useEffect(() => {
    const token = localStorage.getItem('nxtmall_access_token')
    if (!token) return
    let active = true
    void fetch(`${apiBase}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
      .then(async (response) => {
        if (!response.ok) throw new Error('Session expired')
        return await response.json() as { id: number; email: string; full_name?: string | null; address?: string | null }
      })
      .then((user) => {
        if (!active) return
        setCurrentUser(user)
        localStorage.setItem('nxtmall_user', JSON.stringify(user))
      })
      .catch(() => {
        if (!active) return
        localStorage.removeItem('nxtmall_access_token')
        localStorage.removeItem('nxtmall_user')
        setCurrentUser(null)
      })
    return () => { active = false }
  }, [])

  const cartCount = cart.reduce((count, item) => count + item.quantity, 0)

  const visibleProducts = !wishlistView && !showAllProducts && !debouncedQuery && activeCategory === 'All products' && !minPrice && !maxPrice && availability === 'all' && !discountedOnly ? products.slice(0, 4) : products
  const totalPages = Math.max(1, Math.ceil(resultCount / pageSize))

  const selectCategory = (category: string) => {
    setPage(1)
    setActiveCategory(category)
    setShowAllProducts(true)
    setWishlistView(false)
    setMobileNav(false)
    document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth' })
  }

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setShowAllProducts(true)
    setWishlistView(false)
    setPage(1)
    setSuggestionsOpen(false)
    document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth' })
  }

  const clearSearch = () => { setQuery(''); setDebouncedQuery(''); setSuggestions([]); setSuggestionsOpen(false); setPage(1) }

  const chooseDiscovery = (mode: 'home' | 'deals' | 'best' | 'newest' | 'wishlist') => {
    setActiveCategory('All products')
    setQuery('')
    setDebouncedQuery('')
    setMinPrice('')
    setMaxPrice('')
    setAvailability('all')
    setDiscountedOnly(mode === 'deals')
    setWishlistView(mode === 'wishlist')
    setSort(mode === 'best' ? 'Top rated' : mode === 'newest' ? 'Newest' : 'Featured')
    setShowAllProducts(mode !== 'home')
    setPage(1)
    setMobileNav(false)
    setMoreCategoriesOpen(false)
    document.getElementById(mode === 'home' ? 'top' : 'shop')?.scrollIntoView({ behavior: 'smooth' })
  }

  const openWishlist = () => chooseDiscovery('wishlist')

  const toggleWishlist = async (id: number) => {
    try {
      const response = await fetch(`${apiBase}/api/wishlist/${id}?${sessionQuery()}`, { method: 'PUT', headers: authHeaders() })
      if (!response.ok) throw new Error('Wishlist could not be updated.')
      const result = await response.json() as { saved: boolean }
      setWishlist((saved) => {
        const next = new Set(saved)
        if (result.saved) next.add(id)
        else next.delete(id)
        return next
      })
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : 'Wishlist could not be updated.')
    }
  }

  const addToCart = async (id: number) => {
    try {
      const response = await fetch(`${apiBase}/api/cart?${sessionQuery()}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ product_id: id, quantity: 1 }),
      })
      if (!response.ok) throw new Error('Could not add this product to your cart.')
      const result = await response.json() as { items: CartLine[] }
      setCart(result.items)
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : 'Could not update your cart.')
    }
  }

  const removeFromCart = async (id: number) => {
    try {
      const response = await fetch(`${apiBase}/api/cart/${id}?${sessionQuery()}`, { method: 'DELETE' })
      if (!response.ok) throw new Error('Could not update your cart.')
      const result = await response.json() as { items: CartLine[] }
      setCart(result.items)
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : 'Could not update your cart.')
    }
  }

  const subscribe = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    try {
      const response = await fetch(`${apiBase}/api/newsletter`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: form.get('email') }) })
      if (!response.ok) throw new Error('Subscription could not be saved.')
      setSubscribed(true)
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : 'Subscription could not be saved.')
    }
  }

  const logout = () => {
    localStorage.removeItem('nxtmall_access_token')
    localStorage.removeItem('nxtmall_user')
    setCurrentUser(null)
    setProfileOpen(false)
    void fetch(`${apiBase}/api/wishlist?${sessionQuery()}`).then(async (response) => {
      if (response.ok) {
        const data = await response.json() as { productIds: number[]; unavailableProductIds?: number[] }
        setWishlist(new Set(data.productIds))
        setUnavailableWishlistCount(data.unavailableProductIds?.length || 0)
      }
    }).catch(() => { setWishlist(new Set()); setUnavailableWishlistCount(0) })
  }

  const hero = heroSlides[heroIndex]

  return (
    <div className="site-shell" id="top">
      <header className="site-header">
        <div className="header-main page-container">
          <button className="mobile-menu icon-button" onClick={() => setMobileNav(!mobileNav)} aria-label="Toggle navigation"><Icon name="menu" /></button>
          <a className="brand-lockup" href="#top" aria-label="NxT Mall home">
            <img src={brandMark} alt="" />
            <span><strong><b>NxT</b> Mall</strong><small>Shop Smarter. Live Better.</small></span>
          </a>
          <form className="header-search search-shell" onSubmit={submitSearch} role="search">
            <Icon name="search" size={18} />
            <input aria-label="Search products and categories" aria-expanded={suggestionsOpen && query.trim().length >= 2 && suggestions.length > 0} aria-controls="product-search-suggestions" autoComplete="off" value={query} onFocus={() => setSuggestionsOpen(true)} onKeyDown={(event) => { if (event.key === 'Escape') setSuggestionsOpen(false) }} onChange={(event) => { setQuery(event.target.value); setSuggestions([]); setShowAllProducts(true); setWishlistView(false); setPage(1); setSuggestionsOpen(true) }} placeholder="Search products and categories..." />
            {query && <button className="search-clear" type="button" onClick={clearSearch} aria-label="Clear search">×</button>}
            <button type="submit">Search <Icon name="search" size={16} /></button>
            {suggestionsOpen && query.trim().length >= 2 && suggestions.length > 0 && <div className="search-suggestions" id="product-search-suggestions" role="listbox" aria-label="Search suggestions">{suggestions.map((suggestion) => <button type="button" role="option" aria-selected="false" key={`${suggestion.type}-${suggestion.label}`} onMouseDown={(event) => event.preventDefault()} onClick={() => { setQuery(suggestion.label); setDebouncedQuery(suggestion.label); setShowAllProducts(true); setWishlistView(false); setPage(1); setSuggestionsOpen(false) }}><span>{suggestion.label}</span><small>{suggestion.type}</small></button>)}</div>}
          </form>
          <div className="header-actions">
            {currentUser
              ? <div className="account-menu-wrap"><button className="header-action account-action account-icon-button" aria-label="Open account menu" aria-expanded={profileOpen} title="Account" onClick={() => setProfileOpen((open) => !open)}><Icon name="user" /></button>{profileOpen && <div className="account-popover"><strong>{currentUser.full_name || 'NxT Mall account'}</strong><span>{currentUser.email}</span>{currentUser.address && <small>{currentUser.address}</small>}<a href="/account">Profile & settings</a><a href="/my-orders">My Orders</a><button onClick={logout}>Log out</button></div>}</div>
              : <a className="header-action account-action" href="/auth"><Icon name="user" /><span>Login / Register</span></a>}
            <button className="header-action" onClick={openWishlist} aria-label={`Wishlist, ${wishlist.size} saved items`}><span className="action-icon"><Icon name="heart" /><i>{wishlist.size}</i></span><span>Wishlist</span></button>
            <button className="header-action" onClick={() => setCartOpen(true)} aria-label={`Cart, ${cartCount} items`}><span className="action-icon"><Icon name="cart" /><i>{cartCount}</i></span><span>Cart</span></button>
          </div>
        </div>
        <nav className={mobileNav ? 'category-nav open' : 'category-nav'} aria-label="Shop navigation">
          <div className="category-nav-inner page-container">
            <a className="all-categories" href="#categories"><Icon name="menu" size={17} /> All Categories <Icon name="chevron" size={14} /></a>
            <a className="nav-current" href="#top" onClick={() => chooseDiscovery('home')}>Home</a>
            <a href="#shop" onClick={() => chooseDiscovery('deals')}>Deals</a>
            <a href="#shop" onClick={() => chooseDiscovery('best')}>Best Sellers</a>
            <a href="#shop" onClick={() => chooseDiscovery('newest')}>New Arrivals</a>
            {categories.slice(0, 4).map((category) => <button key={category.id} onClick={() => selectCategory(category.name)}>{category.name}</button>)}
            <div className="nav-more-wrap"><button type="button" aria-expanded={moreCategoriesOpen} onClick={() => setMoreCategoriesOpen((open) => !open)}>More <Icon name="chevron" size={13} /></button>{moreCategoriesOpen && <div className="nav-more-menu">{categories.slice(4).map((category) => <button type="button" key={category.id} onClick={() => selectCategory(category.name)}>{category.name}</button>)}<a href="#categories" onClick={() => { setMoreCategoriesOpen(false); setMobileNav(false) }}>All categories</a></div>}</div>
          </div>
        </nav>
      </header>

      <main>
        {catalogError && <p className="empty-results" role="status">{catalogError}</p>}
        {hero && <section className="hero page-container" aria-label="Featured deals">
          <div className="hero-copy">
            <div className="hero-eyebrow">{hero.eyebrow}</div>
            <h1><span>{hero.lineOne}</span><span>{hero.lineTwo}<em>{hero.highlight}</em></span></h1>
            <p>{hero.description}</p>
            <a className="shop-now" href="#shop">Shop Now <Icon name="arrow" size={17} /></a>
            <div className="hero-dots" aria-label="Choose banner">
              {heroSlides.map((slide, index) => <button key={slide.eyebrow} className={heroIndex === index ? 'active' : ''} onClick={() => setHeroIndex(index)} aria-label={`Show banner ${index + 1}`} />)}
            </div>
          </div>
          <div className="hero-art"><img src={hero.image} alt={hero.alt} /><button className="hero-arrow hero-prev" onClick={() => setHeroIndex((heroIndex + heroSlides.length - 1) % heroSlides.length)} aria-label="Previous banner">‹</button><button className="hero-arrow hero-next" onClick={() => setHeroIndex((heroIndex + 1) % heroSlides.length)} aria-label="Next banner">›</button></div>
        </section>}

        <section className="trust-strip page-container" aria-label="Shopping benefits">
          <div><Icon name="truck" size={30} /><span><strong>Free Shipping</strong><small>On orders ₹999 or more</small></span></div>
          <div><Icon name="shield" size={30} /><span><strong>Secure Payments</strong><small>100% protected checkout</small></span></div>
          <div><Icon name="return" size={30} /><span><strong>Easy Returns</strong><small>Hassle-free within 7 days</small></span></div>
          <div><Icon name="headset" size={30} /><span><strong>24/7 Support</strong><small>We’re here to help</small></span></div>
        </section>

        <section className="category-section page-container" id="categories">
          <div className="section-heading category-heading"><div><div className="eyebrow">SHOP BY CATEGORY</div><h2>Explore Our Categories</h2><p>Everything you need, in one place.</p></div><a className="view-all" href="#shop" onClick={() => selectCategory('All products')}>View All Categories <Icon name="arrow" size={16} /></a></div>
          <div className="category-grid">
            {categories.map((category) => <button className={activeCategory === category.name ? 'category-item selected' : 'category-item'} key={category.name} onClick={() => selectCategory(category.name)} aria-label={`Browse ${category.name}`}><img src={`/nxt-design/${category.image}`} alt="" loading="lazy" /></button>)}
          </div>
        </section>

        <section className="featured-section page-container" id="shop">
          <div className="featured-heading">
            <div><div className="eyebrow">{wishlistView ? 'YOUR WISHLIST' : discountedOnly ? 'DEALS & OFFERS' : activeCategory !== 'All products' ? 'SHOP BY CATEGORY' : 'FEATURED PRODUCTS'}</div><h2>{wishlistView ? 'Your Wishlist' : activeCategory === 'All products' ? 'Best Deals Just for You' : activeCategory}</h2><p>{wishlistView && unavailableWishlistCount ? `${unavailableWishlistCount} saved ${unavailableWishlistCount === 1 ? 'product is' : 'products are'} currently unavailable and hidden from the active catalog.` : 'Top picks. Great prices. Unbeatable quality.'}</p></div>
            <div className="featured-actions"><label className="sort-control"><span>Sort by</span><select aria-label="Sort products" value={sort} onChange={(event) => { setSort(event.target.value); setShowAllProducts(true); setPage(1) }}><option value="Featured">Featured</option><option value="Price: low to high">Price: low to high</option><option value="Price: high to low">Price: high to low</option><option value="Top rated">Highest rated</option><option value="Newest">Newest</option></select><Icon name="chevron" size={13} /></label><button className="view-all" onClick={() => { setShowAllProducts(true); setWishlistView(false); setPage(1) }}>View All <Icon name="arrow" size={16} /></button></div>
          </div>
          <div className="discovery-controls" aria-label="Filter products">
            <label>Category<select value={activeCategory} onChange={(event) => selectCategory(event.target.value)}><option>All products</option>{categories.map((category) => <option key={category.id} value={category.name}>{category.name}</option>)}</select></label>
            <label>Min price<input inputMode="decimal" type="number" min="0" step="1" value={minPrice} onChange={(event) => { setMinPrice(event.target.value); setPage(1); setShowAllProducts(true) }} placeholder="₹ 0" /></label>
            <label>Max price<input inputMode="decimal" type="number" min="0" step="1" value={maxPrice} onChange={(event) => { setMaxPrice(event.target.value); setPage(1); setShowAllProducts(true) }} placeholder="No limit" /></label>
            <label>Availability<select value={availability} onChange={(event) => { setAvailability(event.target.value as 'all' | 'available' | 'unavailable'); setPage(1); setShowAllProducts(true) }}><option value="all">All products</option><option value="available">In stock</option><option value="unavailable">Out of stock</option></select></label>
            <label className="discovery-checkbox"><input type="checkbox" checked={discountedOnly} onChange={(event) => { setDiscountedOnly(event.target.checked); setPage(1); setShowAllProducts(true) }} /> Discounted</label>
            {(minPrice || maxPrice || availability !== 'all' || discountedOnly || activeCategory !== 'All products') && <button className="clear-filters" type="button" onClick={() => { setMinPrice(''); setMaxPrice(''); setAvailability('all'); setDiscountedOnly(false); setActiveCategory('All products'); setPage(1) }}>Clear filters</button>}
          </div>
          <p className="discovery-count" role="status">{catalogLoading ? 'Updating results…' : `${resultCount} ${resultCount === 1 ? 'product' : 'products'} found`}</p>
          <div className={showAllProducts || debouncedQuery || activeCategory !== 'All products' || wishlistView || minPrice || maxPrice || availability !== 'all' || discountedOnly ? 'featured-layout catalog-expanded' : 'featured-layout'}>
            {!showAllProducts && !debouncedQuery && activeCategory === 'All products' && !wishlistView && !minPrice && !maxPrice && availability === 'all' && !discountedOnly && <a className="limited-offer" id="offer" href="#shop" onClick={() => { setShowAllProducts(true); setActiveCategory('All products') }} aria-label="Shop the limited time offer, up to 50 percent off"><img src="/nxt-design/promo-limited-50.png" alt="Limited Time Offer: Up to 50% OFF on top brands. Shop Now." /></a>}
            <div className="product-grid">
              {catalogLoading && <div className="empty-results" role="status">Loading products…</div>}
              {!catalogLoading && catalogError && products.length === 0 && <div className="empty-results" role="status"><strong>Store data is unavailable.</strong><span>Start the API and connect MySQL to load the catalog.</span></div>}
              {visibleProducts.map((product) => {
                const gallery = product.images?.length ? product.images : [product.image]
                const imageIndex = Math.min(productGalleryIndexes[product.id] || 0, gallery.length - 1)
                const moveImage = (next: number) => setProductGalleryIndexes(current => ({ ...current, [product.id]: (next + gallery.length) % gallery.length }))
                return <article className="product-card" key={product.id}>
                  <div className="product-image"><a className="product-card-image-link" href={`/products/${product.id}`} aria-label={`View ${product.name}`}><img src={productImageUrl(gallery[imageIndex])} alt={`${product.name}, image ${imageIndex + 1} of ${gallery.length}`} loading="lazy" /></a>{product.discount && <span className="discount-badge">{product.discount}</span>}<button className={wishlist.has(product.id) ? 'wishlist-button saved' : 'wishlist-button'} onClick={() => toggleWishlist(product.id)} aria-label={`${wishlist.has(product.id) ? 'Remove from' : 'Add to'} wishlist: ${product.name}`}><Icon name="heart" size={19} /></button>{gallery.length > 1 && <div className="product-gallery-navigation"><button type="button" onClick={() => moveImage(imageIndex - 1)} aria-label={`Previous ${product.name} image`}>‹</button><div>{gallery.map((_, index) => <button type="button" key={index} className={imageIndex === index ? 'selected' : ''} onClick={() => moveImage(index)} aria-label={`Show ${product.name} image ${index + 1}`} aria-pressed={imageIndex === index}/>)}</div><button type="button" onClick={() => moveImage(imageIndex + 1)} aria-label={`Next ${product.name} image`}>›</button></div>}</div>
                  <div className="product-information"><div><p className="product-category">{product.category}</p><h3><a className="product-detail-link" href={`/products/${product.id}`}>{product.name}</a></h3><p className="product-description">{product.description}</p><div className="rating"><span>★</span><strong>{product.rating}</strong><small>({product.reviews})</small></div></div><div className="product-price"><strong>{formatINR(product.price)}</strong><del>{formatINR(product.oldPrice)}</del></div></div>
                  <button className="add-to-cart" onClick={() => void addToCart(product.id)}><Icon name="cart" size={16} /> Add to Cart</button>
                </article>
              })}
              {!catalogLoading && !catalogError && visibleProducts.length === 0 && <div className="empty-results"><strong>{wishlistView ? 'Your wishlist is empty.' : 'No products found.'}</strong><span>Try a different search or adjust your filters.</span><button onClick={() => { clearSearch(); setMinPrice(''); setMaxPrice(''); setAvailability('all'); setDiscountedOnly(false); setActiveCategory('All products'); setWishlistView(false); setShowAllProducts(false); setPage(1) }}>Clear search and filters</button></div>}
            </div>
          </div>
          {!catalogLoading && !catalogError && !wishlistView && resultCount > pageSize && <nav className="discovery-pagination" aria-label="Product pages"><button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1}>Previous</button><span>Page {page} of {totalPages}</span><button type="button" onClick={() => setPage((current) => Math.min(totalPages, current + 1))} disabled={page >= totalPages}>Next</button></nav>}
        </section>

        <section className="wide-promo page-container"><a href="#shop" aria-label="Shop deals: up to 60 percent off"><img src="/nxt-design/promo-60.png" alt="Big Savings, Bigger Smiles. Up to 60% off on fashion, electronics and more. Shop Deals." loading="lazy" /></a></section>

        <section className="brand-strip page-container" aria-label="Top brands"><img src="/nxt-design/brand-strip.png" alt="Shop from top brands including Samsung, Nike, Adidas, Apple, boAt, and Puma." loading="lazy" /></section>
      </main>

      <footer className="site-footer" id="footer">
        <div className="footer-main page-container">
          <div className="footer-brand"><a className="footer-logo" href="#top"><img src={brandMark} alt="" /><span><strong><b>NxT</b> Mall</strong><small>Shop Smarter. Live Better.</small></span></a><p>Good things for your everyday.</p></div>
          <div className="footer-column"><strong>Quick Links</strong><a href="#top">Home</a><a href="#categories">About Us</a><a href="#footer">Contact Us</a><a href="#footer">FAQs</a></div>
          <div className="footer-column"><strong>Customer Care</strong><a href="#footer">Help Center</a><a href="#footer">Track Order</a><a href="#footer">Shipping Policy</a><a href="#footer">Return Policy</a></div>
          <div className="footer-social"><strong>Follow Us</strong><div><a href="#footer" aria-label="Facebook">f</a><a href="#footer" aria-label="Instagram">◎</a><a href="#footer" aria-label="YouTube">▶</a><a href="#footer" aria-label="X">𝕏</a><a href="#footer" aria-label="Pinterest">p</a></div></div>
          <div className="footer-newsletter"><strong>Subscribe to Our Newsletter</strong><p>Get the latest updates, offers and more.</p>{subscribed ? <div className="subscribe-success" role="status">Thanks for subscribing!</div> : <form onSubmit={(event) => void subscribe(event)}><input name="email" type="email" required aria-label="Email address" placeholder="Enter your email address" /><button aria-label="Subscribe"><Icon name="arrow" size={18} /></button></form>}</div>
        </div>
        <div className="footer-bottom page-container"><span>© 2025 NxT Mall. All rights reserved.</span><span><a href="#footer">Privacy Policy</a><i /> <a href="#footer">Terms & Conditions</a></span></div>
      </footer>

      {cartOpen && <div className="overlay" role="presentation" onClick={() => setCartOpen(false)}><aside className="cart-drawer" role="dialog" aria-modal="true" aria-label="Your shopping cart" onClick={(event) => event.stopPropagation()}><div className="drawer-heading"><div><span className="eyebrow">YOUR BAG</span><h2>Shopping Cart <small>({cartCount})</small></h2></div><button className="drawer-close" onClick={() => setCartOpen(false)} aria-label="Close cart"><Icon name="close" /></button></div>{cartCount === 0 ? <div className="cart-empty"><span className="empty-cart-icon"><Icon name="cart" size={28} /></span><strong>Your cart is empty</strong><p>Find something lovely for your everyday.</p><button className="drawer-shop" onClick={() => { setCartOpen(false); document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth' }) }}>Continue Shopping <Icon name="arrow" size={16} /></button></div> : <div className="cart-filled">{cart.map(({ product, quantity }) => <div className="cart-feedback" key={product.id}><span>{product.name} × {quantity}</span><strong>{formatINR(product.price * quantity)}</strong><button onClick={() => void removeFromCart(product.id)} aria-label={`Remove ${product.name} from cart`}>Remove</button></div>)}<div className="cart-total"><span>Subtotal</span><strong>{formatINR(cart.reduce((sum, item) => sum + item.product.price * item.quantity, 0))}</strong></div><a className="drawer-shop" href="/checkout">Proceed to checkout <Icon name="arrow" size={16} /></a><button className="cart-continue" onClick={() => setCartOpen(false)}>Continue Shopping</button></div>}<div className="drawer-note"><Icon name="shield" size={16} /> Secure checkout with trusted payment methods</div></aside></div>}
    </div>
  )
}

function App() {
  const pathname = window.location.pathname
  if (pathname.startsWith('/admin')) return <AdminApp />
  if (pathname === '/auth') return <AuthPage />
  if (pathname === '/checkout') return <CheckoutPage />
  if (pathname === '/my-orders') return <MyOrdersPage />
  if (pathname === '/account') return <AccountPage />
  const productDetailMatch = pathname.match(/^\/products\/(\d+)\/?$/)
  if (productDetailMatch) return <ProductDetailPage productId={productDetailMatch[1]} />
  const orderDetailsMatch = pathname.match(/^\/orders\/(\d+)$/)
  if (orderDetailsMatch) return <CustomerOrderDetailsPage orderId={orderDetailsMatch[1]} />
  const confirmationMatch = pathname.match(/^\/order-confirmation\/(\d+)$/)
  if (confirmationMatch) return <OrderConfirmationPage orderId={confirmationMatch[1]} />
  return <Storefront />
}

export default App
