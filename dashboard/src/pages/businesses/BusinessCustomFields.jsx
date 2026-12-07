import React, { useEffect, useState } from 'react'
import { Select, Input } from 'antd'
import { businessesAPI } from '../../api/businesses'

// A business's own custom fields — BGD's Business Type first — as more cells
// of the Company info table, each saving to the CRM as soon as it changes.
//
// Read live from the CRM when the card opens (server: GET
// /api/businesses/:id/custom-fields, through GHL's Records API — its business
// API takes no custom fields). A sub-account with none shows nothing extra.
//
// Saved per field rather than with the panel's Save: these go to a different
// CRM endpoint from name/phone/address, and a dropdown that needs a second
// click to keep its choice reads as broken.

export default function BusinessCustomFields({ businessId }) {
  const [fields, setFields] = useState(null)
  const [loadError, setLoadError] = useState(null)

  useEffect(() => {
    let live = true
    setFields(null); setLoadError(null)
    businessesAPI.customFields(businessId)
      .then((res) => { if (live) setFields(res?.fields || []) })
      .catch((err) => { if (live) setLoadError(err?.response?.data?.error || err.message || 'Could not load the custom fields') })
    return () => { live = false }
  }, [businessId])

  if (loadError) {
    return (
      <div data-business-cf-error style={{
        gridColumn: '1 / -1', padding: '9px 10px', background: '#fff',
        fontSize: 'var(--text-sm)', color: 'var(--text-muted)',
        boxShadow: '1px 0 0 var(--border-default), 0 1px 0 var(--border-default)'
      }}>
        Custom fields could not be loaded: {loadError}
      </div>
    )
  }
  if (!fields || !fields.length) return null

  const replace = (next) => setFields((list) => list.map((f) => (f.key === next.key ? { ...f, ...next } : f)))
  return fields.map((f) => <CustomFieldCell key={f.key} businessId={businessId} field={f} onSaved={replace} />)
}

function CustomFieldCell({ businessId, field: f, onSaved }) {
  const [state, setState] = useState('idle')
  const [error, setError] = useState(null)
  const [text, setText] = useState(Array.isArray(f.value) ? f.value.join(', ') : (f.value ?? ''))

  const save = async (value) => {
    setState('saving'); setError(null)
    try {
      const res = await businessesAPI.setCustomField(businessId, f.key, value)
      if (res?.field) onSaved(res.field)
      setState('saved')
      window.setTimeout(() => setState('idle'), 2000)
    } catch (err) {
      setError(err?.response?.data?.error || err.message || 'Could not save that')
      setState('error')
    }
  }

  const options = (f.options || []).map((o) => ({ value: o.key, label: o.label }))
  // A stored value that is no longer one of the choices stays visible.
  const current = Array.isArray(f.value) ? f.value : []
  for (const v of current) if (!options.some((o) => o.value === v)) options.unshift({ value: v, label: v })

  return (
    <div data-business-cf={f.key} style={{
      display: 'grid', gridTemplateColumns: '130px minmax(0, 1fr)',
      background: '#fff', minWidth: 0,
      boxShadow: '1px 0 0 var(--border-default), 0 1px 0 var(--border-default)'
    }}>
      <span style={{
        display: 'flex', alignItems: 'center', gap: 6, padding: '9px 10px', minWidth: 0,
        background: 'var(--gray-25)', borderRight: '1px solid var(--border-default)'
      }}>
        <span className="ms" style={{ fontSize: 15, color: 'var(--text-muted)', flex: 'none' }}>
          {f.options ? 'category' : 'tune'}
        </span>
        <span className="pp-label" style={{ marginBottom: 0 }}>{f.label}</span>
      </span>

      <span style={{ display: 'grid', alignItems: 'center', padding: '5px 8px', minWidth: 0 }}>
        {f.options ? (
          <Select
            aria-label={f.label}
            mode={f.multi ? 'multiple' : undefined}
            allowClear
            value={f.multi ? current : (current[0] ?? undefined)}
            onChange={(v) => save(v ?? (f.multi ? [] : ''))}
            options={options}
            placeholder="Not set"
            disabled={!f.editable || state === 'saving'}
            loading={state === 'saving'}
            popupClassName="pp-menu"
            popupMatchSelectWidth={false}
            style={{ width: '100%' }}
          />
        ) : (
          <Input
            aria-label={f.label}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => { if (text !== (f.value ?? '')) save(text) }}
            onPressEnter={(e) => e.currentTarget.blur()}
            placeholder="…"
            disabled={!f.editable || state === 'saving'}
          />
        )}
        {(state === 'saving' || state === 'saved' || error) && (
          <span style={{
            display: 'block', marginTop: 4, fontSize: 'var(--text-sm)',
            color: error ? 'var(--status-stuck-text)' : 'var(--text-faint)'
          }}>
            {error || (state === 'saving' ? 'Saving to your CRM…' : 'Saved')}
          </span>
        )}
      </span>
    </div>
  )
}
