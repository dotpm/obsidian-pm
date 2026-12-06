import { ORG_FIELD_GROUPS, t } from '@dotpm/core'
import { bindOpen } from '@dotpm/ui'
import { renderFieldGroups } from '../../../../people/fieldControls'
import { FollowUpModal, LogContactModal, MeetingModal, type PersonTarget } from '../../../../people/PeopleModals'
import { card } from '../shared'
import { renderActivity, renderUpcoming } from './activityCards'
import { addContactButton, detailLayout, drawAndFollow, kindAndTown, type PeopleContext, personRow } from './common'

/** One org: who we know there, what is coming up and what happened, its details, and its note. */
export function renderOrgPage(parent: HTMLElement, ctx: PeopleContext, path: string, onBack: () => void): void {
  const { plugin, actions } = ctx
  const initial = plugin.people.org(path)
  const page = detailLayout(parent, ctx, path, t('people.org'), initial?.name, onBack)
  if (!page) return
  const { bar, title, subtitle, body, left, right } = page
  const peopleSlot = left.createDiv()
  const upcomingSlot = left.createDiv()
  const activitySlot = left.createDiv()
  page.finish()
  const detailsSlot = right.createDiv()

  const name = (): string => plugin.people.org(path)?.name ?? ''
  const self = (label: string): PersonTarget => ({ path, label, clientPath: null, kind: 'org' })
  const contactTargets = (): PersonTarget[] =>
    plugin.people.contactsOf(path).map((c) => ({ path: c.path, label: c.name, clientPath: null, kind: 'contact' }))

  const tasks = bar.createEl('button', { cls: 'pmc-btn', text: t('people.tasks') })
  bindOpen(tasks, (inTab) => actions.openTasks(path, inTab))
  bar.createEl('button', { cls: 'pmc-btn', text: `+ ${t('people.task.button')}` }).addEventListener('click', () => {
    new FollowUpModal(plugin.app, plugin, self(name())).open()
  })
  bar.createEl('button', { cls: 'pmc-btn', text: t('people.meeting.button') }).addEventListener('click', () => {
    new MeetingModal(plugin.app, plugin, null, contactTargets(), [], name()).open()
  })
  bar.createEl('button', { cls: 'pmc-btn', text: t('people.log.button') }).addEventListener('click', () => {
    // The org itself comes last, for a touch with nobody in particular.
    const general = self(t('people.log.general', { client: name() }))
    new LogContactModal(plugin.app, plugin, [...contactTargets(), general]).open()
  })
  addContactButton(bar, ctx, path, name)

  drawAndFollow(ctx, body, () => {
    const org = plugin.people.org(path)
    if (!org) return
    title.setText(org.name)
    subtitle.setText(kindAndTown(org.fm))
    const people = plugin.people.contactsOf(path)
    const linked = plugin.people.tasksOf(path)
    for (const slot of [peopleSlot, upcomingSlot, activitySlot, detailsSlot]) slot.empty()

    const peopleCard = card(peopleSlot, `${t('people.peopleAt')} — ${people.length}`)
    if (!people.length) peopleCard.createDiv({ cls: 'pmc-empty', text: t('people.nobodyYet', { client: org.name }) })
    for (const person of people) personRow(peopleCard, actions, person)

    renderUpcoming(upcomingSlot, plugin, actions, linked)
    renderActivity(
      activitySlot,
      plugin,
      actions,
      {
        logs: [{ path }, ...people.map((p) => ({ path: p.path, label: p.name }))],
        tasks: linked,
        mentions: plugin.people.mentionsOf(path)
      },
      ctx.alive
    )
    renderFieldGroups(card(detailsSlot, t('people.details')), plugin, path, org.fm, ORG_FIELD_GROUPS)
  })
}
