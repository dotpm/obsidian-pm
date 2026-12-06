import type PMPlugin from '#main'
import { type MessageKey, nameKey, t, tn } from '@dotpm/core'
import { bindOpen, safeAsync } from '@dotpm/ui'
import { promptText } from '#ui/ModalFactory'
import type { OrgEntry } from '../../../../people/PeopleIndex'
import { createOrg } from '../../../../people/peopleOps'
import { card, pageHeader } from '../shared'
import {
  followPeople,
  kindAndTown,
  lastContactCell,
  matchesQuery,
  ownerAvatars,
  type PeopleActions,
  type PeopleContext,
  searchBox
} from './common'

const COLUMNS: MessageKey[] = ['people.col.org', 'people.col.people', 'people.col.owner', 'people.col.lastContact']

/** The organisations we know people at but do not sell to, with a search over every field. */
export function renderOrgsPage(parent: HTMLElement, ctx: PeopleContext): void {
  const { plugin, actions } = ctx
  const { app } = plugin
  const { actions: bar, text } = pageHeader(parent, t('shell.people'), t('shell.orgs'))
  const count = text.createDiv('pmc-subtitle')
  let query = ''

  const listEl = parent.createDiv('pmc-page-body pmc-people')
  const draw = (): void => {
    const orgs = plugin.people.orgs()
    count.setText(tn('people.orgCount', orgs.length))
    listEl.empty()
    const shown = filter(plugin, orgs, query)
    if (!shown.length) listEl.createDiv({ cls: 'pmc-empty', text: query ? t('people.noMatch') : t('people.noOrgs') })
    else table(card(listEl, t('shell.orgs')), plugin, actions, shown)
  }

  searchBox(bar, query, (value) => {
    query = value
    draw()
  })
  bar.createEl('button', { cls: 'pmc-btn pmc-btn-primary', text: `+ ${t('people.org')}` }).addEventListener(
    'click',
    safeAsync(async () => {
      const name = await promptText(app, t('people.newOrg'), t('people.orgName'))
      if (!name) return
      const file = await createOrg(plugin, name)
      plugin.people.refresh()
      actions.openOrg(file.path)
    })
  )

  draw()
  followPeople(ctx, draw)
}

function filter(plugin: PMPlugin, orgs: OrgEntry[], query: string): OrgEntry[] {
  const q = nameKey(query)
  if (!q) return orgs
  return orgs.filter((org) => matchesQuery(plugin, org, q))
}

function table(parent: HTMLElement, plugin: PMPlugin, actions: PeopleActions, orgs: OrgEntry[]): void {
  const grid = parent.createDiv('pmc-ptable-wrap').createDiv('pmc-ptable pmc-ptable-orgs')
  const head = grid.createDiv('pmc-ptable-row pmc-ptable-head pmc-label-head')
  for (const label of COLUMNS) head.createDiv({ cls: 'pmc-ptable-cell', text: t(label) })
  for (const org of orgs) {
    const people = plugin.people.contactsOf(org.path)
    const row = grid.createDiv('pmc-ptable-row')
    bindOpen(row, (inTab) => actions.openOrg(org.path, inTab))

    const name = row.createDiv('pmc-ptable-cell pmc-ptable-name')
    name.createDiv({ cls: 'pmc-ptable-title', text: org.name })
    const sub = kindAndTown(org.fm)
    if (sub) name.createDiv({ cls: 'pmc-ptable-sub', text: sub })

    row.createDiv({ cls: 'pmc-ptable-cell', text: people.map((p) => p.name).join(', ') || '—' })
    ownerAvatars(row.createDiv('pmc-ptable-cell'), org.fm.opvolging)
    lastContactCell(row.createDiv('pmc-ptable-cell'), org.lastContact)
  }
}
