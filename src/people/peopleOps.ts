import { getFrontMatterInfo, normalizePath, type App, Notice, TFile } from 'obsidian'
import type PMPlugin from '#main'
import {
  addLogLine,
  asList,
  CLIENT_FLAG,
  CLIENT_KEYS,
  CONTACT_BODY,
  CONTACT_FLAG,
  CONTACT_KEYS,
  DEFAULT_SETTINGS,
  formatLogLine,
  type LogEntry,
  makeTask,
  ORG_COLOR,
  ORG_FLAG,
  ORG_KEYS,
  PHASES,
  sanitizeFileName,
  t,
  type TaskType,
  today
} from '@dotpm/core'
import { personLink } from '#store'
import { ensureFolder, findIgnoringCase, newProjectFolder, projectFilePath } from '#store/vaultFs'

/** Writes one property. An empty value is kept as an empty key, the way the templates leave it. */
export async function setField(app: App, path: string, key: string, value: unknown): Promise<void> {
  const file = app.vault.getFileByPath(path)
  if (!file) return
  const empty = value === '' || value === undefined || (Array.isArray(value) && value.length === 0)
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    fm[key] = empty ? null : value
  })
}

/** How `sourcePath` links to the note at `targetPath`, or null when there is no such note. */
export function linkFrom(app: App, targetPath: string, sourcePath: string): string | null {
  const file = app.vault.getFileByPath(targetPath)
  return file ? personLink(app, file, sourcePath) : null
}

/** A folder setting, or its default when left empty. */
function folder(plugin: PMPlugin, key: 'contactsFolder' | 'clientsFolder'): string {
  return normalizePath(plugin.settings[key].trim() || DEFAULT_SETTINGS[key])
}

/** Rewrites a note's body, leaving its frontmatter as it is. */
async function editBody(app: App, file: TFile, edit: (body: string) => string): Promise<void> {
  await app.vault.process(file, (text) => {
    const info = getFrontMatterInfo(text)
    if (!info.exists) return edit(text)
    const head = text.slice(0, info.contentStart)
    const body = text.slice(info.contentStart)
    const lead = /^\n*/.exec(body)?.[0] ?? ''
    return `${head}${lead || '\n'}${edit(body.slice(lead.length))}`
  })
}

/** Adds a touch to the note's contact log, and moves `laatste_contact` up to it when it is newer. */
export async function logContact(app: App, path: string, entry: LogEntry): Promise<void> {
  const file = app.vault.getFileByPath(path)
  if (!file) return
  await editBody(app, file, (body) => addLogLine(body, formatLogLine(entry)))
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    const current = typeof fm.laatste_contact === 'string' ? fm.laatste_contact : ''
    if (entry.date > current) fm.laatste_contact = entry.date
  })
}

/** A new contact with every property the pages show, empty, and the merged template's sections. */
export async function createContact(plugin: PMPlugin, name: string, clientPath?: string): Promise<TFile> {
  const { app } = plugin
  const dir = folder(plugin, 'contactsFolder')
  await ensureFolder(app, dir)
  const path = normalizePath(`${dir}/${sanitizeFileName(name.trim())}.md`)
  const existing = app.vault.getAbstractFileByPath(path)
  if (existing instanceof TFile) return existing
  const file = await app.vault.create(path, CONTACT_BODY)
  const organisation = clientPath ? linkFrom(app, clientPath, file.path) : null
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    fm[CONTACT_FLAG] = true
    for (const key of CONTACT_KEYS) fm[key] = null
    if (organisation) fm.organisatie = organisation
    fm.eerste_contact = today().toString()
  })
  return file
}

/** The project the clients folder is named after, such as `Sales/Sales.md`: new clients go under it. */
function clientsParent(plugin: PMPlugin): string | null {
  const dir = folder(plugin, 'clientsFolder')
  const name = dir.slice(dir.lastIndexOf('/') + 1)
  return plugin.index.projectRef(`${dir}/${name}.md`)?.path ?? null
}

/** The client template's body, without the note it explains itself with. */
async function clientTemplateBody(plugin: PMPlugin): Promise<string> {
  const path = normalizePath(plugin.settings.clientTemplate.trim())
  const file = path ? plugin.app.vault.getFileByPath(path) : null
  if (!file) return ''
  const text = await plugin.app.vault.cachedRead(file)
  return text
    .slice(getFrontMatterInfo(text).contentStart)
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim()
}

/**
 * A People project: under `parent`, with the team on it, and its frontmatter set up by
 * `setup`. One that already exists under that name, matched without case, is returned as
 * it is: made a moment ago and not indexed yet, or made by hand.
 */
async function peopleProject(
  plugin: PMPlugin,
  title: string,
  parent: string | null,
  icon: string,
  setup: ((fm: Record<string, unknown>) => void) | null,
  options: { dir?: string; description?: string; color?: string } = {}
): Promise<TFile> {
  const { app } = plugin
  const name = title.trim()
  const dir = options.dir ?? newProjectFolder(app, plugin.settings.projectsFolder, parent ?? undefined)
  const existing = findIgnoringCase(app, projectFilePath(name, dir))
  if (existing instanceof TFile) return existing
  const project = await plugin.store.createProject(name, dir, {
    icon,
    teamMembers: [...plugin.settings.globalTeamMembers],
    description: options.description,
    parentPath: parent ?? undefined,
    ...(options.color ? { color: options.color } : {})
  })
  const file = app.vault.getFileByPath(project.filePath)
  if (!file) throw new Error(project.filePath)
  if (setup) await app.fileManager.processFrontMatter(file, setup)
  return file
}

/** Marks a note as `flag`, with every key of its kind present, empty where unset. */
function flagged(flag: string, keys: string[]): (fm: Record<string, unknown>) => void {
  return (fm) => {
    fm[flag] = true
    for (const key of keys) if (!(key in fm)) fm[key] = null
  }
}

/**
 * A new client: a project under the clients folder's project, the way the DKO schools are,
 * so its tasks, timeline and board come with it. It starts from the client template.
 */
export async function createClient(plugin: PMPlugin, name: string): Promise<TFile> {
  const parent = clientsParent(plugin)
  const flag = flagged(CLIENT_FLAG, CLIENT_KEYS)
  return peopleProject(
    plugin,
    name,
    parent,
    'lucide-building-2',
    (fm) => {
      flag(fm)
      fm.fase = PHASES[0]
      fm.start = today().toString()
    },
    { dir: parent ? undefined : folder(plugin, 'clientsFolder'), description: await clientTemplateBody(plugin) }
  )
}

interface LinkedTaskSpec {
  projectPath: string
  title: string
  type?: TaskType
  due?: string
  assignees?: string[]
  /** The client the task is for, as a note path. Written as `klant`. */
  client?: string | null
  /** Notes of the people it ties to, by property: `contacten` or `aanwezigen`. */
  people?: Partial<Record<'contacten' | 'aanwezigen', string[]>>
  /** The id of the task it goes under. */
  parentId?: string | null
  /** More frontmatter to write with the links, such as a meeting's time. */
  extra?: Record<string, unknown>
}

/**
 * A task in a project, made through dotpm's store, then tied to a client and people. The
 * links are written once the task has its file, so they read right from where it lives.
 */
export async function createLinkedTask(plugin: PMPlugin, spec: LinkedTaskSpec): Promise<TFile | null> {
  const { app } = plugin
  const project = await plugin.store.loadProjectByPath(spec.projectPath)
  if (!project) {
    new Notice(t('people.noProject', { path: spec.projectPath }))
    return null
  }
  const task = makeTask({
    title: spec.title,
    type: spec.type ?? 'task',
    start: '',
    due: spec.due ?? '',
    assignees: spec.assignees ?? []
  })
  await plugin.store.insertTask(project, task, spec.parentId ?? null)
  const file = task.filePath ? app.vault.getFileByPath(task.filePath) : null
  if (!file) return null

  const links: Record<string, unknown> = { ...spec.extra }
  const client = spec.client && spec.client !== spec.projectPath ? linkFrom(app, spec.client, file.path) : null
  if (client) links.klant = client
  for (const [key, paths] of Object.entries(spec.people ?? {})) {
    const list = paths.map((p) => linkFrom(app, p, file.path)).filter((l): l is string => !!l)
    if (list.length) links[key] = list
  }
  if (Object.keys(links).length) {
    await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => Object.assign(fm, links))
  }
  return file
}

/** Adds the notes at `paths` to `fm.aanwezigen` as links from `sourcePath`, skipping who is there already. */
export function addAttendees(app: App, fm: Record<string, unknown>, sourcePath: string, paths: string[]): void {
  const present = asList(fm.aanwezigen)
  const added = paths.map((p) => linkFrom(app, p, sourcePath)).filter((l): l is string => !!l && !present.includes(l))
  if (added.length) fm.aanwezigen = [...present, ...added]
}

/** The follow-up project from the settings, or the clients folder's project when it is not set. */
export function followUpBase(plugin: PMPlugin): string | null {
  const setting = normalizePath(plugin.settings.followUpProject.trim())
  return setting && plugin.index.projectRef(setting) ? setting : clientsParent(plugin)
}

/**
 * A new org: a project under the follow-up project, the way clients sit under Sales, so
 * tasks about its people have a home.
 */
export function createOrg(plugin: PMPlugin, name: string): Promise<TFile> {
  return peopleProject(plugin, name, followUpBase(plugin), 'lucide-building', flagged(ORG_FLAG, ORG_KEYS), {
    color: ORG_COLOR
  })
}

/** Who a follow-up is about: a contact, or a client or org itself. */
export interface FollowUpTarget {
  path: string
  clientPath: string | null
  kind: 'contact' | 'client' | 'org'
}

/**
 * Where a follow-up goes. A client or org, or someone at one: its project. Someone whose
 * organisation is only written as text: that organisation, made an org first, and they are
 * linked to it. Anyone else: a sub-project of the follow-up project named after them.
 */
export async function followUpProject(plugin: PMPlugin, target: FollowUpTarget): Promise<string | null> {
  const contact = target.kind === 'contact' ? plugin.people.contact(target.path) : null
  const home = homeOf(plugin, target)
  const base = followUpBase(plugin)
  if (home) return plugin.index.projectRef(home) ? home : base
  if (!contact) return base
  if (contact.organisation) {
    // The index already matched the name against every client and org, so this one is new.
    const org = await createOrg(plugin, contact.organisation)
    const link = linkFrom(plugin.app, org.path, contact.path)
    if (link) await setField(plugin.app, contact.path, 'organisatie', link)
    return org.path
  }
  if (!base) return null
  const lower = contact.name.toLowerCase()
  const known = plugin.index.childRefs(base, true).find((ref) => ref.title.toLowerCase() === lower)
  return known?.path ?? (await peopleProject(plugin, contact.name, base, 'lucide-user', null)).path
}

/** The client or org a follow-up belongs to: the target itself, or where the contact works. */
function homeOf(plugin: PMPlugin, target: FollowUpTarget): string | null {
  if (target.kind === 'org') return target.path
  if (target.kind === 'client') return target.clientPath
  const contact = plugin.people.contact(target.path)
  return contact ? (contact.clientPath ?? contact.orgPath) : null
}

/** The project a follow-up goes to when that is already known without making anything: a client's or org's. */
export function knownFollowUpProject(plugin: PMPlugin, target: FollowUpTarget): string | null {
  const home = homeOf(plugin, target)
  return home && plugin.index.projectRef(home) ? home : null
}
