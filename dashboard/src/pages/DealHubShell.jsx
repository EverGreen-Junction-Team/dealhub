import React, { useState, useEffect, useRef, useCallback } from 'react'
import { useClipTooltips } from '../hooks/useClipTooltips'
import DealHubTab from './tabs/DealHubTab'
import DealsTab from './tabs/DealsTab'
import CopilotTab from './tabs/CopilotTab'
import InsightsTab from './tabs/InsightsTab'
import BusinessesTab from './tabs/BusinessesTab'
import ContactsTab from './tabs/ContactsTab'
import TasksTab from './tabs/TasksTab'
import CalendarTab from './tabs/CalendarTab'
import OperationsTab from './tabs/OperationsTab'
import NotesTab from './tabs/NotesTab'
import ControlCentreTab from './tabs/ControlCentreTab'
import HomeTab from './tabs/HomeTab'
import AuditLogTab from './tabs/AuditLogTab'
import SupportHubTab from './support/SupportHubTab'
import { summaryAPI } from '../api/summary'
import { useAuth } from '../context/AuthContext'

// Top-nav shell for the Deal Hub app.
//
// One state atom drives the whole app:
//   activeTab   — which tab is currently rendered
//   selectedDealId — which deal the DealHub tab is showing (persists across
//                    tab switches, so users can jump to Tasks, come back and
//                    still be on the same deal)
//
// Cross-tab navigation goes through openDeal(id) → the Deals tab calls it
// when a user clicks a deal card, and it flips activeTab to 'hub'
// automatically. That's the "click a deal card → jump into deal hub" flow.

// The app-wide 85% zoom lives in index.css, on BODY — not here.
//
// It was on this element for exactly one commit, which was wrong: this app
// portals its modals, sidebars and popovers to document.body, outside the
// React root, so a zoom here scaled the page and left every dialog at full
// size. body is the only ancestor both share. See the note in index.css.

// The operations calendar's TAB is merged but hidden.
//
// Build with VITE_FEATURE_CALENDAR=true to show it. Anything else — unset,
// 'false', a typo — hides it, which is the right way round for a flag whose
// job is to keep an unverified screen away from reps.
//
// ── THE UI ONLY ──────────────────────────────────────────────────────
//
// Nothing on the server is gated, deliberately. The appointment webhooks,
// the nightly reconcile and /api/appointments all run as normal, so the
// data builds up from the day this merges — which is what you want before
// anyone looks at a calendar. A board switched on over an empty table would
// tell you nothing except that it is empty.
//
// So this flag answers one question: can a rep SEE it yet.
//
// ── BUILD-TIME, NOT RUNTIME ──────────────────────────────────────────
//
// A localStorage or query-string toggle would let one person flip it in
// their own browser. That sounds convenient and is a trap: "it is off for
// me" while every rep still sees it. The only states here are "this build
// has the tab" and "this build does not", which can be reasoned about from
// the outside.
//
// ── TO REMOVE IT ENTIRELY ────────────────────────────────────────────
//
// Revert the merge commit that brought the calendar in. It is merged with
// --no-ff precisely so there is a single commit to revert, rather than four
// to unpick.
const CALENDAR_ENABLED = import.meta.env.VITE_FEATURE_CALENDAR === 'true'

// Order: Deal hub → Businesses → Deals → Contacts → Tasks → Notes → Control.
// Businesses comes second because it's the widest lens: a business rolls up the
// deals, contacts and conversations that every tab after it shows one slice of.
const TABS = [
  // Home leads, per the client's nav. Its page is a placeholder for now —
  // see HomeTab — but the tab is real so position, history and Back all
  // treat it as a place.
  { id: 'home',       label: 'Home',         icon: 'home' },
  { id: 'hub',        label: 'Deal hub',     icon: 'space_dashboard' },
  { id: 'copilot',    label: 'Insights AI',  icon: 'auto_awesome' },
  // Next to Insights AI deliberately: one ANSWERS a question you type, the
  // other shows the 24 questions already answered for this account. Someone
  // looking for "why are we losing deals" could reasonably start at either.
  { id: 'insights',   label: 'Insights',     icon: 'insights' },
  { id: 'businesses', label: 'Businesses',   icon: 'domain' },
  { id: 'deals',      label: 'Deals',        icon: 'sell' },
  { id: 'contacts',   label: 'Contacts',     icon: 'group' },
  { id: 'tasks',      label: 'Tasks',        icon: 'task_alt' },
  // After Tasks, before Notes: the calendar is the other half of
  // "what has to happen" — a task is work with a deadline, an
  // appointment is work with a time and a person already on it.
  //
  // Filtered out below when the flag is off, rather than being absent from
  // this list: the position is part of the design and belongs here next to
  // the reason for it, not in whichever branch of an `if` it ends up in.
  { id: 'calendar',   label: 'Calendar',     icon: 'calendar_month' },
  { id: 'notes',      label: 'Notes',        icon: 'sticky_note_2' },
  { id: 'control',    label: 'Control panel', icon: 'tune' }
]

// What the nav actually offers. TABS above stays whole — labelForPlace reads
// it to name a position in the Back tooltip, and a hidden tab still has a
// name if something navigates there directly.
const VISIBLE_TABS = TABS.filter((t) => t.id !== 'calendar' || CALENDAR_ENABLED)

// ── OPERATIONS HUB (docs/operations-hub-plan.md §0) ──────────────────
//
// ONE SWITCH, on the server: session.features.operations, sent at sign-in
// from location_features — set per sub-account (and optionally per user) by
// us with `npm run ops:enable`. No build flag: nothing to set in Vercel, and
// the server refuses /api/ops for anyone switched off, so hiding the menu is
// not the guard.
//
// TWO MENUS, as the design has it (s1: "Opening any Operations card switches
// the top menu to the Operations items; the Deal hub pill switches back").
// The sales menu gains an "Operations hub" pill; on any operations screen the
// menu becomes Home · Deal hub · Operations hub · Pipeline · Projects ·
// Remedials · Install schedule · Tasks · Control panel.
const OPS_HUB = { id: 'opsOverview', label: 'Operations hub', icon: 'engineering' }
const OPS_TABS = [
  { id: 'opsPipeline',  label: 'Pipeline',  icon: 'view_kanban' },
  { id: 'opsProjects',  label: 'Projects',  icon: 'folder_open' },
  { id: 'opsRemedials', label: 'Remedials', icon: 'build' },
  { id: 'opsSchedule',  label: 'Install schedule', icon: 'calendar_month' },
  { id: 'opsTasks',     label: 'Tasks',     icon: 'checklist' }
]
// Set up is reached from a link on the operations screens, not the menu.
const OPS_IDS = new Set([OPS_HUB.id, ...OPS_TABS.map((t) => t.id), 'opsSetup'])
for (const t of [OPS_HUB, ...OPS_TABS, { id: 'opsSetup', label: 'Operations set up', icon: 'tune' }]) TABS.push(t)
const SALES_MENU_WITH_OPS = VISIBLE_TABS.flatMap((t) => (t.id === 'hub' ? [t, OPS_HUB] : [t]))
// ── AUDIT LOG ────────────────────────────────────────────────────────
//
// For NAMED people only: session.features.audit, from location_features
// (`npm run feature -- <loc> audit --users …`). The server refuses
// /api/audit for anyone else. Sits before Control panel in BOTH menus — the
// Deal hub's and the Operations hub's — and, like Control panel, keeps
// whichever menu you opened it from. Each menu's shows that hub's changes
// only (AuditLogTab's `hub`).
const AUDIT_TAB = { id: 'audit', label: 'Audit log', icon: 'history' }
TABS.push(AUDIT_TAB)
const withAudit = (menu, on) => (on
  ? menu.flatMap((t) => (t.id === 'control' ? [AUDIT_TAB, t] : [t]))
  : menu)
// ── SUPPORT HUB (James's Support Hub design) ─────────────────────────
//
// For the people named on session.features.support
// (`npm run feature -- <loc> support --users …`); the server refuses
// /api/support for anyone else. A third hub beside the Deal hub and the
// Operations hub: its pill sits with theirs, and on any Support page the menu
// becomes Home · Deal hub · Operations hub · Support hub | Business systems ·
// Requests · Tutorials, each with its count — the hub solid, the page you are
// on pale green, as the design has it.
const SUPPORT_HUB = { id: 'support', label: 'Support hub', icon: 'support_agent' }
const SUPPORT_TABS = [
  { id: 'supportSystems',   label: 'Business systems', icon: 'settings_suggest', section: 'systems' },
  { id: 'supportRequests',  label: 'Requests',         icon: 'support',          section: 'requests' },
  { id: 'supportTutorials', label: 'Tutorials',        icon: 'school',           section: 'tutorials' }
]
// 'support' itself (the hub pill, or a position remembered before the pages
// had their own ids) opens Business systems.
const SUPPORT_IDS = new Set([SUPPORT_HUB.id, ...SUPPORT_TABS.map((t) => t.id)])
for (const t of [SUPPORT_HUB, ...SUPPORT_TABS]) TABS.push(t)
const supportSection = (tab) => SUPPORT_TABS.find((t) => t.id === tab)?.section || 'systems'
// The hub pill in the other menus: after the Operations hub, or after the
// Deal hub where there is no Operations hub.
const withSupportHub = (menu, on) => (on
  ? menu.flatMap((t) => (t.id === OPS_HUB.id || (t.id === 'hub' && !menu.some((m) => m.id === OPS_HUB.id)) ? [t, SUPPORT_HUB] : [t]))
  : menu)
const supportMenu = (opsOn) => [
  ...TABS.filter((t) => t.id === 'home' || t.id === 'hub'),
  ...(opsOn ? [OPS_HUB] : []),
  SUPPORT_HUB,
  ...SUPPORT_TABS
]
const OPS_MENU = [
  ...TABS.filter((t) => t.id === 'home' || t.id === 'hub'),
  OPS_HUB,
  ...OPS_TABS,
  ...TABS.filter((t) => t.id === 'control')
]

// One navigation position. Back has to restore ALL of it, not just the tab:
// arriving at a contact record sets both activeTab AND openContactId, so
// rewinding the tab alone would land you on the Contacts LIST rather than the
// deal you actually came from.
// What to call a position in the Back tooltip. "Back" on its own doesn't say
// where, and after two or three jumps that's the thing you actually want to
// know before clicking.
function labelForPlace(p) {
  const tab = TABS.find((t) => t.id === p.tab)
  const name = tab ? tab.label : p.tab
  if (p.contactId) return `${name} — contact record`
  if (p.businessId) return `${name} — business record`
  return name
}

function samePlace(a, b) {
  return a.tab === b.tab
    && a.dealId === b.dealId
    && a.contactId === b.contactId
    && a.businessId === b.businessId
}

// Where the rep was, across a page reload.
//
// The app is a single route inside a GHL iframe — there are no URLs, so a
// reload has nothing to restore from and every position resets to the Deal
// hub. A rep editing a contact who refreshes (or whose iframe reloads on its
// own) lands somewhere else entirely and has to navigate back.
//
// Namespaced by location: the same browser can hold several sub-accounts, and
// restoring one account's contact id into another shows a record that is not
// theirs.
//
// Unlike useTabState — which deliberately does NOT persist, because a filter
// from yesterday reappearing with no explanation is worse than a clean page —
// this is the page you were literally just on. Restoring it is what a browser
// would do if we had URLs.
const POSITION_KEY = (locationId) => `pp.position.${locationId || 'unknown'}`;

function readPosition(locationId) {
  try {
    const raw = localStorage.getItem(POSITION_KEY(locationId))
    if (!raw) return null
    const p = JSON.parse(raw)
    // Validate rather than trust: a stale or hand-edited value must not put
    // the shell into a tab that no longer exists.
    if (!p || typeof p.tab !== 'string') return null
    return p
  } catch {
    // Private browsing, cleared storage, corrupt JSON — a missing position is
    // never worth failing the app for.
    return null
  }
}

export default function DealHubShell() {
  // Tooltips on any line the CSS has clipped — the contact-card fields, email
  // subjects, thread names and attachment filenames all ellipsise through a
  // class rather than an inline style, so Truncate never saw them and they
  // had no tooltip at all. Run once here, for the whole app, rather than
  // converting every call site.
  useClipTooltips()

  const { location, session } = useAuth()
  // Restored once, on the first render, from where we were before a reload.
  // Lazy initialisers so localStorage is read once rather than every render.
  const restored = useRef(readPosition(location?.id)).current
  // HOME when nothing is remembered — a first visit, a new browser, an
  // incognito window. It fell back to the Deal hub, which predates Home and
  // opened a new user on an empty deal picker. A remembered tab still wins,
  // so a refresh returns to where the rep was.
  const [activeTab, setActiveTab] = useState(() => {
    const was = restored?.tab || 'home'
    // A session restored from a build where the Calendar tab WAS enabled
    // would otherwise land on a tab this build neither lists nor renders:
    // an empty page with no nav item highlighted and nothing to click.
    // Falling back to Home is the only state that is obviously fine.
    if (was === 'calendar' && !CALENDAR_ENABLED) return 'home'
    return was
  })
  const [selectedDealId, setSelectedDealId] = useState(() => restored?.dealId || null)

  // The Operations Hub, for this user in this sub-account (the server's switch).
  const opsOn = session?.features?.operations === true
  // Which menu the rep is in. An operations screen puts them in the
  // Operations hub; a sales screen or Home takes them out. Control panel is
  // shared, so it keeps whichever they came from — and from the Operations
  // hub it shows Appearance only.
  // A job to open in the Operations hub, asked for from outside it — a
  // booking on the Deal Hub calendar whose title carries a job number.
  const [opsOpenRequest, setOpsOpenRequest] = useState(null)
  const clearOpsOpenRequest = useCallback(() => setOpsOpenRequest(null), [])
  // Restored too: on a reload the shared pages (Audit log, Control panel)
  // fell back to the Deal Hub menu, as only the page was remembered.
  const [inOps, setInOps] = useState(() => OPS_IDS.has(activeTab) || restored?.inOps === true)
  // Control panel and the Audit log belong to both hubs: they keep the menu
  // they were opened from.
  const SHARED_TABS = ['control', 'audit']
  useEffect(() => {
    if (OPS_IDS.has(activeTab)) setInOps(true)
    else if (!SHARED_TABS.includes(activeTab)) setInOps(false)
  }, [activeTab])
  const opsMenu = opsOn && (OPS_IDS.has(activeTab) || (SHARED_TABS.includes(activeTab) && inOps))
  // Restored onto an operations screen without the feature (switched off
  // since, or another sub-account / user): Home, not a blank page. Only once
  // signed in — before that, features are not known yet.
  useEffect(() => {
    if (session && !opsOn && OPS_IDS.has(activeTab)) setActiveTab('home')
  }, [session, opsOn, activeTab])
  // The audit log, for the people named for it here (the server's switch).
  const auditOn = session?.features?.audit === true
  useEffect(() => {
    if (session && !auditOn && activeTab === 'audit') setActiveTab('home')
  }, [session, auditOn, activeTab])
  // Support Hub, for the people named for it here (the server's switch).
  const supportOn = session?.features?.support === true
  useEffect(() => {
    if (session && !supportOn && SUPPORT_IDS.has(activeTab)) setActiveTab('home')
  }, [session, supportOn, activeTab])
  const inSupport = supportOn && SUPPORT_IDS.has(activeTab)
  // The counts on Business systems · Requests · Tutorials, reported by the
  // Support hub page from what it loaded.
  const [supportCounts, setSupportCounts] = useState(null)
  // A Support page's chip clicked: back from an open system or request to
  // that page's list.
  const [supportReselect, setSupportReselect] = useState(0)
  // Location-wide totals for the top-nav pill counters. One fetch on mount.
  // Matches what each tab actually shows (Deals 343 = every open opp, etc).
  const [counts, setCounts] = useState(null)

  // The nav's live height, published as --pp-nav-h so the Timeline's sticky
  // day headers sit just under it. It wraps to two rows on a narrow frame,
  // so a fixed 60px would tuck the headers behind the second row.
  const headerRef = useRef(null)
  useEffect(() => {
    const el = headerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const publish = () => el.parentElement?.style.setProperty('--pp-nav-h', `${el.offsetHeight}px`)
    publish()
    const ro = new ResizeObserver(publish)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // REFRESH — this page's data again, without the browser's reload.
  //
  // Asked for after a search that showed stale results: reloading the whole
  // browser page inside GHL reloads GHL too, and loses your place. Bumping
  // this key remounts <main> below, so whichever page is open fetches
  // everything afresh, exactly as it does on first load. What you had chosen
  // survives: filters, searches and views are kept per tab (useTabState),
  // the open deal / contact / business is shell state, and the scroll
  // position is remembered per page. The tab counts are fetched again too.
  const [refreshKey, setRefreshKey] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const refreshPage = useCallback(() => {
    setRefreshKey((k) => k + 1)
    // Feedback only — the pages show their own loading states. Long enough
    // to see the icon turn, short enough not to suggest it is waiting.
    setRefreshing(true)
    window.setTimeout(() => setRefreshing(false), 700)
  }, [])

  useEffect(() => {
    let alive = true
    summaryAPI.counts()
      .then((c) => alive && setCounts(c))
      .catch(() => {})
    return () => { alive = false }
  }, [refreshKey])

  const [openBusinessId, setOpenBusinessId] = useState(() => restored?.businessId || null)
  // Which deal the Deals tab should open EXPANDED for editing. Set by the Deal
  // Hub's "Edit full record" action; cleared on the next navigation so
  // returning to the tab later does not silently reopen an editor.
  const [editDealId, setEditDealId] = useState(null)
  const [openContactId, setOpenContactId] = useState(() => restored?.contactId || null)

  // Where we've been. A stack, not the browser's history: the app is one route
  // inside an iframe, so there are no URLs to go back through — every jump
  // between tabs and records is a state change the browser never sees.
  //
  // Holds only PREVIOUS positions; the current one lives in the state above.
  const [history, setHistory] = useState([])
  // The Operations hub's open job: Back closes it before changing tab
  // (opsBackRef, set by OperationsTab), and clicking the tab you are on sends
  // it back to its list (opsReselect). opsJobBack names where Back goes.
  const opsBackRef = useRef(null)
  const [opsReselect, setOpsReselect] = useState(0)
  const [opsJobBack, setOpsJobBack] = useState(null)

  const here = {
    tab: activeTab,
    dealId: selectedDealId,
    contactId: openContactId,
    businessId: openBusinessId
  }

  // Remember where we are, so a reload comes back here.
  //
  // Writes on every move rather than on unload: an iframe can be torn down
  // without firing beforeunload, and this is four short strings — cheap
  // enough that there is no reason to batch it.
  useEffect(() => {
    try {
      // Which hub's menu too, so a reload on a shared page keeps it.
      localStorage.setItem(POSITION_KEY(location?.id), JSON.stringify({ ...here, inOps }))
    } catch {
      // Storage disabled or full. Losing the position is a small cost; an
      // exception here would take the whole shell down.
    }
    // `here` is rebuilt every render, so depend on its fields, not the object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, selectedDealId, openContactId, openBusinessId, inOps, location?.id])

  // The single way to move. Records where we were, then goes.
  const navigate = (next) => {
    const to = { ...here, ...next }
    // Clicking the tab you're already on, or the same record twice, shouldn't
    // push a step you then have to click Back through.
    if (samePlace(here, to)) return
    setHistory((h) => [...h, here])
    setActiveTab(to.tab)
    setSelectedDealId(to.dealId)
    setOpenContactId(to.contactId)
    setOpenBusinessId(to.businessId)
    // One-shot: only the navigation that requested it carries editDealId.
    // Without this, going to Deals for any other reason later would reopen the
    // editor on a deal the rep had finished with.
    if (to.tab !== 'deals') setEditDealId(null)
  }

  // A tab telling us it moved internally (opened or closed a record). The tab
  // has ALREADY changed its own state, so this records the step and syncs the
  // shell's copy of the position — it must not push the tab again, which is
  // why it isn't navigate().
  const noteInternalMove = (next) => {
    const to = { ...here, ...next }
    if (samePlace(here, to)) return
    setHistory((h) => [...h, here])
    setSelectedDealId(to.dealId)
    setOpenContactId(to.contactId)
    setOpenBusinessId(to.businessId)
  }

  const goBack = () => {
    // An Operations hub job open over its list: Back closes it first.
    if (opsBackRef.current?.()) return
    setHistory((h) => {
      if (h.length === 0) return h
      const prev = h[h.length - 1]
      setActiveTab(prev.tab)
      setSelectedDealId(prev.dealId)
      setOpenContactId(prev.contactId)
      setOpenBusinessId(prev.businessId)
      return h.slice(0, -1)
    })
  }

  // Keyboard navigation.
  //
  // The browser's own Back button is useless here: this app runs inside GHL's
  // iframe, so Back navigates the PARENT page and takes the rep out of the
  // app entirely. Our history is internal, so the shortcuts have to be too.
  //
  //   Alt+Left / Backspace   go back one position
  //   Alt+1 .. Alt+7         jump straight to a tab
  //
  // Alt rather than Cmd/Ctrl: the parent GHL app and the browser have already
  // claimed most of those, and a shortcut that fights the host is worse than
  // none. Plain Backspace is included because it is the muscle-memory key for
  // "back", but ONLY outside a text field — see the guard below, without which
  // it would swallow the delete key while a rep is typing.
  React.useEffect(() => {
    const onKey = (e) => {
      // Never hijack a key the user is typing with. contentEditable covers the
      // rich-text editors; the tag names cover inputs, textareas and selects.
      const el = e.target;
      const typing = el && (
        el.isContentEditable ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || '')
      );

      // A modal is open? Leave it alone — Escape belongs to the modal, and a
      // tab switch underneath one would strand it over the wrong page.
      if (document.querySelector('[role="dialog"], .pp-modal')) return;

      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        goBack();
        return;
      }
      if (e.key === 'Backspace' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        goBack();
        return;
      }
      if (e.altKey && /^[1-9]$/.test(e.key)) {
        const tab = VISIBLE_TABS[Number(e.key) - 1];
        if (tab) {
          e.preventDefault();
          navigate({ tab: tab.id });
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });


  // Opening a record CLEARS the other two ids. Otherwise a contact opened
  // after a business would leave the business id set, and Back — which
  // restores the whole position — would reopen a record you'd already left.
  const openDeal = (dealId) =>
    navigate({ tab: 'hub', dealId, contactId: null, businessId: null })

  // Contact chips on tasks/notes open that person's record. The Contacts tab
  // owns the detail view, so we hand it the id and switch to it.
  const openContact = (contactId) =>
    navigate({ tab: 'contacts', contactId, businessId: null })

  // Business links on the Deal card open that business's record. Same pattern
  // as contact chips: hand the id to the tab that owns the detail view and
  // switch to it.
  const openBusiness = (businessId) =>
    navigate({ tab: 'businesses', businessId, contactId: null })

  // Back, as a chip that sits SECOND in the nav — after Home, before the
  // rest — which is the order the client's design draws. It used to lead
  // the row as a control of its own; now Home is the row's first chip and
  // Back follows it, so "start again" and "go back one" sit together.
  // Disabled rather than hidden on the first screen: a control that appears
  // and disappears makes the whole header jump sideways every time you
  // navigate, and the tabs beside it move with it.
  const backButton = (
        <button
          onClick={goBack}
          disabled={history.length === 0 && !opsJobBack}
          title={
            opsJobBack
              ? `Back to ${opsJobBack}  (Alt+\u2190 or Backspace)`
              : history.length === 0
              ? 'Nowhere to go back to yet'
              : `Back to ${labelForPlace(history[history.length - 1])}  (Alt+\u2190 or Backspace)`
          }
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            flex: 'none',
            height: 34, padding: '0 14px 0 11px',
            // DARK when it can act, ghost when it cannot. The design fills
            // Back in gray-800 beside the green active tab — the two
            // "where you are / where you were" controls, both solid, and
            // everything else outlined. A white Back read as one more tab.
            border: history.length === 0 && !opsJobBack
              ? '1px solid var(--border-strong)'
              : '1px solid var(--gray-800)',
            borderRadius: 'var(--radius-pill)',
            background: history.length === 0 && !opsJobBack ? '#fff' : 'var(--gray-800)',
            color: history.length === 0 && !opsJobBack ? 'var(--text-faint)' : '#fff',
            fontFamily: 'var(--font-sans)',
            fontSize: 'var(--text-md)', fontWeight: 600,
            cursor: history.length === 0 && !opsJobBack ? 'default' : 'pointer',
            opacity: history.length === 0 && !opsJobBack ? 0.55 : 1
          }}
        >
          <span className="ms" style={{ fontSize: 18 }}>arrow_back</span>
          Back
        </button>
  )

  return (
    <div
      data-dealhub
      style={{
        // NOT '100vh'.
        //
        // body is zoomed, so viewport units inside it resolve in body's own
        // coordinate space and are then scaled with everything else — a
        // literal 100vh paints at 85% of the screen and leaves a strip of
        // bare page below this background. Dividing by the zoom gives back a
        // box that covers the real viewport once scaled.
        minHeight: 'calc(100vh / var(--app-zoom))',
        background: 'var(--surface-page)'
      }}
    >
      {/* Header bar: brand + tabs + search */}
      {/* Sticky: the section tabs are how you move around the app, so they
          shouldn't scroll away on a long deal. zIndex clears the Timeline's
          sticky day headers, which would otherwise ride over this bar. */}
      <header
        ref={headerRef}
        style={{
          position: 'sticky', top: 0, zIndex: 20,
          // The chips wrap inside their own box and Refresh keeps the first
          // row's right end: with the whole header wrapping, a full Deal Hub
          // menu pushed Refresh onto a row of its own.
          display: 'flex', alignItems: 'flex-start', gap: 6, flexWrap: 'nowrap',
          minHeight: 60, padding: '10px 20px',
          borderBottom: '1px solid var(--border-default)',
          background: '#fff',
          // A shadow only once it's over content, so it reads as a layer
          // rather than a permanent band.
          boxShadow: '0 1px 2px rgba(23, 33, 46, 0.06)'
        }}
      >
        {/* NO SUB-ACCOUNT NAME HERE.
            It sat to the left of Back with a vertical rule after it, and the
            pair was removed deliberately: GHL's own sidebar already names the
            sub-account directly above this header, so the row repeated what
            was on screen an inch away and spent ~290px of a wrapping header
            doing it. The divider went with it — a rule separating a heading
            from a nav has nothing to separate once the heading is gone.
            `location` itself is still used — location.id keys the saved
            position and useTabState's location check — but nothing reads the
            NAME any more, so the binding went with the markup. */}
        {/* Tab chips */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', flex: '1 1 auto', minWidth: 0 }}>
          {(inSupport ? supportMenu(opsOn) : withSupportHub(withAudit(opsMenu ? OPS_MENU : (opsOn ? SALES_MENU_WITH_OPS : VISIBLE_TABS), auditOn), supportOn)).map((t, i, menu) => {
            // On the Support pages the hub is the solid chip and the page you
            // are on the pale one (the Support Hub design); elsewhere the page
            // is solid and its hub pale.
            const supportPage = inSupport && SUPPORT_TABS.some((x) => x.id === t.id)
            const onSupportPage = supportPage && (activeTab === t.id || (activeTab === SUPPORT_HUB.id && t.id === SUPPORT_TABS[0].id))
            const active = inSupport ? t.id === SUPPORT_HUB.id : activeTab === t.id
            // TWO LEVELS. The hub you are in (Operations hub on Projects,
            // Tasks, Control panel opened from it…; Deal hub on Contacts,
            // Deals…) stays marked — a pale green chip — while the page you
            // are on is the solid one. Home belongs to neither.
            const parentHub = activeTab === 'home' || inSupport ? null : (opsMenu ? OPS_HUB.id : (opsOn ? 'hub' : null))
            const inHub = !active && (t.id === parentHub || onSupportPage)
            // The rule after the last hub pill, so places to work read apart
            // from the pages after them.
            const hubIds = ['hub', OPS_HUB.id, SUPPORT_HUB.id]
            const lastHub = hubIds.includes(t.id) && !menu.slice(i + 1).some((m) => hubIds.includes(m.id)) && menu.slice(i + 1).length > 0
            // Location-wide count on each section chip. Deal-hub + Control
            // centre chips don't have a meaningful total, so we skip them.
            const countMap = {
              businesses: counts?.businesses,
              contacts: counts?.contacts,
              deals:    counts?.deals,
              tasks:    counts?.tasks,
              notes:    counts?.notes,
              ...(inSupport ? {
                supportSystems: supportCounts?.systems,
                supportRequests: supportCounts?.requests,
                supportTutorials: supportCounts?.tutorials
              } : {})
            }
            const count = countMap[t.id]
            return (
              <React.Fragment key={t.id}>
              <button
                // The tab you are on, clicked again: an Operations hub item
                // goes back from an open job to its list.
                onClick={() => {
                  if (active && OPS_IDS.has(t.id)) setOpsReselect((n) => n + 1)
                  if (SUPPORT_IDS.has(t.id)) setSupportReselect((n) => n + 1)
                  navigate({ tab: t.id === SUPPORT_HUB.id ? SUPPORT_TABS[0].id : t.id })
                }}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 7,
                  cursor: 'pointer',
                  height: 34, padding: '0 14px',
                  border: active || inHub
                    ? '1px solid var(--brand-primary)'
                    : '1px solid var(--border-strong)',
                  borderRadius: 'var(--radius-pill)',
                  background: active ? 'var(--brand-primary)' : inHub ? '#E2EFE8' : '#fff',
                  color: active ? '#fff' : inHub ? 'var(--brand-primary)' : 'var(--text-body)',
                  fontFamily: 'var(--font-sans)',
                  fontSize: 'var(--text-md)', fontWeight: active || inHub ? 600 : 400,
                  transition: 'all 0.15s ease-out'
                }}
              >
                <span className="ms" style={{ fontSize: 16 }}>{t.icon}</span>
                {t.label}
                {typeof count === 'number' && (
                  <span
                    style={{
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      minWidth: 20, height: 20, padding: '0 6px',
                      borderRadius: 'var(--radius-pill)',
                      // The chip itself is now solid brand when active, so a
                      // brand-filled badge with white text inside it would be
                      // invisible. Invert: white pill, brand digits.
                      background: active ? 'rgba(255,255,255,0.92)' : 'var(--gray-100)',
                      color: active ? 'var(--brand-primary)' : 'var(--text-muted)',
                      fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)', fontWeight: 600,
                      marginLeft: 2
                    }}
                  >
                    {count}
                  </span>
                )}
              </button>
              {t.id === 'home' && backButton}
              {/* A rule after the two hubs (Deal hub, Operations hub), so
                  the places to work read apart from the sections after them. */}
              {lastHub && <span aria-hidden style={{ alignSelf: 'center', width: 1, height: 22, margin: '0 4px', background: 'var(--border-strong)' }} />}
              </React.Fragment>
            )
          })}
        </div>

        {/* Refresh, at the far end of the row: a page-level action, not a
            place to go, so it sits apart from the tab chips. */}
        <button
          onClick={refreshPage}
          title="Refresh this page — fetch everything on it again (your filters stay)"
          aria-label="Refresh this page"
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            flex: 'none', marginLeft: 'auto',
            height: 34, padding: '0 14px 0 11px',
            border: '1px solid var(--border-strong)',
            borderRadius: 'var(--radius-pill)',
            background: '#fff', color: 'var(--text-body)',
            fontFamily: 'var(--font-sans)',
            fontSize: 'var(--text-md)', fontWeight: 600,
            cursor: 'pointer'
          }}
        >
          <span
            className="ms"
            style={{
              fontSize: 18,
              transition: refreshing ? 'transform 700ms ease' : 'none',
              transform: refreshing ? 'rotate(360deg)' : 'none'
            }}
          >
            refresh
          </span>
          Refresh
        </button>

        {/* Global search (⌘K across all tabs) is intentionally deferred
            until each tab's scoped search proves insufficient. Every tab
            already has its own in-page search that fits its content. */}
      </header>

      {/* Tab content. Keyed by refreshKey: Refresh remounts it, so the open
          page loads afresh — see refreshPage. */}
      <main key={refreshKey}>
        {activeTab === 'home' && (
          <HomeTab counts={counts} operationsOn={opsOn} onOpenTab={(tab) => navigate({ tab })} />
        )}
        {activeTab === 'hub' && (
          <DealHubTab
            dealId={selectedDealId}
            onSwitchDeal={(id) => navigate({ tab: 'hub', dealId: id })}
            onAutoSelectDeal={setSelectedDealId}
            onOpenBusiness={openBusiness}
            // Same for the People cards' "View contact", which was disabled
            // with a "coming next" title purely because this was not passed.
            onOpenContact={openContact}
            // Cross-tab jumps from the rails' "All tasks" / "All notes" links.
            // They were hardcoded disabled with a "coming next" title because
            // the rail had no way to reach the shell's navigate() — this is
            // that way. Back still works: navigate() pushes history.
            onOpenTab={(tab) => navigate({ tab })}
            // "Edit full record" on the deal card: open the Deals tab with
            // THIS deal's editor already expanded, rather than making the rep
            // find the row again.
            onEditDealRecord={(id) => { setEditDealId(id); navigate({ tab: 'deals' }) }}
          />
        )}
        {activeTab === 'copilot' && (
          <CopilotTab
            // Clicking a deal chip or citation opens it in the hub, which is
            // where a rep goes to check an answer.
            onOpenDeal={openDeal}
          />
        )}
        {activeTab === 'insights' && <InsightsTab />}
        {activeTab === 'deals' && (
          <DealsTab
            onOpenDeal={openDeal}
            // The table's Contact column opens that person's record, the same
            // way a contact chip does on a task or note.
            onOpenContact={openContact}
            // The grid card's View BUSINESS.
            onOpenBusiness={openBusiness}
            initialEditDealId={editDealId}
            // The List view's "View" on a task or note opens Tasks / Notes.
            onOpenTab={(tab) => navigate({ tab })}
          />
        )}
        {/* Deal links on a contact record jump into the Deal hub. */}
        {/* Deal + contact links on a business roll-up reuse the same
            cross-tab navigation as tasks and notes. */}
        {activeTab === 'businesses' && (
          <BusinessesTab
            onOpenDeal={openDeal}
            onOpenContact={openContact}
            openBusinessId={openBusinessId}
            onBusinessViewed={() => setOpenBusinessId(null)}
            onNavigate={noteInternalMove}
          />
        )}
        {activeTab === 'contacts' && (
          <ContactsTab
            onOpenDeal={openDeal}
            onOpenBusiness={openBusiness}
            openContactId={openContactId}
            onContactViewed={() => setOpenContactId(null)}
            onNavigate={noteInternalMove}
            // The contact record's Tasks / Notes "All →" links.
            onOpenTab={(tab) => navigate({ tab })}
          />
        )}
        {/* Deal chips on tasks + notes jump to that deal in the hub, which
            is the "click a task to see it on the deal hub" flow. */}
        {activeTab === 'tasks' && (
          <TasksTab
            onOpenDeal={openDeal}
            onOpenContact={openContact}
            // The task card names a business now, so it needs the route to
            // one — the same handler the Businesses roll-up already uses.
            onOpenBusiness={openBusiness}
          />
        )}
        {/* The board's cards open the deal they belong to, the same
            cross-tab jump tasks and notes already use. */}
        {CALENDAR_ENABLED && activeTab === 'calendar' && (
          <CalendarTab
            onOpenDeal={openDeal}
            // With the Operations hub on, bookings for a job (its number in
            // the title) say so, and open the job.
            withJobs={opsOn}
            onOpenJob={(j) => { setOpsOpenRequest({ id: j.id, kind: j.kind }); navigate({ tab: j.kind === 'remedial' ? 'opsRemedials' : 'opsProjects' }) }}
          />
        )}
        {opsOn && OPS_IDS.has(activeTab) && (
          <OperationsTab view={activeTab} onNavigate={(tab) => navigate({ tab })} onOpenContact={openContact} onOpenDeal={openDeal}
            openRequest={opsOpenRequest} onOpenRequestUsed={clearOpsOpenRequest}
            reselect={opsReselect} backRef={opsBackRef} onJobOpenChange={setOpsJobBack} />
        )}
        {activeTab === 'notes' && (
          <NotesTab
            onOpenDeal={openDeal}
            onOpenContact={openContact}
            onOpenBusiness={openBusiness}
          />
        )}
        {auditOn && activeTab === 'audit' && (
          <AuditLogTab
            key={opsMenu ? 'operations' : 'deal_hub'}
            hub={opsMenu ? 'operations' : 'deal_hub'}
            onOpenDeal={openDeal}
            onOpenContact={openContact}
            onOpenBusiness={openBusiness}
          />
        )}
        {inSupport && (
          <SupportHubTab
            section={supportSection(activeTab)}
            reselect={supportReselect}
            onSection={(section) => navigate({ tab: SUPPORT_TABS.find((t) => t.section === section)?.id || SUPPORT_TABS[0].id })}
            onCounts={setSupportCounts}
          />
        )}
        {activeTab === 'control' && <ControlCentreTab appearanceOnly={opsMenu} />}
      </main>
    </div>
  )
}
