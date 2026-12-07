// The contact record's Contact type: the sub-account's own field when it has one.
//
// BGD, Dec 2026: the record showed GHL's built-in Lead/Customer, but BGD keeps
// its own Contact Type, `contact.contact_type`, multi-select Builder /
// Homeowner / Architect. Now the record reads and writes that field.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  contactTypeField, isMulti, valueList, optionsFor, wireValue, sameList, withFieldValue
} from '../contactTypeField.js'

const BGD = [
  { name: 'General Info', fields: [{ id: 'f1', key: 'contact.lead_source', type: 'TEXT', value: 'Web' }] },
  { name: 'Contact', fields: [{
    id: 'ct', key: 'contact.contact_type', label: 'Contact Type', type: 'MULTIPLE_OPTIONS',
    options: ['Builder', 'Homeowner', 'Architect'], value: 'Builder,Architect'
  }] }
]

test("finds the sub-account's own Contact Type field by its key", () => {
  assert.equal(contactTypeField(BGD).id, 'ct')
  assert.equal(contactTypeField([{ fields: [{ key: 'Contact.Contact_Type', id: 'x' }] }]).id, 'x')
})

test('a sub-account without one keeps the built-in Lead/Customer', () => {
  assert.equal(contactTypeField([{ fields: [{ key: 'contact.contact_types', id: 'no' }] }]), null)
  assert.equal(contactTypeField([]), null)
  assert.equal(contactTypeField(undefined), null)
})

test('multi-select values read from an array or a comma-joined string', () => {
  assert.equal(isMulti(contactTypeField(BGD)), true)
  assert.deepEqual(valueList('Builder, Architect'), ['Builder', 'Architect'])
  assert.deepEqual(valueList(['Homeowner']), ['Homeowner'])
  assert.deepEqual(valueList(null), [])
  assert.deepEqual(valueList(''), [])
})

test("the choices are the field's options; a stored value outside them is kept", () => {
  const f = contactTypeField(BGD)
  assert.deepEqual(optionsFor(f, ['Builder']).map((o) => o.value), ['Builder', 'Homeowner', 'Architect'])
  assert.deepEqual(optionsFor(f, ['Surveyor']).map((o) => o.value), ['Surveyor', 'Builder', 'Homeowner', 'Architect'])
})

test('saved as the custom fields panel saves it: comma-joined, empty clears', () => {
  assert.equal(wireValue(['Builder', 'Architect']), 'Builder,Architect')
  assert.equal(wireValue([]), '')
})

test('order does not make it a change', () => {
  assert.equal(sameList('Builder,Architect', ['Architect', 'Builder']), true)
  assert.equal(sameList('Builder', ['Builder', 'Homeowner']), false)
})

test('the saved value shows at once, in that field only', () => {
  const next = withFieldValue(BGD, 'ct', 'Homeowner')
  assert.equal(contactTypeField(next).value, 'Homeowner')
  assert.equal(next[0].fields[0].value, 'Web')
})

test('the record sends it as a custom field, saved with the other fields', () => {
  const src = readFileSync(new URL('../ContactDetail.jsx', import.meta.url), 'utf8')
  assert.match(src, /const ownType = contactTypeField\(contact\.customFieldGroups\)/)
  assert.match(src, /patch\.customFields = \[\{ id: ownType\.id, field_value: wireValue\(ownTypeDraft\) \}\]/)
  // with its own field, GHL's built-in type is not also sent
  assert.match(src, /\.\.\.\(ownType \? \[\] : \['contactType'\]\)/)
  assert.match(src, /mode=\{isMulti\(ownType\) \? 'multiple' : undefined\}/)
})
