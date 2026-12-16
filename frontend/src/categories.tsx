import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Plus } from 'lucide-react'
import { categorySchema } from '../../backend/src/inventory-schema'
import { api, type Category, useResource } from './api'
import { Dialog, EmptyState, ErrorMessage, Loading } from './ui'

export function Categories({ canManage }: { canManage: boolean }) {
  const [revision, setRevision] = useState(0)
  const { data, error } = useResource<Category[]>('/categories', revision)
  const [action, setAction] = useState<'add' | 'rename' | 'delete'>()
  const [selected, setSelected] = useState<Category>()
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [notice, setNotice] = useState('')

  function open(next: NonNullable<typeof action>, category?: Category) {
    setSelected(category)
    setFeedback('')
    setAction(next)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const deleting = action === 'delete'
    const checked = categorySchema.safeParse({ name: new FormData(event.currentTarget).get('name') })
    if (!deleting && !checked.success) {
      setFeedback('Enter a category name between 1 and 80 characters.')
      return
    }

    setSaving(true)
    setFeedback('')
    try {
      await api(selected ? `/categories/${selected.id}` : '/categories', {
        method: deleting ? 'DELETE' : selected ? 'PUT' : 'POST',
        body: checked.data,
      })
      setNotice(deleting ? 'Category deleted.' : selected ? 'Category renamed.' : 'Category added.')
      setAction(undefined)
      setRevision(value => value + 1)
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'The category change could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="page-content">
    <Link className="back-link" to="/inventory"><ArrowLeft size={17} />Inventory</Link>
    <header className="page-heading">
      <div><h1>Categories</h1><p>Organize inventory by product category.</p></div>
      {canManage && <button className="button primary" onClick={() => open('add')}><Plus size={18} />Add category</button>}
    </header>
    {notice && <p className="notice" role="status">{notice}</p>}
    <section className="panel" aria-label="Product categories">
      <ErrorMessage>{error}</ErrorMessage>
      {!data && !error && <Loading />}
      {data?.length === 0 && <EmptyState title="No categories yet" />}
      {!!data?.length && <div className="table-scroll"><table className="category-table">
        <thead><tr><th scope="col">Category</th><th scope="col" className="numeric">Products</th>
          {canManage && <th scope="col" className="numeric">Actions</th>}</tr></thead>
        <tbody>{data.map(category => <tr key={category.id}>
          <th scope="row">{category.name}</th><td className="numeric">{category._count.products}</td>
          {canManage && <td><div className="flex justify-end gap-2">
            <button className="button secondary compact" onClick={() => open('rename', category)}>Rename</button>
            <button className="button danger-button compact" disabled={category._count.products > 0}
              title={category._count.products ? 'Products still use this category' : undefined}
              onClick={() => open('delete', category)}>Delete</button>
          </div></td>}
        </tr>)}</tbody>
      </table></div>}
    </section>

    {action && <Dialog title={{ add: 'Add category', rename: 'Rename category', delete: 'Delete category' }[action]}
      onClose={() => setAction(undefined)} busy={saving}>
      <form onSubmit={submit}>
        <fieldset className="dialog-body form-stack" disabled={saving}>
          <ErrorMessage>{feedback}</ErrorMessage>
          {action === 'delete' ? <p>Delete the empty category <strong>{selected?.name}</strong>?</p>
            : <label className="field">Category name<input autoFocus name="name" defaultValue={selected?.name ?? ''} maxLength={80} required /></label>}
        </fieldset>
        <div className="dialog-footer">
          <button type="button" className="button secondary" disabled={saving} onClick={() => setAction(undefined)}>Cancel</button>
          <button type="submit" className={`button ${action === 'delete' ? 'danger-solid' : 'primary'}`} disabled={saving}>
            {saving ? 'Saving…' : action === 'delete' ? 'Delete category' : 'Save category'}
          </button>
        </div>
      </form>
    </Dialog>}
  </div>
}
