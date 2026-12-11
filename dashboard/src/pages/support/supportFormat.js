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
      side: p.createdBy?.side || null,
      writtenBy: p.writtenBy || null,
      byLine: byLine(p.createdBy, p.writtenBy),
      attachments: Array.isArray(p.attachments) ? p.attachments : [],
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

// ── The design's wording (James's Support Hub mockup) ─────────────────

/**
 * Who did something, as the design writes it: "Evergreen Junction" for
 * anyone on our side, "Michele's Claude" when a client's Claude wrote it,
 * "Michele" when they typed it themselves.
 */
export function byLine(person, writtenBy) {
  if (!person) return 'Support hub'
  if (person.side === 'ej') return EJ_NAME
  const name = person.name || person.email || 'Someone'
  return writtenBy === 'Claude' ? `${name}'s Claude` : name
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

/** "1 open request · 3 people" under a system on the list. */
export function systemMeta(system) {
  const open = system?.activeRequests || 0
  const people = (system?.people || []).length
  return `${open ? plural(open, 'open request', 'open requests') : 'No open requests'} · ${people ? plural(people, 'person', 'people') : 'no people yet'}`
}

/** "SYS3 Weekly marketing dashboard · raised by Michele's Claude · 2 Dec, 14:10" under a request. */
export function requestMeta(request, systems = [], at = shortWhen) {
  const sys = (systems || []).find((s) => s.id === request?.systemId)
  return [
    `${request?.systemId || ''}${sys ? ` ${sys.title}` : ''}`.trim(),
    `raised by ${byLine(request?.createdBy, request?.raisedVia)}`,
    at(request?.createdAt)
  ].filter(Boolean).join(' · ')
}

/** "Blakes' next steps", "Support EGJ's next steps". */
export function possessive(name) {
  const n = String(name || '').trim() || 'The client'
  return /s$/i.test(n) ? `${n}'` : `${n}'s`
}

/** Which systems and requests link a tutorial, in words. */
export function tutorialLinks(tutorialId, systems = [], requests = []) {
  const ids = [
    ...(systems || []).filter((s) => (s.linkedTutorials || []).includes(tutorialId)).map((s) => s.id),
    ...(requests || []).filter((r) => (r.linkedTutorials || []).includes(tutorialId)).map((r) => r.id)
  ]
  return ids.length ? `Linked to ${ids.join(', ')}` : 'Not linked to a system or request'
}

/**
 * A system's change log in the design's words, newest first: "Request
 * raised" for a request's first post, "Post added" for the rest, an
 * Action's own line otherwise; each with the request it belongs to.
 */
export function changeLines(posts = []) {
  const seen = new Set()
  const lines = buildFeed(posts).map((it) => {
    let text = it.text
    if (it.kind === 'post') {
      text = it.requestId && !seen.has(it.requestId) ? 'Request raised' : 'Post added'
      if (it.requestId) seen.add(it.requestId)
    }
    return { id: it.id, main: `${it.requestId ? `${it.requestId} · ` : ''}${text}`, at: it.at, who: it.byLine }
  })
  return lines.reverse()
}

/** "2 Dec, 14:10" in UK time, as the design writes it. */
export function shortWhen(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const day = d.toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' })
  const t = d.toLocaleString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })
  return `${day}, ${t}`
}

// ── Attachments ───────────────────────────────────────────────────────

/** "2.4 MB", as a person reads a file size. */
export function fileSize(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n < 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

/** A post's attachments in the order the page shows them: pictures, videos, then files and links. */
export function sortAttachments(list = []) {
  const rank = (a) => (a.kind === 'file' && a.isImage ? 0 : a.kind === 'file' && a.isVideo ? 1 : a.kind === 'file' ? 2 : 3)
  return [...(list || [])].map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).map((x) => x.a)
}

/**
 * The same limits the server keeps (services/supportFiles.js), checked before
 * sending. They are GHL's: files go to the sub-account's Media Library, which
 * takes a video up to 500 MB and anything else up to 25 MB.
 */
export const ATTACH_LIMITS = { maxBytes: 25 * 1024 * 1024, maxVideoBytes: 500 * 1024 * 1024, maxPerPost: 10 }

/** Why this picked file is too big to send, or null. Browsers leave some .mov files untyped. */
export function attachSizeProblem(file) {
  const video = /^video\//.test(file?.type || '') || /\.(mov|mp4|m4v|webm)$/i.test(file?.name || '')
  if (video) {
    return file.size > ATTACH_LIMITS.maxVideoBytes
      ? `${file.name} is over 500 MB. Trim the recording, or share it as a link instead.`
      : null
  }
  return file?.size > ATTACH_LIMITS.maxBytes
    ? `${file.name} is over 25 MB. Share it as a link instead.`
    : null
}
export const ATTACH_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/heic,.heic,video/mp4,video/quicktime,video/webm,.mov,.m4v,' +
  'application/pdf,text/plain,text/csv,.doc,.docx,.xls,.xlsx,.pptx'

/**
 * The "Mark as complete" button, as the server will decide it
 * (services/supportHub.js completeRefusal): Evergreen Junction always; a
 * client when every open step is their own. Not shown once Completed.
 */
export function completeButton(request, steps = [], me = null) {
  if (!request || request.status === 'Completed') return { show: false, allowed: false, why: null }
  if (me?.side === 'ej') return { show: true, allowed: true, why: null }
  const others = steps.filter((s) => s.status !== 'Done' && (s.side === 'Evergreen Junction' || s.personId !== me?.id))
  if (!others.length) return { show: true, allowed: true, why: null }
  const whose = [...new Set(others.map((s) => (s.side === 'Evergreen Junction' ? 'Evergreen Junction' : s.personName || 'someone else')))]
  return { show: true, allowed: false, why: `Steps are still open for ${whose.join(' and ')}. They set their steps to Done, or Evergreen Junction marks it complete.` }
}

export const COMPLETES_WHEN = 'This request completes when every step is Done, or when someone marks it complete.'
