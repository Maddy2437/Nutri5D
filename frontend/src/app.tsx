import { useEffect, useState, type FormEvent } from 'react'
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import {
  ArrowRight, BarChart3, Boxes, CreditCard, History, LayoutDashboard, LogOut, Menu,
  Package, ReceiptText, Settings, ShoppingBag, Users, type LucideIcon,
} from 'lucide-react'
import { ApiError, api, dateLabel, units, useResource, type Summary, type User } from './api'
import { Daily } from './daily'
import { Accounts } from './accounts'
import { BillingSettingsPage } from './billing-settings'
import { CustomerProfile, Customers } from './customers'
import { Categories } from './categories'
import { Pos } from './pos'
import { Purchasing } from './purchasing'
import { InvoiceView, SalesHistory } from './sales'
import { Inventory } from './inventory'
import { Dialog, EmptyState, ErrorMessage, Loading, Metrics, StockBadge } from './ui'

interface Module { title: string; path: string; icon: LucideIcon; caption?: string }
const modules: Module[] = [
  { title: 'Dashboard', path: '/', icon: LayoutDashboard },
  { title: 'New Billing', path: '/billing', icon: ReceiptText },
  { title: 'Inventory', path: '/inventory', icon: Boxes },
  { title: 'Purchases', path: '/purchases', icon: ShoppingBag },
  { title: 'Sales History', path: '/sales', icon: History },
  { title: 'Invoices', path: '/invoices', icon: ReceiptText },
  { title: 'Customers', path: '/customers', icon: Users },
  { title: 'Payments', path: '/payments', icon: CreditCard, caption: 'Record payments during checkout. Open a completed invoice in Sales History to review its payments.' },
  { title: 'Reports', path: '/reports', icon: BarChart3 },
  { title: 'Settings', path: '/settings', icon: Settings },
]

function Brand() {
  return <div className="brand"><span className="brand-logo"><Package size={22} aria-hidden="true" /></span><span>NUTRI<span>5D</span></span></div>
}

export function App() {
  const [user, setUser] = useState<User | null>()
  const [failure, setFailure] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    function expire() { setUser(null) }
    window.addEventListener('nutri5d:sign-out', expire)
    api<{ user: User }>('/auth/me', { signal: controller.signal }).then(
      data => setUser(data.user),
      error => {
        if (controller.signal.aborted) return
        if (error instanceof ApiError && error.status === 401) setUser(null)
        else setFailure(error.message)
      },
    )
    return () => {
      window.removeEventListener('nutri5d:sign-out', expire)
      controller.abort()
    }
  }, [attempt])

  if (user === undefined) return <main className="auth-page"><section className="login-card">
    <Brand />
    {failure ? <><ErrorMessage>{failure}</ErrorMessage><button className="button secondary" onClick={() => {
      setFailure(''); setAttempt(value => value + 1)
    }}>Retry connection</button></> : <Loading />}
  </section></main>

  return user ? <Workspace user={user} onLogout={() => setUser(null)} /> : <SignIn onSuccess={setUser} />
}

function SignIn({ onSuccess }: { onSuccess: (user: User) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const { user } = await api<{ user: User }>('/auth/login', {
        method: 'POST', body: { email: form.get('email'), password: form.get('password') },
      })
      onSuccess(user)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Sign-in failed.')
    } finally {
      setBusy(false)
    }
  }

  return <main className="auth-page"><section className="login-card" aria-labelledby="sign-in-heading">
    <Brand />
    <div><h1 id="sign-in-heading">Sign in</h1><p className="muted">Access your Nutri5D workspace.</p></div>
    <form className="form-stack" onSubmit={submit}>
      <ErrorMessage>{error}</ErrorMessage>
      <label className="field">Email<input name="email" type="email" required maxLength={254} autoComplete="username" /></label>
      <label className="field">Password<input name="password" type="password" required maxLength={128} autoComplete="current-password" /></label>
      <button type="submit" className="button primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  </section></main>
}

function Workspace({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [drawer, setDrawer] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [signingOut, setSigningOut] = useState(false)
  const { pathname } = useLocation()
  const active = modules.find(item => item.path === pathname || (item.path !== '/' && pathname.startsWith(item.path + '/')))
  const canManage = user.role === 'ADMIN'
  const initials = user.name.split(/\s+/).slice(0, 2).map(segment => segment[0]).join('').toUpperCase()

  const navigation = (close?: () => void) => <nav className="sidebar-nav" aria-label="Primary navigation">
    {modules.map(({ title, path, icon: Icon }) => <NavLink key={path} to={path} end={path === '/'} onClick={close}>
      <Icon size={19} aria-hidden="true" />{title}
    </NavLink>)}
  </nav>

  async function signOut() {
    setSigningOut(true)
    setLogoutError('')
    try {
      await api('/auth/logout', { method: 'POST' })
      onLogout()
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : 'Sign-out failed.')
      setSigningOut(false)
    }
  }

  return <div className="workspace">
    <aside className="sidebar">
      <Brand />
      {navigation()}
      <div className="account">
        <div className="avatar" aria-hidden="true">{initials}</div>
        <div><strong>{user.name}</strong><small>{canManage ? 'Administrator' : 'Staff'}</small></div>
        <button className="icon-button" aria-label="Sign out" disabled={signingOut} onClick={() => void signOut()}><LogOut size={17} /></button>
      </div>
    </aside>
    <div className="workspace-main">
      <header className="topbar">
        <button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setDrawer(true)}><Menu size={21} /></button>
        <nav aria-label="Breadcrumb" className="breadcrumb">
          <Link to="/">Nutri5D</Link><span aria-hidden="true">/</span>
          {pathname === '/inventory/categories' ? <><Link to="/inventory">Inventory</Link><span aria-hidden="true">/</span><strong>Categories</strong></>
            : <strong>{active?.title ?? 'Page not found'}</strong>}
        </nav>
        <button className="icon-button mobile-menu mobile-signout" aria-label="Sign out" disabled={signingOut} onClick={() => void signOut()}><LogOut size={17} /></button>
      </header>
      {logoutError && <div className="logout-error"><ErrorMessage>{logoutError}</ErrorMessage></div>}
      <main>
        <Routes>
          <Route index element={<Dashboard />} />
          <Route path="/inventory/:productId?" element={<Inventory canManage={canManage} />} />
          <Route path="/inventory/categories" element={<Categories canManage={canManage} />} />
          <Route path="/purchases/*" element={<Purchasing canManage={canManage} />} />
          <Route path="/reports" element={<Daily canManage={canManage} />} />
          <Route path="/billing" element={<Pos key={user.id} user={user} />} />
          <Route path="/sales" element={<SalesHistory />} />
          <Route path="/invoices" element={<SalesHistory invoices />} />
          <Route path="/customers" element={<Customers />} />
          <Route path="/customers/:customerId" element={<CustomerProfile key={pathname} canManage={canManage} />} />
          <Route path="/sales/:invoiceId" element={<InvoiceView canManage={canManage} />} />
          <Route path="/settings" element={<><BillingSettingsPage canManage={canManage} /><Accounts me={user.id} canManage={canManage} /></>} />
          {modules.filter(module => module.caption).map(module => <Route key={module.path} path={module.path}
            element={<Placeholder title={module.title} caption={module.caption} />} />)}
          <Route path="*" element={<Placeholder title="Page not found" caption="Check the address or open a module from the navigation." />} />
        </Routes>
      </main>
    </div>
    {drawer && <Dialog title="Navigation" onClose={() => setDrawer(false)}>
      {navigation(() => setDrawer(false))}
    </Dialog>}
  </div>
}

function Dashboard() {
  const [revision, setRevision] = useState(0)
  const { data, error } = useResource<Summary>('/inventory/summary', revision)

  return <div className="page-content">
    <header className="page-heading">
      <div><h1>Dashboard</h1><p>Current stock and inventory activity.</p></div>
      <Link className="button primary" to="/inventory">Open inventory<ArrowRight size={18} /></Link>
    </header>
    {error && <><ErrorMessage>{error}</ErrorMessage><button className="button secondary" onClick={() => setRevision(value => value + 1)}>Retry</button></>}
    {!data && !error && <Loading />}
    {data && <>
      <Metrics summary={data} />
      <section className="panel" aria-labelledby="recent-heading">
        <header className="panel-heading"><h2 id="recent-heading">Recently added products</h2></header>
        {!data.recentProducts.length ? <EmptyState title="No products yet" detail="Add your first product from Inventory." />
          : <div className="table-scroll"><table className="category-table">
            <thead><tr><th scope="col">Product</th><th scope="col">Category</th><th scope="col">Added</th>
              <th scope="col" className="numeric">Available</th><th scope="col">Status</th></tr></thead>
            <tbody>{data.recentProducts.map(product => <tr key={product.id}>
              <th scope="row"><Link className="table-product" to={`/inventory/${product.id}`}>
                <span className="product-icon"><Package size={17} aria-hidden="true" /></span>
                <span><strong>{product.name}</strong><small>{product.sku}</small></span>
              </Link></th>
              <td>{product.category.name}</td><td>{dateLabel(product.createdAt)}</td>
              <td className="numeric emphasized">{units(product.currentStock)}</td><td><StockBadge status={product.stockStatus} /></td>
            </tr>)}</tbody>
          </table></div>}
      </section>
    </>}
  </div>
}

function Placeholder({ title, caption }: { title: string; caption?: string }) {
  return <div className="page-content"><header className="page-heading"><div><h1>{title}</h1><p>{caption}</p></div></header></div>
}
