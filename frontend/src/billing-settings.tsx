import { useState, type FormEvent } from 'react'
import { billingSettingsSchema } from '../../backend/src/billing-schema'
import { api, useResource } from './api'
import { errorMessage, taxLabels, type Settings } from './billing-api'
import { ErrorMessage, Loading } from './ui'

export function BillingSettingsPage({ canManage }: { canManage: boolean }) {
  const settings = useResource<Settings>('/billing/settings')

  return <div className="page-content">
    <header className="page-heading"><div><h1>Billing Settings</h1><p>Configure invoice details, taxes, and checkout permissions.</p></div></header>
    <ErrorMessage>{settings.error}</ErrorMessage>
    {!settings.data && !settings.error && <Loading />}
    {settings.data && <SettingsForm initial={settings.data} canManage={canManage} />}
  </div>
}

function SettingsForm({ initial, canManage }: { initial: Settings; canManage: boolean }) {
  const [settings, setSettings] = useState(initial)
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    const form = new FormData(event.currentTarget)
    const get = (name: string) => String(form.get(name) ?? '').trim()
    const result = billingSettingsSchema.safeParse({
      name: get('name'), address: get('address') || null, phone: get('phone') || null, gstin: get('gstin') || null,
      taxTreatment: get('taxTreatment'), pricingMode: get('pricingMode'), roundToRupee: form.has('roundToRupee'),
      allowGuest: form.has('allowGuest'), allowDiscounts: form.has('allowDiscounts'), allowPriceOverrides: form.has('allowPriceOverrides'),
    })

    if (!result.success) {
      setError(result.error.issues[0].message)
      return
    }

    setBusy(true)
    try {
      const saved = await api<Settings>('/billing/settings', { method: 'PUT', body: result.data })
      setSettings(saved)
      setVersion(value => value + 1)
      setNotice('Billing settings saved.')
    } catch (error) {
      setError(errorMessage(error, 'Billing settings could not be saved.'))
    } finally {
      setBusy(false)
    }
  }

  return <form className="panel billing-settings" onSubmit={save}>
    <ErrorMessage>{error}</ErrorMessage>
    {notice && <p className="notice" role="status">{notice}</p>}
    {!canManage && <p className="muted">Administrators can change billing settings.</p>}
    <fieldset key={version} disabled={!canManage || busy} className="form-stack">
      <div className="form-group">
        <h2>Business details</h2>
        <div className="form-grid">
          <label className="field">Business name<input name="name" defaultValue={settings.name} maxLength={120} required /></label>
          <label className="field">Business phone<input name="phone" type="tel" defaultValue={settings.phone ?? ''} maxLength={30} /></label>
          <label className="field">GSTIN (if applicable)<input name="gstin" defaultValue={settings.gstin ?? ''} maxLength={15} /></label>
          <label className="field">Business address<textarea name="address" defaultValue={settings.address ?? ''} maxLength={500} rows={2} /></label>
        </div>
      </div>
      <div className="form-group">
        <h2>Tax and rounding</h2>
        <div className="form-grid">
          <label className="field">Default GST treatment<select name="taxTreatment" defaultValue={settings.taxTreatment}>
            <option value="NONE">{taxLabels.NONE}</option><option value="CGST_SGST">{taxLabels.CGST_SGST}</option><option value="IGST">{taxLabels.IGST}</option>
          </select></label>
          <label className="field">Catalog prices<select name="pricingMode" defaultValue={settings.pricingMode}>
            <option value="EXCLUSIVE">Exclude GST</option><option value="INCLUSIVE">Include GST</option>
          </select></label>
          <label className="check-field"><input name="roundToRupee" type="checkbox" defaultChecked={settings.roundToRupee} /> Round payable total to the nearest rupee</label>
        </div>
        <p className="muted">Configure the default for your business. When GST is enabled, cashiers select the applicable treatment for each bill. Rates come from each product.</p>
      </div>
      <div className="form-group">
        <h2>Checkout permissions</h2>
        <label className="check-field"><input name="allowGuest" type="checkbox" defaultChecked={settings.allowGuest} /> Allow guest billing</label>
        <label className="check-field"><input name="allowDiscounts" type="checkbox" defaultChecked={settings.allowDiscounts} /> Allow staff and admins to apply discounts</label>
        <label className="check-field"><input name="allowPriceOverrides" type="checkbox" defaultChecked={settings.allowPriceOverrides} /> Allow admins to override selling prices</label>
      </div>
    </fieldset>
    {canManage && <button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save billing settings'}</button>}
  </form>
}
