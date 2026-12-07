import React from 'react'
import { Select } from 'antd'
import { toneFor, safeLink } from './supportFormat'

// Small building blocks the Support Hub pages share. Styled with the app's
// own tokens (dealhub-tokens.css), like the Audit log.

export const selectProps = { popupClassName: 'pp-menu', styles: { root: { height: 34 } } }

export const ukTime = (iso) => (iso
  ? new Date(iso).toLocaleString('en-GB', {
    timeZone: 'Europe/London', day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  })
  : '')

export const errText = (err) => err?.message || 'That did not work. Try again.'

export function Card({ title, subtitle, action, children, pad = true }) {
  return (
    <section style={{
      border: '1px solid var(--border-default)', borderRadius: 'var(--radius-md)',
      boxShadow: 'var(--shadow-card)', background: '#fff', overflow: 'hidden'
    }}>
      {(title || action) && (
        <header style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '11px 16px',
          borderBottom: '1px solid var(--border-default)', background: 'var(--gray-50, #fafbfc)'
        }}>
          <span style={{ minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: 'var(--text-heading)' }}>{title}</h3>
            {subtitle && (
              <span style={{ display: 'block', marginTop: 2, fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                {subtitle}
              </span>
            )}
          </span>
          {action && <span style={{ marginLeft: 'auto', flex: 'none' }}>{action}</span>}
        </header>
      )}
      <div style={pad ? { padding: '12px 16px' } : undefined}>{children}</div>
    </section>
  )
}

export function Pill({ children, tone }) {
  const t = toneFor(tone ?? children)
  return (
    <span style={{
      display: 'inline-block', padding: '2px 9px', borderRadius: 'var(--radius-pill)',
      background: t.bg, color: t.fg, fontSize: 'var(--text-sm)', fontWeight: 600, whiteSpace: 'nowrap'
    }}>
      {children}
    </span>
  )
}

export function IdTag({ id }) {
  return (
    <code style={{
      fontSize: 'var(--text-sm)', color: 'var(--text-muted)', background: 'var(--gray-100)',
      padding: '1px 6px', borderRadius: 4, whiteSpace: 'nowrap'
    }}>{id}</code>
  )
}

export function LinkButton({ children, onClick, style }) {
  return (
    <button type="button" onClick={onClick} style={{
      border: 'none', background: 'none', padding: 0, cursor: 'pointer',
      color: 'var(--brand-primary)', fontWeight: 600, fontFamily: 'var(--font-sans)',
      fontSize: 'var(--text-md)', textAlign: 'left', ...style
    }}>{children}</button>
  )
}

export function Button({ children, onClick, disabled, primary = true, type = 'button', icon }) {
  return (
    <button type={type} onClick={onClick} disabled={disabled} style={{
      display: 'inline-flex', alignItems: 'center', gap: 6,
      height: 34, padding: '0 14px', borderRadius: 'var(--radius-md)', cursor: disabled ? 'default' : 'pointer',
      border: primary ? 'none' : '1px solid var(--border-strong)',
      background: primary ? 'var(--brand-primary)' : '#fff',
      color: primary ? '#fff' : 'var(--text-heading)',
      opacity: disabled ? 0.6 : 1,
      fontFamily: 'var(--font-sans)', fontSize: 'var(--text-md)', fontWeight: 600
    }}>
      {icon && <span className="ms" style={{ fontSize: 17 }}>{icon}</span>}
      {children}
    </button>
  )
}

export function ErrorLine({ children }) {
  if (!children) return null
  return (
    <span role="alert" style={{
      display: 'flex', alignItems: 'flex-start', gap: 6, marginTop: 6,
      fontSize: 'var(--text-sm)', color: 'var(--status-stuck-text)'
    }}>
      <span className="ms" style={{ fontSize: 16 }}>error</span>
      <span>{children}</span>
    </span>
  )
}

export function StatusSelect({ value, options, onChange, disabled, label, width = 170 }) {
  return (
    <Select
      aria-label={label}
      value={value}
      onChange={onChange}
      disabled={disabled}
      options={options.map((o) => ({ value: o, label: o }))}
      style={{ width }}
      {...selectProps}
    />
  )
}

const fieldStyle = {
  width: '100%', boxSizing: 'border-box', padding: '8px 12px',
  border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-md)',
  background: '#fff', fontFamily: 'var(--font-sans)', fontSize: 'var(--text-md)'
}

export function TextInput({ label, value, onChange, placeholder }) {
  return (
    <input aria-label={label} value={value} placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)} style={{ ...fieldStyle, height: 34, padding: '0 12px' }} />
  )
}

export function TextArea({ label, value, onChange, placeholder, rows = 4 }) {
  return (
    <textarea aria-label={label} value={value} placeholder={placeholder} rows={rows}
      onChange={(e) => onChange(e.target.value)} style={{ ...fieldStyle, resize: 'vertical' }} />
  )
}

export function Field({ label, children }) {
  return (
    <label style={{ display: 'grid', gap: 5 }}>
      <span style={{
        fontSize: 11, fontWeight: 600, letterSpacing: '.05em',
        textTransform: 'uppercase', color: '#4a515c'
      }}>{label}</span>
      {children}
    </label>
  )
}

export function Muted({ children }) {
  return <span style={{ color: 'var(--text-muted)', fontSize: 'var(--text-sm)' }}>{children}</span>
}

export function BackLink({ children, onClick }) {
  return (
    <LinkButton onClick={onClick} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <span className="ms" style={{ fontSize: 17 }}>arrow_back</span>{children}
    </LinkButton>
  )
}

/** One tutorial as a box: ID, scope, title, what it covers, and its link. */
export function TutorialBox({ tutorial: t, onEdit }) {
  const href = safeLink(t.link)
  return (
    <div data-tutorial style={{
      display: 'grid', gap: 6, padding: '12px 14px',
      border: '1px solid var(--border-default)', borderRadius: 'var(--radius-md)', background: '#fff'
    }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <IdTag id={t.id} />
        <Pill tone={t.scope === 'Shared' ? 'Change' : 'EJ'}>{t.scope}</Pill>
        {onEdit && (
          <LinkButton onClick={() => onEdit(t)} style={{ marginLeft: 'auto', fontSize: 'var(--text-sm)' }}>Edit</LinkButton>
        )}
      </span>
      <strong style={{ color: 'var(--text-heading)', fontSize: 'var(--text-md)' }}>{t.title}</strong>
      {t.description && (
        <span style={{ color: 'var(--text-body)', fontSize: 'var(--text-sm)', whiteSpace: 'pre-wrap' }}>{t.description}</span>
      )}
      {href
        ? <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--brand-primary)', fontWeight: 600 }}>Open the tutorial →</a>
        : <Muted>No link yet</Muted>}
    </div>
  )
}

export function FilterPill({ on, onClick, children }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} style={{
      height: 34, padding: '0 12px', borderRadius: 'var(--radius-pill)', cursor: 'pointer',
      fontFamily: 'var(--font-sans)', fontSize: 'var(--text-md)', fontWeight: 600,
      border: on ? '1px solid var(--text-heading)' : '1px solid var(--border-strong)',
      background: on ? 'var(--text-heading)' : '#fff', color: on ? '#fff' : 'var(--text-heading)'
    }}>{children}</button>
  )
}
