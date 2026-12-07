import React from 'react'

// The Support Hub design's own look (James's mockup, "Support Hub-html"):
// its colours, sizes and spacing, so the pages read the same as the design.
// The font stays the app's.

export const C = {
  ink: '#1B1F24',
  body: '#3B4048',
  muted: '#5B6370',
  green: '#24543F',
  greenMid: '#3D7B5E',
  greenPale: '#E2EFE8',
  line: '#E3E5EA',
  lineSoft: '#ECEEF2',
  border: '#D5D9E0',
  field: '#C9CED6',
  page: '#F0F1F4',
  tag: '#ECEEF2',
  tutBg: '#E6EDE9',
  tutLine: '#D3DED8',
  tutRule: '#C3D1CA',
  tutInk: '#4A5650',
  clientPost: '#F4F5F7'
}

const font = { fontFamily: 'var(--font-sans)' }

/** The page frame: the design's width and padding. */
export function Page({ children }) {
  return (
    <div style={{ background: C.page, minHeight: '100%' }}>
      <div style={{
        width: '100%', maxWidth: 1392, margin: '0 auto', boxSizing: 'border-box',
        padding: '28px 24px 48px', display: 'flex', flexDirection: 'column', gap: 20, color: C.ink, ...font
      }}>
        {children}
      </div>
    </div>
  )
}

/** Breadcrumb, big heading and intro on the left; whatever `side` is on the right. */
export function PageHead({ crumb, title, intro, side, children }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: '1 1 420px', minWidth: 0 }}>
        {crumb && <p style={{ margin: 0, fontSize: 13, color: C.muted }}>{crumb}</p>}
        {children}
        <h1 style={{ margin: 0, fontSize: 26, fontWeight: 700, lineHeight: 1.3, color: C.ink }}>{title}</h1>
        {intro && <p style={{ margin: 0, fontSize: 15, color: C.muted }}>{intro}</p>}
      </div>
      {side}
    </div>
  )
}

export function Label({ htmlFor, children }) {
  return <label htmlFor={htmlFor} style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>{children}</label>
}

/** The design's native select (.sel). */
export function Sel({ id, value, onChange, children, style, disabled, ...rest }) {
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      style={{
        fontSize: 14, fontWeight: 600, padding: '8px 10px', minHeight: 44,
        border: `1px solid ${C.field}`, borderRadius: 8, background: '#fff', color: C.ink,
        cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.7 : 1, ...font, ...style
      }}
      {...rest}
    >
      {children}
    </select>
  )
}

export function PersonPicker({ people, value, onChange }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <Label htmlFor="support-person">Person</Label>
      <Sel id="support-person" value={value} onChange={onChange} style={{ minWidth: 200 }}>
        <option value="">Everyone</option>
        {people.map((p) => <option key={p.id} value={p.id}>{p.name || p.email || p.id}</option>)}
      </Sel>
    </div>
  )
}

/** Small grey tag (.tag): a type, a scope, a side. */
export function Tag({ children, style }) {
  return (
    <span style={{
      fontSize: 11.5, fontWeight: 600, padding: '2px 8px', borderRadius: 6,
      background: C.tag, color: C.body, whiteSpace: 'nowrap', ...style
    }}>{children}</span>
  )
}

/** Bolder status chip (.st). */
export function Status({ children }) {
  return (
    <span style={{
      fontSize: 13, fontWeight: 700, padding: '4px 10px', borderRadius: 6,
      background: C.tag, color: C.ink, whiteSpace: 'nowrap'
    }}>{children}</span>
  )
}

export const OpenArrow = () => (
  <span style={{ fontSize: 14, fontWeight: 600, color: C.green, whiteSpace: 'nowrap' }}>Open →</span>
)

/** A whole-width row that opens a record (.rowbtn). */
export function RowButton({ onClick, children, compact }) {
  const [hover, setHover] = React.useState(false)
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        width: '100%', textAlign: 'left', background: '#fff',
        border: `1px solid ${hover ? C.greenMid : C.line}`, borderRadius: compact ? 10 : 14,
        padding: compact ? '12px 14px' : '14px 18px', display: 'flex', flexWrap: 'wrap',
        gap: '8px 16px', alignItems: 'center', color: C.ink, minHeight: 44,
        boxShadow: compact ? 'none' : '0 1px 2px rgba(16,24,40,.05)', cursor: 'pointer', ...font
      }}
    >
      {children}
    </button>
  )
}

export const Num = ({ children, width = 76 }) => (
  <span style={{ fontSize: 13, fontWeight: 700, color: C.green, flex: width ? `0 0 ${width}px` : 'none' }}>{children}</span>
)

/** A white card with its title (.card + .ct). */
export function Card({ title, children, style }) {
  return (
    <div style={{
      background: '#fff', border: `1px solid ${C.line}`, borderRadius: 14, padding: 18,
      boxShadow: '0 1px 2px rgba(16,24,40,.05)', display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0, ...style
    }}>
      {title && <h2 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: C.ink }}>{title}</h2>}
      {children}
    </div>
  )
}

export const Hint = ({ children }) => <span style={{ fontSize: 13.5, color: C.muted }}>{children}</span>

/** Active / Completed, black when chosen. */
export function FilterChips({ options, value, onChange }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {options.map((o) => {
        const on = o.id === value
        return (
          <button key={o.id} type="button" aria-pressed={on} onClick={() => onChange(o.id)} style={{
            fontSize: 13, fontWeight: 600, padding: '7px 14px', borderRadius: 999, minHeight: 44, cursor: 'pointer',
            border: `1px solid ${on ? C.ink : C.border}`, background: on ? C.ink : '#fff', color: on ? '#fff' : C.ink, ...font
          }}>
            {o.label}<span style={{ fontWeight: 500, opacity: 0.75, marginLeft: 6 }}>{o.count}</span>
          </button>
        )
      })}
    </div>
  )
}

/** The dashed box for an empty list. */
export function Empty({ children }) {
  return (
    <div style={{
      background: '#fff', border: `1px dashed ${C.field}`, borderRadius: 14,
      padding: '24px 20px', fontSize: 15, color: C.muted
    }}>{children}</div>
  )
}

/** The design's pill button (.pill): "← Business systems", "Add person". */
export function PillButton({ onClick, children, solid, disabled, style, type = 'button' }) {
  return (
    <button type={type} onClick={onClick} disabled={disabled} style={{
      display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: solid ? 600 : 500,
      padding: '8px 14px', borderRadius: 999, minHeight: 44, boxSizing: 'border-box', whiteSpace: 'nowrap',
      border: `1px solid ${solid ? C.green : C.border}`, background: solid ? C.green : '#fff',
      color: solid ? '#fff' : C.ink, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.6 : 1, ...font, ...style
    }}>{children}</button>
  )
}

/** Square-cornered green button ("Add post"). */
export function GreenButton({ onClick, children, disabled }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} style={{
      fontSize: 14, fontWeight: 600, padding: '10px 16px', minHeight: 44, borderRadius: 8,
      border: `1px solid ${C.greenMid}`, background: C.greenMid, color: '#fff',
      cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.6 : 1, ...font
    }}>{children}</button>
  )
}

export function Area({ id, value, onChange, rows = 3, placeholder }) {
  return (
    <textarea
      id={id} value={value} rows={rows} placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      style={{
        fontSize: 14.5, lineHeight: 1.5, padding: '10px 12px', border: `1px solid ${C.field}`,
        borderRadius: 8, resize: 'vertical', color: C.ink, ...font
      }}
    />
  )
}

/** One line of a list, with a rule above all but the first (.line). */
export function Line({ first, children, style }) {
  return (
    <div style={{
      display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '4px 16px',
      padding: '10px 0', fontSize: 14, borderTop: `1px solid ${first ? 'transparent' : C.lineSoft}`, ...style
    }}>{children}</div>
  )
}

export function Problem({ children }) {
  if (!children) return null
  return <span role="alert" style={{ fontSize: 13.5, color: '#A4452C' }}>{children}</span>
}

/** The two columns of a record page: wide main, narrow side. */
export function Columns({ main, side, sideBasis = 300 }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-start' }}>
      <div style={{ flex: '999 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 18 }}>{main}</div>
      <div style={{ flex: `1 1 ${sideBasis}px`, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 18 }}>{side}</div>
    </div>
  )
}

/** A linked tutorial: its ID, title and "Open guide →". */
export function TutorialLine({ tutorial: t }) {
  const href = /^https?:\/\//i.test(String(t?.link || '')) ? t.link : null
  return (
    <div style={{
      border: `1px solid ${C.line}`, borderRadius: 10, padding: '10px 14px',
      display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'center'
    }}>
      <span style={{ fontSize: 13, fontWeight: 700, color: C.green }}>{t.id}</span>
      <span style={{ fontSize: 14.5, fontWeight: 600, flex: '1 1 140px', minWidth: 0 }}>{t.title}</span>
      {href && (
        <a href={href} target="_blank" rel="noopener noreferrer"
          style={{ fontSize: 14, fontWeight: 600, color: C.green, textDecoration: 'none', padding: '10px 0' }}>Open guide →</a>
      )}
    </div>
  )
}
