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
  PHASES,
  phaseIndex,
  t,
  today
} from '@dotpm/core'
import { Avatar, SearchBox } from '@dotpm/ui'
import type { ContactEntry } from '../../../../people/PeopleIndex'
import { DetachedLeaf } from '../../detachedLeaf'
import { card, pageHeader } from '../shared'

export interface PeopleActions {
  openClient: (path: string, inTab?: boolean) => void
  openContact: (path: string, inTab?: boolean) => void
  /** The client's tasks, on the work page. */
  openTasks: (path: string, inTab?: boolean) => void
  openNote: (path: string) => void
  openTask: (path: string) => void
}

/** What a People page gets from the shell. */
export interface PeopleContext {
  plugin: PMPlugin
  actions: PeopleActions
  /** Owns what the page registers, and is unloaded when the shell moves on. */
  component: Component
  alive: () => boolean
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

/** A phase without its number: `2. Verdieping` reads `Verdieping`. */
export function phaseName(phase: string): string {
  return phase.replace(/^\d\.\s*/, '')
}

export function isDecider(contact: ContactEntry): boolean {
  return asText(contact.fm.rol_beslissing) === 'Beslisser'
}

/** A client's kind and town, such as `DKO-academie · Eeklo`. */
export function clientSubtitle(fm: Frontmatter): string {
  return [asText(fm.klanttype), asText(fm.gemeente)].filter(Boolean).join(' · ')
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

/** "Role · Organisation", the organisation a link to its client page when it is one. */
export function roleAndOrg(parent: HTMLElement, contact: ContactEntry, actions: PeopleActions): void {
  const role = asText(contact.fm.functie)
  if (role) parent.createSpan({ text: role })
  if (role && contact.organisation) parent.createSpan({ text: ' · ' })
  const clientPath = contact.clientPath
  if (clientPath) {
    const link = parent.createEl('a', { cls: 'pmc-person-org', text: contact.organisation })
    link.addEventListener('click', (e) => {
      e.stopPropagation()
      actions.openClient(clientPath)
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
    body.createDiv({ cls: 'pmc-empty', text: t('people.missing') })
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
