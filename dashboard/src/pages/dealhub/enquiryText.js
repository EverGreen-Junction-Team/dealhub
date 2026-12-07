// enquiryText.js — the customer's own first message, out of a whole email.
//
// The lead source stores the enquiry as it arrived, and an email arrives with
// everything it was a reply to underneath: "From: … Sent: … To: … Subject:
// Re: …", "On … wrote:", "> quoted" lines and "<mailto:…>" links. BGD (Dec
// 2026): the Initial enquiry box showed a whole thread and ran on for a page.
//
// Pure, so the block and its test share it. When nothing is left after
// cleaning (an enquiry that is ONLY a forwarded thread) the original is kept:
// showing something is better than an empty box.

// A line that starts the quoted part of an email. Everything from it down is
// what the customer was replying to, not what they wrote.
const QUOTE_START = [
  /^-{2,}\s*Original Message\s*-{2,}/i,
  /^-{2,}\s*Forwarded message\s*-{2,}/i,
  /^Begin forwarded message:/i,
  /^_{10,}\s*$/, // Outlook's divider line
  /^On .{4,200}wrote:\s*$/i, // Gmail / Apple Mail
  /^-- ?$/ // the standard signature divider
]
// Outlook's header block: "From: …" with "Sent:"/"Date:"/"To:"/"Subject:"
// on the lines that follow. A lone "From:" in a sentence is not one.
const HEADER = /^\*?(From|Sent|Date|To|Cc|Subject)\s*:\*?\s/i

/** The customer's own message: quoted replies, forwards and mailto noise removed. */
export function firstMessage(text) {
  if (!text) return ''
  const original = String(text).replace(/\r\n?/g, '\n')
  const lines = original.split('\n')
  let end = lines.length
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (QUOTE_START.some((re) => re.test(line))) { end = i; break }
    if (/^\*?From\s*:/i.test(line)) {
      const next = lines.slice(i + 1, i + 5).map((l) => l.trim())
      if (next.some((l) => HEADER.test(l))) { end = i; break }
    }
  }
  const own = lines.slice(0, end)
    .filter((l) => !/^\s*>/.test(l)) // "> quoted" lines
    .join('\n')
    .replace(/<mailto:[^>]*>/gi, '') // "name@x.com<mailto:name@x.com>"
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return own || original.trim()
}

// How much shows before "Show more": a few lines, or a short paragraph.
export const PREVIEW_LINES = 6
export const PREVIEW_CHARS = 420

/** Is this long enough to collapse? */
export function isLong(text) {
  const s = String(text || '')
  return s.split('\n').length > PREVIEW_LINES || s.length > PREVIEW_CHARS
}

/** The collapsed preview: the first few lines, cut at a word, with an ellipsis. */
export function preview(text) {
  const s = String(text || '')
  if (!isLong(s)) return s
  let cut = s.split('\n').slice(0, PREVIEW_LINES).join('\n')
  if (cut.length > PREVIEW_CHARS) {
    cut = cut.slice(0, PREVIEW_CHARS)
    const space = cut.lastIndexOf(' ')
    if (space > PREVIEW_CHARS * 0.6) cut = cut.slice(0, space)
  }
  return `${cut.trimEnd()}…`
}
