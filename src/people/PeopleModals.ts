import { type App, FuzzySuggestModal, Modal, Notice, Setting, type TFile } from 'obsidian'
import type PMPlugin from '#main'
import { CHANNELS, displayName, formatDateShort, t, today } from '@dotpm/core'
import { safeAsync } from '@dotpm/ui'
import { addAttendees, createLinkedTask, followUpProject, knownFollowUpProject, logContact } from './peopleOps'

/** A note a touch or a task can be about: a contact, or a client or org when there is nobody to name. */
export interface PersonTarget {
  path: string
  label: string
  /** The client the person works at, or the client itself. */
  clientPath: string | null
  kind: 'contact' | 'client' | 'org'
}

const BY_KEY = 'dotxpm-log-by'
const CHANNEL_KEY = 'dotxpm-log-channel'

function dateInput(setting: Setting, value: string, onChange: (value: string) => void): void {
  setting.addText((text) => {
    text.inputEl.type = 'date'
    text.setValue(value).onChange(onChange)
  })
}

/** A task about a person, client or org, on one of us, in the project `followUpProject` picks. */
async function createFollowUp(
  plugin: PMPlugin,
  target: PersonTarget,
  title: string,
  due: string,
  by: string
): Promise<TFile | null> {
  const projectPath = await followUpProject(plugin, target)
  if (!projectPath) {
    new Notice(t('people.noFollowUpProject'))
    return null
  }
  return createLinkedTask(plugin, {
    projectPath,
    title,
    due,
    assignees: by ? [by] : [],
    client: target.clientPath,
    people: target.kind === 'contact' ? { contacten: [target.path] } : {}
  })
}

abstract class PeopleModal extends Modal {
  /** Which of us did it. Remembered, so the next one starts on the same person. */
  protected by: string

  constructor(
    app: App,
    protected plugin: PMPlugin,
    protected onDone?: () => void
  ) {
    super(app)
    const saved = app.loadLocalStorage(BY_KEY) as unknown
    this.by = this.members.find((m) => m === saved) ?? this.members[0] ?? ''
  }

  protected get members(): string[] {
    return this.plugin.settings.globalTeamMembers
  }

  protected memberDropdown(name: string): void {
    new Setting(this.contentEl).setName(name).addDropdown((d) => {
      for (const m of this.members) d.addOption(m, displayName(m))
      d.setValue(this.by).onChange((v) => {
        this.by = v
        this.app.saveLocalStorage(BY_KEY, v)
      })
    })
  }

  protected buttons(label: string, submit: () => Promise<boolean>): void {
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText(t('common.cancel')).onClick(() => this.close()))
      .addButton((b) =>
        b
          .setCta()
          .setButtonText(label)
          .onClick(
            safeAsync(async () => {
              b.setDisabled(true)
              if (!(await submit())) {
                b.setDisabled(false)
                return
              }
              this.close()
              this.onDone?.()
            })
          )
      )
  }

  onClose(): void {
    this.contentEl.empty()
  }
}

/**
 * Logs a touch: a line in the person's contact log, their last contact moved up, and
 * optionally the next step as a task on one of us.
 */
export class LogContactModal extends PeopleModal {
  private target: PersonTarget
  private date = today().toString()
  private channel: string
  private summary = ''
  private next = ''
  private nextDate = ''

  constructor(
    app: App,
    plugin: PMPlugin,
    private targets: PersonTarget[],
    selected?: string
  ) {
    super(app, plugin)
    this.target = targets.find((p) => p.path === selected) ?? targets[0]
    const channel = app.loadLocalStorage(CHANNEL_KEY) as unknown
    this.channel = CHANNELS.find((c) => c === channel) ?? CHANNELS[0]
  }

  onOpen(): void {
    this.setTitle(t('people.log.title'))
    const el = this.contentEl
    const withRow = new Setting(el).setName(t('people.log.with'))
    if (this.targets.length > 1) {
      withRow.addDropdown((d) => {
        for (const p of this.targets) d.addOption(p.path, p.label)
        d.setValue(this.target.path).onChange((path) => {
          this.target = this.targets.find((p) => p.path === path) ?? this.target
        })
      })
    } else {
      withRow.setDesc(this.target.label)
    }
    dateInput(new Setting(el).setName(t('people.log.date')), this.date, (v) => (this.date = v))
    this.memberDropdown(t('people.log.by'))
    new Setting(el).setName(t('people.log.channel')).addDropdown((d) => {
      for (const c of CHANNELS) d.addOption(c, c)
      d.setValue(this.channel).onChange((v) => (this.channel = v))
    })
    new Setting(el)
      .setName(t('people.log.summary'))
      .setClass('pmc-modal-textarea')
      .addTextArea((text) => {
        text.setPlaceholder(t('people.log.summaryPlaceholder')).onChange((v) => (this.summary = v))
        window.setTimeout(() => text.inputEl.focus(), 0)
      })
    new Setting(el).setName(t('people.log.next')).setHeading()
    new Setting(el)
      .setName(t('people.log.nextAction'))
      .setDesc(t('people.log.nextDesc'))
      .addText((text) => text.setPlaceholder(t('people.log.nextPlaceholder')).onChange((v) => (this.next = v)))
    dateInput(new Setting(el).setName(t('people.log.nextDate')), '', (v) => (this.nextDate = v))
    this.buttons(t('people.log.save'), () => this.save())
  }

  private async save(): Promise<boolean> {
    const summary = this.summary.trim()
    if (!summary || !this.date) {
      new Notice(t('people.log.needSummary'))
      return false
    }
    this.app.saveLocalStorage(CHANNEL_KEY, this.channel)
    await logContact(this.app, this.target.path, {
      date: this.date,
      who: displayName(this.by),
      channel: this.channel,
      summary
    })
    const next = this.next.trim()
    // The touch is logged either way; a follow-up that finds no project only says so.
    if (next) await createFollowUp(this.plugin, this.target, next, this.nextDate, this.by)
    new Notice(t('people.log.saved'))
    return true
  }
}

/** A task about a person, client or org, on one of us. Opens it after, with `openTask`. */
export class FollowUpModal extends PeopleModal {
  private title = ''
  private due = ''

  constructor(
    app: App,
    plugin: PMPlugin,
    private target: PersonTarget,
    private openTask: (path: string) => void
  ) {
    super(app, plugin)
  }

  onOpen(): void {
    this.setTitle(t('people.task.title', { name: this.target.label }))
    new Setting(this.contentEl).setName(t('people.task.what')).addText((text) => {
      text.onChange((v) => (this.title = v))
      window.setTimeout(() => text.inputEl.focus(), 0)
    })
    dateInput(new Setting(this.contentEl).setName(t('people.log.nextDate')), '', (v) => (this.due = v))
    this.memberDropdown(t('people.task.who'))
    this.buttons(t('people.create'), async () => {
      const title = this.title.trim()
      const file = title ? await createFollowUp(this.plugin, this.target, title, this.due, this.by) : null
      if (file) this.openTask(file.path)
      return !!file
    })
  }
}

/**
 * A meeting: a task of type Meeting, on the day it happens, in the project a follow-up for
 * `target` would go to, under one of its tasks if picked. The client and who attends are
 * written on it. Opens it after, with `openTask`, for the agenda.
 */
export class MeetingModal extends PeopleModal {
  private title: string
  private date = today().toString()
  private ours: Set<string>
  private attending: Set<string>
  private parentId = ''
  private time = ''
  private minutes = 60
  /** The project the parent choices come from, when it is known before saving. */
  private known: string | null

  constructor(
    app: App,
    plugin: PMPlugin,
    private target: PersonTarget,
    private people: PersonTarget[],
    preselected: string[],
    name: string,
    private openTask: (path: string) => void
  ) {
    super(app, plugin)
    this.title = `Meeting - ${name}`
    this.ours = new Set(this.members)
    this.attending = new Set(preselected)
    this.known = knownFollowUpProject(plugin, target)
  }

  onOpen(): void {
    this.setTitle(t('people.meeting.title'))
    const el = this.contentEl
    new Setting(el)
      .setName(t('people.meeting.name'))
      .addText((text) => text.setValue(this.title).onChange((v) => (this.title = v)))
    dateInput(new Setting(el).setName(t('people.log.date')), this.date, (v) => (this.date = v))
    new Setting(el).setName(t('people.meeting.time')).addText((text) => {
      text.inputEl.type = 'time'
      text.setValue(this.time).onChange((v) => (this.time = v))
    })
    new Setting(el).setName(t('people.meeting.minutes')).addText((text) => {
      text.inputEl.type = 'number'
      text.setValue(String(this.minutes)).onChange((v) => (this.minutes = Number(v) || 0))
    })
    const parents = this.parentChoices()
    if (parents.length) {
      new Setting(el).setName(t('people.meeting.parent')).addDropdown((d) => {
        d.addOption('', t('common.noParent'))
        for (const ref of parents) d.addOption(ref.id, ref.title)
        d.setValue(this.parentId).onChange((v) => (this.parentId = v))
      })
    }
    const toggles = (heading: string, items: { id: string; label: string }[], set: Set<string>): void => {
      if (!items.length) return
      new Setting(el).setName(heading).setHeading()
      for (const item of items) {
        new Setting(el)
          .setName(item.label)
          .addToggle((toggle) =>
            toggle.setValue(set.has(item.id)).onChange((on) => (on ? set.add(item.id) : set.delete(item.id)))
          )
      }
    }
    toggles(
      t('people.meeting.ours'),
      this.members.map((m) => ({ id: m, label: displayName(m) })),
      this.ours
    )
    toggles(
      t('people.meeting.theirs'),
      this.people.map((p) => ({ id: p.path, label: p.label })),
      this.attending
    )
    this.buttons(t('people.meeting.create'), () => this.save())
  }

  /** The open tasks of the project the meeting goes to, to put it under. */
  private parentChoices(): { id: string; title: string }[] {
    if (!this.known) return []
    return this.plugin.index
      .allTaskRefs()
      .filter((ref) => ref.projectPath === this.known && !ref.archived && !ref.completed)
      .sort((a, b) => a.title.localeCompare(b.title))
  }

  private async save(): Promise<boolean> {
    const projectPath = await followUpProject(this.plugin, this.target)
    if (!projectPath) {
      new Notice(t('people.noFollowUpProject'))
      return false
    }
    const file = await createLinkedTask(this.plugin, {
      projectPath,
      // The choices came from the known project; anywhere else the meeting starts at the top.
      parentId: projectPath === this.known ? this.parentId || null : null,
      title: this.title.trim() || t('people.meeting.title'),
      type: 'meeting',
      due: this.date,
      assignees: [...this.ours],
      client: this.target.clientPath,
      people: { aanwezigen: [...this.attending] },
      extra: { tijd: this.time || null, duur: this.time && this.minutes > 0 ? this.minutes : null }
    })
    if (file) this.openTask(file.path)
    return !!file
  }
}

interface MeetingChoice {
  path: string
  title: string
  date: string
  project: string
}

/**
 * Adds a contact to a meeting that already exists, such as one that happened before they
 * were a contact: they go on its attendees, and it counts as contact with them from then on.
 * Meetings at their client or org come first, newest first.
 */
export class AddToMeetingModal extends FuzzySuggestModal<MeetingChoice> {
  private choices: MeetingChoice[]

  constructor(
    app: App,
    private plugin: PMPlugin,
    private contactPath: string
  ) {
    super(app)
    this.setPlaceholder(t('people.addToMeeting.placeholder'))
    this.choices = this.meetings()
  }

  private meetings(): MeetingChoice[] {
    const { index, people } = this.plugin
    const contact = people.contact(this.contactPath)
    const home = contact?.clientPath ?? contact?.orgPath ?? null
    // Meetings they are on already, attending or named.
    const theirs = new Set(people.tasksOfContact(this.contactPath).map((task) => task.path))
    const choices: (MeetingChoice & { ours: boolean })[] = []
    for (const ref of index.allTaskRefs()) {
      if (ref.archived || ref.type !== 'meeting' || theirs.has(ref.path)) continue
      const project = ref.projectPath ? (index.projectRef(ref.projectPath)?.title ?? '') : ''
      choices.push({
        path: ref.path,
        title: ref.title,
        date: ref.due,
        project,
        ours: !!home && ref.projectPath === home
      })
    }
    choices.sort((a, b) => Number(b.ours) - Number(a.ours) || (b.date || '').localeCompare(a.date || ''))
    return choices
  }

  getItems(): MeetingChoice[] {
    return this.choices
  }

  getItemText(item: MeetingChoice): string {
    return [item.date ? formatDateShort(item.date) : '', item.title, item.project].filter(Boolean).join(' · ')
  }

  onChooseItem(item: MeetingChoice): void {
    safeAsync(async () => {
      const file = this.app.vault.getFileByPath(item.path)
      if (!file) return
      await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        addAttendees(this.app, fm, file.path, [this.contactPath])
      })
      new Notice(t('people.addToMeeting.done', { meeting: item.title }))
    })()
  }
}
