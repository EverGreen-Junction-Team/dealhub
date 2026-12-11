/**
 * Where the job is (Blakes, 11 Dec): the site address and postcode, or the
 * client's while the job has none of its own (as the job sheet does). Pure.
 */
export function jobAddress(d, job) {
  const facts = d?.facts || {}
  const client = d?.people?.contacts?.[0]
  const own = Boolean(facts.site_address || facts.postcode)
  const lines = own
    ? [facts.site_address, facts.postcode || job?.postcode]
    : [client?.address, client?.postcode]
  const text = lines.filter(Boolean).join('\n').trim()
  return { text, fromClient: !own && Boolean(text) }
}
