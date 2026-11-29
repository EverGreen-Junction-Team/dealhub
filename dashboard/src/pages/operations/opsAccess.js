// Who may see the Operations Hub at all — decided by the build (Vercel env),
// before the per-sub-account switch is even asked.
//
//   VITE_FEATURE_OPERATIONS=true           the feature exists in this build
//   VITE_OPS_LOCATION_IDS=id1,id2          only these sub-accounts (GHL location ids)
//   VITE_OPS_USER_IDS=id1,id2              only these users (GHL user ids)
//
// A list left empty does not restrict; set both to limit it to one user in
// one sub-account. Ids are compared exactly (GHL ids are case-sensitive).
//
// Pure, so the tests import it; ./opsFlags.js reads the env.

export function parseIdList(value) {
  return String(value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

export function opsAllowedFor(flags, { locationId, userId } = {}) {
  if (!flags?.build) return false
  const locations = flags.locations || []
  const users = flags.users || []
  if (locations.length && !(locationId && locations.includes(locationId))) return false
  if (users.length && !(userId && users.includes(userId))) return false
  return true
}
