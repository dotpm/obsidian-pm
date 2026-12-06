import {
  asText,
  daysBetween,
  latestDate,
  newestFirst,
  formatDateShort,
  isCold,
  type MessageKey,
  nameKey,
  t,
  tn,
  today
} from '@dotpm/core'
import { setIcon } from 'obsidian'
import { Avatar, bindOpen, Chip, safeAsync } from '@dotpm/ui'
import { promptText } from '#ui/ModalFactory'
import type { ContactEntry } from '../../../../people/PeopleIndex'
import { createContact } from '../../../../people/peopleOps'
import { card, pageHeader } from '../shared'
import {
  followPeople,
  lastContactCell,
  organisationLink,
  ownerAvatars,
  type PeopleActions,
  type PeopleContext,
  searchBox
} from './common'

type ContactFilter = 'all' | 'clients' | 'network' | 'followUp' | 'cold'
type ContactGrouping = 'organisation' | 'none'
type ContactSort = 'name' | 'recent'

const GROUP_KEY = 'dotxpm-contacts-group'
const SORT_KEY = 'dotxpm-contacts-sort'
const INVERT_KEY = 'dotxpm-contacts-sort-inverted'

/**
 * The orders the list can take, inside each organisation when grouped: alphabetical, or by
 * last contact, the most recent first and those never contacted last. Ties go by name.
 * Inverted, the whole order turns around: Z–A, or the longest without contact first.
 */
const SORTS: { id: ContactSort; label: MessageKey; compare: (a: ContactEntry, b: ContactEntry) => number }[] = [
  { id: 'name', label: 'people.sort.name', compare: () => 0 },
  { id: 'recent', label: 'people.sort.recent', compare: (a, b) => newestFirst(a.lastContact, b.lastContact) }
]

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
  let grouping: ContactGrouping = app.loadLocalStorage(GROUP_KEY) === 'organisation' ? 'organisation' : 'none'
  const savedSort: unknown = app.loadLocalStorage(SORT_KEY)
  let sort = SORTS.find((option) => option.id === savedSort) ?? SORTS[0]
  let inverted = app.loadLocalStorage(INVERT_KEY) === 'true'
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
    const shown = contacts
      .filter(
        (c) =>
          test(c, now) &&
          (!q || nameKey([c.name, c.organisation, ...Object.values(c.fm).map(asText)].join(' ')).includes(q))
      )
      .sort((a, b) => (sort.compare(a, b) || a.name.localeCompare(b.name)) * (inverted ? -1 : 1))
    if (!shown.length) {
      listEl.createDiv({
        cls: 'pmc-empty',
        text: query || active !== 'all' ? t('people.noMatch') : t('people.noContacts')
      })
    } else {
      renderList(listEl, actions, shown, grouping, sort.id, inverted, now)
    }
  }

  searchBox(bar, query, (value) => {
    query = value
    draw()
  })
  dropdown<ContactGrouping>(
    bar,
    t('header.group'),
    [
      { id: 'none', label: t('people.list') },
      { id: 'organisation', label: t('people.byOrganisation') }
    ],
    grouping,
    (id) => {
      grouping = id
      app.saveLocalStorage(GROUP_KEY, id)
      draw()
    }
  )
  dropdown<ContactSort>(
    bar,
    t('header.sort'),
    SORTS.map((option) => ({ id: option.id, label: t(option.label) })),
    sort.id,
    (id) => {
      sort = SORTS.find((option) => option.id === id) ?? SORTS[0]
      app.saveLocalStorage(SORT_KEY, sort.id)
      draw()
    }
  )
  const invert = bar.createEl('button', { cls: 'pmc-btn pmc-btn-icon clickable-icon' })
  const showDirection = (): void => {
    invert.empty()
    setIcon(invert, inverted ? 'arrow-up-wide-narrow' : 'arrow-down-wide-narrow')
    invert.setAttr('aria-label', t(inverted ? 'people.sort.inverted' : 'people.sort.invert'))
    invert.toggleClass('is-active', inverted)
  }
  showDirection()
  invert.addEventListener('click', () => {
    inverted = !inverted
    app.saveLocalStorage(INVERT_KEY, String(inverted))
    showDirection()
    draw()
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
  order: ContactSort,
  inverted: boolean,
  now: string
): void {
  if (grouping === 'none') {
    rows(card(parent, t('shell.contacts')), actions, contacts, now, true)
    return
  }
  // The organisations follow the same order as the people in them, inverted or not: A–Z by
  // name, or the most recently contacted first. People with no organisation come last always.
  interface Group {
    label: string
    open?: { text: string; onClick: () => void }
    items: ContactEntry[]
  }
  const groups = new Map<string, Group>()
  for (const contact of contacts) {
    const { clientPath, orgPath, organisation } = contact
    const key = clientPath ?? orgPath ?? (organisation ? `text:${nameKey(organisation)}` : '')
    let group = groups.get(key)
    if (!group) {
      group = { label: organisation, items: [] }
      if (clientPath) {
        group.open = { text: t('people.openClient'), onClick: () => actions.openClient(clientPath) }
      } else if (orgPath) {
        group.open = { text: t('people.openOrg'), onClick: () => actions.openOrg(orgPath) }
      }
      groups.set(key, group)
    }
    group.items.push(contact)
  }
  // A group's last contact is its most recent person's.
  const latest = (group: Group): string => (order === 'recent' ? latestDate(group.items.map((c) => c.lastContact)) : '')
  const ordered = [...groups.values()].sort(
    (a, b) =>
      Number(!a.label) - Number(!b.label) ||
      (newestFirst(latest(a), latest(b)) || a.label.localeCompare(b.label)) * (inverted ? -1 : 1)
  )
  for (const group of ordered) {
    const body = card(parent, `${group.label || t('people.noOrganisation')} — ${group.items.length}`, group.open)
    rows(body, actions, group.items, now, false)
  }
}

/** One row per person. In the plain list their organisation has a column; grouped, the card says it. */
function rows(
  parent: HTMLElement,
  actions: PeopleActions,
  contacts: ContactEntry[],
  now: string,
  orgColumn: boolean
): void {
  for (const contact of contacts) {
    const row = parent.createDiv(`pmc-person${orgColumn ? ' pmc-person-with-org' : ''}`)
    bindOpen(row, (inTab) => actions.openContact(contact.path, inTab), 'a')
    new Avatar(row.createDiv('pmc-person-avatar')).setName(contact.name)

    const main = row.createDiv('pmc-person-main')
    main.createDiv({ cls: 'pmc-person-name', text: contact.name })
    const role = asText(contact.fm.functie)
    if (role) main.createDiv({ cls: 'pmc-person-sub', text: role })
    if (orgColumn) organisationLink(row.createDiv('pmc-person-organisation'), contact, actions)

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

/** A labelled dropdown in the page header. */
function dropdown<T extends string>(
  bar: HTMLElement,
  label: string,
  options: { id: T; label: string }[],
  value: T,
  onChange: (id: T) => void
): void {
  const select = bar.createEl('select', { cls: 'dropdown pmc-header-select', attr: { 'aria-label': label } })
  for (const option of options) {
    select.createEl('option', { value: option.id, text: option.label }).selected = option.id === value
  }
  select.addEventListener('change', () => {
    const picked = options.find((option) => option.id === select.value)
    if (picked) onChange(picked.id)
  })
}
