import React, { useCallback, useEffect, useState } from 'react'
import { supportAPI } from '../../api/support'
import { STEP_STATUSES, EJ_NAME, COMPLETES_WHEN, buildFeed, groupSteps, byLine, possessive, shortWhen, completeButton } from './supportFormat'
import { errText } from './supportUi'
import { AttachmentList, AttachBox } from './SupportAttachments'
import {
  PageHead, PillButton, Tag, Label, Sel, Card, Hint, RowButton, OpenArrow, Columns,
  TutorialLine, Problem, Empty, GreenButton, Area, C
} from './supportDesign'

// One request, as the design lays it out: the notice board (posts as boxes,
// actions as single lines between them) with "Add a new post" under it; on
// the right its business system, linked tutorials, Evergreen Junction's next
// step and the client's next steps, each with its status.
//
// Who may change a step is the server's call (a person their own, Evergreen
// Junction any); the selects only stop people trying what will be refused.

export default function RequestPage({ id, me, place, onBack, onOpenSystem, onChanged }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [problem, setProblem] = useState(null)
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState('')
  const [newPerson, setNewPerson] = useState('')
  const [newTask, setNewTask] = useState('')
  const NO_ATT = { ids: [], links: [], uploading: false, count: 0 }
  const [att, setAtt] = useState(NO_ATT)
  const [attKey, setAttKey] = useState(0)

  const load = useCallback(async () => {
    try {
      const d = await supportAPI.getRequest(id)
      setData(d)
      setError(null)
    } catch (err) {
      setError(errText(err))
    }
  }, [id])
  useEffect(() => { load() }, [load])

  const run = async (send, after) => {
    setBusy(true); setProblem(null)
    try {
      await send()
      if (after) after()
      await load()
      onChanged()
    } catch (err) {
      setProblem(errText(err))
    } finally {
      setBusy(false)
    }
  }

  const back = <div><PillButton onClick={onBack}>← Requests</PillButton></div>

  if (!data) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {back}
        {error ? <Empty><span style={{ color: '#A4452C' }}>{error}</span></Empty> : <Hint>Loading {id}…</Hint>}
      </div>
    )
  }

  const { request, system, posts = [], steps = [], tutorials = [], people = [] } = data
  const feed = buildFeed(posts)
  const { ej, clients } = groupSteps(steps)
  const isEj = me?.side === 'ej'
  const clientSteps = clients.flatMap((g) => g.steps)
  const onRequest = new Set(clientSteps.map((s) => s.personId))
  const addable = people.filter((p) => !onRequest.has(p.id))
  let postNo = 0

  const setStep = (step, status) => run(() => supportAPI.updateStep(step.id, { status }))
  const post = () => run(
    () => supportAPI.addPost(id, { description: draft.trim(), attachments: att.ids, links: att.links }),
    () => { setDraft(''); setAtt(NO_ATT); setAttKey((k) => k + 1) }
  )
  const canPost = !busy && !att.uploading && (draft.trim() !== '' || att.ids.length + att.links.length > 0)
  const finish = completeButton(request, steps, me)
  const markComplete = () => {
    const open = steps.filter((s) => s.status !== 'Done').length
    const ask = open
      ? `Mark ${request.id} as complete? ${open === 1 ? 'Its open step' : `Its ${open} open steps`} will be set to Done.`
      : `Mark ${request.id} as complete?`
    if (window.confirm(ask)) run(() => supportAPI.complete(id))
  }
  const addPerson = () => run(
    () => supportAPI.addStep(id, { side: 'Client', personId: newPerson, description: newTask.trim() }),
    () => { setNewPerson(''); setNewTask('') }
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <PageHead
        title={request.title}
        side={finish.show && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, maxWidth: 340 }}>
            <PillButton solid onClick={markComplete} disabled={busy || !finish.allowed}>Mark as complete</PillButton>
            {finish.why && <span style={{ fontSize: 13, color: C.muted, textAlign: 'right' }}>{finish.why}</span>}
          </div>
        )}
      >
        {back}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 2 }}>
          <span style={{ fontSize: 14, fontWeight: 700, color: C.green }}>{request.id}</span>
          <Tag>{request.requestType}</Tag>
          <Tag>{request.status}</Tag>
        </div>
      </PageHead>
      <span style={{ fontSize: 14, color: C.muted, marginTop: -12 }}>
        Raised by {byLine(request.createdBy, request.raisedVia)} · {shortWhen(request.createdAt)}
      </span>
      <Problem>{problem}</Problem>

      <Columns
        sideBasis={320}
        main={
          <Card title="Notice board">
            <Hint>Each post is its own item, with who posted it and their description. Actions taken appear as single lines between the posts.</Hint>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {feed.map((it) => {
                if (it.kind === 'action') {
                  return (
                    <div key={it.id} style={{
                      display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px',
                      padding: '2px 16px', fontSize: 13.5, color: C.muted
                    }}>
                      <span aria-hidden style={{ width: 6, height: 6, borderRadius: '50%', background: '#9AA1AC', flex: 'none' }} />
                      <span style={{ fontWeight: 600, color: C.body }}>{it.text}</span>
                      <span>{shortWhen(it.at)} · {it.byLine}</span>
                    </div>
                  )
                }
                postNo += 1
                const ours = it.side === 'ej'
                return (
                  <div key={it.id} style={{ border: `2px solid ${C.field}`, borderRadius: 12, background: '#fff', overflow: 'hidden' }}>
                    <div style={{
                      background: ours ? C.greenPale : C.clientPost, borderBottom: `1px solid ${C.border}`,
                      padding: '10px 16px', display: 'flex', flexWrap: 'wrap', alignItems: 'center',
                      justifyContent: 'space-between', gap: '4px 16px'
                    }}>
                      <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: C.green }}>Post {postNo}</span>
                        <span style={{ fontSize: 14 }}>Posted by <span style={{ fontWeight: 700 }}>{it.who}</span></span>
                        <Tag style={{ background: '#fff', border: `1px solid ${C.border}` }}>{ours ? EJ_NAME : place}</Tag>
                        {it.via && (
                          <span style={{ fontSize: 13, color: C.body }}>
                            {it.writtenBy === 'Claude' ? 'Written by Claude' : 'Typed by hand'}
                          </span>
                        )}
                      </span>
                      <span style={{ fontSize: 13, color: C.body }}>{shortWhen(it.at)}</span>
                    </div>
                    <div style={{ padding: '12px 16px 14px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {it.text && <>
                        <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>Description</span>
                        <div style={{ fontSize: 14.5, lineHeight: 1.65, whiteSpace: 'pre-wrap' }}>{it.text}</div>
                      </>}
                      {it.attachments.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: it.text ? 8 : 0 }}>
                          <span style={{ fontSize: 12, fontWeight: 600, color: C.muted }}>Attachments</span>
                          <AttachmentList attachments={it.attachments} />
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            <div style={{ border: `2px dashed ${C.field}`, borderRadius: 12, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 700 }}>Add a new post</span>
              <Hint>
                Posting as <span style={{ fontWeight: 700, color: C.ink }}>{me?.name || 'you'}</span> · {isEj ? EJ_NAME : place}.
                {' '}Your name is recorded on the post automatically.
              </Hint>
              <Label htmlFor="support-reply">Description</Label>
              <Area id="support-reply" value={draft} onChange={setDraft} rows={3}
                placeholder="Describe what changed or what needs to happen. It is added to the board as its own post." />
              <AttachBox key={attKey} onChange={setAtt} disabled={busy} idPrefix="reply" />
              <div><GreenButton onClick={post} disabled={!canPost}>{att.uploading ? 'Uploading…' : 'Add post'}</GreenButton></div>
            </div>
          </Card>
        }
        side={<>
          <Card title="Business system">
            <RowButton compact onClick={() => onOpenSystem(system.id)}>
              <span style={{ fontSize: 13, fontWeight: 700, color: C.green }}>{system.id}</span>
              <span style={{ fontSize: 15, fontWeight: 600, flex: '1 1 140px', minWidth: 0 }}>{system.title}</span>
              <OpenArrow />
            </RowButton>
          </Card>

          {tutorials.length > 0 && (
            <Card title="Linked tutorials">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {tutorials.map((t) => <TutorialLine key={t.id} tutorial={t} />)}
              </div>
            </Card>
          )}

          <Hint>
            {request.status === 'Completed'
              ? 'This request is complete. Adding a step, or setting one back, opens it again.'
              : COMPLETES_WHEN}
          </Hint>

          <Card title="Evergreen Junction's next step">
            {ej.length === 0 && <span style={{ fontSize: 14.5, color: C.muted }}>Nothing for Evergreen Junction to do on this request.</span>}
            {ej.map((s, i) => (
              <div key={s.id} style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: i ? 12 : 0, borderTop: i ? `1px solid ${C.lineSoft}` : 'none' }}>
                <span style={{ fontSize: 14.5, lineHeight: 1.5 }}>{s.description}</span>
                <Sel aria-label="Evergreen Junction status" value={s.status} disabled={busy || !isEj}
                  title={isEj ? undefined : 'Only Evergreen Junction changes this step'}
                  onChange={(v) => setStep(s, v)}>
                  {STEP_STATUSES.map((o) => <option key={o} value={o}>{o}</option>)}
                </Sel>
              </div>
            ))}
          </Card>

          <Card title={`${possessive(place)} next steps`}>
            <div>
              {clientSteps.length === 0 && <span style={{ fontSize: 14.5, color: C.muted }}>No next steps for anyone here yet.</span>}
              {clientSteps.map((s, i) => {
                const mine = isEj || s.personId === me?.id
                return (
                  <div key={s.id} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '12px 0', borderTop: `1px solid ${i === 0 ? 'transparent' : C.lineSoft}` }}>
                    <span style={{ fontSize: 14, fontWeight: 700 }}>{s.personName}</span>
                    <span style={{ fontSize: 14.5, lineHeight: 1.5 }}>{s.description}</span>
                    <Sel aria-label={`${s.personName} status`} value={s.status} disabled={busy || !mine}
                      title={mine ? undefined : 'Only they, or Evergreen Junction, change this step'}
                      onChange={(v) => setStep(s, v)}>
                      {STEP_STATUSES.map((o) => <option key={o} value={o}>{o}</option>)}
                    </Sel>
                  </div>
                )
              })}
            </div>
            {addable.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 14, border: '1px dashed #B8BEC8', borderRadius: 10 }}>
                <span style={{ fontSize: 14, fontWeight: 700 }}>Add a person</span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <Label htmlFor="req-add-person">Person</Label>
                  <Sel id="req-add-person" value={newPerson} onChange={setNewPerson}>
                    <option value="">Choose a person</option>
                    {addable.map((p) => <option key={p.id} value={p.id}>{p.name || p.email || p.id}</option>)}
                  </Sel>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <Label htmlFor="req-add-task">What they need to do</Label>
                  <Area id="req-add-task" value={newTask} onChange={setNewTask} rows={2} placeholder="Their next step, in one sentence" />
                </div>
                <div>
                  <PillButton solid onClick={addPerson} disabled={busy || !newPerson || !newTask.trim()}>Add person</PillButton>
                </div>
              </div>
            )}
          </Card>
        </>}
      />
    </div>
  )
}
