import { getFrontMatterInfo, normalizePath, type App, Notice, TFile } from 'obsidian'
import type PMPlugin from '#main'
import {
  addLogLine,
  CLIENT_FLAG,
  CLIENT_KEYS,
  CONTACT_BODY,
  CONTACT_FLAG,
  CONTACT_KEYS,
  DEFAULT_SETTINGS,
  formatLogLine,
  type LogEntry,
  makeTask,
  PHASES,
  sanitizeFileName,
  t,
  type TaskType,
  today
} from '@dotpm/core'
import { personLink } from '#store'
import { ensureFolder, newProjectFolder } from '#store/vaultFs'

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
 * A new client: a project under the clients folder's project, the way the DKO schools are,
 * so its tasks, timeline and board come with it. It starts from the client template.
 */
export async function createClient(plugin: PMPlugin, name: string): Promise<TFile> {
  const { app } = plugin
  const parent = clientsParent(plugin)
  const dir = parent ? newProjectFolder(app, plugin.settings.projectsFolder, parent) : folder(plugin, 'clientsFolder')
  const project = await plugin.store.createProject(name.trim(), dir, {
    icon: 'lucide-building-2',
    teamMembers: [...plugin.settings.globalTeamMembers],
    description: await clientTemplateBody(plugin),
    parentPath: parent ?? undefined
  })
  const file = app.vault.getFileByPath(project.filePath)
  if (!file) throw new Error(project.filePath)
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    fm[CLIENT_FLAG] = true
    for (const key of CLIENT_KEYS) if (!(key in fm)) fm[key] = null
    fm.fase = PHASES[0]
    fm.start = today().toString()
  })
  return file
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
  await plugin.store.insertTask(project, task)
  const file = task.filePath ? app.vault.getFileByPath(task.filePath) : null
  if (!file) return null

  const links: Record<string, string | string[]> = {}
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

/** Where a follow-up for a contact goes: their client's project, else the follow-up project. */
export function followUpProject(plugin: PMPlugin, clientPath: string | null): string | null {
  if (clientPath && plugin.index.projectRef(clientPath)) return clientPath
  const setting = normalizePath(plugin.settings.followUpProject.trim())
  if (setting && plugin.index.projectRef(setting)) return setting
  return clientsParent(plugin)
}

export function meetingsProject(plugin: PMPlugin): string | null {
  const setting = normalizePath(plugin.settings.meetingsProject.trim())
  return setting && plugin.index.projectRef(setting) ? setting : null
}
