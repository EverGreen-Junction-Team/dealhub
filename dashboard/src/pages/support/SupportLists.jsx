import React from 'react'
import { systemMeta, requestMeta } from './supportFormat'
import { PageHead, PersonPicker, RowButton, Num, Tag, Status, OpenArrow, FilterChips, Empty, PillButton, C } from './supportDesign'

// The two lists, as the design has them: a heading with the Person picker,
// then one whole-width row per system or request.

function Side({ people, person, onPerson, newLabel, onNew }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
      {onNew && <PillButton onClick={onNew}>+ {newLabel}</PillButton>}
      <PersonPicker people={people} value={person} onChange={onPerson} />
    </div>
  )
}

function Row({ num, title, meta, kind, status, onOpen }) {
  return (
    <RowButton onClick={onOpen}>
      <Num>{num}</Num>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: '1 1 360px', minWidth: 0 }}>
        <span style={{ fontSize: 16, fontWeight: 600 }}>{title}</span>
        <span style={{ fontSize: 13.5, color: C.muted }}>{meta}</span>
      </span>
      {kind && <Tag>{kind}</Tag>}
      {status && <Status>{status}</Status>}
      <OpenArrow />
    </RowButton>
  )
}

export function SystemsList({ crumb, systems, people, person, onPerson, onOpen, onNew }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <PageHead
        crumb={crumb}
        title="Business systems"
        intro="One business system for each thing running in Claude: a dashboard, a scheduled task or a guide. Open one to see what it does, who is on it and its requests."
        side={<Side people={people} person={person} onPerson={onPerson} newLabel="New system" onNew={onNew} />}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {systems.map((s) => (
          <Row key={s.id} num={s.id} title={s.title} meta={systemMeta(s)}
            kind={s.systemType} status={s.status} onOpen={() => onOpen(s.id)} />
        ))}
      </div>
      {systems.length === 0 && <Empty>No business systems for this person yet.</Empty>}
    </div>
  )
}

export function RequestsList({ crumb, requests, systems, counts, status, onStatus, people, person, onPerson, onOpen, onNew }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <PageHead
        crumb={crumb}
        title="Requests"
        intro="Something went wrong or needs changing on a business system. Open one to see its notice board and who needs to do what."
        side={<Side people={people} person={person} onPerson={onPerson} newLabel="New request" onNew={onNew} />}
      />
      <FilterChips
        value={status}
        onChange={onStatus}
        options={[
          { id: 'Active', label: 'Active', count: counts.Active },
          { id: 'Completed', label: 'Completed', count: counts.Completed }
        ]}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {requests.map((r) => (
          <Row key={r.id} num={r.id} title={r.title} meta={requestMeta(r, systems)}
            kind={r.requestType} onOpen={() => onOpen(r.id)} />
        ))}
      </div>
      {requests.length === 0 && (
        <Empty>{status === 'Completed' ? 'No completed requests here yet.' : 'No active requests here. Everything is done.'}</Empty>
      )}
    </div>
  )
}
