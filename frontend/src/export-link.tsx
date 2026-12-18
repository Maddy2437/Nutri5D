import { useResource, type User } from './api'

/** Shown to administrators only; the server enforces the same rule. */
export function ExportLink({ name, label, filters = {} }: { name: string; label: string; filters?: Record<string, string> }) {
  const { data } = useResource<{ user: User }>('/auth/me')
  if (data?.user.role !== 'ADMIN') return null
  const query = new URLSearchParams(Object.entries(filters).filter(([key, value]) => value && !['page', 'limit', 'sort'].includes(key)))
  return <a className="button secondary compact" href={`/api/exports/${name}?${query}`} download>{label}</a>
}
