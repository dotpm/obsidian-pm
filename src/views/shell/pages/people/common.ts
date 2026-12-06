import type { Component, TFile } from 'obsidian'
import type PMPlugin from '#main'
import {
  asList,
  asText,
  daysBetween,
  displayName,
  type Frontmatter,
  formatDateShort,
  isCold,
  nameKey,
  PHASES,
  phaseIndex,
  phaseName,
  t,
  today
} from '@dotpm/core'
import { Avatar, bindOpen, safeAsync, SearchBox } from '@dotpm/ui'
import { promptText } from '#ui/ModalFactory'
import type { ContactEntry } from '../../../../people/PeopleIndex'
import { createContact } from '../../../../people/peopleOps'
import { DetachedLeaf } from '../../detachedLeaf'
import { card, type CardLink, pageHeader } from '../shared'

export interface PeopleActions {
  openClient: (path: string, inTab?: boolean) => void
  openContact: (path: string, inTab?: boolean) => void
  openOrg: (path: string, inTab?: boolean) => void
  openContacts: () => void
  /** A client's or org's tasks, on the work page. */
  openTasks: (path: string, inTab?: boolean) => void
  /** A client's or org's meetings: its tasks, filtered to type Meeting. */
  openMeetings: (path: string, inTab?: boolean) => void
  openNote: (path: string) => void
  /** A task's page in the shell, or its own tab on a middle click. */
  openTask: (path: string, inTab?: boolean) => void
}

/** What a People page gets from the shell. */
export interface PeopleContext {
  plugin: PMPlugin
  actions: PeopleActions
  /** Owns what the page registers, and is unloaded when the shell moves on. */
  component: Component
  alive: () => boolean
  /** Draws the whole page again. */
  redraw: () => void
}

/** Redraws when the people index changes, for as long as the page lives. */
export function followPeople(ctx: PeopleContext, redraw: () => void): void {
  ctx.component.register(ctx.plugin.people.onChange(() => ctx.alive() && redraw()))
}

/** "today", "3d ago", "5w ago", or the date itself when older than a few months. */
function sinceLabel(iso: string): string {
  if (!iso) return '—'
  const days = daysBetween(iso, today().toString())
  if (days <= 0) return days === 0 ? t('people.today') : formatDateShort(iso)
  if (days < 14) return t('people.daysAgo', { count: days })
  if (days < 90) return t('people.weeksAgo', { count: Math.round(days / 7) })
  return formatDateShort(iso)
}

/** The last contact, orange once it has gone cold. */
export function lastContactCell(parent: HTMLElement, iso: string): void {
  const cold = isCold(iso, today().toString())
  parent.createSpan({ cls: `pmc-since${cold ? ' is-cold' : ''}${iso ? '' : ' is-none'}`, text: sinceLabel(iso) })
}

export function isDecider(contact: ContactEntry): boolean {
  return asText(contact.fm.rol_beslissing) === 'Beslisser'
}

/** A client's or org's kind and town, such as `Kunstacademie · Eeklo` or `Bedrijf · Gent`. */
export function kindAndTown(fm: Frontmatter): string {
  return [asText(fm.klanttype) || asText(fm.orgtype), asText(fm.gemeente)].filter(Boolean).join(' · ')
}

/** Whether a client or org matches a list page's search: its name, any property, or anyone there. */
export function matchesQuery(
  plugin: PMPlugin,
  entry: { path: string; name: string; fm: Frontmatter },
  q: string
): boolean {
  const people = plugin.people.contactsOf(entry.path).map((c) => c.name)
  return nameKey([entry.name, ...Object.values(entry.fm).map(asText), ...people].join(' ')).includes(q)
}

/** One person in a client's or org's People card: avatar, name, function, last contact. */
export function personRow(parent: HTMLElement, actions: PeopleActions, person: ContactEntry): void {
  const row = parent.createDiv('pmc-person pmc-person-compact')
  bindOpen(row, (inTab) => actions.openContact(person.path, inTab))
  new Avatar(row.createDiv('pmc-person-avatar')).setName(person.name)
  const main = row.createDiv('pmc-person-main')
  main.createDiv({ cls: 'pmc-person-name', text: person.name })
  const job = asText(person.fm.functie)
  if (job) main.createDiv({ cls: 'pmc-person-sub', text: job })
  lastContactCell(row.createDiv('pmc-person-since'), person.lastContact)
}

/**
 * The header links of a client's or org's People card: "+ Contact", which asks a name,
 * makes the contact there and opens it, and the way to the Contacts page.
 */
export function peopleCardLinks(ctx: PeopleContext, path: string, name: string): CardLink[] {
  const { plugin, actions } = ctx
  const add = safeAsync(async () => {
    const contactName = await promptText(
      plugin.app,
      t('people.newContactAt', { client: name }),
      t('people.contactName')
    )
    if (!contactName) return
    const contact = await createContact(plugin, contactName, path)
    plugin.people.refresh()
    actions.openContact(contact.path)
  })
  return [
    { text: `+ ${t('people.contact')}`, onClick: add, action: true },
    { text: t('shell.contacts'), onClick: actions.openContacts }
  ]
}

/** Seven small steps, filled up to the phase, then the phase's name. */
export function phaseMeter(parent: HTMLElement, phase: string | null): void {
  const el = parent.createDiv('pmc-phase')
  const at = phaseIndex(phase)
  const steps = el.createDiv('pmc-phase-steps')
  for (let i = 0; i < PHASES.length; i++) steps.createSpan({ cls: `pmc-phase-step${i <= at ? ' is-on' : ''}` })
  el.createSpan({
    cls: `pmc-phase-label${at < 0 && phase ? ' is-out' : ''}`,
    text: phase ? phaseName(phase) : t('people.noPhase')
  })
}

/** The team members following something up, as small avatars. */
export function ownerAvatars(parent: HTMLElement, raw: unknown): void {
  const el = parent.createSpan('pmc-owners')
  for (const owner of asList(raw)) new Avatar(el).setName(displayName(owner)).setSize('sm')
}

/** "Role · Organisation", the organisation a link to its client or org page when it is one. */
export function roleAndOrg(parent: HTMLElement, contact: ContactEntry, actions: PeopleActions): void {
  const role = asText(contact.fm.functie)
  if (role) parent.createSpan({ text: role })
  if (role && contact.organisation) parent.createSpan({ text: ' · ' })
  organisationLink(parent, contact, actions)
}

/** Where someone works: a link to its client or org page when it is one, else the name as written. */
export function organisationLink(parent: HTMLElement, contact: ContactEntry, actions: PeopleActions): void {
  const { clientPath, orgPath } = contact
  if (clientPath || orgPath) {
    const link = parent.createEl('a', { cls: 'pmc-person-org', text: contact.organisation })
    link.addEventListener('click', (e) => {
      e.stopPropagation()
      if (clientPath) actions.openClient(clientPath)
      else if (orgPath) actions.openOrg(orgPath)
    })
  } else if (contact.organisation) {
    parent.createSpan({ text: contact.organisation })
  }
}

/** The search in a list page's header, the same one the task views use. */
export function searchBox(parent: HTMLElement, value: string, onChange: (query: string) => void): void {
  new SearchBox(parent, {
    value,
    label: t('header.search'),
    placeholder: t('header.search'),
    clearLabel: t('common.clear'),
    onChange
  })
}

export interface DetailLayout {
  file: TFile
  bar: HTMLElement
  title: HTMLElement
  /** Under the title, for role, organisation and the like. */
  text: HTMLElement
  subtitle: HTMLElement
  body: HTMLElement
  left: HTMLElement
  right: HTMLElement
}

/**
 * A client or contact page: header with Back, two columns, and the note's own editor at the
 * foot of the left column. Null, with a line saying so, when the note is gone.
 */
export function detailLayout(
  parent: HTMLElement,
  ctx: PeopleContext,
  path: string,
  eyebrow: string,
  name: string | undefined,
  onBack: () => void
): (DetailLayout & { finish: () => void }) | null {
  const { plugin, actions } = ctx
  const { actions: bar, title, text } = pageHeader(parent, eyebrow, name ?? t('shell.nothingHere'), undefined, onBack)
  const subtitle = text.createDiv('pmc-subtitle')
  const body = parent.createDiv('pmc-page-body pmc-home pmc-detail')
  const file = plugin.app.vault.getFileByPath(path)
  if (!name || !file) {
    // A note made a moment ago is there before Obsidian has read its properties. The page
    // waits for it and draws itself once the people index knows it.
    body.createDiv({ cls: 'pmc-empty', text: file ? t('people.loading') : t('people.missing') })
    if (file) followPeople(ctx, ctx.redraw)
    return null
  }
  const left = body.createDiv('pmc-col')
  const right = body.createDiv('pmc-col')
  return {
    file,
    bar,
    title,
    text,
    subtitle,
    body,
    left,
    right,
    // Called once the page has put its own cards in the left column.
    finish: () => {
      const host = card(left, t('people.notes'), { text: t('people.openNote'), onClick: () => actions.openNote(path) })
      host.addClass('pmc-note-editor-host')
      void embedNote(host, plugin, file, ctx.component, ctx.alive)
    }
  }
}

/**
 * Draws the property-built parts now, and again when the index changes. A redraw waits
 * while a picker is open or a field is being typed in, so nothing is pulled from under it.
 */
export function drawAndFollow(ctx: PeopleContext, body: HTMLElement, draw: () => void): void {
  draw()
  const redraw = (): void => {
    if (!ctx.alive()) return
    if (isBusy(body)) window.setTimeout(redraw, 600)
    else draw()
  }
  followPeople(ctx, redraw)
}

/**
 * The note's body in Obsidian's own live-preview editor, inside the page. The properties
 * block is hidden, since the page shows them as fields.
 */
async function embedNote(
  host: HTMLElement,
  plugin: PMPlugin,
  file: TFile,
  component: Component,
  alive: () => boolean
): Promise<void> {
  const leaf = new DetachedLeaf(plugin.app)
  component.register(() => leaf.detach())
  await leaf.openFile(file, { state: { mode: 'source', source: false }, active: false })
  if (!alive()) return
  host.appendChild(leaf.view.containerEl)
}

/** Whether a redraw now would pull something out from under the reader: an open picker or a field being typed in. */
function isBusy(container: HTMLElement): boolean {
  const doc = container.ownerDocument
  if (doc.querySelector('.pm-pop')) return true
  const active = doc.activeElement
  return !!active && container.contains(active) && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')
}

export { phaseName }
