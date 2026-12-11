// The Support Hub tab: only for the people named for it, with business
// systems, requests and tutorials. These cover the pure helpers the pages
// use — tutorials by section, requests by person and status, the notice
// board's order — and how the tab is wired into the shell.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  TUTORIAL_SECTIONS, idNum, groupTutorials, filterRequests, countRequests, filterSystems,
  requestInvolves, buildFeed, changeLog, groupSteps, sideTag, viaLabel, safeLink, personName,
  byLine, systemMeta, requestMeta, possessive, tutorialLinks, changeLines, shortWhen,
  fileSize, sortAttachments, attachSizeProblem, ATTACH_LIMITS
} from '../supportFormat.js'

const shell = readFileSync(new URL('../../DealHubShell.jsx', import.meta.url), 'utf8')
const api = readFileSync(new URL('../../../api/support.js', import.meta.url), 'utf8')

const ej = { id: 'u-ej', name: 'Ellie EJ', side: 'ej' }
const ann = { id: 'u-ann', name: 'Ann Client', side: 'client' }
const bob = { id: 'u-bob', name: 'Bob Client', side: 'client' }

const step = (id, side, personId, status = 'Not started') => ({
  id, side, personId, personName: personId === ann.id ? ann.name : personId === bob.id ? bob.name : 'Evergreen Junction', status
})

const requests = [
  { id: 'REQ1', status: 'Completed', createdBy: ej, steps: [step('STEP1', 'Evergreen Junction', null, 'Done')] },
  { id: 'REQ2', status: 'Active', createdBy: ann, steps: [step('STEP2', 'Evergreen Junction', null)] },
  { id: 'REQ3', status: 'Active', createdBy: ej, steps: [step('STEP3', 'Client', bob.id)] },
  { id: 'REQ10', status: 'Completed', createdBy: ej, steps: [step('STEP4', 'Client', ann.id, 'Done')] }
]

test('Support hub is a hub of its own, only with the support feature', () => {
  assert.match(shell, /const supportOn = session\?\.features\?\.support === true/)
  // A remembered visit to any Support page falls back to Home when it is off.
  assert.match(shell, /if \(session && !supportOn && SUPPORT_IDS\.has\(activeTab\)\) setActiveTab\('home'\)/)
  assert.match(shell, /const inSupport = supportOn && SUPPORT_IDS\.has\(activeTab\)/)
  assert.match(shell, /\{inSupport && \(\s*<SupportHubTab/)
  // Its three pages, in the design's order, each told to the page as a section.
  assert.match(shell, /id: 'supportSystems',\s+label: 'Business systems'[^}]*section: 'systems'/)
  assert.match(shell, /id: 'supportRequests',\s+label: 'Requests'[^}]*section: 'requests'/)
  assert.match(shell, /id: 'supportTutorials',\s+label: 'Tutorials'[^}]*section: 'tutorials'/)
  // On a Support page the menu is Home · Deal hub · (Operations hub) · Support hub · its pages.
  assert.match(shell, /const supportMenu = \(opsOn\) => \[\s*\.\.\.TABS\.filter\(\(t\) => t\.id === 'home' \|\| t\.id === 'hub'\),\s*\.\.\.\(opsOn \? \[OPS_HUB\] : \[\]\),\s*SUPPORT_HUB,\s*\.\.\.SUPPORT_TABS\s*\]/)
  // Elsewhere, its pill sits with the other hubs, not by Control panel.
  assert.match(shell, /inSupport \? supportMenu\(opsOn\) : withSupportHub\(withAudit\(/)
  assert.doesNotMatch(shell, /\[SUPPORT_TAB, t\]/)
  // Its counts come from the page; clicking its pages again goes back to the list.
  assert.match(shell, /onCounts=\{setSupportCounts\}/)
  assert.match(shell, /if \(SUPPORT_IDS\.has\(t\.id\)\) setSupportReselect/)
  // Not in the always-visible list (Alt+number shortcuts index it).
  assert.doesNotMatch(shell.slice(shell.indexOf('const TABS = ['), shell.indexOf('const VISIBLE_TABS')), /'support/)
})

test('the API client covers every /api/support route', () => {
  for (const path of [
    "'/api/support/state'", "'/api/support/my-steps'", '/api/support/systems/', "'/api/support/systems'",
    '/api/support/requests/', "'/api/support/requests'", '/posts`', '/steps`', '/api/support/steps/',
    "'/api/support/tutorials'", '/api/support/tutorials/'
  ]) assert.ok(api.includes(path), path)
  assert.match(api, /apiClient\.patch\(`\/api\/support\/systems\//)
  assert.match(api, /apiClient\.patch\(`\/api\/support\/requests\//)
  assert.match(api, /apiClient\.patch\(`\/api\/support\/steps\//)
  assert.match(api, /apiClient\.patch\(`\/api\/support\/tutorials\//)
})

test('ids sort by their number, not as text', () => {
  assert.equal(idNum('REQ10'), 10)
  assert.equal(idNum('SYS0'), 0)
  assert.equal(idNum(undefined), 0)
  assert.deepEqual(filterRequests(requests).map((r) => r.id), ['REQ10', 'REQ3', 'REQ2', 'REQ1'])
})

test('tutorials are grouped by section, every section listed, by number within', () => {
  const groups = groupTutorials([
    { id: 'TUT12', section: 'Projects', title: 'b' },
    { id: 'TUT3', section: 'Projects', title: 'a' },
    { id: 'TUT1', section: 'Communications', title: 'Gmail' },
    { id: 'TUT9', section: 'Something new', title: 'x' }
  ])
  assert.deepEqual(groups.slice(0, 6).map((g) => g.section), TUTORIAL_SECTIONS.map((s) => s.name))
  assert.deepEqual(groups.find((g) => g.section === 'Projects').tutorials.map((t) => t.id), ['TUT3', 'TUT12'])
  assert.equal(groups.find((g) => g.section === 'Remedials').tutorials.length, 0)
  assert.equal(groups.find((g) => g.section === 'Communications').subtitle, 'Gmail and WhatsApp')
  // A section the page does not know is kept, at the end.
  assert.equal(groups.at(-1).section, 'Something new')
  assert.equal(groupTutorials([]).length, 6)
})

test('requests filter by person — who raised it, or whose step it is — and by status', () => {
  assert.ok(requestInvolves(requests[1], ann.id))
  assert.ok(!requestInvolves(requests[2], ann.id))
  assert.deepEqual(filterRequests(requests, { person: ann.id }).map((r) => r.id), ['REQ10', 'REQ2'])
  assert.deepEqual(filterRequests(requests, { person: ann.id, status: 'Active' }).map((r) => r.id), ['REQ2'])
  assert.deepEqual(filterRequests(requests, { person: bob.id, status: 'Completed' }).map((r) => r.id), [])
  assert.deepEqual(filterRequests(requests, { status: 'Completed' }).map((r) => r.id), ['REQ10', 'REQ1'])
  assert.deepEqual(countRequests(requests, { person: ej.id }), { Active: 1, Completed: 2, all: 3 })
  assert.deepEqual(countRequests(requests), { Active: 2, Completed: 2, all: 4 })
})

test('systems filter by person: named in People, or they made it', () => {
  const systems = [
    { id: 'SYS0', people: [], createdBy: null },
    { id: 'SYS1', people: [ann.id], createdBy: ej },
    { id: 'SYS2', people: [bob.id], createdBy: ann }
  ]
  assert.deepEqual(filterSystems(systems).map((s) => s.id), ['SYS2', 'SYS1', 'SYS0'])
  assert.deepEqual(filterSystems(systems, { person: ann.id }).map((s) => s.id), ['SYS2', 'SYS1'])
  assert.deepEqual(filterSystems(systems, { person: bob.id }).map((s) => s.id), ['SYS2'])
})

test('the notice board lists posts and actions in the order they happened, in words', () => {
  const posts = [
    { id: 'POST3', type: 'Action', description: 'Ann Client set to Done', createdBy: ann, createdAt: '2026-12-02T10:00:00Z' },
    { id: 'POST1', type: 'Post', writtenBy: 'Claude', title: 'What went wrong', description: 'The board is blank', createdBy: ann, createdAt: '2026-12-01T09:00:00Z' },
    { id: 'POST2', type: 'Post', writtenBy: 'By hand', title: 'Update', description: 'Looking now', createdBy: ej, createdAt: '2026-12-01T09:00:00Z' }
  ]
  const feed = buildFeed(posts)
  assert.deepEqual(feed.map((f) => f.id), ['POST1', 'POST2', 'POST3'])
  assert.deepEqual(feed.map((f) => f.kind), ['post', 'post', 'action'])
  assert.deepEqual(feed.map((f) => f.tag), ['Client', 'EJ', 'Client'])
  assert.deepEqual(feed.map((f) => f.via), ['Claude', 'Typed by hand', null])
  assert.equal(feed[0].who, 'Ann Client')
  assert.equal(feed[2].text, 'Ann Client set to Done')
  // The system's change log is the same, newest first.
  assert.deepEqual(changeLog(posts).map((f) => f.id), ['POST3', 'POST2', 'POST1'])
  assert.deepEqual(buildFeed(undefined), [])
  assert.equal(buildFeed([{ id: 'POST9', type: 'Action', description: 'x' }])[0].who, 'Someone')
})

test('steps split into Evergreen Junction and one group per client person', () => {
  const { ej: mine, clients } = groupSteps([
    step('STEP5', 'Client', bob.id),
    step('STEP2', 'Evergreen Junction', null),
    step('STEP3', 'Client', ann.id),
    step('STEP4', 'Client', bob.id, 'Done')
  ])
  assert.deepEqual(mine.map((s) => s.id), ['STEP2'])
  assert.deepEqual(clients.map((g) => g.personName), ['Ann Client', 'Bob Client'])
  assert.deepEqual(clients[1].steps.map((s) => s.id), ['STEP4', 'STEP5'])
})

test('small words: sides, how a post was written, links and names', () => {
  assert.equal(sideTag('ej'), 'EJ')
  assert.equal(sideTag('client'), 'Client')
  assert.equal(viaLabel('By hand'), 'Typed by hand')
  assert.equal(viaLabel('Claude'), 'Claude')
  assert.equal(viaLabel(null), null)
  assert.equal(safeLink('https://drive.google.com/x'), 'https://drive.google.com/x')
  assert.equal(safeLink('javascript:alert(1)'), null)
  assert.equal(personName([ann], ann.id), 'Ann Client')
  assert.equal(personName([ann], 'u-x'), 'u-x')
})

// apiClient already hands back the response body (client.js: response => response.data).
// Taking `.data` off it again gave undefined, and the tab drew an empty page with no error.
test('support pages use the body apiClient returns, not a .data on it', () => {
  for (const f of ['SupportHubTab.jsx', 'SystemPage.jsx', 'RequestPage.jsx', 'SupportForms.jsx']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    assert.doesNotMatch(src, /\{\s*data(\s*:\s*\w+)?\s*\}\s*=\s*await supportAPI/, f)
    assert.doesNotMatch(src, /\(\{\s*data\s*\}\)\s*=>/, f)
  }
})

test("the design's words: who did it, what a row says, whose next steps", () => {
  assert.equal(byLine({ name: 'Michele', side: 'client' }, 'Claude'), "Michele's Claude")
  assert.equal(byLine({ name: 'Michele', side: 'client' }, 'By hand'), 'Michele')
  assert.equal(byLine({ name: 'James', side: 'ej' }, 'Claude'), 'Evergreen Junction')
  assert.equal(byLine(null), 'Support hub')

  assert.equal(systemMeta({ activeRequests: 1, people: ['a', 'b', 'c'] }), '1 open request · 3 people')
  assert.equal(systemMeta({ activeRequests: 0, people: ['a'] }), 'No open requests · 1 person')
  assert.equal(systemMeta({ activeRequests: 2, people: [] }), '2 open requests · no people yet')

  const req = { systemId: 'SYS3', createdBy: { name: 'Michele', side: 'client' }, raisedVia: 'Claude', createdAt: '2026-12-02T14:10:00Z' }
  assert.equal(requestMeta(req, [{ id: 'SYS3', title: 'Weekly marketing dashboard' }]),
    "SYS3 Weekly marketing dashboard · raised by Michele's Claude · 2 Dec, 14:10")
  assert.equal(shortWhen('2026-07-01T08:05:00Z'), '1 Jul, 09:05') // summer time

  assert.equal(possessive('Blakes'), "Blakes'")
  assert.equal(possessive('Support EGJ'), "Support EGJ's")

  assert.equal(tutorialLinks('TUT1', [{ id: 'SYS2', linkedTutorials: ['TUT1'] }], [{ id: 'REQ1', linkedTutorials: ['TUT1'] }]), 'Linked to SYS2, REQ1')
  assert.equal(tutorialLinks('TUT9', [], []), 'Not linked to a system or request')
})

test("a system's change log: request raised, posts added, actions, newest first", () => {
  const hugh = { name: 'Hugh', side: 'client' }
  const ejP = { name: 'James', side: 'ej' }
  const lines = changeLines([
    { id: 'POST1', type: 'Post', requestId: 'REQ1', createdBy: hugh, writtenBy: 'Claude', description: 'Could not read', createdAt: '2026-12-01T07:42:00Z' },
    { id: 'POST2', type: 'Post', requestId: 'REQ1', createdBy: ejP, writtenBy: 'By hand', description: 'Connect Gmail', createdAt: '2026-12-01T08:20:00Z' },
    { id: 'POST3', type: 'Action', requestId: 'REQ1', createdBy: hugh, writtenBy: 'Claude', description: 'Hugh set to Done', createdAt: '2026-12-01T09:05:00Z' },
    { id: 'POST4', type: 'Action', requestId: null, createdBy: ejP, writtenBy: 'By hand', description: 'Status set to Live', createdAt: '2026-12-01T09:06:00Z' }
  ])
  assert.deepEqual(lines.map((l) => [l.main, l.who]), [
    ['Status set to Live', 'Evergreen Junction'],
    ['REQ1 · Hugh set to Done', "Hugh's Claude"],
    ['REQ1 · Post added', 'Evergreen Junction'],
    ['REQ1 · Request raised', "Hugh's Claude"]
  ])
})

test('attachments: on every feed item, pictures then videos then files then links, sizes in words', () => {
  const posts = [
    { id: 'POST1', type: 'Post', description: 'x', createdAt: '2026-12-01T10:00:00Z', createdBy: ann,
      attachments: [{ id: 'l', kind: 'link' }, { id: 'f', kind: 'file' }, { id: 'v', kind: 'file', isVideo: true }, { id: 'i', kind: 'file', isImage: true }] },
    { id: 'POST2', type: 'Action', description: 'y', createdAt: '2026-12-01T11:00:00Z', createdBy: ej }
  ]
  const feed = buildFeed(posts)
  assert.equal(feed[0].attachments.length, 4)
  assert.deepEqual(feed[1].attachments, [], 'an item without them still has a list')
  assert.deepEqual(sortAttachments(feed[0].attachments).map((a) => a.id), ['i', 'v', 'f', 'l'])
  assert.equal(fileSize(512), '512 B')
  assert.equal(fileSize(2048), '2 KB')
  assert.equal(fileSize(2.45 * 1024 * 1024), '2.5 MB')
  assert.equal(fileSize(42 * 1024 * 1024), '42 MB')
  assert.equal(fileSize(undefined), '')
  assert.equal(ATTACH_LIMITS.maxBytes, 25 * 1024 * 1024, 'the same limit as the server (GHL\'s)')
  assert.equal(ATTACH_LIMITS.maxVideoBytes, 500 * 1024 * 1024)
  const MB = 1024 * 1024
  assert.equal(attachSizeProblem({ name: 'rec.mov', type: '', size: 300 * MB }), null, 'an untyped .mov is a video')
  assert.match(attachSizeProblem({ name: 'rec.mp4', type: 'video/mp4', size: 501 * MB }), /over 500 MB/)
  assert.match(attachSizeProblem({ name: 'deck.pdf', type: 'application/pdf', size: 26 * MB }), /deck.pdf is over 25 MB/)
  assert.equal(attachSizeProblem({ name: 'shot.png', type: 'image/png', size: 2 * MB }), null)
})

test('uploads: multipart with no JSON type and no timeout; posts and new requests send them', () => {
  assert.match(api, /upload: \(files, onProgress\)/)
  assert.match(api, /form\.append\('files', f\)/)
  assert.match(api, /timeout: 0/)
  const page = readFileSync(new URL('../RequestPage.jsx', import.meta.url), 'utf8')
  const forms = readFileSync(new URL('../SupportForms.jsx', import.meta.url), 'utf8')
  assert.match(page, /addPost\(id, \{ description: draft\.trim\(\), attachments: att\.ids, links: att\.links \}\)/)
  assert.match(page, /<AttachmentList attachments=\{it\.attachments\} \/>/)
  assert.match(forms, /attachments: att\.ids, links: att\.links/)
  assert.ok(!/<Field label="Screenshots/.test(forms), 'the attach box is not inside a <label>')
})


// The tab's upload went out as JSON text with no file in it ("No file was
// sent"): apiClient defaults to application/json, and axios 1.x turns a
// FormData sent under that header into a JSON string. Checked with axios
// itself, and in the upload call.
test('uploads go as multipart, not as a JSON string', async () => {
  const { default: axios } = await import('axios')
  const { readFileSync } = await import('node:fs')
  const sent = []
  const client = axios.create({
    headers: { 'Content-Type': 'application/json' },
    adapter: async (config) => { sent.push(config.data); return { data: {}, status: 200, statusText: 'OK', headers: {}, config } }
  })
  const form = () => { const f = new FormData(); f.append('files', new Blob(['x'], { type: 'image/png' }), 'a.png'); return f }
  await client.post('/u', form())
  assert.equal(typeof sent[0], 'string', 'the trap: under the JSON default the file is gone')
  await client.post('/u', form(), { headers: { 'Content-Type': 'multipart/form-data' } })
  assert.ok(sent[1] instanceof FormData, 'naming multipart keeps the form')

  const src = readFileSync(new URL('../../../api/support.js', import.meta.url), 'utf8')
  const call = src.slice(src.indexOf("'/api/support/uploads'"), src.indexOf('})', src.indexOf("'/api/support/uploads'")))
  assert.match(call, /'Content-Type': 'multipart\/form-data'/)
})

// Feedback (10 Dec): raise a request straight from a business system's page,
// with that system already chosen; Cancel goes back to it.
test('a business system page can raise a request for itself', async () => {
  const { readFileSync } = await import('node:fs')
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
  assert.match(read('SystemPage.jsx'), /onNewRequest && <PillButton onClick=\{onNewRequest\}>\+ Create request<\/PillButton>/)
  const tab = read('SupportHubTab.jsx')
  assert.match(tab, /onNewRequest=\{\(\) => setRecord\(\{ type: 'newRequest', systemId: record\.id \}\)\}/)
  assert.match(tab, /onCancel=\{record\.systemId \? \(\) => openSystem\(record\.systemId\)/)
  assert.match(read('SupportForms.jsx'), /systems\.find\(\(s\) => s\.id === from\)\?\.id \|\| systems\.find\(\(s\) => s\.id === 'SYS0'\)/)
})

// Feedback (10 Dec): client users make business systems too, as they could
// through the EGJ connector already. Tutorials stay Evergreen Junction's.
test('every user sees + New system on the Business systems list', async () => {
  const { readFileSync } = await import('node:fs')
  const tab = readFileSync(new URL('../SupportHubTab.jsx', import.meta.url), 'utf8')
  assert.match(tab, /onOpen=\{openSystem\} onNew=\{\(\) => setRecord\(\{ type: 'newSystem' \}\)\}/)
  assert.doesNotMatch(tab, /side === 'ej' \? \(\) => setRecord\(\{ type: 'newSystem' \}\)/)
  const tutorials = readFileSync(new URL('../TutorialsPage.jsx', import.meta.url), 'utf8')
  assert.match(tutorials, /const isEj = me\?\.side === 'ej'/, 'tutorials stay Evergreen Junction only')
})

// Feedback (10 Dec): no clear way to complete a request, and one with no
// steps could never complete.
test('Mark as complete: who sees it, who may press it', async () => {
  const { completeButton, COMPLETES_WHEN } = await import('../supportFormat.js')
  const ej = { side: 'ej', id: 'jamesEJ1' }
  const mich = { side: 'client', id: 'micheleU1' }
  const active = { status: 'Active' }
  assert.deepEqual(completeButton(active, [], mich), { show: true, allowed: true, why: null }, 'no steps: closable')
  assert.equal(completeButton({ status: 'Completed' }, [], ej).show, false, 'hidden once complete')
  assert.equal(completeButton(active, [{ side: 'Evergreen Junction', status: 'Not started' }], ej).allowed, true)
  assert.equal(completeButton(active, [{ side: 'Client', personId: 'micheleU1', personName: 'Michele', status: 'In progress' }], mich).allowed, true)
  const blocked = completeButton(active, [
    { side: 'Evergreen Junction', status: 'Not started' },
    { side: 'Client', personId: 'hughU2', personName: 'Hugh', status: 'Not started' },
    { side: 'Client', personId: 'micheleU1', personName: 'Michele', status: 'Done' }
  ], mich)
  assert.equal(blocked.allowed, false)
  assert.match(blocked.why, /open for Evergreen Junction and Hugh/)
  assert.match(COMPLETES_WHEN, /every step is Done/)
})
