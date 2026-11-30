// Operations Hub on GHL custom objects (docs/operations-hub-plan.md §0):
// the wiring that keeps it hidden, the two menus, and the dashboard calling
// only routes the server has.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dueGroup, dueLabel, addDays } from '../opsDue.js'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const shell = read('../../DealHubShell.jsx')
const home = read('../../tabs/HomeTab.jsx')
const tab = read('../../tabs/OperationsTab.jsx')
const control = read('../../tabs/ControlCentreTab.jsx')
const auth = read('../../../context/AuthContext.jsx')
const api = read('../../../api/operations.js')
const route = read('../../../../../server/src/routes/operations.js')

test('one switch, on the server: the feature sent at sign-in — no build flag', () => {
  assert.match(shell, /const opsOn = session\?\.features\?\.operations === true/)
  assert.ok(!/VITE_FEATURE_OPERATIONS|OPS_BUILD/.test(shell), 'nothing to set in Vercel')
  assert.match(auth, /features: res\.features \|\| \{\}/)
  assert.match(shell, /opsOn && OPS_IDS\.has\(activeTab\) && \(\s*<OperationsTab/)
  assert.match(shell, /operationsOn=\{opsOn\}/)
  // The old per-sub-account switch and Vercel id lists are gone.
  for (const src of [shell, control, tab]) assert.ok(!/opsVisibleFor|OPS_ENABLED_EVENT|VITE_OPS_|OperationsSection/.test(src))
})

test('an operations screen without the feature goes Home, once signed in', () => {
  assert.match(shell, /if \(session && !opsOn && OPS_IDS\.has\(activeTab\)\) setActiveTab\('home'\)/)
})

test('two menus, with the Operations hub pill, and no install schedule yet', () => {
  assert.match(shell, /const OPS_HUB = \{ id: 'opsOverview', label: 'Operations hub', icon: 'engineering' \}/)
  assert.match(shell, /\(t\.id === 'hub' \? \[t, OPS_HUB\] : \[t\]\)/)
  assert.match(shell, /const OPS_MENU = \[\s*\.\.\.TABS\.filter\(\(t\) => t\.id === 'home' \|\| t\.id === 'hub'\),\s*OPS_HUB,\s*\.\.\.OPS_TABS/)
  assert.ok(!/install schedule'|opsSchedule/i.test(shell.match(/const OPS_TABS = \[[\s\S]*?\]/)[0]))
  assert.match(home, /tab: 'opsOverview', label: 'Operations hub'/)
  assert.match(shell, /onOpenContact=\{openContact\} onOpenDeal=\{openDeal\}/)
})

test('Control panel from the Operations hub: the ops menu stays, and only Appearance shows', () => {
  assert.match(shell, /const opsMenu = opsOn && \(OPS_IDS\.has\(activeTab\) \|\| \(activeTab === 'control' && inOps\)\)/)
  assert.match(shell, /\(opsMenu \? OPS_MENU : \(opsOn \? SALES_MENU_WITH_OPS : VISIBLE_TABS\)\)\.map/)
  assert.match(shell, /else if \(activeTab !== 'control'\) setInOps\(false\)/)
  assert.match(shell, /<ControlCentreTab appearanceOnly=\{opsMenu\} \/>/)
  assert.match(control, /if \(appearanceOnly\) \{\s*return \(\s*<Shell>\s*<AppearanceSection \/>\s*<\/Shell>/)
  // Nothing of the sales configuration is even fetched there.
  assert.match(control, /if \(appearanceOnly\) return undefined/)
})

test('every view has a screen', () => {
  for (const v of ['opsSetup', 'opsPipeline', 'opsProjects', 'opsRemedials', 'opsTasks']) assert.match(tab, new RegExp(`view === '${v}'`))
  assert.match(tab, /<OverviewPage /)
  assert.match(tab, /<JobPage key=\{open\.id\}/)
})

test('the dashboard calls only routes the server has', () => {
  // Template literals and plain strings, each up to its own closing quote.
  const calls = [...api.matchAll(/apiClient\.(get|post|patch|put|delete)\((?:`(\/api\/ops[^`]*)`|'(\/api\/ops[^']*)')/g)]
    .map((m) => [m[1], m[2] || m[3]])
    // Drop query strings, including ones built inline: ${mine ? '?mine=1' : ''}
    .map(([m, p]) => [m, p.replace(/\$\{[^}]*\?[^}]*\}/g, '').split('?')[0]])
  assert.ok(calls.length >= 18, `found ${calls.length}`)
  const has = (method, p) => {
    // /api/ops/jobs/${enc(id)}/activity → /jobs/:id/activity
    const pathOnly = p.replace('/api/ops', '').replace(/\$\{enc\(\w+\)\}/g, ':id').replace(/\$\{kind\}/, ':childPath(tasks|notes|orders|time)')
    const shapes = [pathOnly, pathOnly.replace(':id', ':childId')]
    return shapes.some((s) => route.includes(`operationsRouter.${method}('${s}'`))
  }
  for (const [m, p] of calls) assert.ok(has(m, p), `${m.toUpperCase()} ${p} has no server route`)
})

test('the screens never write to GHL themselves — only through /api/ops', () => {
  const dir = new URL('../', import.meta.url)
  for (const f of readdirSync(dir).filter((x) => /\.(jsx?|mjs)$/.test(x))) {
    const src = readFileSync(new URL(f, dir), 'utf8')
    assert.ok(!/leadconnectorhq|services\.msgsndr|fetch\(/.test(src), f)
  }
})

test('due dates: groups and badges', () => {
  const today = '2026-11-29'
  assert.equal(dueGroup({ due: '2026-11-20' }, today), 'Overdue')
  assert.equal(dueGroup({ due: today }, today), 'Today')
  assert.equal(dueGroup({ due: addDays(today, 3) }, today), 'This week')
  assert.equal(dueGroup({ due: addDays(today, 30) }, today), 'Later')
  assert.equal(dueGroup({ due: null }, today), 'Later')
  assert.equal(dueGroup({ due: '2026-11-20', done: true }, today), 'Done')
  assert.deepEqual(dueLabel({ due: '2026-11-27' }, today), { tone: 'bad', text: '2 days late' })
  assert.deepEqual(dueLabel({ due: today }, today), { tone: 'wa', text: 'Today' })
  assert.equal(dueLabel({ due: '2026-12-04' }, today).text, 'Fri')
  assert.deepEqual(dueLabel({ done: true }, today), { tone: 'ok', text: 'Done' })
})

test('the prototype styles are scoped, so nothing leaks into Deal Hub', () => {
  const css = read('../opsStyles.js')
  // Every selector of every rule, including those inside @media blocks.
  const body = css.slice(css.indexOf('`') + 1, css.lastIndexOf('`')).replace(/@media[^{]*\{/g, '')
  const selectors = [...body.matchAll(/(?:^|\})\s*([^{}]+)\{/g)].flatMap((m) => m[1].split(','))
  assert.ok(selectors.length > 80, String(selectors.length))
  for (const sel of selectors) assert.ok(sel.trim().startsWith('.ops2'), JSON.stringify(sel))
})
