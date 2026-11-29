import { parseIdList, opsAllowedFor } from './opsAccess.js'

// The Operations Hub's build-time flags (Vercel env, read when Vite builds —
// change them and redeploy). See ./opsAccess.js for what each one does.
//
// OPS_BUILD is a plain literal on purpose: callers write `OPS_BUILD && …` so
// a build without the feature drops every operations screen from the bundle.
export const OPS_BUILD = import.meta.env.VITE_FEATURE_OPERATIONS === 'true'
export const OPS_FLAGS = {
  build: OPS_BUILD,
  locations: parseIdList(import.meta.env.VITE_OPS_LOCATION_IDS),
  users: parseIdList(import.meta.env.VITE_OPS_USER_IDS)
}

// Is the Operations Hub offered to this signed-in user in this sub-account?
// The per-sub-account switch (Control panel) still has to be on as well.
export const opsVisibleFor = (session) =>
  opsAllowedFor(OPS_FLAGS, { locationId: session?.locationId, userId: session?.user?.id })
