import type PMPlugin from '#main'
import { ALL_PHASES, asText, type MessageKey, nameKey, t, tn } from '@dotpm/core'
import { bindOpen, safeAsync, SegmentedControl } from '@dotpm/ui'
import { promptText } from '#ui/ModalFactory'
import type { ClientEntry } from '../../../../people/PeopleIndex'
import { createClient } from '../../../../people/peopleOps'
import { card, pageHeader } from '../shared'
import {
  clientSubtitle,
  followPeople,
  isDecider,
  lastContactCell,
  ownerAvatars,
  type PeopleActions,
  type PeopleContext,
  phaseMeter,
  searchBox
} from './common'

type ClientGrouping = 'phase' | 'none'

const GROUP_KEY = 'dotxpm-clients-group'

const COLUMNS: MessageKey[] = [
  'people.col.client',
  'people.col.phase',
  'people.col.decider',
  'people.col.people',
  'people.col.students',
  'people.col.owner',
  'people.col.lastContact'
]

/** Clients through the pipeline: grouped by phase, or as one list, with a search over every field. */
export function renderClientsPage(parent: HTMLElement, ctx: PeopleContext): void {
  const { plugin, actions } = ctx
  const { app } = plugin
  const { actions: bar, text } = pageHeader(parent, t('shell.people'), t('shell.clients'))
  const count = text.createDiv('pmc-subtitle')
  let grouping: ClientGrouping = app.loadLocalStorage(GROUP_KEY) === 'none' ? 'none' : 'phase'
  let query = ''

  const listEl = parent.createDiv('pmc-page-body pmc-people')
  const draw = (): void => {
    const clients = plugin.people.clients()
    count.setText(tn('people.clientCount', clients.length))
    listEl.empty()
    const shown = filter(plugin, clients, query)
    if (!shown.length) listEl.createDiv({ cls: 'pmc-empty', text: query ? t('people.noMatch') : t('people.noClients') })
    else renderList(listEl, plugin, actions, shown, grouping)
  }

  searchBox(bar, query, (value) => {
    query = value
    draw()
  })
  new SegmentedControl<ClientGrouping>(bar, {
    options: [
      { id: 'phase', label: t('people.byPhase') },
      { id: 'none', label: t('people.list') }
    ],
    active: grouping,
    onChange: (id) => {
      grouping = id
      app.saveLocalStorage(GROUP_KEY, id)
      draw()
    }
  })
  bar.createEl('button', { cls: 'pmc-btn pmc-btn-primary', text: `+ ${t('people.client')}` }).addEventListener(
    'click',
    safeAsync(async () => {
      const name = await promptText(app, t('people.newClient'), t('people.clientName'))
      if (!name) return
      const file = await createClient(plugin, name)
      plugin.people.refresh()
      actions.openClient(file.path)
    })
  )

  draw()
  followPeople(ctx, draw)
}

function filter(plugin: PMPlugin, clients: ClientEntry[], query: string): ClientEntry[] {
  const q = nameKey(query)
  if (!q) return clients
  return clients.filter((client) => {
    const people = plugin.people.contactsOf(client.path).map((c) => c.name)
    const hay = [client.name, client.phase ?? '', ...Object.values(client.fm).map(asText), ...people]
    return nameKey(hay.join(' ')).includes(q)
  })
}

function renderList(
  parent: HTMLElement,
  plugin: PMPlugin,
  actions: PeopleActions,
  clients: ClientEntry[],
  grouping: ClientGrouping
): void {
  if (grouping === 'none') {
    table(card(parent, t('shell.clients')), plugin, actions, clients)
    return
  }
  // The pipeline in order, then the ways out, then anything with no phase or one of its own.
  for (const phase of [...ALL_PHASES, '']) {
    const inPhase = clients.filter((c) => (phase ? c.phase === phase : !c.phase || !ALL_PHASES.includes(c.phase)))
    if (!inPhase.length) continue
    table(card(parent, `${phase || t('people.noPhase')} — ${inPhase.length}`), plugin, actions, inPhase)
  }
}

function table(parent: HTMLElement, plugin: PMPlugin, actions: PeopleActions, clients: ClientEntry[]): void {
  const grid = parent.createDiv('pmc-ptable-wrap').createDiv('pmc-ptable pmc-ptable-clients')
  const head = grid.createDiv('pmc-ptable-row pmc-ptable-head pmc-label-head')
  for (const label of COLUMNS) head.createDiv({ cls: 'pmc-ptable-cell', text: t(label) })
  for (const client of clients) {
    const people = plugin.people.contactsOf(client.path)
    const deciders = people.filter(isDecider)
    const row = grid.createDiv('pmc-ptable-row')
    bindOpen(row, (inTab) => actions.openClient(client.path, inTab))

    const name = row.createDiv('pmc-ptable-cell pmc-ptable-name')
    name.createDiv({ cls: 'pmc-ptable-title', text: client.name })
    const sub = clientSubtitle(client.fm)
    if (sub) name.createDiv({ cls: 'pmc-ptable-sub', text: sub })

    phaseMeter(row.createDiv('pmc-ptable-cell'), client.phase)
    const decider = row.createDiv('pmc-ptable-cell')
    if (deciders.length) decider.setText(deciders.map((d) => d.name).join(', '))
    else decider.createSpan({ cls: 'pmc-gap', text: t('people.unknown') })
    row.createDiv({ cls: 'pmc-ptable-cell pmc-num', text: String(people.length) })
    row.createDiv({ cls: 'pmc-ptable-cell pmc-num', text: asText(client.fm.aantal_leerlingen) || '—' })
    ownerAvatars(row.createDiv('pmc-ptable-cell'), client.fm.opvolging)
    lastContactCell(row.createDiv('pmc-ptable-cell'), client.lastContact)
  }
}
