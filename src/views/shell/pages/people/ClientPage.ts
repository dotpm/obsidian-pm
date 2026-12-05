import type PMPlugin from '#main'
import {
  ALL_PHASES,
  asText,
  CLIENT_FIELD_GROUPS,
  DECISION_ROLES,
  PHASE_LOST,
  PHASE_ON_HOLD,
  PHASES,
  phaseIndex,
  t
} from '@dotpm/core'
import { Avatar, bindOpen, safeAsync } from '@dotpm/ui'
import { promptText } from '#ui/ModalFactory'
import type { ClientEntry, ContactEntry } from '../../../../people/PeopleIndex'
import { renderFieldGroups } from '../../../../people/fieldControls'
import { LogContactModal, MeetingModal, type PersonTarget } from '../../../../people/PeopleModals'
import { createContact, setField } from '../../../../people/peopleOps'
import { card } from '../shared'
import { renderActivity, renderUpcoming } from './activityCards'
import {
  clientSubtitle,
  detailLayout,
  drawAndFollow,
  isDecider,
  lastContactCell,
  type PeopleActions,
  type PeopleContext,
  phaseName
} from './common'

/**
 * One client: where it stands in the pipeline, who we know there and what each of them
 * decides, what is coming up and what happened, its details, and its note.
 */
export function renderClientPage(parent: HTMLElement, ctx: PeopleContext, path: string, onBack: () => void): void {
  const { plugin, actions } = ctx
  const initial = plugin.people.client(path)
  const page = detailLayout(parent, ctx, path, t('people.client'), initial?.name, onBack)
  if (!page) return
  const { bar, title, subtitle, body, left, right } = page
  const pipelineSlot = left.createDiv()
  const peopleSlot = left.createDiv()
  const upcomingSlot = left.createDiv()
  const activitySlot = left.createDiv()
  page.finish()
  const detailsSlot = right.createDiv()

  const name = (): string => plugin.people.client(path)?.name ?? ''
  const contactTargets = (): PersonTarget[] =>
    plugin.people.contactsOf(path).map((c) => ({ path: c.path, label: c.name, clientPath: path, kind: 'contact' }))

  if (initial?.isProject) {
    const tasks = bar.createEl('button', { cls: 'pmc-btn', text: t('people.tasks') })
    bindOpen(tasks, (inTab) => actions.openTasks(path, inTab))
  }
  bar.createEl('button', { cls: 'pmc-btn', text: t('people.meeting.button') }).addEventListener('click', () => {
    new MeetingModal(plugin.app, plugin, path, contactTargets(), [], name()).open()
  })
  bar.createEl('button', { cls: 'pmc-btn', text: t('people.log.button') }).addEventListener('click', () => {
    // The school itself comes last, for a touch with nobody in particular.
    const general: PersonTarget = {
      path,
      label: t('people.log.general', { client: name() }),
      clientPath: path,
      kind: 'client'
    }
    new LogContactModal(plugin.app, plugin, [...contactTargets(), general]).open()
  })
  bar.createEl('button', { cls: 'pmc-btn pmc-btn-primary', text: `+ ${t('people.contact')}` }).addEventListener(
    'click',
    safeAsync(async () => {
      const contactName = await promptText(
        plugin.app,
        t('people.newContactAt', { client: name() }),
        t('people.contactName')
      )
      if (!contactName) return
      const contact = await createContact(plugin, contactName, path)
      plugin.people.refresh()
      actions.openContact(contact.path)
    })
  )

  drawAndFollow(ctx, body, () => {
    const client = plugin.people.client(path)
    if (!client) return
    title.setText(client.name)
    subtitle.setText(clientSubtitle(client.fm))
    const people = plugin.people.contactsOf(path)
    const tasks = plugin.people.tasksOfClient(path)
    for (const slot of [pipelineSlot, peopleSlot, upcomingSlot, activitySlot, detailsSlot]) slot.empty()
    renderPipeline(pipelineSlot, plugin, client)
    renderPeople(peopleSlot, actions, client, people)
    renderUpcoming(upcomingSlot, plugin, actions, tasks)
    renderActivity(
      activitySlot,
      plugin,
      actions,
      {
        logs: [{ path }, ...people.map((p) => ({ path: p.path, label: p.name }))],
        // The client's own project tasks are its pipeline checklist; only tasks tied to it by name count here.
        tasks: tasks.filter((task) => task.clientPaths.includes(path) || task.contactPaths.length > 0),
        mentions: plugin.people.mentionsOf(path)
      },
      ctx.alive
    )
    renderFieldGroups(card(detailsSlot, t('people.details')), plugin, path, client.fm, CLIENT_FIELD_GROUPS)
  })
}

/** The phases as steps to click, then the two ways out of the pipeline. */
function renderPipeline(parent: HTMLElement, plugin: PMPlugin, client: ClientEntry): void {
  const body = card(parent, t('people.pipeline'))
  const at = phaseIndex(client.phase)
  const steps = body.createDiv('pmc-stepper')
  const set = (phase: string): void => safeAsync(() => setField(plugin.app, client.path, 'fase', phase))()
  PHASES.forEach((phase, i) => {
    const step = steps.createEl('button', {
      cls: `pmc-step${i < at ? ' is-done' : ''}${i === at ? ' is-current' : ''}`,
      attr: { 'aria-label': phase }
    })
    step.createSpan({ cls: 'pmc-step-num', text: String(i) })
    step.createSpan({ cls: 'pmc-step-label', text: phaseName(phase) })
    step.addEventListener('click', () => set(phase))
  })
  const out = body.createDiv('pmc-step-out')
  for (const phase of [PHASE_ON_HOLD, PHASE_LOST]) {
    const button = out.createEl('button', {
      cls: `pmc-btn pmc-btn-small${client.phase === phase ? ' is-active' : ''}`,
      text: phase
    })
    button.addEventListener('click', () => set(client.phase === phase ? PHASES[0] : phase))
  }
  if (client.phase && !ALL_PHASES.includes(client.phase)) {
    out.createSpan({ cls: 'pmc-gap', text: t('people.unknownPhase', { phase: client.phase }) })
  }
}

/** Everyone we know at the client, by the part they play in deciding, with the gaps called out. */
function renderPeople(parent: HTMLElement, actions: PeopleActions, client: ClientEntry, people: ContactEntry[]): void {
  const hasDecider = people.some(isDecider)
  const body = card(parent, `${t('people.peopleAt')} — ${people.length}`, undefined, hasDecider ? undefined : 'amber')
  if (!hasDecider) body.createDiv({ cls: 'pmc-gap-row', text: t('people.noDecider') })
  if (!people.length) {
    body.createDiv({ cls: 'pmc-empty', text: t('people.nobodyYet', { client: client.name }) })
    return
  }
  for (const role of [...DECISION_ROLES, '']) {
    const inRole = people.filter((p) => {
      const value = asText(p.fm.rol_beslissing)
      return role ? value === role : !DECISION_ROLES.includes(value)
    })
    if (!inRole.length) continue
    body.createDiv({ cls: 'pmc-label-head', text: role || t('people.noRole') })
    for (const person of inRole) {
      const row = body.createDiv('pmc-person pmc-person-compact')
      bindOpen(row, (inTab) => actions.openContact(person.path, inTab))
      new Avatar(row.createDiv('pmc-person-avatar')).setName(person.name)
      const main = row.createDiv('pmc-person-main')
      main.createDiv({ cls: 'pmc-person-name', text: person.name })
      const job = asText(person.fm.functie)
      if (job) main.createDiv({ cls: 'pmc-person-sub', text: job })
      lastContactCell(row.createDiv('pmc-person-since'), person.lastContact)
    }
  }
}
