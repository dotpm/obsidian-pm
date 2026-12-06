import { setIcon } from 'obsidian'
import { asText, CONTACT_FIELD_GROUPS, t } from '@dotpm/core'
import { reachHref, renderFieldGroups } from '../../../../people/fieldControls'
import {
  AddToMeetingModal,
  FollowUpModal,
  LogContactModal,
  MeetingModal,
  type PersonTarget
} from '../../../../people/PeopleModals'
import { card } from '../shared'
import { renderActivity, renderUpcoming } from './activityCards'
import { detailLayout, drawAndFollow, type PeopleContext, roleAndOrg } from './common'

/**
 * One contact: how to reach them, where they work, what is planned with them and what
 * already happened, their details and their note.
 */
export function renderContactPage(parent: HTMLElement, ctx: PeopleContext, path: string, onBack: () => void): void {
  const { plugin, actions } = ctx
  const initial = plugin.people.contact(path)
  const page = detailLayout(parent, ctx, path, t('people.contact'), initial?.name, onBack)
  if (!page) return
  const { bar, title, text, subtitle, body, left, right } = page
  const row = text.createDiv('pmc-subtitle-row')
  row.appendChild(subtitle)
  const reach = row.createDiv('pmc-reach')
  const upcomingSlot = left.createDiv()
  const activitySlot = left.createDiv()
  page.finish()
  const detailsSlot = right.createDiv()

  const target = (): PersonTarget => {
    const contact = plugin.people.contact(path)
    return { path, label: contact?.name ?? '', clientPath: contact?.clientPath ?? null, kind: 'contact' }
  }
  const addTask = (): void => new FollowUpModal(plugin.app, plugin, target(), actions.openTask).open()
  bar.createEl('button', { cls: 'pmc-btn', text: `+ ${t('people.task.button')}` }).addEventListener('click', addTask)
  bar.createEl('button', { cls: 'pmc-btn', text: t('people.meeting.button') }).addEventListener('click', () => {
    const me = target()
    const contact = plugin.people.contact(path)
    const clientPath = me.clientPath
    const at = contact?.clientPath ?? contact?.orgPath
    // Everyone at their school or org is offered, with this person already ticked.
    const colleagues = at ? plugin.people.contactsOf(at) : []
    const people: PersonTarget[] = colleagues.length
      ? colleagues.map((c) => ({ path: c.path, label: c.name, clientPath, kind: 'contact' }))
      : [me]
    const name = (at && contact?.organisation) || me.label
    new MeetingModal(plugin.app, plugin, me, people, [path], name, actions.openTask).open()
  })
  bar.createEl('button', { cls: 'pmc-btn', text: t('people.addToMeeting.button') }).addEventListener('click', () => {
    new AddToMeetingModal(plugin.app, plugin, path).open()
  })
  bar
    .createEl('button', { cls: 'pmc-btn pmc-btn-primary', text: t('people.log.button') })
    .addEventListener('click', () => {
      new LogContactModal(plugin.app, plugin, [target()]).open()
    })

  drawAndFollow(ctx, body, () => {
    const contact = plugin.people.contact(path)
    if (!contact) return
    title.setText(contact.name)
    subtitle.empty()
    roleAndOrg(subtitle, contact, actions)

    reach.empty()
    for (const field of CONTACT_FIELD_GROUPS[0].fields) {
      const value = asText(contact.fm[field.key])
      const link = reachHref(field.kind, value)
      if (!link) continue
      const a = reach.createEl('a', { cls: 'pmc-reach-link', href: link.href, attr: { 'aria-label': value } })
      // Obsidian's icon set has no brand icons, so LinkedIn gets the plain link icon.
      setIcon(a.createSpan('pmc-btn-icon-glyph'), link.icon)
      a.createSpan({ text: field.key === 'linkedin' ? 'LinkedIn' : value })
    }

    const tasks = plugin.people.tasksOfContact(path)
    for (const slot of [upcomingSlot, activitySlot, detailsSlot]) slot.empty()
    renderUpcoming(upcomingSlot, plugin, actions, tasks, contact.clientPath ?? contact.orgPath, addTask)
    renderActivity(
      activitySlot,
      plugin,
      actions,
      { logs: [{ path }], tasks, mentions: plugin.people.mentionsOf(path) },
      ctx.alive,
      contact.clientPath ?? contact.orgPath
    )
    renderFieldGroups(card(detailsSlot, t('people.details')), plugin, path, contact.fm, CONTACT_FIELD_GROUPS)
  })
}
