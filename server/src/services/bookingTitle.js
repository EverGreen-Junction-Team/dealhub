// services/bookingTitle.js — the title that links a booking to a job.
//
// The calendar and a job's Schedule tab find a booking's job by the job
// number in its title (dashboard/src/pages/calendar/calendarJobs.js), e.g.
// "J000123 · 1st fix" or "R-J000123-01 · Fitter visit". Linking a booking
// that was made first therefore renames it. The dashboard's links dialog and
// the EGJ MCP both end here or in its twin, relinkTitle in calendarJobs.js:
// keep the two in step.

export const BOOKABLE_VISITS = ['Survey', 'Pre-installation site visit', '1st fix', '2nd fix', 'Painting', 'Delivery', 'Handover', 'Fitter visit'];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const EDGE = /^[\s·\-–—:|]+|[\s·\-–—:|]+$/g;

/** The visit name as offered, whatever its case; null if it is not one. Pure. */
export function visitName(visit) {
  if (!visit) return null;
  return BOOKABLE_VISITS.find((v) => v.toLowerCase() === String(visit).trim().toLowerCase()) || null;
}

/**
 * The booking's new title. Every job number already in it is taken out, then
 * "number · visit · what the title said". jobNumber null unlinks: the number
 * goes, the rest stays. allNumbers: every project and remedial number in the
 * sub-account. Pure.
 */
export function relinkTitle(title, jobNumber, visit, allNumbers = []) {
  let rest = String(title || '');
  const numbers = [...new Set([...(allNumbers || []), ...(jobNumber ? [jobNumber] : [])])].sort((a, b) => b.length - a.length);
  for (const num of numbers) rest = rest.replace(new RegExp(escapeRe(num), 'ig'), ' ');
  rest = rest.replace(/\s+/g, ' ').replace(EDGE, '').trim();
  const v = String(visit || '').trim();
  if (v && rest.toLowerCase().startsWith(v.toLowerCase())) rest = rest.slice(v.length).replace(/^[\s·\-–—:|]+/, '').trim();
  if (!jobNumber) return rest || String(title || '');
  return [jobNumber, v, rest].filter(Boolean).join(' · ');
}
