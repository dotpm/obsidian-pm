import { type App, Modal, Notice, Setting } from 'obsidian'
import type PMPlugin from '#main'
import { CHANNELS, displayName, t, today } from '@dotpm/core'
import { safeAsync } from '@dotpm/ui'
import { createLinkedTask, followUpProject, logContact, meetingsProject } from './peopleOps'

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
): Promise<boolean> {
  const projectPath = await followUpProject(plugin, target)
  if (!projectPath) {
    new Notice(t('people.noFollowUpProject'))
    return false
  }
  await createLinkedTask(plugin, {
    projectPath,
    title,
    due,
    assignees: by ? [by] : [],
    client: target.clientPath,
    people: target.kind === 'contact' ? { contacten: [target.path] } : {}
  })
  return true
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

/** A task about a person or client, on one of us. */
export class FollowUpModal extends PeopleModal {
  private title = ''
  private due = ''

  constructor(
    app: App,
    plugin: PMPlugin,
    private target: PersonTarget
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
      return !!title && createFollowUp(this.plugin, this.target, title, this.due, this.by)
    })
  }
}

/**
 * A meeting: a milestone in the meetings project, on the day it happens, with the client
 * and who attends written on it. Opens it after, for the agenda.
 */
export class MeetingModal extends PeopleModal {
  private title: string
  private date = today().toString()
  private ours: Set<string>
  private attending: Set<string>

  constructor(
    app: App,
    plugin: PMPlugin,
    private clientPath: string | null,
    private people: PersonTarget[],
    preselected: string[],
    name: string
  ) {
    super(app, plugin)
    this.title = `Meeting - ${name}`
    this.ours = new Set(this.members)
    this.attending = new Set(preselected)
  }

  onOpen(): void {
    this.setTitle(t('people.meeting.title'))
    const el = this.contentEl
    new Setting(el)
      .setName(t('people.meeting.name'))
      .addText((text) => text.setValue(this.title).onChange((v) => (this.title = v)))
    dateInput(new Setting(el).setName(t('people.log.date')), this.date, (v) => (this.date = v))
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

  private async save(): Promise<boolean> {
    const projectPath = meetingsProject(this.plugin)
    if (!projectPath) {
      new Notice(t('people.noMeetingsProject'))
      return false
    }
    const file = await createLinkedTask(this.plugin, {
      projectPath,
      title: this.title.trim() || t('people.meeting.title'),
      type: 'milestone',
      due: this.date,
      assignees: [...this.ours],
      client: this.clientPath,
      people: { aanwezigen: [...this.attending] }
    })
    if (file) await this.plugin.router.openTask({ filePath: file.path })
    return !!file
  }
}
