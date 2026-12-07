// The Audit log tab: only for the people named for it, with filters by
// record type (deal, contact, task, note …), action, person and date, and
// each row in words — who, what, which record, which fields.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  TYPE_OPTIONS, typeOptionsFor, HUBS, plain, KIND_OPTIONS, fromFor, kindOf, actionLabel, changesOf, typeName, words
} from '../auditFormat.js'

const shell = readFileSync(new URL('../../DealHubShell.jsx', import.meta.url), 'utf8')
const tab = readFileSync(new URL('../../tabs/AuditLogTab.jsx', import.meta.url), 'utf8')

test('the tab is shown only with the audit feature, and a remembered visit falls back to Home', () => {
  assert.match(shell, /const auditOn = session\?\.features\?\.audit === true/)
  // In both menus: the Deal hub's and the Operations hub's.
  assert.match(shell, /withAudit\(opsMenu \? OPS_MENU : \(opsOn \? SALES_MENU_WITH_OPS : VISIBLE_TABS\), auditOn\)/)
  // Like Control panel, it keeps the menu it was opened from.
  assert.match(shell, /const SHARED_TABS = \['control', 'audit'(, '[a-z]+')*\]/)
  assert.match(shell, /SHARED_TABS\.includes\(activeTab\) && inOps/)
  assert.match(shell, /\{auditOn && activeTab === 'audit' && \(/)
  assert.match(shell, /if \(session && !auditOn && activeTab === 'audit'\) setActiveTab\('home'\)/)
  // Not in the always-visible list (Alt+number shortcuts index it).
  assert.doesNotMatch(shell.slice(shell.indexOf('const TABS = ['), shell.indexOf('const VISIBLE_TABS')), /'audit'/)
})

test('the type filter lists deals, contacts, tasks, notes and the rest', () => {
  const values = TYPE_OPTIONS.map((t) => t.value)
  for (const v of ['', 'deal', 'contact', 'task', 'note', 'business', 'appointment', 'operations', 'other']) {
    assert.ok(values.includes(v), v)
  }
  // Each hub's log lists its own record types only.
  const deal = typeOptionsFor('deal_hub').map((o) => o.value)
  assert.deepEqual(deal, ['', 'deal', 'contact', 'task', 'note', 'business', 'appointment', 'other'])
  assert.ok(!deal.some((v) => v === 'operations' || v.startsWith('ops:')))
  assert.deepEqual(typeOptionsFor('operations').map((o) => o.value),
    ['', 'ops:project', 'ops:remedial', 'ops:ops_task', 'ops:ops_note', 'ops:order_line', 'ops:time_entry', 'ops:other'])
  assert.deepEqual(Object.keys(HUBS), ['deal_hub', 'operations'])
  assert.deepEqual(KIND_OPTIONS.map((k) => k.value), ['', 'create', 'update', 'delete', 'refused'])
  for (const label of ['"Type"', '"Action"', '"Person"', '"When"', '"Record ID"']) assert.ok(tab.includes(`label=${label}`), label)
})

test('rows read as words', () => {
  assert.equal(kindOf({ action: 'deal.delete', status: 200 }), 'delete')
  assert.equal(kindOf({ action: 'deal.delete', status: 422 }), 'refused')
  assert.equal(kindOf({ action: 'task.create', status: 201 }), 'create')
  assert.equal(kindOf({ action: 'deal.status', status: 200 }), 'update')
  assert.equal(actionLabel({ action: 'deal.delete', status: 200 }), 'Deleted')
  assert.equal(actionLabel({ action: 'deal.status', status: 200 }), 'Status changed')
  assert.equal(actionLabel({ action: 'deal.delete', status: 404 }), 'Delete — refused')
  assert.equal(actionLabel({ action: 'project.stage', status: 200 }), 'Stage moved')
  assert.equal(typeName('ops_task'), 'Ops task')
  assert.equal(words('monetaryValue'), 'Monetary value')
})

test('the fields changed, with user ids shown as names', () => {
  const names = { h07KvFvGuKUVRExims8y: 'James Bond' }
  const userName = (id) => names[id] || null
  const c = changesOf({ action: 'deal.update', body: { assignedTo: 'h07KvFvGuKUVRExims8y', monetaryValue: 1200, name: null } }, userName)
  assert.deepEqual(c, [
    { label: 'Assigned to', value: 'James Bond' },
    { label: 'Monetary value', value: '1200' },
    { label: 'Name', value: '(cleared)' }
  ])
  const ops = changesOf({ action: 'project.stage', body: { sent: { stage: 'Ordering' }, outcome: { from: 'production', to: 'ordering' } } })
  // A stage move is one line, the stored keys read as words.
  assert.deepEqual(ops, [{ label: 'Stage', value: 'Production → Ordering' }])
  // Operations rows: fields inside `props`, option keys and money as words,
  // and only what changed when the server says so.
  assert.deepEqual(changesOf({ hub: 'operations', body: { sent: { props: { reason: 'design_error', cost_borne_by: 'client', additional_payment_amount: { value: 350, currency: 'default' } } } } }), [
    { label: 'Reason', value: 'Design error' },
    { label: 'Cost borne by', value: 'Client' },
    { label: 'Additional payment amount', value: '£350' }
  ])
  assert.deepEqual(changesOf({ hub: 'operations', body: { sent: { props: { remedial_name: 'B' } }, outcome: { number: 'R-1', changed: 'Remedial name: A → B; Amount: (cleared) → Value: 350; Currency: default' } } }),
    [{ label: 'Changed', value: 'Remedial name: A → B; Amount: (cleared) → £350' }])
  assert.deepEqual(changesOf({ hub: 'operations', body: { outcome: { why: 'job moved to fixed_and_closed', stage: 'reported' } } }),
    [{ label: 'Why', value: 'job moved to fixed and closed' }, { label: 'Stage', value: 'Reported' }])
  assert.equal(plain('james@x.co_uk'), 'james@x.co_uk')
  assert.deepEqual(changesOf({ body: null }), [])
  // A switch's before/after reads as words, ids as names.
  assert.deepEqual(changesOf({ body: { to: { enabled: true, userIds: ['h07KvFvGuKUVRExims8y'] } } }, userName),
    [{ label: 'To', value: 'Enabled: yes; People: James Bond' }])
  // Dates read as UK dates.
  assert.deepEqual(changesOf({ body: { dueDate: '2026-12-03T10:00:00Z', closeDate: '2026-07-01' } }), [
    { label: 'Due date', value: '3 Dec 2026, 10:00' },
    { label: 'Close date', value: '1 Jul 2026' }
  ])
})

test('the date window', () => {
  const now = Date.parse('2026-12-02T12:00:00Z')
  assert.equal(fromFor('7', now), '2026-11-25T12:00:00.000Z')
  assert.equal(fromFor('all', now), undefined)
})

test('each hub has its own audit log', () => {
  // The tab asks the server for one hub, and the shell passes the menu it was opened from.
  assert.match(tab, /hub: own,/)
  assert.match(shell, /hub=\{opsMenu \? 'operations' : 'deal_hub'\}/)
  assert.match(shell, /key=\{opsMenu \? 'operations' : 'deal_hub'\}/)
})

test('a reload on a shared page keeps the hub you were in', () => {
  // The saved position carries the hub, and the menu starts from it.
  assert.match(shell, /JSON\.stringify\(\{ \.\.\.here, inOps \}\)/)
  assert.match(shell, /useState\(\(\) => OPS_IDS\.has\(activeTab\) \|\| restored\?\.inOps === true\)/)
})
