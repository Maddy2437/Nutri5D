import { useState, type FormEvent, type ReactNode } from 'react'
import { api, useResource } from './api'
import { errorMessage } from './billing-api'
import { ErrorMessage, Loading } from './ui'

type Account = { id: string; name: string; email: string; role: 'ADMIN' | 'STAFF'; isActive: boolean }

function Form({ title, button, submit, children }: { title: string; button: string; submit: (data: Record<string, string>) => Promise<string>; children: ReactNode }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setBusy(true); setError(''); setMessage('')
    try { setMessage(await submit(Object.fromEntries(new FormData(form)) as Record<string, string>)) }
    catch (error) { setError(errorMessage(error, 'Could not save.')) }
    finally { setBusy(false) }
  }
  return <form className="form-stack" aria-label={title} onSubmit={onSubmit}>
    <h3>{title}</h3>
    <ErrorMessage>{error}</ErrorMessage>
    {message && <p role="status" className="notice">{message}</p>}
    {children}
    <button className="button secondary" disabled={busy}>{button}</button>
  </form>
}

const Password = ({ name, label }: { name: string; label: string }) =>
  <label className="field">{label}<input name={name} type="password" required minLength={name === 'currentPassword' ? 1 : 12} maxLength={128} autoComplete={name === 'currentPassword' ? 'current-password' : 'new-password'} /></label>
const Profile = ({ user }: { user?: Account }) => <>
  <label className="field">Name<input name="name" defaultValue={user?.name} required maxLength={120} /></label>
  <label className="field">Email<input name="email" type="email" defaultValue={user?.email} required /></label>
  <label className="field">Role<select name="role" defaultValue={user?.role ?? 'STAFF'}><option value="STAFF">Staff</option><option value="ADMIN">Administrator</option></select></label>
</>

function Staff({ me }: { me: string }) {
  const [revision, setRevision] = useState(0)
  const [selected, setSelected] = useState('')
  const result = useResource<Account[]>('/users', revision)
  const [kept, setKept] = useState<Account[]>()
  if (result.data && result.data !== kept) setKept(result.data)
  const data = result.data ?? kept
  const user = data?.find(u => u.id === selected)
  const reload = () => setRevision(v => v + 1)
  return <>
    <h2>Staff accounts</h2>
    <ErrorMessage>{result.error}</ErrorMessage>
    {!data ? <Loading /> : <ul>{data.map(u => <li key={u.id}>{u.name} · {u.email} · {u.role === 'ADMIN' ? 'Administrator' : 'Staff'} · {u.isActive ? 'Active' : 'Disabled'}{' '}
      <button type="button" className="button secondary compact" onClick={() => setSelected(u.id)}>Edit {u.email}</button></li>)}</ul>}
    <Form title="Add account" button="Create account" submit={async d => { await api('/users', { method: 'POST', body: d }); reload(); return 'Account created.' }}>
      <Profile /><Password name="password" label="Initial password" />
    </Form>
    {user && <div key={user.id}>
      <Form title="Edit account" button="Save account" submit={async d => {
        await api(`/users/${user.id}`, { method: 'PUT', body: { name: d.name, email: d.email, role: d.role, isActive: d.isActive === 'true' } }); reload(); return 'Account saved.'
      }}>
        <Profile user={user} />
        <label className="field">Access<select name="isActive" defaultValue={String(user.isActive)}><option value="true">Active</option><option value="false">Disabled</option></select></label>
      </Form>
      {user.id !== me && <Form title="Reset password" button="Reset password" submit={async d => { await api(`/users/${user.id}/password`, { method: 'POST', body: { password: d.password } }); return 'Password reset. They have been signed out.' }}>
        <Password name="password" label="Temporary password" />
      </Form>}
    </div>}
  </>
}

export function Accounts({ me, canManage }: { me: string; canManage: boolean }) {
  return <div className="page-content"><section className="panel pos-section" aria-label="Accounts">
    <Form title="Change password" button="Change password and sign out" submit={async d => {
      await api('/account/password', { method: 'POST', body: { currentPassword: d.currentPassword, newPassword: d.newPassword } })
      window.location.assign('/'); return 'Password changed.'
    }}>
      <Password name="currentPassword" label="Current password" /><Password name="newPassword" label="New password" />
    </Form>
    {canManage && <Staff me={me} />}
  </section></div>
}
