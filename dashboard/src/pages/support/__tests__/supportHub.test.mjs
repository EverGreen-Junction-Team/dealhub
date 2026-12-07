// The Support Hub tab: only for the people named for it, with business
// systems, requests and tutorials. These cover the pure helpers the pages
// use — tutorials by section, requests by person and status, the notice
// board's order — and how the tab is wired into the shell.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  TUTORIAL_SECTIONS, idNum, groupTutorials, filterRequests, countRequests, filterSystems,
  requestInvolves, buildFeed, changeLog, groupSteps, sideTag, viaLabel, safeLink, personName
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

test('the tab is shown only with the support feature, and a remembered visit falls back to Home', () => {
  assert.match(shell, /const supportOn = session\?\.features\?\.support === true/)
  assert.match(shell, /if \(session && !supportOn && activeTab === 'support'\) setActiveTab\('home'\)/)
  assert.match(shell, /\{supportOn && activeTab === 'support' && <SupportHubTab \/>\}/)
  // Both menus, before Control panel, next to the Audit log.
  assert.match(shell, /withSupport\(withAudit\(opsMenu \? OPS_MENU : \(opsOn \? SALES_MENU_WITH_OPS : VISIBLE_TABS\), auditOn\), supportOn\)/)
  assert.match(shell, /t\.id === 'control' \? \[SUPPORT_TAB, t\]/)
  assert.match(shell, /const SUPPORT_TAB = \{ id: 'support', label: 'Support hub', icon: 'support_agent' \}/)
  // Like Control panel, it keeps the menu it was opened from.
  assert.match(shell, /const SHARED_TABS = \[[^\]]*'support'[^\]]*\]/)
  // Not in the always-visible list (Alt+number shortcuts index it).
  assert.doesNotMatch(shell.slice(shell.indexOf('const TABS = ['), shell.indexOf('const VISIBLE_TABS')), /'support'/)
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
