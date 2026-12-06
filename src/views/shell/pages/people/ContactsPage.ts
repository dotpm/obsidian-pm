import { asText, daysBetween, formatDateShort, isCold, type MessageKey, nameKey, t, tn, today } from '@dotpm/core'
import { Avatar, bindOpen, Chip, safeAsync, SegmentedControl } from '@dotpm/ui'
import { promptText } from '#ui/ModalFactory'
import type { ContactEntry } from '../../../../people/PeopleIndex'
import { createContact } from '../../../../people/peopleOps'
import { card, pageHeader } from '../shared'
import {
  followPeople,
  lastContactCell,
  ownerAvatars,
  type PeopleActions,
  type PeopleContext,
  roleAndOrg,
  searchBox
} from './common'

type ContactFilter = 'all' | 'clients' | 'network' | 'followUp' | 'cold'
type ContactGrouping = 'organisation' | 'none'

const GROUP_KEY = 'dotxpm-contacts-group'

/** Due within a week, or overdue. */
const FOLLOW_UP_DAYS = 7

const FILTERS: { id: ContactFilter; label: MessageKey; test: (c: ContactEntry, now: string) => boolean }[] = [
  { id: 'all', label: 'people.filter.all', test: () => true },
  { id: 'clients', label: 'people.filter.clients', test: (c) => !!c.clientPath },
  { id: 'network', label: 'people.filter.network', test: (c) => !c.clientPath || !!asText(c.fm.soort) },
  {
    id: 'followUp',
    label: 'people.filter.followUp',
    test: (c, now) => !!c.next?.date && daysBetween(now, c.next.date) <= FOLLOW_UP_DAYS
  },
  { id: 'cold', label: 'people.filter.cold', test: (c, now) => isCold(c.lastContact, now) }
]

/** Everyone we know: people at our clients and the network, in one list. */
export function renderContactsPage(parent: HTMLElement, ctx: PeopleContext): void {
  const { plugin, actions } = ctx
  const { app } = plugin
  const { actions: bar, text } = pageHeader(parent, t('shell.people'), t('shell.contacts'))
  const count = text.createDiv('pmc-subtitle')
  const chips = text.createDiv('pmc-filter-chips')
  const listEl = parent.createDiv('pmc-page-body pmc-people')
  let grouping: ContactGrouping = app.loadLocalStorage(GROUP_KEY) === 'none' ? 'none' : 'organisation'
  let query = ''
  let active: ContactFilter = 'all'

  const draw = (): void => {
    const contacts = plugin.people.contacts()
    const now = today().toString()
    count.setText(tn('people.contactCount', contacts.length))

    chips.empty()
    for (const f of FILTERS) {
      new Chip(chips)
        .setLabel(`${t(f.label)} ${contacts.filter((c) => f.test(c, now)).length}`)
        .setShape('pill')
        .setVariant(f.id === active ? 'solid' : 'outline')
        .onClick(() => {
          active = f.id
          draw()
        })
        .el.toggleClass('is-active', f.id === active)
    }

    listEl.empty()
    const test = FILTERS.find((f) => f.id === active)?.test ?? (() => true)
    const q = nameKey(query)
    const shown = contacts.filter(
      (c) =>
        test(c, now) &&
        (!q || nameKey([c.name, c.organisation, ...Object.values(c.fm).map(asText)].join(' ')).includes(q))
    )
    if (!shown.length) {
      listEl.createDiv({
        cls: 'pmc-empty',
        text: query || active !== 'all' ? t('people.noMatch') : t('people.noContacts')
      })
    } else {
      renderList(listEl, actions, shown, grouping, now)
    }
  }

  searchBox(bar, query, (value) => {
    query = value
    draw()
  })
  new SegmentedControl<ContactGrouping>(bar, {
    options: [
      { id: 'organisation', label: t('people.byOrganisation') },
      { id: 'none', label: t('people.list') }
    ],
    active: grouping,
    onChange: (id) => {
      grouping = id
      app.saveLocalStorage(GROUP_KEY, id)
      draw()
    }
  })
  bar.createEl('button', { cls: 'pmc-btn pmc-btn-primary', text: `+ ${t('people.contact')}` }).addEventListener(
    'click',
    safeAsync(async () => {
      const name = await promptText(app, t('people.newContact'), t('people.contactName'))
      if (!name) return
      const file = await createContact(plugin, name)
      plugin.people.refresh()
      actions.openContact(file.path)
    })
  )

  draw()
  followPeople(ctx, draw)
}

function renderList(
  parent: HTMLElement,
  actions: PeopleActions,
  contacts: ContactEntry[],
  grouping: ContactGrouping,
  now: string
): void {
  if (grouping === 'none') {
    rows(card(parent, t('shell.contacts')), actions, contacts, now)
    return
  }
  // Clients first, in name order, then orgs, then organisations only named, then people with none.
  interface Group {
    label: string
    rank: number
    open?: { text: string; onClick: () => void }
    items: ContactEntry[]
  }
  const groups = new Map<string, Group>()
  for (const contact of contacts) {
    const { clientPath, orgPath, organisation } = contact
    const key = clientPath ?? orgPath ?? (organisation ? `text:${nameKey(organisation)}` : '')
    let group = groups.get(key)
    if (!group) {
      group = { label: organisation, rank: key ? 2 : 3, items: [] }
      if (clientPath) {
        group.rank = 0
        group.open = { text: t('people.openClient'), onClick: () => actions.openClient(clientPath) }
      } else if (orgPath) {
        group.rank = 1
        group.open = { text: t('people.openOrg'), onClick: () => actions.openOrg(orgPath) }
      }
      groups.set(key, group)
    }
    group.items.push(contact)
  }
  const ordered = [...groups.values()].sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label))
  for (const group of ordered) {
    const body = card(parent, `${group.label || t('people.noOrganisation')} — ${group.items.length}`, group.open)
    rows(body, actions, group.items, now)
  }
}

function rows(parent: HTMLElement, actions: PeopleActions, contacts: ContactEntry[], now: string): void {
  for (const contact of contacts) {
    const row = parent.createDiv('pmc-person')
    bindOpen(row, (inTab) => actions.openContact(contact.path, inTab), 'a')
    new Avatar(row.createDiv('pmc-person-avatar')).setName(contact.name)

    const main = row.createDiv('pmc-person-main')
    main.createDiv({ cls: 'pmc-person-name', text: contact.name })
    roleAndOrg(main.createDiv('pmc-person-sub'), contact, actions)

    const tags = row.createDiv('pmc-person-tags')
    for (const tag of [asText(contact.fm.rol_beslissing), asText(contact.fm.soort)].filter(Boolean)) {
      new Chip(tags).setLabel(tag).setVariant('outline').setShape('pill').setSize('sm')
    }

    const next = row.createDiv('pmc-person-next')
    if (contact.next) {
      const due = contact.next.date
      if (due) next.createSpan({ cls: `pmc-person-due${due < now ? ' is-late' : ''}`, text: formatDateShort(due) })
      next.createSpan({ cls: 'pmc-person-action', text: contact.next.title })
    }

    ownerAvatars(row.createDiv('pmc-person-owner'), contact.fm.opvolging)
    lastContactCell(row.createDiv('pmc-person-since'), contact.lastContact)
  }
}
