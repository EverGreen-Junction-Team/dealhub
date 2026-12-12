// Calendar bookings ↔ Operations Hub jobs. Pure, so the tests import it.
//
// THE LINK IS THE TITLE (the client's model, "Appointment title rule"): a
// booking for a job carries the project or remedial number in its title —
// "J000123 · 1st fix", "R-J000123-01 · Fitter visit" — so Claude, GHL and
// Google Calendar can all match it with no field of their own. Bookings made
// from the Operations hub write it that way; anything else is "not linked".

// The visit types the install schedule colours by (prototype s23's legend).
// `colour` is the visit's own colour (legend, calendar index); `bar` is how
// the install schedule draws the booking, from the prototype's s23 bars:
// solid for the main visits, a pink outlined bar for a remedial and a grey
// dashed one for a booking with no job.
export const VISIT_TYPES = [
  { key: 'first_fix',  label: '1st fix',            colour: '#24543F', bar: { fill: '#24543F', text: '#FFFFFF' }, re: /\b(1st|first)\s*fix/i },
  { key: 'second_fix', label: '2nd fix',            colour: '#A9D3BE', bar: { fill: '#A9D3BE', text: '#12301F' }, re: /\b(2nd|second)\s*fix/i },
  { key: 'painting',   label: 'Painting',           colour: '#845C33', bar: { fill: '#845C33', text: '#FFFFFF' }, re: /\bpaint/i },
  { key: 'survey',     label: 'Survey / site visit', colour: '#3B6FB6', bar: { fill: '#3B6FB6', text: '#FFFFFF' }, re: /survey|site\s*visit|pre-?install|handover/i },
  { key: 'delivery',   label: 'Delivery',           colour: '#3730A3', bar: { fill: '#3730A3', text: '#FFFFFF' }, re: /deliver/i },
  { key: 'remedial',   label: 'Remedial',           colour: '#C0504D', bar: { fill: '#FDECEA', text: '#8C1D13', border: '1px solid #E7A8A1' }, re: /remedial|snag|fitter\s*visit/i }
]
export const OTHER_JOB_VISIT = { key: 'other', label: 'Other job visit', colour: '#3D7B5E', bar: { fill: '#E2EFE8', text: '#24543F' } }
export const NOT_LINKED = { key: 'none', label: 'Not linked to a job', colour: '#9AA1AC', bar: { fill: '#E6E8ED', text: '#3B4048', border: '1px dashed #9AA1AC' } }

// What the booking form offers, in the order the work goes.
export const BOOKABLE_VISITS = ['Survey', 'Pre-installation site visit', '1st fix', '2nd fix', 'Painting', 'Delivery', 'Handover', 'Fitter visit']

/** jobs: [{number,…}] → Map(number → job), longest numbers first for matching. */
export function jobIndex(jobs) {
  return new Map([...(jobs || [])].filter((j) => j?.number).sort((a, b) => b.number.length - a.number.length).map((j) => [j.number, j]))
}

/**
 * The job a booking is for: the LONGEST job number its title contains, so a
 * remedial's booking (R-J000123-01) is not taken for its project's (J000123).
 */
export function jobForTitle(title, index) {
  const text = String(title || '').toLowerCase()
  if (!text) return null
  for (const [num, job] of index) if (text.includes(num.toLowerCase())) return job
  return null
}

/** The visit type a booking reads as, from its title (and its job's kind). */
export function visitTypeOf(title, job) {
  if (!job) return NOT_LINKED
  const t = String(title || '')
  const hit = VISIT_TYPES.find((v) => v.key !== 'remedial' && v.re.test(t))
  if (job.kind === 'remedial') return VISIT_TYPES.find((v) => v.key === 'remedial')
  return hit || VISIT_TYPES.find((v) => v.key === 'remedial' && v.re.test(t)) || OTHER_JOB_VISIT
}

/** The title a booking made from the hub gets: number first, then the visit. */
export function bookingTitle(job, visit) {
  const v = String(visit || '').trim()
  return job?.number ? (v ? `${job.number} · ${v}` : job.number) : v
}

/**
 * The title a booking gets when it is linked to a job AFTER it was made
 * (Blakes, 12 Dec: "linked to the project, not showing on the calendar").
 * The job number is the link (see the top of this file), so linking writes
 * it: any job number already in the title is taken out, then
 * "number · visit · what the title said". job null unlinks: the number goes,
 * the rest stays. Pure.
 */
export function relinkTitle(title, job, visit, index) {
  let rest = String(title || '')
  for (const num of (index ? index.keys() : [])) {
    rest = rest.replace(new RegExp(num.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), ' ')
  }
  rest = rest.replace(/\s+/g, ' ').replace(/^[\s·\-–—:|]+|[\s·\-–—:|]+$/g, '').trim()
  const v = String(visit || '').trim()
  if (v && rest.toLowerCase().startsWith(v.toLowerCase())) {
    rest = rest.slice(v.length).replace(/^[\s·\-–—:|]+/, '').trim()
  }
  if (!job?.number) return rest || String(title || '')
  return [job.number, v, rest].filter(Boolean).join(' · ')
}
