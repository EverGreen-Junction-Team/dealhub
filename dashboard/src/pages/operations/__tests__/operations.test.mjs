// Operations Hub slice 1 (docs/operations-hub-plan.md): the wiring that
// keeps it hidden, switches the menu, and leaves the client's open questions
// to the server.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const shell = read('../../DealHubShell.jsx')
const home = read('../../tabs/HomeTab.jsx')
const tab = read('../../tabs/OperationsTab.jsx')
const views = read('../OpsViews.jsx')
const job = read('../JobPage.jsx')
const api = read('../../../api/operations.js')
const decisions = read('../opsDecisions.js')

const control = read('../../tabs/ControlCentreTab.jsx')
const flags = read('../opsFlags.js')
const { opsAllowedFor, parseIdList } = await import('../opsAccess.js')
const section = read('../../control/OperationsSection.jsx')

test('TWO switches: the build flags AND this sub-account\'s switch', () => {
  assert.match(flags, /export const OPS_BUILD = import\.meta\.env\.VITE_FEATURE_OPERATIONS === 'true'/)
  assert.match(flags, /locations: parseIdList\(import\.meta\.env\.VITE_OPS_LOCATION_IDS\)/)
  assert.match(flags, /users: parseIdList\(import\.meta\.env\.VITE_OPS_USER_IDS\)/)
  assert.match(flags, /locationId: session\?\.locationId, userId: session\?\.user\?\.id/)
  // The literal first, so a build without the feature drops the screens.
  assert.match(shell, /const opsVisible = OPS_BUILD && opsVisibleFor\(session\)/)
  assert.match(shell, /const opsOn = opsVisible && opsEnabled === true/)
  // Not asked at all unless the build flags offer it to this user here, and
  // asked again when GHL switches sub-account in place.
  assert.match(shell, /useState\(opsVisible \? null : false\)/)
  assert.match(shell, /if \(!opsVisible\) \{ setOpsEnabled\(false\); return undefined \}/)
  assert.match(shell, /\}, \[opsVisible, opsLocation\]\)/)
  assert.match(shell, /opsOn && OPS_IDS\.has\(activeTab\) && \(\s*<OperationsTab/)
  assert.match(shell, /operationsOn=\{opsOn\}/)
  assert.match(home, /const groupsFor = \(operationsOn\) => GROUPS\.filter\(\(g\) => !g\.operations \|\| operationsOn\)/)
  // Only opsFlags.js reads the env, so the check cannot drift between screens.
  for (const src of [shell, home, control]) assert.ok(!/import\.meta\.env\.VITE_(FEATURE_OPERATIONS|OPS_)/.test(src))
})

test('the allowlist: build flag first, then location, then user', () => {
  const on = { build: true, locations: [], users: [] }
  const me = { locationId: 'BflM58kgEx0JTTxpU7Tj', userId: 'h07KvFvGuKUVRExims8y' }
  assert.equal(opsAllowedFor({ ...on, build: false }, me), false)
  // Empty lists do not restrict.
  assert.equal(opsAllowedFor(on, me), true)
  const one = { build: true, locations: ['BflM58kgEx0JTTxpU7Tj'], users: ['h07KvFvGuKUVRExims8y'] }
  assert.equal(opsAllowedFor(one, me), true)
  assert.equal(opsAllowedFor(one, { ...me, userId: 'someoneElse' }), false)
  assert.equal(opsAllowedFor(one, { ...me, locationId: 'IFcSg4YvuVlx56msjbdf' }), false)
  assert.equal(opsAllowedFor(one, { locationId: me.locationId }), false, 'no user id is not a match')
  assert.equal(opsAllowedFor(one, {}), false)
  assert.equal(opsAllowedFor(one, { ...me, userId: 'H07KVFVGUKUVREXIMS8Y' }), false, 'ids are exact')
  // Location only: every user in that sub-account.
  assert.equal(opsAllowedFor({ ...one, users: [] }, { ...me, userId: 'someoneElse' }), true)
  assert.equal(opsAllowedFor(null, me), false)
})

test('id lists from Vercel: commas, spaces, blanks', () => {
  assert.deepEqual(parseIdList(' a1 , b2,,c3 '), ['a1', 'b2', 'c3'])
  assert.deepEqual(parseIdList(''), [])
  assert.deepEqual(parseIdList(undefined), [])
})

test('an operations screen in a sub-account without it goes Home, once known', () => {
  assert.match(shell, /if \(opsEnabled === false && OPS_IDS\.has\(activeTab\)\) setActiveTab\('home'\)/)
})

test('the Control panel switch: only in builds with the feature, and the menu follows at once', () => {
  assert.match(control, /const opsVisible = OPS_BUILD && opsVisibleFor\(session\)/)
  assert.match(control, /\{opsVisible && <OperationsSection \/>\}/)
  assert.match(section, /await opsAPI\.setEnabled\(next\)/)
  assert.match(section, /window\.dispatchEvent\(new CustomEvent\(OPS_ENABLED_EVENT, \{ detail: r\.enabled \}\)\)/)
  assert.match(shell, /window\.addEventListener\(OPS_ENABLED_EVENT, onChange\)/)
  // From the API module, not the shell — the shell imports the Control panel.
  assert.ok(!/from '\.\.\/DealHubShell'/.test(section))
})

test('two menus: an Operations hub pill on the sales menu, the ops items on ops screens', () => {
  assert.match(shell, /\(opsOn && OPS_IDS\.has\(activeTab\) \? OPS_MENU : \(opsOn \? SALES_MENU_WITH_OPS : VISIBLE_TABS\)\)\.map/)
  assert.match(shell, /\{ id: 'opsPipeline', label: 'Operations hub', icon: 'engineering' \}/)
  // Deal hub stays on the ops menu, to switch back.
  assert.match(shell, /const OPS_MENU = \[\s*\.\.\.TABS\.filter\(\(t\) => t\.id === 'home' \|\| t\.id === 'hub'\)/)
  // Keyboard shortcuts keep the sales menu they always had.
  assert.match(shell, /const tab = VISIBLE_TABS\[Number\(e\.key\) - 1\]/)
})

test('no "Start project" button while the client has not decided (Q1)', () => {
  for (const src of [tab, views, job]) assert.ok(!/Start project/.test(src))
  assert.ok(!/projects\/start/.test(api), 'the dashboard must not call the pending route')
})

test('the decisions come from the server; the dashboard only words them', () => {
  assert.match(api, /decisions: \(\) => apiClient\.get\('\/api\/ops\/decisions'\)/)
  assert.match(decisions, /export function pendingLines\(decisions\)/)
  for (const q of ['Q1', 'Q2', 'Q4']) assert.match(decisions, new RegExp(`${q}: '`))
  assert.ok(!/START_PROJECT|JOB_NUMBER_SOURCE|TASK_LINK_STORE/.test(tab + views + job))
})

test('job numbers are only typed when the server says they are editable (Q2)', () => {
  assert.match(job, /jobNumberEditable\s*\n?\s*\? <Input value=\{draft\.jobNumber\}/)
  assert.match(job, /if \(kind === 'project' && !jobNumberEditable\) delete patch\.jobNumber/)
})

test('moving a stage asks first, because it changes the CRM', () => {
  assert.match(job, /This changes the stage in your CRM\./)
  assert.match(job, /await opsAPI\.moveStage\(kind, id, pending\.key\)/)
})

test('choosing pipelines says it changes nothing in the CRM', () => {
  assert.match(views, /nothing changes in your CRM/)
  assert.match(views, /Deal Hub never creates one without asking/)
})

test('time defaults to the signed-in person', () => {
  assert.match(job, /useState\(\(\) => blankEntry\(meId\)\)/)
  assert.match(tab, /meId=\{meId\}/)
})
