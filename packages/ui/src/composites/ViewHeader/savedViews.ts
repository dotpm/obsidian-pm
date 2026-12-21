import { makeId, withDefault } from '@dotpm/core'
import { safeAsync } from '#dom'
import { openSavedViewsPopover } from './savedViewsPopover'
import { SavedViewSlot } from './savedViewSlot'

interface StoredView {
  id: string
  name: string
  isDefault?: boolean
}

/** What a view hands its saved views: where they are kept and how its state becomes one. */
export interface SavedViewsHost<V extends StoredView> {
  /** The view at the top of the list, which shows everything: "All tasks", "All projects". */
  builtInName: string
  views: () => V[]
  activeId: () => string | null
  setActiveId: (id: string | null) => void
  /** Writes the views back, with the active id, and redraws what shows them. */
  persist: (views: V[]) => Promise<void>
  /** The state on screen as a view. */
  snapshot: (id: string, name: string) => V
  /** Shows `view`, or the built-in view when null, and redraws. */
  show: (view: V | null) => void
  /** What differs from `view`, named for the reader. */
  changes: (view: V) => string[]
  /** False while nothing differs from the defaults. */
  canSave: () => boolean
  storageNote: () => string
  modeIcon?: (view: V) => string | undefined
}

/**
 * The saved views of one task view or the project list: the header's view slot, its popover,
 * and the edits both make, over whatever list and state the host keeps.
 */
export class SavedViews<V extends StoredView> {
  private slot: SavedViewSlot | null = null

  constructor(private readonly host: SavedViewsHost<V>) {}

  active(): V | undefined {
    const id = this.host.activeId()
    return this.host.views().find((view) => view.id === id)
  }

  changes(): string[] {
    const active = this.active()
    return active ? this.host.changes(active) : []
  }

  mountSlot(parent: HTMLElement): void {
    this.slot = new SavedViewSlot(parent, {
      onOpen: (anchor) => this.open(anchor),
      onSave: safeAsync(() => this.saveChanges())
    })
  }

  /** `count` is what the slot says is shown ("42 tasks", "9 of 26 shown"). */
  sync(count: string): void {
    const active = this.active()
    this.slot?.sync({
      name: active?.name ?? this.host.builtInName,
      saved: !!active,
      dirty: this.changes().length > 0,
      count
    })
  }

  /** For the Mod+S key: false once it saves, so the key goes no further. */
  saveKey(): boolean {
    if (!this.changes().length) return true
    safeAsync(() => this.saveChanges())()
    return false
  }

  open(anchor: HTMLElement): void {
    const { host } = this
    openSavedViewsPopover(anchor, {
      views: host.views().map((view) => ({
        id: view.id,
        name: view.name,
        modeIcon: host.modeIcon?.(view),
        isDefault: view.isDefault
      })),
      activeId: host.activeId(),
      changes: this.changes(),
      canSave: host.canSave(),
      builtInName: host.builtInName,
      storageNote: host.storageNote(),
      onSelect: (id) => this.select(id),
      onSave: (name, isDefault) => this.saveNew(name, isDefault),
      onUpdate: (id) => this.update(id),
      onRevert: () => this.select(host.activeId()),
      onRename: (id, name) => host.persist(host.views().map((view) => (view.id === id ? { ...view, name } : view))),
      onDelete: (id) => {
        if (host.activeId() === id) host.setActiveId(null)
        return host.persist(host.views().filter((view) => view.id !== id))
      },
      onReorder: (ids) => {
        const byId = new Map(host.views().map((view) => [view.id, view]))
        return host.persist(ids.flatMap((id) => byId.get(id) ?? []))
      },
      onSetDefault: (id) => host.persist(withDefault(host.views(), id))
    })
  }

  private select(id: string | null): void {
    const view = id === null ? null : this.host.views().find((candidate) => candidate.id === id)
    if (view === undefined) return
    this.host.setActiveId(id)
    this.host.show(view)
  }

  private async saveNew(name: string, isDefault: boolean): Promise<void> {
    const view = { ...this.host.snapshot(makeId(), name), ...(isDefault ? { isDefault: true } : {}) }
    const views = this.host.views()
    this.host.setActiveId(view.id)
    await this.host.persist([...(isDefault ? withDefault(views, null) : views), view])
  }

  private async update(id: string): Promise<void> {
    const views = this.host
      .views()
      .map((view) =>
        view.id === id ? { ...this.host.snapshot(id, view.name), ...(view.isDefault ? { isDefault: true } : {}) } : view
      )
    this.host.setActiveId(id)
    await this.host.persist(views)
  }

  private async saveChanges(): Promise<void> {
    const active = this.active()
    if (active && this.changes().length) await this.update(active.id)
  }
}
