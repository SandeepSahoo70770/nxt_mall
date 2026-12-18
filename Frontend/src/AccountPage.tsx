import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import brandMark from './assets/nxt-mark.png'
import './AccountPage.css'

const apiBase = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'
type Profile = { id: number; email: string; full_name: string | null; phone: string | null; address: string | null }
type Address = { id: number; label: string; address: string; city: string; state: string; pincode: string; is_default: boolean }
type AddressForm = Omit<Address, 'id'>
type PasswordForm = { current_password: string; new_password: string; confirm_password: string }
const emptyAddress: AddressForm = { label: 'Home', address: '', city: '', state: '', pincode: '', is_default: false }

async function api<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, { ...init, headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${token}`, ...init?.headers } })
  const body = await response.json().catch(() => null) as { detail?: string } | null
  if (!response.ok) throw new Error(Array.isArray(body?.detail) ? 'Please check the highlighted details.' : body?.detail || 'Request failed. Please try again.')
  return body as T
}

export default function AccountPage() {
  const token = localStorage.getItem('nxtmall_access_token') || ''
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileForm, setProfileForm] = useState({ full_name: '', phone: '' })
  const [addresses, setAddresses] = useState<Address[]>([])
  const [addressForm, setAddressForm] = useState<AddressForm>(emptyAddress)
  const [editingAddress, setEditingAddress] = useState<number | null>(null)
  const [passwordForm, setPasswordForm] = useState<PasswordForm>({ current_password: '', new_password: '', confirm_password: '' })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const refreshAddresses = async () => setAddresses(await api<Address[]>('/api/account/addresses', token))
  useEffect(() => {
    if (!token) { setLoading(false); return }
    let active = true
    void Promise.all([api<Profile>('/api/account/profile', token), api<Address[]>('/api/account/addresses', token)])
      .then(([current, saved]) => {
        if (!active) return
        setProfile(current)
        setProfileForm({ full_name: current.full_name || '', phone: current.phone || '' })
        setAddresses(saved)
      }).catch(value => { if (active) setError(value instanceof Error ? value.message : 'Could not load your account.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [token])

  const run = async (task: () => Promise<void>, success: string) => {
    setError(''); setNotice(''); setSaving(true)
    try { await task(); setNotice(success) }
    catch (value) { setError(value instanceof Error ? value.message : 'Your changes could not be saved.') }
    finally { setSaving(false) }
  }

  const saveProfile = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void run(async () => {
      const updated = await api<Profile>('/api/account/profile', token, { method: 'PUT', body: JSON.stringify({ full_name: profileForm.full_name, phone: profileForm.phone || null }) })
      setProfile(updated)
      localStorage.setItem('nxtmall_user', JSON.stringify(updated))
    }, 'Profile updated.')
  }

  const saveAddress = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void run(async () => {
      const path = editingAddress ? `/api/account/addresses/${editingAddress}` : '/api/account/addresses'
      await api<Address>(path, token, { method: editingAddress ? 'PUT' : 'POST', body: JSON.stringify(addressForm) })
      await refreshAddresses()
      setAddressForm(emptyAddress)
      setEditingAddress(null)
    }, editingAddress ? 'Address updated.' : 'Address saved.')
  }

  const editAddress = (item: Address) => {
    setEditingAddress(item.id)
    setAddressForm({ label: item.label, address: item.address, city: item.city, state: item.state, pincode: item.pincode, is_default: item.is_default })
    document.getElementById('saved-address-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const removeAddress = (item: Address) => {
    if (!confirm(`Delete the ${item.label} address?`)) return
    void run(async () => { await api<void>(`/api/account/addresses/${item.id}`, token, { method: 'DELETE' }); await refreshAddresses() }, 'Address deleted.')
  }

  const savePassword = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (passwordForm.new_password !== passwordForm.confirm_password) { setError('New passwords do not match.'); return }
    void run(async () => {
      await api('/api/account/password', token, { method: 'PUT', body: JSON.stringify({ current_password: passwordForm.current_password, new_password: passwordForm.new_password }) })
      setPasswordForm({ current_password: '', new_password: '', confirm_password: '' })
    }, 'Password updated securely.')
  }

  if (!token) return <main className="account-shell"><section className="account-card account-message"><img src={brandMark} alt="NxT Mall"/><h1>Sign in to manage your account</h1><a className="account-primary" href="/auth?next=/account">Sign in</a></section></main>

  return <main className="account-shell">
    <header className="account-header"><a href="/"><img src={brandMark} alt=""/><strong>NxT Mall</strong></a><a href="/">Continue shopping</a></header>
    <div className="account-title"><p>YOUR ACCOUNT</p><h1>Profile & settings</h1><span>Update your details, password, and delivery addresses.</span></div>
    {error && <p className="account-alert error" role="alert">{error}</p>}{notice && <p className="account-alert success" role="status">{notice}</p>}
    {loading ? <section className="account-card" role="status">Loading account…</section> : <div className="account-grid">
      <section className="account-card"><div className="account-card-title"><div><h2>Personal information</h2><p>Your account email cannot be changed here.</p></div></div>
        <div className="account-email"><span className="account-avatar">{profile?.full_name?.slice(0, 1).toUpperCase() || 'N'}</span><span><strong>{profile?.email}</strong><small>Account email</small></span></div>
        {profile?.address && !addresses.length && <p className="account-legacy-address">Previously saved address: {profile.address}<br/>Add a full delivery address below to use it during checkout.</p>}
        <form className="account-form" onSubmit={saveProfile}><label>Full name<input required minLength={2} maxLength={120} autoComplete="name" value={profileForm.full_name} onChange={event => setProfileForm({ ...profileForm, full_name: event.target.value })}/></label><label>Phone number<input type="tel" inputMode="numeric" pattern="[6-9][0-9]{9}" maxLength={10} autoComplete="tel-national" placeholder="10-digit Indian mobile number" value={profileForm.phone} onChange={event => setProfileForm({ ...profileForm, phone: event.target.value.replace(/\D/g, '').slice(0, 10) })}/></label><button className="account-primary" disabled={saving}>Save profile</button></form>
      </section>
      <section className="account-card"><div className="account-card-title"><div><h2>Change password</h2><p>Confirm your current password to set a new one.</p></div></div><form className="account-form" onSubmit={savePassword}><label>Current password<input required type="password" minLength={8} maxLength={128} autoComplete="current-password" value={passwordForm.current_password} onChange={event => setPasswordForm({ ...passwordForm, current_password: event.target.value })}/></label><label>New password<input required type="password" minLength={8} maxLength={128} autoComplete="new-password" value={passwordForm.new_password} onChange={event => setPasswordForm({ ...passwordForm, new_password: event.target.value })}/></label><label>Confirm new password<input required type="password" minLength={8} maxLength={128} autoComplete="new-password" value={passwordForm.confirm_password} onChange={event => setPasswordForm({ ...passwordForm, confirm_password: event.target.value })}/></label><button className="account-primary" disabled={saving}>Update password</button></form></section>
      <section className="account-card account-addresses"><div className="account-card-title"><div><h2>Delivery addresses</h2><p>Saved addresses are private to your account and available at checkout.</p></div></div>
        {addresses.length ? <div className="address-list">{addresses.map(item => <article className="saved-address" key={item.id}><div><strong>{item.label}{item.is_default && <span className="default-badge">Default</span>}</strong><address>{item.address}<br/>{item.city}, {item.state} {item.pincode}</address></div><div className="address-actions"><button type="button" onClick={() => editAddress(item)}>Edit</button>{!item.is_default && <button type="button" onClick={() => void run(async () => { await api<Address>(`/api/account/addresses/${item.id}`, token, { method: 'PUT', body: JSON.stringify({ label: item.label, address: item.address, city: item.city, state: item.state, pincode: item.pincode, is_default: true }) }); await refreshAddresses() }, 'Default address updated.')}>Make default</button>}<button type="button" className="address-delete" onClick={() => removeAddress(item)}>Delete</button></div></article>)}</div> : <p className="account-no-address">No saved delivery addresses yet.</p>}
        <form id="saved-address-form" className="account-form address-form" onSubmit={saveAddress}><h3>{editingAddress ? 'Edit address' : 'Add a delivery address'}</h3><label>Address label<input required minLength={2} maxLength={40} value={addressForm.label} onChange={event => setAddressForm({ ...addressForm, label: event.target.value })} placeholder="Home, Work…"/></label><label>Street address<textarea required minLength={5} maxLength={1000} rows={3} autoComplete="street-address" value={addressForm.address} onChange={event => setAddressForm({ ...addressForm, address: event.target.value })}/></label><div className="account-form-row"><label>City<input required minLength={2} maxLength={100} value={addressForm.city} onChange={event => setAddressForm({ ...addressForm, city: event.target.value })}/></label><label>State<input required minLength={2} maxLength={100} value={addressForm.state} onChange={event => setAddressForm({ ...addressForm, state: event.target.value })}/></label></div><label>PIN code<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="postal-code" value={addressForm.pincode} onChange={event => setAddressForm({ ...addressForm, pincode: event.target.value.replace(/\D/g, '').slice(0, 6) })}/></label><label className="default-checkbox"><input type="checkbox" checked={addressForm.is_default} onChange={event => setAddressForm({ ...addressForm, is_default: event.target.checked })}/> Set as default address</label><div className="account-form-actions"><button className="account-primary" disabled={saving}>{editingAddress ? 'Save address' : 'Add address'}</button>{editingAddress && <button type="button" className="account-secondary" onClick={() => { setEditingAddress(null); setAddressForm(emptyAddress) }}>Cancel</button>}</div></form>
      </section>
    </div>}
  </main>
}
