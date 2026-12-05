import { normalizePath, type App, type Plugin, type TFile } from 'obsidian'
import {
  type PMSettings,
  asDate,
  asList,
  asText,
  CLIENT_FLAG,
  CONTACT_FLAG,
  displayName,
  type Frontmatter,
  latestDate,
  nameKey,
  normalizePhase,
  today
} from '@dotpm/core'
import type { VaultIndex } from '#store'
import { refToPath } from '#store/refs'

export interface ClientEntry {
  path: string
  name: string
  fm: Frontmatter
  /** Whether the note is also a dotpm project, so it has tasks of its own. */
  isProject: boolean
  phase: string | null
  /** The newest touch with the school or anyone there. */
  lastContact: string
}

export interface ContactEntry {
  path: string
  name: string
  fm: Frontmatter
  /** The client `organisatie` points to, by link or by name. */
  clientPath: string | null
  /** The organisation as shown: the client's name, or the text written. */
  organisation: string
  /** The newest of: the logged last contact, a meeting they attended, a daily note naming them, a task about them done. */
  lastContact: string
  /** The soonest open task or coming meeting with them. */
  next: LinkedTask | null
}

/** A task tied to clients or contacts: by its links, or by living in a client's project. */
export interface LinkedTask {
  path: string
  title: string
  projectPath: string | null
  status: string
  done: boolean
  /** When it happens. A meeting happens on its due date; its start is when preparing began. */
  date: string
  completed: string
  /** A task with attendees, or any task in the meetings project. */
  meeting: boolean
  /** Still to do: open, and not a meeting whose day has passed. */
  upcoming: boolean
  /** A meeting whose day has come. */
  happened: boolean
  assignees: string[]
  clientPaths: string[]
  contactPaths: string[]
}

export interface Mention {
  date: string
  /** The daily note naming the person or client. */
  path: string
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/**
 * Every client and contact in the vault, found by their flag wherever they live, with the
 * tasks, meetings and daily notes that touch them. Built from the metadata cache and the
 * task index on first use and again after a change that concerns it, and only reports a
 * change when something the People pages show changed, so typing in a note's body does not
 * redraw them. With no page listening it does nothing until it is asked.
 */
export class PeopleIndex {
  private clientList: ClientEntry[] = []
  private contactList: ContactEntry[] = []
  private clientByPath = new Map<string, ClientEntry>()
  private contactByPath = new Map<string, ContactEntry>()
  private contactsByClient = new Map<string, ContactEntry[]>()
  private tasksByClient = new Map<string, LinkedTask[]>()
  private tasksByContact = new Map<string, LinkedTask[]>()
  private mentionsByPath = new Map<string, Mention[]>()
  private taskList: LinkedTask[] = []
  private dirty = true
  private signature = ''
  private handlers = new Set<() => void>()
  private timer: number | null = null

  constructor(
    private app: App,
    private tasks: VaultIndex,
    private settings: () => PMSettings
  ) {}

  register(plugin: Plugin): void {
    const changed = (): void => this.markDirty()
    // `resolve` comes once a changed note's links are known, which daily-note mentions need.
    plugin.registerEvent(
      this.app.metadataCache.on('resolve', (file) => {
        if (this.concerns(file)) this.markDirty()
      })
    )
    plugin.registerEvent(this.app.metadataCache.on('resolved', changed))
    plugin.registerEvent(this.app.metadataCache.on('deleted', changed))
    plugin.registerEvent(this.app.vault.on('rename', changed))
    plugin.register(this.tasks.onChange(changed))
    plugin.register(() => {
      if (this.timer !== null) window.clearTimeout(this.timer)
    })
  }

  onChange(handler: () => void): () => void {
    this.handlers.add(handler)
    return () => this.handlers.delete(handler)
  }

  clients(): ClientEntry[] {
    this.ensure()
    return this.clientList
  }

  contacts(): ContactEntry[] {
    this.ensure()
    return this.contactList
  }

  client(path: string): ClientEntry | null {
    this.ensure()
    return this.clientByPath.get(path) ?? null
  }

  contact(path: string): ContactEntry | null {
    this.ensure()
    return this.contactByPath.get(path) ?? null
  }

  contactsOf(clientPath: string): ContactEntry[] {
    this.ensure()
    return this.contactsByClient.get(clientPath) ?? []
  }

  /** Tasks and meetings tied to a client, its people, or living in its project, soonest first. */
  tasksOfClient(clientPath: string): LinkedTask[] {
    this.ensure()
    return this.tasksByClient.get(clientPath) ?? []
  }

  tasksOfContact(contactPath: string): LinkedTask[] {
    this.ensure()
    return this.tasksByContact.get(contactPath) ?? []
  }

  /** Daily notes naming a client or contact, newest first. */
  mentionsOf(path: string): Mention[] {
    this.ensure()
    return this.mentionsByPath.get(path) ?? []
  }

  /** Reads the vault again now, and tells the pages when anything they show changed. */
  refresh(): void {
    this.build()
    if (!this.handlers.size) return
    const signature = JSON.stringify([this.clientList, this.contactList, this.taskList, [...this.mentionsByPath]])
    if (signature === this.signature) return
    this.signature = signature
    for (const handler of this.handlers) handler()
  }

  private ensure(): void {
    if (this.dirty) this.build()
  }

  private markDirty(): void {
    this.dirty = true
    if (this.handlers.size) this.schedule()
  }

  /** A note that is, or was, a client or contact, or a daily note that could name one. */
  private concerns(file: TFile): boolean {
    if (this.clientByPath.has(file.path) || this.contactByPath.has(file.path)) return true
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter
    if (fm?.[CLIENT_FLAG] === true || fm?.[CONTACT_FLAG] === true) return true
    return file.path.startsWith(`${this.dailyFolder()}/`)
  }

  private dailyFolder(): string {
    return normalizePath(this.settings().dailyNotesFolder.trim() || 'Daily Notes')
  }

  private schedule(): void {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => {
      this.timer = null
      this.refresh()
    }, 150)
  }

  private build(): void {
    this.dirty = false
    const { metadataCache, vault } = this.app
    const clients: ClientEntry[] = []
    const contactNotes: { path: string; name: string; fm: Frontmatter }[] = []
    for (const file of vault.getMarkdownFiles()) {
      const fm = metadataCache.getFileCache(file)?.frontmatter
      if (!fm) continue
      if (fm[CLIENT_FLAG] === true) {
        clients.push({
          path: file.path,
          name: asText(fm.title) || file.basename,
          fm,
          isProject: fm['pm-project'] === true,
          phase: normalizePhase(fm.fase),
          lastContact: ''
        })
      }
      if (fm[CONTACT_FLAG] === true) contactNotes.push({ path: file.path, name: file.basename, fm })
    }
    clients.sort((a, b) => a.name.localeCompare(b.name))
    const clientByPath = new Map(clients.map((c) => [c.path, c]))
    const clientByName = new Map<string, ClientEntry>()
    for (const client of clients) {
      clientByName.set(nameKey(client.name), client)
      clientByName.set(nameKey(client.path.slice(client.path.lastIndexOf('/') + 1, -3)), client)
    }
    const contactPaths = new Set(contactNotes.map((c) => c.path))

    /** A link, or a client's name: the path of the client or contact it means. */
    const resolve = (raw: string, from: string): string | null => {
      const path = refToPath(this.app, raw, from)
      if (path) return clientByPath.has(path) || contactPaths.has(path) ? path : null
      return raw.startsWith('[[') ? null : (clientByName.get(nameKey(raw))?.path ?? null)
    }

    const contacts: ContactEntry[] = contactNotes.map(({ path, name, fm }) => {
      const raw = asText(Array.isArray(fm.organisatie) ? fm.organisatie[0] : fm.organisatie)
      const clientPath = raw ? resolve(raw, path) : null
      const client = clientPath ? (clientByPath.get(clientPath) ?? null) : null
      return {
        path,
        name,
        fm,
        clientPath: client?.path ?? null,
        organisation: client?.name ?? displayName(raw),
        lastContact: asDate(fm.laatste_contact),
        next: null
      }
    })
    contacts.sort((a, b) => a.name.localeCompare(b.name))
    const contactsByClient = new Map<string, ContactEntry[]>()
    for (const contact of contacts) if (contact.clientPath) push(contactsByClient, contact.clientPath, contact)

    // Tasks: tied by their links, or by living in a client's project.
    const now = today().toString()
    const linked: LinkedTask[] = []
    const completeByProject = new Map<string, Set<string>>()
    const meetingsPath = normalizePath(this.settings().meetingsProject.trim())
    for (const ref of this.tasks.allTaskRefs()) {
      if (ref.archived) continue
      const file = vault.getFileByPath(ref.path)
      const fm = (file ? metadataCache.getFileCache(file)?.frontmatter : undefined) ?? {}
      const resolved = (key: string): string[] =>
        asList(fm[key])
          .map((raw) => resolve(raw, ref.path))
          .filter((p): p is string => !!p)
      const attendees = resolved('aanwezigen')
      const clientLinks = [...new Set([...resolved('klant'), ...attendees.filter((p) => clientByPath.has(p))])]
      const people = [...new Set([...resolved('contacten'), ...attendees])].filter((p) => contactPaths.has(p))
      const inClient = !!ref.projectPath && clientByPath.has(ref.projectPath)
      if (!clientLinks.length && !people.length && !inClient) continue
      let complete = ref.projectPath ? completeByProject.get(ref.projectPath) : undefined
      if (ref.projectPath && !complete) {
        const project = this.tasks.projectRef(ref.projectPath)
        complete = project ? this.tasks.completeStatuses(project) : new Set()
        completeByProject.set(ref.projectPath, complete)
      }
      const meeting = asList(fm.aanwezigen).length > 0 || (!!meetingsPath && ref.projectPath === meetingsPath)
      const date = meeting ? ref.due : ref.due || ref.start
      const done = !!complete?.has(ref.status) || !!ref.completed
      linked.push({
        path: ref.path,
        title: ref.title,
        projectPath: ref.projectPath,
        status: ref.status,
        done,
        date,
        completed: ref.completed,
        meeting,
        upcoming: !done && !(meeting && date && date < now),
        happened: meeting && !!date && date <= now,
        assignees: ref.assignees,
        clientPaths: clientLinks,
        contactPaths: people
      })
    }
    linked.sort((a, b) => (a.date || '9').localeCompare(b.date || '9'))

    const contactClient = new Map(contacts.map((c) => [c.path, c.clientPath]))
    const tasksByContact = new Map<string, LinkedTask[]>()
    const tasksByClient = new Map<string, LinkedTask[]>()
    for (const task of linked) {
      for (const path of task.contactPaths) push(tasksByContact, path, task)
      const owners = new Set(task.clientPaths)
      if (task.projectPath && clientByPath.has(task.projectPath)) owners.add(task.projectPath)
      for (const path of task.contactPaths) {
        const client = contactClient.get(path)
        if (client) owners.add(client)
      }
      for (const path of owners) push(tasksByClient, path, task)
    }

    // Daily notes naming a client or contact.
    const mentions = new Map<string, Mention[]>()
    const daily = `${this.dailyFolder()}/`
    for (const [source, targets] of Object.entries(metadataCache.resolvedLinks)) {
      if (!source.startsWith(daily)) continue
      const date = /(\d{4}-\d{2}-\d{2})\.md$/.exec(source)?.[1]
      if (!date) continue
      for (const target of Object.keys(targets)) {
        if (clientByPath.has(target) || contactPaths.has(target)) push(mentions, target, { date, path: source })
      }
    }
    for (const list of mentions.values()) list.sort((a, b) => b.date.localeCompare(a.date))

    // The last contact counts only what already happened.
    const past = (date: string): string => (date && date <= now ? date : '')
    const mentionDates = (path: string): string[] => (mentions.get(path) ?? []).map((m) => past(m.date))
    for (const contact of contacts) {
      const touches = tasksByContact.get(contact.path) ?? []
      contact.lastContact = latestDate([
        contact.lastContact,
        ...touches.filter((task) => task.happened).map((task) => task.date),
        ...touches.filter((task) => task.done).map((task) => past(task.completed)),
        ...mentionDates(contact.path)
      ])
      // Sorted by date already, undated last.
      contact.next = touches.find((task) => task.upcoming) ?? null
    }
    for (const client of clients) {
      client.lastContact = latestDate([
        asDate(client.fm.laatste_contact),
        ...(contactsByClient.get(client.path) ?? []).map((c) => c.lastContact),
        ...(tasksByClient.get(client.path) ?? [])
          .filter((task) => task.happened && task.clientPaths.includes(client.path))
          .map((task) => task.date),
        ...mentionDates(client.path)
      ])
    }

    this.clientList = clients
    this.clientByPath = clientByPath
    this.contactList = contacts
    this.contactByPath = new Map(contacts.map((c) => [c.path, c]))
    this.contactsByClient = contactsByClient
    this.tasksByClient = tasksByClient
    this.tasksByContact = tasksByContact
    this.mentionsByPath = mentions
    this.taskList = linked
  }
}
