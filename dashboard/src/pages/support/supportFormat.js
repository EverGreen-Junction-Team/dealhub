// supportFormat.js — pure helpers for the Support Hub tab.
//
// The page and its tests share one source. Shapes are what the server sends
// (server/src/services/supportHub.js): systems, requests (with their steps),
// posts (Post or Action), steps and tutorials, each with an id like SYS1,
// REQ4, POST12, STEP3, TUT7.

// The tutorial sections, in the order the page lists them, each with the
// line under its heading. Matches TUTORIAL_SECTIONS on the server.
export const TUTORIAL_SECTIONS = [
  { name: 'Communications', subtitle: 'Gmail and WhatsApp' },
  { name: 'Projects', subtitle: 'Jobs you have won, from start to finish' },
  { name: 'Remedials', subtitle: 'Fixing things after a job is fitted' },
  { name: 'Sales hub', subtitle: 'Leads, deals and quotes' },
  { name: 'MCP connector', subtitle: 'Connecting Claude to your system' },
  { name: 'Claude artifacts', subtitle: 'Dashboards and pages Claude makes for you' }
]

export const SYSTEM_TYPES = ['Dashboard', 'Scheduled task', 'Guide', 'General']
export const SYSTEM_STATUSES = ['Live', 'Working to fix it', 'Not working']
export const REQUEST_TYPES = ['Issue', 'Change']
export const STEP_STATUSES = ['Not started', 'In progress', 'Done']
export const TUTORIAL_SCOPES = ['Shared', 'Personalised']
export const REQUEST_FILTERS = ['Active', 'Completed']

export const EJ_NAME = 'Evergreen Junction'

// The number in an id: 'REQ12' → 12. Unknown → 0, so it sorts first.
export function idNum(id) {
  const m = /(\d+)$/.exec(String(id || ''))
  return m ? Number(m[1]) : 0
}

const time = (iso) => {
  const t = new Date(iso || 0).getTime()
  return Number.isNaN(t) ? 0 : t
}

// ── Tutorials ─────────────────────────────────────────────────────────

/**
 * Tutorials grouped by section, every section listed (an empty one says so
 * on the page), in section order and by number within each. A section the
 * list does not know is added at the end rather than dropped.
 */
export function groupTutorials(tutorials = [], sections = TUTORIAL_SECTIONS) {
  const groups = sections.map((s) => ({ section: s.name, subtitle: s.subtitle, tutorials: [] }))
  const byName = new Map(groups.map((g) => [g.section, g]))
  for (const t of tutorials || []) {
    const name = t?.section || 'Other'
    if (!byName.has(name)) {
      const g = { section: name, subtitle: '', tutorials: [] }
      groups.push(g)
      byName.set(name, g)
    }
    byName.get(name).tutorials.push(t)
  }
  for (const g of groups) g.tutorials.sort((a, b) => idNum(a.id) - idNum(b.id))
  return groups
}

// ── People ────────────────────────────────────────────────────────────

/** A person's name from the people list, or the id when not there. */
export function personName(people, id) {
  if (!id) return null
  const p = (people || []).find((x) => x.id === id)
  return p?.name || p?.email || id
}

/** Is this person on the request: they raised it, or a step is theirs. */
export function requestInvolves(request, personId) {
  if (!personId) return true
  if (request?.createdBy?.id === personId) return true
  return (request?.steps || []).some((s) => s.personId === personId)
}

/** Is this person on the system: named in its People, or they made it. */
export function systemInvolves(system, personId) {
  if (!personId) return true
  if (system?.createdBy?.id === personId) return true
  return (system?.people || []).includes(personId)
}

// ── Lists ─────────────────────────────────────────────────────────────

/** Systems for one person ('' = everyone), newest first. */
export function filterSystems(systems = [], { person = '' } = {}) {
  return (systems || [])
    .filter((s) => systemInvolves(s, person))
    .sort((a, b) => idNum(b.id) - idNum(a.id))
}

/**
 * Requests for one person ('' = everyone) and one status ('Active',
 * 'Completed' or '' for both), newest first.
 */
export function filterRequests(requests = [], { person = '', status = '' } = {}) {
  return (requests || [])
    .filter((r) => requestInvolves(r, person))
    .filter((r) => !status || r.status === status)
    .sort((a, b) => idNum(b.id) - idNum(a.id))
}

/** How many Active and Completed requests a person has. */
export function countRequests(requests = [], { person = '' } = {}) {
  const mine = filterRequests(requests, { person })
  return {
    Active: mine.filter((r) => r.status === 'Active').length,
    Completed: mine.filter((r) => r.status === 'Completed').length,
    all: mine.length
  }
}

// ── The notice board and change log ───────────────────────────────────

/** 'ej' → Evergreen Junction's tag, anything else the client's. */
export function sideTag(side) {
  return side === 'ej' ? 'EJ' : 'Client'
}

/** How a post was written, in words. Actions have none. */
export function viaLabel(writtenBy) {
  if (writtenBy === 'Claude') return 'Claude'
  if (writtenBy === 'By hand') return 'Typed by hand'
  return null
}

/**
 * The request's notice board: posts and Action lines in the order they
 * happened (oldest first, the id breaking ties), each in the words the page
 * shows.
 */
export function buildFeed(posts = []) {
  return [...(posts || [])]
    .sort((a, b) => (time(a.createdAt) - time(b.createdAt)) || (idNum(a.id) - idNum(b.id)))
    .map((p) => ({
      id: p.id,
      kind: p.type === 'Action' ? 'action' : 'post',
      requestId: p.requestId || null,
      title: p.title,
      text: p.description,
      who: p.createdBy?.name || p.createdBy?.email || 'Someone',
      tag: p.createdBy ? sideTag(p.createdBy.side) : null,
      via: p.type === 'Action' ? null : viaLabel(p.writtenBy),
      at: p.createdAt
    }))
}

/** A system's change log: the same items, newest first. */
export function changeLog(posts = []) {
  return buildFeed(posts).reverse()
}

// ── Steps ─────────────────────────────────────────────────────────────

/**
 * A request's steps split the way the page shows them: Evergreen Junction's,
 * then one group per client person, in the order they were first given one.
 */
export function groupSteps(steps = []) {
  const sorted = [...(steps || [])].sort((a, b) => idNum(a.id) - idNum(b.id))
  const ej = sorted.filter((s) => s.side === EJ_NAME)
  const clients = []
  const byPerson = new Map()
  for (const s of sorted) {
    if (s.side === EJ_NAME) continue
    const key = s.personId || '?'
    if (!byPerson.has(key)) {
      const g = { personId: s.personId, personName: s.personName || s.personId || 'Someone', steps: [] }
      byPerson.set(key, g)
      clients.push(g)
    }
    byPerson.get(key).steps.push(s)
  }
  return { ej, clients }
}

// ── Colours ───────────────────────────────────────────────────────────

const TONES = {
  good: { bg: 'var(--tint-pine)', fg: 'var(--status-done-text)' },
  working: { bg: 'var(--tint-gold)', fg: 'var(--status-working-text)' },
  bad: { bg: 'var(--tint-rose)', fg: 'var(--status-stuck-text)' },
  plain: { bg: 'var(--gray-100)', fg: 'var(--text-body)' },
  sky: { bg: 'var(--tint-sky)', fg: '#1d4f91' },
  plum: { bg: 'var(--tint-plum)', fg: '#5b3fa6' }
}

/** Colours for a status pill: system status, request status or step status. */
export function toneFor(status) {
  switch (status) {
    case 'Live': case 'Done': case 'Completed': return TONES.good
    case 'Working to fix it': case 'In progress': case 'Active': return TONES.working
    case 'Not working': return TONES.bad
    case 'Issue': return TONES.bad
    case 'Change': return TONES.sky
    case 'EJ': return TONES.plum
    case 'Client': return TONES.sky
    default: return TONES.plain
  }
}

/** Only http(s) links open; anything else is shown as text. */
export function safeLink(link) {
  return /^https?:\/\//i.test(String(link || '')) ? link : null
}
