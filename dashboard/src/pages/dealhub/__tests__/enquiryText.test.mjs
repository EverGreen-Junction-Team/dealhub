// The Initial enquiry box: the customer's own message, not the whole thread.
//
// BGD, Dec 2026 (deal "Jakub Pietruszewski"): the box showed every quoted
// reply ("From: … Sent: … To: … Subject: Re: …") and mailto links, and ran on
// for a page. Shown now: the first message only, with long text collapsed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { firstMessage, isLong, preview, PREVIEW_CHARS } from '../enquiryText.js'

// The shape of the reported enquiry (names changed).
const THREAD = [
  'Hi Matt,',
  '',
  'Please can you get back to us next week on the window survey;',
  'We would like to be able to assess your estimate of timescales and cost please.',
  '',
  'Many thanks',
  'Jo Bloggs',
  '',
  '',
  'From: Jo Bloggs <jo@example.org.uk>',
  'Sent: 01 December 2026 14:08',
  "To: 'Matt' <matt@example.co.uk>",
  'Cc: Tom <tom@example.org.uk>',
  'Subject: Re: Cotton Mill Building - Window inspection report',
  '',
  'Hi Matt,',
  'I hope you\'ve been well.',
  '',
  '________________________________',
  'From: Jo Bloggs <jo@example.org.uk<mailto:jo@example.org.uk>>'
].join('\r\n')

test('stops at the Outlook "From: / Sent:" header of the quoted reply', () => {
  const own = firstMessage(THREAD)
  assert.match(own, /^Hi Matt,/)
  assert.match(own, /Many thanks\nJo Bloggs$/)
  assert.doesNotMatch(own, /Sent:|Subject:|mailto|I hope you've been well/)
})

test('stops at "On … wrote:", a divider line and a forwarded block', () => {
  assert.equal(firstMessage('Can you quote?\n\nOn Mon, 1 Dec 2026, Matt wrote:\n> old'), 'Can you quote?')
  assert.equal(firstMessage('New sash windows please\n________________\nold thread'), 'New sash windows please')
  assert.equal(firstMessage('See below\n---------- Forwarded message ---------\nFrom: x'), 'See below')
  assert.equal(firstMessage('Hi\n-----Original Message-----\nFrom: y'), 'Hi')
})

test('drops the signature after "-- " and any "> quoted" lines', () => {
  assert.equal(firstMessage('Quote for 3 windows\n-- \nJo\n07700 900000'), 'Quote for 3 windows')
  assert.equal(firstMessage('Yes please\n> earlier text\n> more'), 'Yes please')
})

test('a "From:" inside a sentence is not a header', () => {
  const t = 'From: our survey last week, can you send the quote?\nThanks'
  assert.equal(firstMessage(t), t)
})

test('a web-form enquiry (no thread) is left exactly as it is', () => {
  const t = 'Name: Jo\nPostcode: OX1 1AA\nI need 4 steel windows replaced.'
  assert.equal(firstMessage(t), t)
})

test('an enquiry that is only a forwarded thread still shows something', () => {
  const t = 'From: A <a@x.com>\nSent: 1 Dec\nSubject: windows'
  assert.equal(firstMessage(t), t)
})

test('empty stays empty', () => {
  assert.equal(firstMessage(null), '')
  assert.equal(firstMessage(''), '')
})

test('more than a few lines, or a long paragraph, collapses behind Show more', () => {
  assert.equal(isLong('a\nb\nc'), false)
  assert.equal(isLong('1\n2\n3\n4\n5\n6\n7'), true)
  assert.equal(isLong('word '.repeat(100)), true)
  const p = preview('word '.repeat(200))
  assert.ok(p.length <= PREVIEW_CHARS + 1 && p.endsWith('…'))
  assert.equal(preview('short'), 'short')
})

test('the block uses the cleaned text and offers Show more / Show less', () => {
  const src = readFileSync(new URL('../DealSection.jsx', import.meta.url), 'utf8')
  const block = src.slice(src.indexOf('function EnquiryBlock'), src.indexOf('// Every enquiry on this deal'))
  assert.match(block, /const current = firstMessage\(deal\.initialEnquiry\)/)
  assert.match(block, /long && !expanded \? preview\(current\) : current/)
  assert.match(block, /expanded \? 'Show less' : 'Show more'/)
})
