import { setIcon } from 'obsidian'
import type PMPlugin from '#main'
import {
  asDate,
  asList,
  asText,
  displayName,
  type FieldGroup,
  type FieldKind,
  type FieldSpec,
  type Frontmatter,
  t
} from '@dotpm/core'
import {
  renderDateControl,
  renderInputControl,
  renderMultiSelect,
  renderPropRow,
  renderSelectControl,
  safeAsync,
  type PickerItem
} from '@dotpm/ui'
import { renderPersonPicker } from '#ui/PersonPicker'
import { personLink } from '#store'
import { setField } from './peopleOps'

/** Where a phone number, e-mail or web address leads, and its icon. Null for other kinds or no value. */
export function reachHref(kind: FieldKind, value: string): { href: string; icon: string } | null {
  if (!value) return null
  if (kind === 'email') return { href: `mailto:${value}`, icon: 'mail' }
  if (kind === 'phone') return { href: `tel:${value.replace(/\s+/g, '')}`, icon: 'phone' }
  if (kind === 'url') return { href: /^https?:\/\//.test(value) ? value : `https://${value}`, icon: 'external-link' }
  return null
}

/** Notes offered by a picker, as links from `sourcePath` so a pick resolves from the note it lands in. */
function noteItems(
  plugin: PMPlugin,
  notes: { path: string; name: string }[],
  sourcePath: string,
  icon: string
): PickerItem[] {
  return notes.flatMap((note) => {
    const file = note.path === sourcePath ? null : plugin.app.vault.getFileByPath(note.path)
    return file ? [{ id: personLink(plugin.app, file, sourcePath), label: note.name, icon }] : []
  })
}

/** Built when a picker first asks, then kept: a picker asks again on every key typed. */
function once<T>(build: () => T): () => T {
  let value: T | undefined
  return () => (value ??= build())
}

/** Adds and removes on a list value, writing the whole list each time. */
function listOps(
  values: string[],
  write: (value: unknown) => void
): { add: (id: string) => void; remove: (id: string) => void } {
  return {
    add: (id) => {
      values.push(id)
      write([...values])
    },
    remove: (id) => {
      values.splice(values.indexOf(id), 1)
      write([...values])
    }
  }
}

/** One control for one property, writing straight into the note. */
export function renderPropertyControl(
  plugin: PMPlugin,
  path: string,
  fm: Frontmatter,
  field: FieldSpec,
  slot: HTMLElement
): void {
  const write = (value: unknown): void => safeAsync(() => setField(plugin.app, path, field.key, value))()
  const raw = fm[field.key]
  const text = asText(raw)
  const organisations = once(() => [
    ...noteItems(plugin, plugin.people.clients(), path, 'school'),
    ...noteItems(plugin, plugin.people.orgs(), path, 'building')
  ])
  const contacts = once(() => noteItems(plugin, plugin.people.contacts(), path, 'user'))

  switch (field.kind) {
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
    case 'number': {
      renderInputControl({
        container: slot,
        value: text,
        inputType: field.kind === 'number' ? 'number' : 'text',
        placeholder: t('people.empty'),
        onChange: (value) => write(field.kind === 'number' && value !== '' ? Number(value) : value.trim())
      })
      const reach = reachHref(field.kind, text)
      if (reach) {
        const a = slot.createEl('a', {
          cls: 'pmc-field-action clickable-icon',
          href: reach.href,
          attr: { 'aria-label': text }
        })
        setIcon(a, reach.icon)
      }
      return
    }
    case 'date':
      renderDateControl({ container: slot, value: asDate(raw), emptyLabel: t('people.empty'), onChange: write })
      return
    case 'time':
      renderInputControl({
        container: slot,
        value: text,
        inputType: 'time',
        placeholder: t('people.empty'),
        onChange: (value) => write(value.trim())
      })
      return
    case 'select': {
      const options = [...(field.options ?? [])]
      // A value written by hand that is not on the list stays pickable, so it is never lost.
      if (text && !options.includes(text)) options.push(text)
      renderSelectControl({
        container: slot,
        value: text || null,
        placeholder: t('people.empty'),
        options: [
          ...options.map((o) => ({ id: o, label: o })),
          ...(text ? [{ id: '', label: t('common.clear'), icon: 'x' }] : [])
        ],
        onChange: write
      })
      return
    }
    case 'multi': {
      const values = asList(raw)
      renderMultiSelect({
        container: slot,
        addLabel: t('people.pick.value'),
        selected: () => values,
        options: () => [...new Set([...(field.options ?? []), ...values])].map((o) => ({ id: o, label: o })),
        ...listOps(values, write)
      })
      return
    }
    case 'team': {
      const values = asList(raw)
      renderPersonPicker({
        container: slot,
        plugin,
        sourcePath: path,
        addLabel: t('people.pick.owner'),
        selected: () => values,
        ...listOps(values, write)
      })
      return
    }
    case 'organisation':
    case 'person': {
      // One value: picking another replaces it. Free text names someone or something with no note.
      let value = text
      const set = (id: string): void => {
        value = id
        write(id)
      }
      const team = once(() =>
        plugin.settings.globalTeamMembers.map((m) => ({ id: m, label: displayName(m), icon: 'user-check' }))
      )
      renderMultiSelect({
        container: slot,
        search: true,
        addLabel: field.kind === 'organisation' ? t('people.pick.organisation') : t('people.pick.person'),
        placeholder: t('people.search'),
        selected: () => (value ? [value] : []),
        labelFor: displayName,
        options: () => (field.kind === 'organisation' ? organisations() : [...team(), ...contacts()]),
        add: set,
        remove: () => set(''),
        create: set,
        createLabel: (name) => t('people.useText', { name })
      })
      return
    }
    case 'contacts': {
      const values = asList(raw)
      const ops = listOps(values, write)
      renderMultiSelect({
        container: slot,
        search: true,
        addLabel: t('people.pick.person'),
        placeholder: t('people.search'),
        selected: () => values,
        labelFor: displayName,
        options: contacts,
        ...ops,
        create: ops.add,
        createLabel: (name) => t('people.useText', { name })
      })
    }
  }
}

/** Property groups as labelled rows, each value editable in place. */
export function renderFieldGroups(
  parent: HTMLElement,
  plugin: PMPlugin,
  path: string,
  fm: Frontmatter,
  groups: FieldGroup[]
): void {
  for (const group of groups) {
    const section = parent.createDiv('pmc-field-group')
    section.createDiv({ cls: 'pmc-label-head', text: t(group.heading) })
    for (const field of group.fields) {
      renderPropRow(section, t(field.label), () => {
        const cell = createDiv('pm-prop-value')
        renderPropertyControl(plugin, path, fm, field, cell)
        return cell
      })
    }
  }
}
