// Operations Hub on GHL custom objects (docs/operations-hub-plan.md §0):
// the wiring that keeps it hidden, the two menus, and the dashboard calling
// only routes the server has.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dueGroup, dueLabel, addDays } from '../opsDue.js'
import { jobIndex, jobForTitle, visitTypeOf, bookingTitle, NOT_LINKED } from '../../calendar/calendarJobs.js'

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

test('two menus, with the Operations hub pill and the install schedule', () => {
  assert.match(shell, /const OPS_HUB = \{ id: 'opsOverview', label: 'Operations hub', icon: 'engineering' \}/)
  assert.match(shell, /\(t\.id === 'hub' \? \[t, OPS_HUB\] : \[t\]\)/)
  assert.match(shell, /const OPS_MENU = \[\s*\.\.\.TABS\.filter\(\(t\) => t\.id === 'home' \|\| t\.id === 'hub'\),\s*OPS_HUB,\s*\.\.\.OPS_TABS/)
  assert.match(shell.match(/const OPS_TABS = \[[\s\S]*?\]/)[0], /\{ id: 'opsSchedule',  label: 'Install schedule'/)
  assert.match(home, /tab: 'opsSchedule', label: 'Install schedule'/)
  assert.match(home, /tab: 'opsOverview', label: 'Operations hub'/)
  assert.match(shell, /onOpenContact=\{openContact\} onOpenDeal=\{openDeal\}/)
})

test('Control panel from the Operations hub: the ops menu stays, and only Appearance shows', () => {
  // Control panel (and the Audit log) keep the menu they were opened from.
  assert.match(shell, /const SHARED_TABS = \['control', 'audit'(, '[a-z]+')*\]/)
  assert.match(shell, /const opsMenu = opsOn && \(OPS_IDS\.has\(activeTab\) \|\| \(SHARED_TABS\.includes\(activeTab\) && inOps\)\)/)
  assert.match(shell, /withAudit\(opsMenu \? OPS_MENU : \(opsOn \? SALES_MENU_WITH_OPS : VISIBLE_TABS\), auditOn\)(, supportOn\)\))?\.map/)
  assert.match(shell, /else if \(!SHARED_TABS\.includes\(activeTab\)\) setInOps\(false\)/)
  assert.match(shell, /<ControlCentreTab appearanceOnly=\{opsMenu\} \/>/)
  assert.match(control, /if \(appearanceOnly\) \{\s*return \(\s*<Shell>\s*<AppearanceSection \/>\s*<\/Shell>/)
  // Nothing of the sales configuration is even fetched there.
  assert.match(control, /if \(appearanceOnly\) return undefined/)
})

test('every view has a screen', () => {
  for (const v of ['opsSetup', 'opsPipeline', 'opsProjects', 'opsRemedials', 'opsTasks', 'opsSchedule']) assert.match(tab, new RegExp(`view === '${v}'`))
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
    const shapes = [pathOnly, pathOnly.replace(':id', ':childId'), pathOnly.replace(':id', ':kind')]
    if (shapes.some((s) => route.includes(`operationsRouter.${method}('${s}'`))) return true
    // Any parameter name after the first (/jobs/:id/contacts/:contactId).
    const esc = pathOnly.split(':id').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const re = new RegExp(`operationsRouter\\.${method}\\('${esc[0]}:id${esc[1] ?? ''}${esc.slice(2).map((x) => `:\\w+${x}`).join('')}'`)
    return re.test(route)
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
  // OPS2_CSS only; the pop-ups' own list (OPS_PORTAL_CSS) is checked below.
  const end = css.indexOf('export const OPS_PORTAL_CSS')
  const body = css.slice(css.indexOf('`') + 1, css.lastIndexOf('`', end)).replace(/@media[^{]*\{/g, '')
  const selectors = [...body.matchAll(/(?:^|\})\s*([^{}]+)\{/g)].flatMap((m) => m[1].split(','))
  assert.ok(selectors.length > 80, String(selectors.length))
  for (const sel of selectors) assert.ok(sel.trim().startsWith('.ops2'), JSON.stringify(sel))
})

test('the pop-up styles touch only the hub\'s own pop-ups', () => {
  const css = read('../opsStyles.js')
  const at = css.indexOf('OPS_PORTAL_CSS')
  const body = css.slice(css.indexOf('`', at) + 1, css.lastIndexOf('`'))
  const selectors = [...body.matchAll(/(?:^|\})\s*([^{}]+)\{/g)].flatMap((m) => m[1].split(','))
  assert.ok(selectors.length > 5)
  for (const sel of selectors) assert.ok(/^\.ops-(confirm|dialog)\b/.test(sel.trim()), JSON.stringify(sel))
})

const calendar = read('../../tabs/CalendarTab.jsx')
const card = read('../../calendar/AppointmentCard.jsx')
const bookForm = read('../../calendar/BookAppointment.jsx')
const schedule = read('../InstallSchedulePage.jsx')

test('the install schedule IS the Deal Hub calendar, mounted with jobs', () => {
  assert.match(schedule, /<CalendarTab\s+stateKey="install"\s+defaultView="people"\s+withJobs\s+install/)
  // Its filters are remembered apart from the Calendar tab's.
  assert.ok(!/useTabState\('calendar'/.test(calendar), 'every remembered filter uses stateKey')
  assert.match(calendar, /<CalendarJobsContext\.Provider value=\{jobsCtx\}>/)
  assert.match(calendar, /if \(install\) index\.override = /)
  assert.match(calendar, /jobs=\{install \? jobs : null\}/)
  // The Deal Hub calendar shows jobs too, where Operations is on.
  assert.match(shell, /withJobs=\{opsOn\}/)
  assert.match(card, /const job = !isBlocked && jobsCtx \? jobsCtx\.jobOf\(whole\) : null/)
  assert.match(bookForm, /setTitle\(bookingTitle\(j, v\)\)/)
})

test('a booking belongs to the job whose number its title carries — the longest', () => {
  const idx = jobIndex([{ id: 'p', kind: 'project', number: 'J000123' }, { id: 'r', kind: 'remedial', number: 'R-J000123-01' }])
  assert.equal(jobForTitle('J000123 · 1st fix', idx).id, 'p')
  assert.equal(jobForTitle('R-J000123-01 · Fitter visit', idx).id, 'r')
  assert.equal(jobForTitle('Dentist', idx), null)
  assert.equal(jobForTitle(null, idx), null)
})

test('visit types colour the install schedule', () => {
  const p = { kind: 'project' }
  assert.equal(visitTypeOf('J000123 · 1st fix', p).label, '1st fix')
  assert.equal(visitTypeOf('J000123 · Second fix', p).label, '2nd fix')
  assert.equal(visitTypeOf('J000123 · Painting · 5 days', p).label, 'Painting')
  assert.equal(visitTypeOf('J000123 · Pre-installation site visit', p).label, 'Survey / site visit')
  assert.equal(visitTypeOf('R-J000123-01 · anything', { kind: 'remedial' }).label, 'Remedial')
  assert.equal(visitTypeOf('Lunch', null), NOT_LINKED)
  assert.equal(bookingTitle({ number: 'J000123' }, '1st fix'), 'J000123 · 1st fix')
  assert.equal(bookingTitle({ number: 'J000123' }, null), 'J000123')
})

test('Book anywhere opens the install schedule\'s form for that job', () => {
  assert.match(tab, /setBookRequest\(\{ jobId: job\.id, visit, contactId: job\.client\?\.id \|\| undefined \}\)/)
  assert.match(tab, /if \(view !== 'opsSchedule'\) onNavigate\?\.\('opsSchedule'\)/)
  // A Deal Hub calendar booking opens its job in the Operations hub.
  assert.match(shell, /setOpsOpenRequest\(\{ id: j\.id, kind: j\.kind \}\)/)
  assert.match(tab, /openJob\(openRequest\)/)
})

test('remedials list: grouped by postcode, status, fitter, reason or not at all', async () => {
  const { groupRemedials, countBy } = await import('../remedialGroups.js')
  const r = (n, pc, stage, fitter, reason, reportedDate = '2026-11-20', workshop) => ({ number: n, postcode: pc, stage: { label: stage }, fitter, reason, reportedDate, workshop })
  const list = [r('R1', 'NW3 6UP', 'Reported', 'Antonio', 'Fitting error', '2026-11-20', 'Workshop 1'), r('R2', 'NW3 1AA', 'Visit booked', null, 'Factory error', '2026-11-25', 'Workshop 2'), r('R3', 'SW3 5RA', 'Reported', 'Antonio', 'Fitting error', '2026-01-01', 'Workshop 1')]
  assert.deepEqual(groupRemedials(list, 'postcode').map(([k, l]) => [k, l.length]), [['NW3', 2], ['SW3', 1]])
  assert.deepEqual(groupRemedials(list, 'status').map(([k, l]) => [k, l.length]), [['Reported', 2], ['Visit booked', 1]])
  assert.deepEqual(groupRemedials(list, 'fitter').map(([k]) => k), ['Antonio', 'No fitter assigned'])
  assert.deepEqual(groupRemedials(list, 'none'), [[null, list]])
  assert.deepEqual(groupRemedials([], 'none'), [])
  // Last 90 days only: R3 (January) is left out of the workshop counts.
  assert.deepEqual(countBy(list, (j) => j.workshop, Date.parse('2026-12-01')), [{ name: 'Workshop 1', n: 1 }, { name: 'Workshop 2', n: 1 }])
})

test('a filter offers everything it could match: CRM options, record values, and the sub-account\'s people', async () => {
  const { filterChoices } = await import('../opsFilters.js')
  const meta = {
    fields: { task: [{ key: 'task_assignee', options: [{ key: 'p', label: 'Placeholder user (replace with sign-in emails)' }, { key: 'k', label: 'Kate' }] }] },
    users: [{ id: 'U1', name: 'J srini' }, { id: 'U2', name: 'kate' }]
  }
  assert.deepEqual(filterChoices({ meta, kind: 'task', field: 'task_assignee', values: ['Antonio', null, ''], people: true }), ['Antonio', 'J srini', 'Kate'])
  // Not a people filter: no users; the placeholder is never offered from the CRM list.
  assert.deepEqual(filterChoices({ meta, kind: 'task', field: 'task_assignee', values: [] }), ['Kate'])
  // A record still set to the placeholder keeps it, through its value.
  assert.deepEqual(filterChoices({ meta, kind: 'task', field: 'task_assignee', values: ['Placeholder user (replace with sign-in emails)'] }), ['Kate', 'Placeholder user (replace with sign-in emails)'])
  assert.deepEqual(filterChoices({ meta: null, kind: 'x', field: 'y', values: ['B', 'a'] }), ['a', 'B'])
})

test('people are offered by sign-in email and shown by name', async () => {
  const { filterChoices, personName } = await import('../opsFilters.js')
  const meta = {
    fields: { project: [{ key: 'project_manager', options: [
      { key: 'p', label: 'Placeholder user (replace with sign-in emails)' },
      { key: 'ann_x_com', label: 'Ann (ann@x.com)', email: 'ann@x.com' },
      { key: 'bo@x.com', label: 'Bo (bo@x.com)', email: 'bo@x.com', isNew: true }
    ] }] },
    users: [{ id: 'U1', name: 'Ann', email: 'ann@x.com' }, { id: 'U2', name: 'Bo', email: 'bo@x.com' }]
  }
  // Records hold the option's label, the email: the filter's values are emails.
  assert.deepEqual(filterChoices({ meta, kind: 'project', field: 'project_manager', values: ['ann@x.com'], people: true }), ['ann@x.com', 'bo@x.com'])
  assert.equal(personName(meta, 'BO@x.com'), 'Bo')
  assert.equal(personName(meta, 'Antonio'), 'Antonio')
})

test('remedial chips on the Pipeline say what to do, in the prototype\'s colours (s4)', async () => {
  const { remedialBoardBadge } = await import('../remedialGroups.js')
  const b = (k, l, d = null) => remedialBoardBadge({ stageKey: k, stageLabel: l, daysOpen: d })
  assert.deepEqual(b('reported', 'Reported', 9), { tone: 'bad', text: 'Logged 9 days' })
  assert.deepEqual(b('reported', 'Reported', 0), { tone: 'gr', text: 'Logged today' })
  assert.deepEqual(b('parts_to_order', 'Parts to order'), { tone: 'wa', text: 'Order today' })
  assert.deepEqual(b('parts_ordered', 'Parts ordered'), { tone: 'ok', text: 'On track' })
  assert.deepEqual(b('ready_to_book', 'Ready to book'), { tone: 'wa', text: 'Book visit' })
  assert.deepEqual(b('visit_booked', 'Visit booked'), { tone: 'ok', text: 'Booked' })
  assert.deepEqual(b('fixed_and_closed', 'Fixed and closed'), { tone: 'ok', text: 'Fixed' })
})

test('import file: CSV read with quotes, semicolons and a BOM; headings guessed; the sample maps itself', async () => {
  const { parseCsv, guessMapping, mapRows, sampleCsv, IMPORT_FIELDS } = await import('../opsImportFile.js')
  const p = parseCsv('﻿PO No.,Description of item,Supplier,"Due",Price\r\nPO-1,"Worktops, oak",Sonas,03/12/2026,"1,250.50"\r\n\r\nPO-2,"Say ""hi""",,,\r\n')
  assert.deepEqual(p.headers, ['PO No.', 'Description of item', 'Supplier', 'Due', 'Price'])
  assert.deepEqual(p.rows, [['PO-1', 'Worktops, oak', 'Sonas', '03/12/2026', '1,250.50'], ['PO-2', 'Say "hi"', '', '', '']])
  assert.deepEqual(parseCsv('Item;Cost\nHinges;12\n').rows, [['Hinges', '12']])
  const m = guessMapping(p.headers)
  assert.deepEqual(m, { 'PO No.': 'po_number', 'Description of item': 'line_description', Supplier: 'supplier', Due: 'needed_by_date', Price: 'cost' })
  // A saved mapping wins over the guess, and a field goes to one column only.
  assert.equal(guessMapping(['Description of item', 'Notes'], { 'Description of item': 'item' })['Description of item'], 'item')
  assert.deepEqual(guessMapping(['Due', 'Due date']), { Due: 'needed_by_date', 'Due date': '' })
  assert.deepEqual(mapRows(p.headers, p.rows, m)[0], { po_number: 'PO-1', line_description: 'Worktops, oak', supplier: 'Sonas', needed_by_date: '03/12/2026', cost: '1,250.50' })
  // The sample file's own headings are matched to every field with no help.
  const sample = parseCsv(sampleCsv({ fields: { order: [{ key: 'order_status', options: [{ label: 'Confirmed' }, { label: 'Ordered, not confirmed' }] }] } }))
  assert.deepEqual(Object.values(guessMapping(sample.headers)), IMPORT_FIELDS.map((f) => f.key))
  assert.equal(sample.rows.length, 2); assert.equal(sample.rows[1][3], 'Ordered, not confirmed')
})

test('import: rows pasted from a spreadsheet (tab-separated) read like a file', async () => {
  const { parseCsv, guessMapping } = await import('../opsImportFile.js')
  const p = parseCsv('Item\tPO number\tStatus\tNeeded by\nAppliances\tPO001402\tConfirmed\t03/12/2026\n')
  assert.deepEqual(p.headers, ['Item', 'PO number', 'Status', 'Needed by'])
  assert.deepEqual(p.rows, [['Appliances', 'PO001402', 'Confirmed', '03/12/2026']])
  assert.deepEqual(Object.values(guessMapping(p.headers)), ['item', 'po_number', 'order_status', 'needed_by_date'])
})

test('the company is added, changed and removed on the job page and in the forms', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
  const tabs = read('JobTabs.jsx')
  const dialogs = read('OpsDialogs.jsx')
  assert.match(tabs, />Add company<\/button>/)
  assert.match(tabs, /opsAPI\.setCompany\(job\.id, null\)/)
  assert.match(tabs, /onClick=\{pickCompany\}>Change<\/button>/)
  // New project, Log remedial and Edit details all carry a company picker.
  assert.equal((dialogs.match(/<CompanyPicker /g) || []).length, 3)
  assert.match(dialogs, /businessId: businessId \|\| undefined/)
  assert.match(read('JobPage.jsx'), /onCompany=\{\(id\) => opsAPI\.setCompany\(job\.id, id\)\}/)
})

test('order lines: one Edit button, the delivery date shown, suppliers listed first', async () => {
  const tabs = readFileSync(new URL('../JobTabs.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(tabs, /'Chase'/)
  assert.match(tabs, /<span>Needed by<\/span><span>Delivery date<\/span>/)
  assert.match(tabs, /o\.facts\.delivery_date \? fmtDM\(o\.facts\.delivery_date\)/)
})

test('a contact can be opened and removed from the job; no Draft client update', () => {
  const tabs = readFileSync(new URL('../JobTabs.jsx', import.meta.url), 'utf8')
  assert.match(tabs, /opsAPI\.unlinkContact\(job\.id, c\.id\)/)
  assert.match(tabs, /onClick=\{\(\) => onOpenContact\(c\.id\)\}/)
  assert.doesNotMatch(tabs, />Draft client update</)
  assert.doesNotMatch(tabs, /contact's own type in Deal Hub/)
})

test('closing a remedial says what is left; both designers are on its edit form', () => {
  const kit = readFileSync(new URL('../opsKit.jsx', import.meta.url), 'utf8')
  const tabs = readFileSync(new URL('../JobTabs.jsx', import.meta.url), 'utf8')
  assert.match(kit, /export function closingCautions\(job, extra = \[\]\) \{\n  if \(job\?\.kind !== 'remedial'\) return \[\]/)
  assert.match(readFileSync(new URL('../JobPage.jsx', import.meta.url), 'utf8'), /'No visit was booked\.'/)
  assert.match(tabs, /strip: \['remedial_name', 'person_in_charge', 'assigned_fitter', 'reason', 'cost_borne_by', 'project_manager', 'lead_designer', 'technical_designer'/)
})

test('nothing in the hub sends, drafts or chases a message (James, 4 Dec)', () => {
  for (const f of readdirSync(new URL('../', import.meta.url)).filter((x) => x.endsWith('.jsx'))) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    for (const bad of [/>Message client</, />Open conversation</, />Draft client update</, />Chase</, /Reply by email/]) {
      assert.doesNotMatch(src, bad, `${f}: ${bad}`)
    }
  }
})

test('Home: +N more opens the other problems; a booked remedial says so', async () => {
  const over = readFileSync(new URL('../OverviewPage.jsx', import.meta.url), 'utf8')
  assert.match(over, /\{openMore\.has\(i\) \? 'Show less' : `\+\$\{a\.more\} more`\}/)
  const { remedialBadge, remedialBoardBadge } = await import('../remedialGroups.js')
  assert.deepEqual(remedialBadge({ stageKey: 'ready_to_book', stageLabel: 'Ready to book', visit: '2026-12-07T13:00:00Z' }), { tone: 'ok', text: 'Visit booked 7 Dec' })
  assert.deepEqual(remedialBoardBadge({ stageKey: 'ready_to_book', stageLabel: 'Ready to book', visit: '2026-12-07T13:00:00Z' }), { tone: 'ok', text: 'Booked 7 Dec' })
  assert.deepEqual(remedialBadge({ stageKey: 'ready_to_book', stageLabel: 'Ready to book' }), { tone: 'wa', text: 'Ready to book' })
})

test('people fields: no placeholder choice, no stale error, no "GHL" (James, 7 Dec)', () => {
  const kit = readFileSync(new URL('../opsKit.jsx', import.meta.url), 'utf8')
  // The placeholder is never offered, and a record still holding it reads empty.
  assert.match(kit, /const shown = opts\.filter\(\(o\) => !isPlaceholder\(o\)\)/)
  assert.match(kit, /value=\{held && isPlaceholder\(held\) \? '' : value\}/)
  assert.match(kit, /if \(o && isPlaceholder\(o\)\) return '–'/)
  const tabs = readFileSync(new URL('../JobTabs.jsx', import.meta.url), 'utf8')
  assert.match(tabs, /personF\.options\.filter\(\(o\) => !isPlaceholder\(o\)\)/)
  // An old refusal is cleared when the dialog opens again.
  assert.match(kit, /useEffect\(\(\) => \{ if \(open\) setError\(null\) \}, \[open\]\)/)
  // White label: no user-facing GHL / HighLevel in the hub's screens or the
  // server's ops messages (comments, log lines and error codes aside).
  const visible = (src) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l) && !/logger\.|GHL_SCOPE_MISSING|'GHL [0-9]/.test(l))
  for (const f of readdirSync(new URL('../', import.meta.url)).filter((x) => x.endsWith('.jsx'))) {
    for (const l of visible(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'))) {
      assert.doesNotMatch(l.replace(/\{\/\*.*?\*\/\}/g, ''), /['"`>][^'"`<]*\b(GHL|HighLevel)\b[^'"`<]*['"`<]/, `${f}: ${l.trim()}`)
    }
  }
  for (const l of visible(route)) {
    if (/OpsError\(|warnings\.push\(|error: '/.test(l)) assert.doesNotMatch(l, /\bGHL\b|HighLevel/, l.trim())
  }
})

test('people fields read as the person\'s name, not their email (Blakes, 7 Dec)', async () => {
  const { personName } = await import('../opsFilters.js')
  const meta = { users: [{ id: 'U1', name: 'James .Co', email: 'james@evergreenjunction.co' }] }
  assert.equal(personName(meta, 'james@evergreenjunction.co'), 'James .Co')
  assert.equal(personName(meta, 'Workshop 1'), 'Workshop 1')
  assert.equal(personName(meta, 'james_evergreenjunction_co'), 'James .Co', 'the CRM key for them')
  assert.equal(personName(meta, 'jamesevergreenjunction.co'), 'James .Co')
  assert.equal(personName(meta, ''), '')
  const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
  // The job strip and the remedial sheet, every field through personName.
  assert.match(src('JobPage.jsx'), /const show = \(k\) => personName\(meta, showValue\(/)
  assert.match(src('JobSheets.jsx'), /const show = \(k\) => personName\(meta, showValue\(/)
  const tabs = src('JobTabs.jsx')
  for (const v of ['s.assignee', 'd.project.installTeam', 't.person', 'n.by']) {
    assert.match(tabs, new RegExp(`${v.replace('.', '\\.')} \\? personName\\(meta, ${v.replace('.', '\\.')}\\)`), v)
  }
  assert.match(src('JobListPage.jsx'), /j\.assignedTo \? personName\(meta, j\.assignedTo\)/)
})

// Ticket, 9 Dec: cancelled bookings (one in the hub, one in Google) stayed
// "Booked" in Milestones.
test('a cancelled booking says Cancelled in Milestones and is not the visit', async () => {
  const { visitRowStatus, liveVisits } = await import('../visitStatus.js')
  const now = Date.parse('2026-12-09T12:00:00Z')
  const at = (d, status) => ({ startsAt: `${d}T09:00:00Z`, status })
  assert.deepEqual(visitRowStatus(at('2026-12-15', 'cancelled'), now), { status: 'Cancelled', tone: 'gr' })
  assert.deepEqual(visitRowStatus(at('2026-12-15', 'confirmed'), now), { status: 'Booked', tone: 'ok' })
  assert.deepEqual(visitRowStatus(at('2026-12-01', 'showed'), now), { status: 'Done', tone: 'ok' })
  assert.deepEqual(visitRowStatus(at('2026-12-01', 'noshow'), now), { status: 'No show', tone: 'bad' })
  assert.equal(visitRowStatus(at('2026-12-15', 'invalid'), now), null)
  assert.equal(liveVisits([at('2026-12-15', 'cancelled'), at('2026-12-16', 'confirmed'), at('2026-12-17', null)]).length, 2)
  const { readFileSync } = await import('node:fs')
  const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
  assert.doesNotMatch(src('JobTabs.jsx'), /'Done' : 'Booked'/)
  assert.match(src('JobPage.jsx'), /liveVisits\(appts\)\.find\(\(x\) => new Date/)
  assert.match(src('JobSheets.jsx'), /liveVisits\(d\.appointments\)\.find/)
})

// Blakes, 9 Dec: Add person had no role choice and Add contact offered only
// Lead / Customer.
test('Add person and Add contact offer the sub-account\'s own Contact Type', async () => {
  const { readFileSync } = await import('node:fs')
  const tabs = readFileSync(new URL('../JobTabs.jsx', import.meta.url), 'utf8')
  assert.match(tabs, /contactsAPI\.typeField\(\)/)
  assert.match(tabs, /customFields: \[\{ id: typeField\.id, field_value: wireValue\(roles\) \}\]/)
  const create = readFileSync(new URL('../../contacts/ContactCreatePanel.jsx', import.meta.url), 'utf8')
  assert.match(create, /ownType && ownTypeValue\.length \? \{ customFields: \[\{ id: ownType\.id, field_value: wireValue\(ownTypeValue\) \}\] \}/)
  assert.match(create, /!ownType && type \? \{ contactType: type \}/)
})

// 10 Dec: Milestones is calendar bookings only — no order lines, no date fields.
test('Milestones lists calendar bookings only', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../JobTabs.jsx', import.meta.url), 'utf8')
  const tab = src.slice(src.indexOf('export function ScheduleTab'), src.indexOf('// ── Money & time'))
  assert.match(tab, /for \(const a of d\.appointments\)/)
  assert.doesNotMatch(tab, /d\.orders/)
  assert.doesNotMatch(tab, /FIELD_SETS\[kind\]\.dates/)
})

test('Milestones rows show when, who, customer email and phone, address and note', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../JobTabs.jsx', import.meta.url), 'utf8')
  const tab = src.slice(src.indexOf('export function ScheduleTab'), src.indexOf('// ── Money & time'))
  assert.match(tab, /<span>When<\/span><span>Who is going<\/span><span>Customer<\/span>/)
  assert.match(tab, /href=\{`mailto:\$\{r\.customer\.email\}`\}/)
  assert.match(tab, /r\.customer\.phone/)
  assert.match(tab, /Note: \{r\.notes\}/)
  assert.match(tab, /· All day/)
})

test('order lines have an Owner picker and an Owner column (bug 1, 10 Dec)', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../JobTabs.jsx', import.meta.url), 'utf8')
  assert.match(src, /<Label text="Owner">/)
  assert.match(src, /ownerOptions\(meta\?\.users, item\)/)
  assert.match(src, /<span>Supplier<\/span><span>Owner<\/span>/)
  assert.match(src, /ownerChanged \? \{ ownerId \} : \{\}/)
})

test('a project and a remedial show the same tab names (call, 10 Dec)', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../JobPage.jsx', import.meta.url), 'utf8')
  const names = (kind) => [...src.match(new RegExp(`  ${kind}: \\[(.*)\\]`))[1].matchAll(/\['\w+', '([^']+)'\]/g)].map((m) => m[1])
  assert.deepEqual(names('project'), ['Overview', 'Tasks', 'Parts & deliveries', 'Schedule', 'Cost & time', 'Files & notes', 'Activity', 'Add time'])
  assert.deepEqual(names('project'), names('remedial'))
})

test('order lines list all three dates the form asks for (call, 10 Dec)', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../JobTabs.jsx', import.meta.url), 'utf8')
  assert.match(src, /<span>Order by<\/span><span>Needed by<\/span><span>Delivery date<\/span>/)
  for (const k of ['order_by_date', 'needed_by_date', 'delivery_date']) assert.match(src, new RegExp(`o\\.facts\\.${k} \\? fmtDM\\(o\\.facts\\.${k}\\)`))
  const cols = src.match(/const COLS_O = '([^']+)'/)[1].split(' ').length
  const heads = src.match(/<div className="row rh" style=\{\{ gridTemplateColumns: COLS_O \}\}>(.*?)<\/div>/)[1].match(/<span/g).length
  assert.equal(cols, heads)
})

// Blakes, 11 Dec: an Address box on the project and remedial overview, by
// the people box, which is now called Contacts.
test('the overview shows the job address, and Contacts', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../JobTabs.jsx', import.meta.url), 'utf8')
  assert.match(src, /<Card title="Address"/)
  assert.match(src, /<Card title="Contacts"/)
  assert.doesNotMatch(src, /<Card title="People"/)
  assert.match(src, /<AddressCard d=\{d\} job=\{job\}[^\n]*\n\n\s*<People /, 'next to the contacts box, for both kinds')
})

test('jobAddress: the site address first, the client\'s while there is none', async () => {
  const { jobAddress } = await import('../addressOf.js')
  assert.deepEqual(jobAddress({ facts: { site_address: '1 High St\nLeeds', postcode: 'LS1 1AA' } }, {}), { text: '1 High St\nLeeds\nLS1 1AA', fromClient: false })
  assert.deepEqual(jobAddress({ facts: {}, people: { contacts: [{ address: '2 Low Rd, York', postcode: 'YO1 2BB' }] } }, {}), { text: '2 Low Rd, York\nYO1 2BB', fromClient: true })
  assert.deepEqual(jobAddress({ facts: {}, people: { contacts: [] } }, {}), { text: '', fromClient: false })
})

// Blakes, 11 Dec: a booking could not be edited from a project's or
// remedial's Schedule. Edit opens the install schedule on its day with the
// booking's own edit form open.
test('Edit on a job\'s Schedule opens the booking\'s edit form', async () => {
  const { readFileSync } = await import('node:fs')
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
  const tabs = read('../JobTabs.jsx')
  assert.match(tabs, /onClick=\{\(\) => onEditBooking\(r\)\}>Edit<\/button>/)
  assert.match(read('../JobPage.jsx'), /onBook, onEditBooking, setTab/)
  const ops = read('../../tabs/OperationsTab.jsx')
  assert.match(ops, /setEditRequest\(\{ id: booking\.id, startsAt: booking\.startsAt \|\| null \}\)/)
  assert.match(ops, /editRequest=\{editRequest\} onEditRequestUsed=\{clearEdit\}/)
  assert.match(read('../InstallSchedulePage.jsx'), /editRequest=\{editRequest\}\n\s*onEditRequestUsed=\{onEditRequestUsed\}/)
  const cal = read('../../tabs/CalendarTab.jsx')
  assert.match(cal, /if \(a\) setRescheduling\(a\)/)
  assert.match(cal, /if \(day && !onScreen\) setFromDay\(day\)/)
  assert.match(cal, /That booking is not on the calendar any more/)
})
