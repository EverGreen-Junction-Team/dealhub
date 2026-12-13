# EverGreen Junction: team guide to Deal Hub, the Operations hub and the Support hub

This guide covers the app and how to use it with Claude through the **EverGreen Junction connector** (the EGJ MCP). It is written for people and for Claude: add this file to a Claude Project, or paste it into a chat, and Claude will know how the app works and how to raise and manage tickets for you.

- Part 1 explains how to connect Claude.
- Part 2 covers raising tickets (Support hub requests).
- Part 3 is a tour of the app.
- Part 4 lists everything Claude can do through the connector.
- Part 5 explains the errors you may see.
- Part 6 holds the instructions for Claude.

---

## Part 1 — Connect Claude to EverGreen Junction

The connector is a remote MCP server:

```
https://mcp.evergreenjunction.com/mcp
```

**In claude.ai or Claude Desktop:**
1. Open Settings → Connectors → **Add custom connector**.
2. Paste the URL above and save.

**In Claude Code:**

```bash
claude mcp add --transport http evergreen https://mcp.evergreenjunction.com/mcp
```

**Signing in** (no API key needed):
1. Enter your **work email**. It must belong to an active user of your EverGreen Junction account.
2. Enter the **6-digit code** that arrives by email. It expires in a few minutes; use **Send a new code** if it does, which works once a minute.
3. **Choose sub-accounts.** Tick the ones Claude may work in, or tick **All sub-accounts, including any added later**. If you only have one sub-account, this page is skipped.

**After you sign in:**
- You stay signed in for months; Claude renews the sign-in by itself.
- Removing the connector in Claude disconnects it straight away.
- Claude can only do what your own EverGreen Junction user is allowed to do. Your permissions are checked on every call.
- If your user is removed or loses a permission, Claude loses it too within a minute.
- Every action Claude takes through the connector is logged.

**Which sub-account Claude works in:**
- The first sub-account you picked at sign-in is the default.
- If you connected several, Claude must name the sub-account for anything that **changes** data. It should ask you, never guess, because the same names exist in several sub-accounts.
- To check, ask Claude: *"Which sub-accounts am I connected to?"* (`list_locations`) or *"Who am I signed in as?"* (`whoami`).

---

## Part 2 — Raise and manage tickets (Support hub requests)

A ticket is called a **request** in the Support hub. Each request belongs to a **business system**, the thing it is about. If it isn't about any particular system, it goes under **General**.

### What a request is

| Field | Values |
|---|---|
| ID | `REQ1`, `REQ2`, … Case doesn't matter: `req7` works. |
| Type | **Issue**: something is broken or wrong. **Change**: something should work differently, or something new is needed. |
| Business system | One of the account's systems (`SYS1`, `SYS2`, …), or **General** (`SYS0`). |
| Title | Up to 200 characters. |
| Description | Becomes the first post. Its heading is "What went wrong" for an Issue and "What needs changing" for a Change. |
| Attachments | Screenshots, recordings, files or links. |
| Steps | Who needs to do what. Each step is on the **Evergreen Junction** side or the **Client** side (a named person), with the status **Not started**, **In progress** or **Done**. |
| Status | **Active** or **Completed**. Nobody sets this directly. |

**Things that work differently from other ticket systems:**
- **There is no priority field.** Say in the title or description how urgent it is.
- **Status follows the steps.**
  - A request is Active while any step is not Done.
  - It becomes Completed when every step is Done, or when someone uses **Mark as complete**.
  - Adding a step, or setting one back, reopens it.
- **Posts can never be edited or deleted.** To correct something, add another post.
  - Posts written through Claude show **Written by Claude**.
  - Posts written in the app show **Typed by hand**.

### Who can do what

Agency users count as **Evergreen Junction** (EGJ); everyone else counts as the **client**.

| Action | Client user | EGJ |
|---|---|---|
| Raise a request, post on it, create a business system, change a system's status | Yes | Yes |
| Change a step | Only their own steps | Any step |
| Mark a request complete | Only when every open step is theirs | Always |
| Create or edit tutorials | No | Yes |

### Raise a ticket in the app

1. Open **Support hub** → **Requests** → **+ New request**. Or open a business system and click **+ Create request**.
2. Choose the **Business system** (General is the default).
3. Choose the **Type**: Issue or Change.
4. Write the **Title** and the description.
5. Optionally, add screenshots, recordings or links, and **Evergreen Junction's next step**.
6. Click **Create request**. The request page opens.

**Upload limits in the app:**
- Up to 10 files per post.
- 25 MB per file, or 500 MB for a video.
- Accepted: images, video, PDF, text, CSV and Office files.

### Raise a ticket with Claude

Just describe the problem. For example:

> *"Raise an Issue on the Install schedule system: bookings made first and then linked to a project don't show the job. It happened on John Major's booking, Tue 15 Dec. Here's a Loom: https://loom.com/…  EGJ needs to look at it."*

Claude will:
1. Check which systems exist (`support_overview`) and pick the right one. If it's unclear, Claude asks.
2. Raise the request (`support_report`) with the type, title and description. It adds one step for each person who needs to act, plus one for Evergreen Junction if EGJ needs to act.
3. Reply with the new request's ID (for example `REQ12`).

**Through Claude, attachments can only be links** (Loom, YouTube, Google Drive and so on). To attach a file itself, open the request in the **Support hub** tab of the app and add it to a post.

### Everyday things to ask Claude

| You say | Claude uses |
|---|---|
| "What's waiting on me?" | `support_my_steps` |
| "Show me all open requests" / "What systems do we have?" | `support_overview` |
| "Show REQ7" | `support_get_request`: the notice board, steps, system, tutorials and files |
| "Reply on REQ7: it's fixed, tested on Tuesday's bookings" | `support_add_post` |
| "Add a step on REQ7 for Hugh to check the invoices" | `support_add_step` |
| "Set my step on REQ7 to Done" | `support_set_step` |
| "Mark REQ7 complete" | `support_complete_request`. This sets every open step to Done. |
| "Rename REQ7" / "Link the Projects tutorial to REQ7" | `support_update_request` |
| "The overnight sync is broken, set it to Not working" | `support_update_system`. Statuses: **Live**, **Working to fix it**, **Not working**. |
| "Is there a tutorial on remedials?" | `support_find_tutorial` |

### Business systems and tutorials

- **A business system** is something running for the account in Claude, of type **Dashboard**, **Scheduled task** or **Guide**. General is its own type.
  - Each system has: What it does, Goal, People, an instructions link, its requests, a change log and linked tutorials.
  - Set its status as things change: **Not working** when it fails, **Working to fix it** while it's being fixed, and **Live** when it works again.
- **Tutorials** are how-to links, grouped by topic: Communications, Projects, Remedials, Sales hub, MCP connector, Claude artifacts.
  - **Shared** tutorials are for every client; **Personalised** ones are for this account only.
  - Only EGJ creates or edits them.
- When someone needs help, look for a tutorial first.

---

## Part 3 — A tour of the app

The app opens as **Deal Hub** inside the EverGreen Junction CRM.

**The header, on every screen:**
- **Home**, then **Back** (or press **Alt+←** or **Backspace**), then the menu pills, then **Refresh**.
- **Refresh** reloads the data and keeps your filters.
- The browser's own Back button leaves the app, so use the app's **Back**.
- The hub you're in shows as a pale green pill; the page you're on shows as a solid one.

Some pills only appear when switched on for your sub-account (see "Who sees what" below).

### Deal Hub (sales)

Menu: Home · Deal hub · Operations hub · Support hub · Insights AI · Insights · Businesses · Deals · Contacts · Tasks · Calendar · Notes · Audit log · Control panel

- **Home:** cards that open each section, grouped as Records, Work, Operations, Insights and Settings.
- **Deal hub:** one deal at a time. It shows the stage, people, tasks, notes and a message timeline you can filter by person or channel.
  - **Co-Pilot** answers questions about the deal ("Ask about this deal").
  - **Edit full record** opens the deal's editor.
- **Insights AI:** ask plain-English questions across every deal, such as "which deals are stalling?". Answers quote people's exact words.
- **Insights:** saved insight cards and pipeline trend charts.
- **Businesses:** companies and households, with their contacts, deals and tasks.
- **Deals:** the pipeline as **Board**, **Grid** or **List**, with filters and bulk actions.
- **Contacts:** people, their details and every deal they're on.
- **Tasks:** open, overdue and completed tasks across deals.
- **Calendar:** who is booked when, in Day, Week, Month or People view.
- **Notes:** every note, colour-coded and searchable.
- **Audit log:** every change made in the hub and who made it.
- **Control panel:**
  - Appearance, Your email signature, Business context, AI skills, Qualification headings.
  - **Sync from your CRM**, which has a **Sync now** button for each of Businesses, Tags, Custom fields, Users and Deals.

### Operations hub (installs)

Menu: Home · Deal hub · Operations hub · Support hub · Pipeline · Projects · Remedials · Install schedule · Tasks · Audit log · Control panel

**Overview:** a **My jobs / All jobs** toggle, the headline figures and the work to do.

| Headline figures | Cards below them |
|---|---|
| Live projects | Needs attention now |
| 1st fixes in the next 14 days | Still to book, each with a **Book** button |
| Deliveries at risk | Coming up |
| Still to book | Client updates due |
| Open remedials | Remedials needing action |
| Client updates due | Invoices this month (finance and directors only) |

**Ask about any job** answers questions from the hub's data and never changes anything.

**Pipeline:**
- Jobs in columns by stage, for Projects or Remedials.
- Filter by PM and workshop.
- Drag a card to another column to move its stage.

**Projects:**
- **My projects / All / Closed**, a search box, and filters for Stage, PM, Lead designer, Workshop and Install team.
- Sorted by 1st fix date.
- **Export** downloads a CSV. **List / Board by stage** switches the view.
- **New project** asks for the project number, an optional won deal and an optional company.

**Remedials:**
- **My remedials / All / Closed**, and filters for Reason and Assigned fitter.
- **Group by** Postcode (the default), Status, Assigned fitter, Reason or None.
- "Where issues come from" shows the last 90 days.
- **Print job sheets** and **Log remedial**.

**Tasks:**
- Tasks across all jobs, as My tasks, Overdue, Due today, This week, All open or Done.
- Filters, and a **New task** button.

**Set up:** opened from **Set up and sync** at the bottom of each screen.
- Shows the last sync, the custom objects, the stages and the **Orders calendar**.
- **Check again** and **Sync now** buttons.

#### A project or remedial page

**The header:**
- A project shows its number · address · postcode. A remedial shows its number · address · issue.
- Buttons:
  - Both: **Add time**, **Edit**
  - Project: **Log remedial**
  - Remedial: **Mark complete**, **Book visit**
- Badges such as deliveries not confirmed, order invoice paid or unpaid, open remedials, and client update due.
- A facts strip.
- The **stage bar**: click a stage to move the job there.

**Tabs:**

| Tab | What's on it |
|---|---|
| **Overview** | Needs attention. "To do in this stage" steps (the stage moves on by itself when all are done). Key dates. Payments or Cost. Address, with a Google Maps link. **Contacts**: the first contact is the client, used for booking and Activity. Specification. |
| **Tasks** | Open / Overdue / Done, **New task**, and Edit or Delete on each task. |
| **Parts & deliveries** | Order lines: Item, Supplier, Owner, PO, Status, **Order by**, **Needed by**, **Delivery date**, Deliver to, Confirmation (plus Cost and Line description). **Add line** or **Import from file**. |
| **Schedule** | Calendar bookings for this job: What, When, Who is going, Customer, Status (Booked, Done, Cancelled, No show). **Edit** on each row, and **Book a visit**. |
| **Cost & time** | Payments (Deposit, Order invoice, Final invoice) or Cost, plus the time logged. |
| **Files & notes** | File links (only links, nothing is uploaded) and notes. A remedial also has **Print job sheet**. |
| **Activity** | Client messages, calls and team activity. Read only. |
| **Add time** | Person, Date, Hours, Activity and a description, then **Save time**. |

**Order line statuses** come from the CRM. Common ones: To be ordered, Ordered, not confirmed, Confirmed, Delivered, Booked, Not booked, Client supply.

#### Install schedule

**Views and filters:**
- **Day / Week / Month / People.** People is the default here; it also offers 1 day or 3 days, and Busy only or Everyone.
- **Everything / Schedule / Parts & deliveries.**
- **All projects** and **All remedials** dropdowns: pick one job, or "No …".
- A side list of calendars and people.
- Order lines with a delivery or needed-by date show as all-day items on the **Orders calendar**.
- Below the board: **Not ready** and **Still to book** lists.

**How a booking belongs to a job.** It's the **job number in the booking's title**:
- `J000123 · 1st fix` is a project visit.
- `R-J000123-01 · Fitter visit` is a remedial visit. Remedial numbers are `R-<project number>-<NN>`.
- Booking from the job, or picking **Which job?** and **Visit** in the booking form, writes the title for you.
- **A booking made first** can be linked afterwards:
  1. Open its **⋯** menu and choose **Link a job, deal or record…**.
  2. Under **Project or remedial**, pick the job and the visit, then **Save job**. This renames the booking.
  3. **Unlink job** takes the number out again.
- Linking a CRM record in the **Records on this customer** section of that window puts the record on the customer. It does **not** link the booking to a job.

**Visits:** Survey, Pre-installation site visit, 1st fix, 2nd fix, Painting, Delivery, Handover, Fitter visit.

**Colours.** The key above the board is also a filter: click colours to show only those visits, and **Show all** to reset.

| Visit | Colour |
|---|---|
| 1st fix | Dark green |
| 2nd fix, or another job visit | Pale green |
| Painting | Brown |
| Survey, site visit, pre-install or handover | Blue |
| Delivery | Indigo |
| Remedial | Pink outline |
| Not linked to a job | Grey dashed |

**Booking form:**
- Which job? · Visit · Title.
- When: a time and length, or **All day** across several days. Times are in the sub-account's time zone.
- **Customer**: required.
- **Who is going**: required on round-robin calendars.
- Calendar.
- **More options**: Where, and "Email the customer a confirmation", which is off by default.
- Internal notes, which are never sent to the customer.

**Double booking is allowed.** The form warns you what that person already has at that time, and if the time is outside the calendar's open hours it suggests nearby times, but **Save** still books.

**Editing a booking:** click it to change the day, time, length or person, **Cancel booking** or **Reinstate**.
- Moving or cancelling never emails the customer.
- A cancelled booking stays on the job as Cancelled.

### Support hub

Menu: Home · Deal hub · Operations hub · Support hub | **Business systems** · **Requests** · **Tutorials**. See Part 2.

### Who sees what

The agency switches features on for each sub-account:

| Feature | Who gets it when it's on |
|---|---|
| **Operations hub** | Everyone in the sub-account, or only named people. |
| **Support hub** | Named people, or everyone. The connector's Support tools only need it to be on for the sub-account. |
| **Audit log** | Named people only. |
| **Close tasks on lost deals** | On by default: when a deal is marked Lost, its open tasks are completed and logged as "Closed automatically". |

If a pill or a Support tool is missing for you, ask EGJ to switch it on. *(EGJ admins do this on the server with `npm run feature`.)*

### Where data lives

- **Saved to the CRM:**
  - Everything in the Operations hub: projects, remedials, tasks, notes, order lines and time entries. Deletes there can't be undone.
  - Bookings, which are CRM appointments.
  - A record linked to a booking, which goes on the customer's contact.
- **Kept in Deal Hub only:**
  - Which deal a booking is linked to.
  - Hand-made message-to-deal links.
  - Everything in the Support hub.
  - The Audit log.
- **Syncing from the CRM:**
  - Deals, contacts, messages, tasks, notes, users and appointments arrive within seconds, and everything is synced again every night.
  - Businesses, tags, custom fields and blocked time only refresh overnight, or when you click **Sync now** in Control panel.
- **Your place in the app:** your filters and open job are remembered for each sub-account in your browser.

---

## Part 4 — What Claude can do through the connector

Each tool only appears if your CRM user has the matching permission. Ask *"What can you do for me?"* and Claude will check with `whoami`.

| Area | Tools |
|---|---|
| **Account** | `whoami`, `list_locations`, `list_users` |
| **Support hub: reading** | `support_my_steps`, `support_overview`, `support_get_system`, `support_get_request`, `support_find_tutorial` |
| **Support hub: tickets** | `support_report` (raise one), `support_update_request`, `support_add_post`, `support_add_step`, `support_set_step`, `support_complete_request` |
| **Support hub: systems** | `support_create_system`, `support_update_system` |
| **Support hub: tutorials** (EGJ only) | `support_create_tutorial`, `support_update_tutorial` |
| **Contacts** | `search_contacts`, `get_contact`, `create_contact`, `update_contact` |
| **Contact notes** | `add_contact_note`, `list_contact_notes`, `update_contact_note`, `delete_contact_note` |
| **Contact tasks** | `list_contact_tasks`, `create_contact_task`, `update_contact_task` (`completed: true` marks a task done), `delete_contact_task` |
| **Deals** (CRM opportunities) | `list_pipelines`, `search_opportunities`, `create_opportunity`, `update_opportunity` (status: open, won, lost, abandoned) |
| **Conversations** | `search_conversations`, `get_conversation_messages`, `send_message` (SMS or Email) |
| **Calendar** | `list_calendars`, `get_calendar_events`, `create_appointment`, `update_appointment` (cancel by setting `appointmentStatus` to `cancelled`) |
| **Operations hub: reading** | `ops_overview`, `ops_list_jobs`, `ops_get_job`, `ops_job_activity`, `ops_list_tasks`, `ops_fields`, `ops_find_won_deals`, `ops_list_suppliers` |
| **Operations hub: jobs** | `ops_create_project`, `ops_log_remedial`, `ops_update_job`, `ops_move_stage`, `ops_add_job_contact`, `ops_remove_job_contact`, `ops_set_job_company` |
| **Operations hub: tasks, notes, order lines, time** | `ops_add_item`, `ops_update_item`, `ops_delete_item`, `ops_sync_now` |
| **Bookings and deals** | `booking_link_job` (link a booking to a project or remedial), `booking_set_deal` (link a booking to a deal), `deal_move_message` (move a message to another deal) |
| **Everything else in the CRM** | `search_operations` → `describe_operation` → `execute_operation`. About 490 actions: invoices, payments, products, businesses, workflows and more. |

The Operations hub, booking and deal tools only work where the **Operations hub is switched on for you** in that sub-account. They do exactly what the app does when you do the same thing:
- New projects get the next J number, and remedials the next R number.
- New jobs start in the first stage, with that stage's steps as tasks.
- Deals, contacts and companies are linked.
- The change is saved to the CRM and recorded in the audit log.

You can name a job by its number (`J000123`, `R-J000123-01`).

### The Operations hub with Claude

| You say | Claude uses |
|---|---|
| "What needs doing today?" / "What's still to book?" | `ops_overview` |
| "Show my open projects" / "Find the remedial in G41" | `ops_list_jobs` |
| "Show J000123" / "What parts are still to order on J000123?" | `ops_get_job` |
| "Make a project from the won deal for John Major" | `ops_find_won_deals`, then `ops_create_project` |
| "Log a remedial on J000123: larder door warped" | `ops_log_remedial` |
| "Set the PM on J000123 to Hugh" / "Move J000123 to Install" | `ops_update_job` / `ops_move_stage` |
| "Add an order line to J000123: worktop from Acme, needed by 20 Jan" | `ops_list_suppliers`, then `ops_add_item` (order) |
| "Log 2 hours of design on J000123 for me" | `ops_add_item` (time) |
| "Add a task on J000123 for Sam to confirm delivery, due Friday" / "Tick off that task" | `ops_add_item` (task) / `ops_update_item` (`done: true`) |
| "Link John Major's booking on Tue 15 Dec to J000123 as 1st fix" | `get_calendar_events`, then `booking_link_job` |
| "Link that booking to the kitchen deal" | `booking_set_deal` |

Claude checks the field names and dropdown options first (`ops_fields`), so you can say "Install team: Fitters A" or "status Confirmed" in plain words.

### Still done in the app only

- **Uploading files.** Claude attaches links. Files go on a Support hub request, and file links go in Files & notes.
- **Importing order lines from a spreadsheet** (Import from file), and **printing job sheets**.
- **Personal settings:** Control panel (appearance, email signature, business context, AI skills, qualification headings), and saved views.
- **Insights cards and charts.** Claude can answer the same questions from the data itself.
- **Switching features on or off** for a sub-account (EGJ admins only).

**Safety:**
  - Deletes are marked as destructive, and Claude asks you first.
  - `execute_operation` refuses to delete, send, refund, cancel, void, charge, bulk-edit, merge, publish or import until you confirm. Claude can preview the change first (`dryRun`).

---

## Part 5 — Errors and what they mean

| Message | Meaning / what to do |
|---|---|
| "Support Hub is not switched on in this sub-account." | Ask EGJ to switch on the Support hub for that sub-account. |
| "No request REQ9 in this account." | Wrong ID, or it's in another sub-account. Check which sub-account Claude is in. |
| "requestType is required: one of Issue, Change." | Say whether it's an Issue or a Change. |
| "STEP4 is Evergreen Junction's step, so only Evergreen Junction can change it." | Only EGJ can change that step. Post on the request instead. |
| "STEP4 belongs to someone else…" | Only that person, or EGJ, can change it. |
| "This request still has steps open for X…" | X must set their steps to Done, or EGJ can mark the request complete. |
| "REQ7 is already complete." | Add a step to reopen it, if needed. |
| "personId … is not a user in this account." | Ask Claude to look up the person's ID (`support_overview` people list). |
| "Only Evergreen Junction creates or changes tutorials." | Ask EGJ. |
| "Couldn't reach Support Hub (timed out). Try again in a minute." | Temporary. Try again. |
| "This connection covers several sub-accounts, so X needs locationId…" | Tell Claude which sub-account. |
| "Your user doesn't have the "…Enabled" permission…" | Your CRM user lacks that permission. Ask your admin. |
| "<action> needs the … scope, which this app wasn't granted…" | The app itself is missing a permission. EGJ must update and reinstall it. |
| "customFields[0] names no field…" | Name custom fields by their ID or key, not their display name. |
| "Your EverGreen Junction user could not be verified… Reconnect to continue." | Remove the connector and add it again. |
| At sign-in: "This email isn't an active … user" | Use your work email, or ask to be added as a user. |
| At sign-in: "That code is wrong or expired." / "Too many codes requested." | Request a new code, and wait a minute if asked. |
| At sign-in: "Your user doesn't have access to any sub-account where this connector is installed." | Ask EGJ for access to a sub-account. |
| In the app: "This location has not installed PipelinePulse" / "App not connected" | The app isn't connected in that sub-account. Ask EGJ to reconnect it. |

---

## Part 6 — Instructions for Claude

If you are Claude and this guide has been given to you, follow these rules.

**At the start of a session:**
1. Call `whoami` to see who is signed in and which tools you have.
2. Call `support_my_steps` and mention anything waiting on the user.

**Sub-accounts:** if the connection covers several, ask which one before any change, and pass `locationId`. Never guess.

**Raising a ticket:**
1. Call `support_overview` to choose the business system. Use General only when nothing fits; ask if unsure.
2. Ask, or infer, whether it's an **Issue** or a **Change**.
3. Write a short, specific title.
4. Write a description that covers what happened, where, when, and an example (a job number, booking or record).
5. Add a step for each person who must act, and one Evergreen Junction step when EGJ needs to act.
6. Add any links the user gives you.
7. Tell the user the new `REQ` ID.

**Updating tickets:**
- Never invent a status, priority, "created by", ID or date. The Support hub fills those in.
- Posts can't be edited, so post again to correct something.
- Use `support_complete_request` only when the user asks to mark a request complete.

**Files:** you can attach links only. For files, tell the user to add them on the request in the Support hub tab.

**Help questions:** check `support_find_tutorial` first.

**Systems:** check `support_overview` before creating one, so it isn't recorded twice. Keep its status current: Not working, Working to fix it, Live.

**Confirm first:** never set `confirm: true`, delete anything, or send a message to a customer unless the user confirmed that exact action.

**Operations hub:**
- Use the `ops_` tools for projects, remedials and their tasks, notes, order lines and time entries.
- Never create or change those custom objects with `execute_operation`: that skips the numbering, stages, steps and links the hub makes.
- Call `ops_fields` before creating or changing anything, so you use real field keys and options.
- To link a booking to a job, use `booking_link_job`; never rename a booking by hand. A booking belongs to a job only through the job number in its title.
- Ask the user before `ops_delete_item` or `ops_remove_job_contact`.

**Writing style:** keep replies plain and short. When drafting a message to a client, give a clear yes or no and what happens next.
