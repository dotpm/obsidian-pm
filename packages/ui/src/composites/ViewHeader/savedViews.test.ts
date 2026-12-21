// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SavedViews, type SavedViewsHost } from './savedViews'

interface View {
  id: string
  name: string
  filter: string
  isDefault?: boolean
}

function setup(stored: View[], activeId: string | null = null) {
  const state = { views: stored, activeId, filter: 'none', shown: [] as (View | null)[] }
  const host: SavedViewsHost<View> = {
    builtInName: 'All tasks',
    views: () => state.views,
    activeId: () => state.activeId,
    setActiveId: (id) => {
      state.activeId = id
    },
    persist: async (views) => {
      state.views = views
    },
    snapshot: (id, name) => ({ id, name, filter: state.filter }),
    show: (view) => {
      state.shown.push(view)
      state.filter = view?.filter ?? 'none'
    },
    changes: (view) => (view.filter === state.filter ? [] : ['Filter']),
    canSave: () => state.filter !== 'none',
    storageNote: () => 'Kept in plugin settings'
  }
  return { state, views: new SavedViews(host) }
}

const open = (views: SavedViews<View>): void => views.open(document.body.createEl('button'))
const rows = (): HTMLElement[] => document.body.findAll('.pm-saved-view-row')

afterEach(() => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  document.body.empty()
})

describe('SavedViews', () => {
  it('saves the state on screen as a new active view, moving the star to it when asked', async () => {
    const { state, views } = setup([{ id: 'a', name: 'Mine', filter: 'x', isDefault: true }])
    state.filter = 'y'
    open(views)
    document.body.find('.pm-saved-views-foot .pm-pop-item')?.click()
    const input = document.body.find('.pm-saved-views-foot input.pm-pop-field') as HTMLInputElement
    input.value = 'Late'
    ;(document.body.find('.pm-saved-views-check input') as HTMLInputElement).checked = true
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await vi.waitFor(() => expect(state.views).toHaveLength(2))
    const [kept, added] = state.views
    expect(kept).toEqual({ id: 'a', name: 'Mine', filter: 'x' })
    expect(added).toMatchObject({ name: 'Late', filter: 'y', isDefault: true })
    expect(state.activeId).toBe(added.id)
  })

  it('writes the changes into the active view from Mod+S, keeping its name and star', async () => {
    const { state, views } = setup([{ id: 'a', name: 'Mine', filter: 'x', isDefault: true }], 'a')
    state.filter = 'x'
    expect(views.saveKey()).toBe(true)
    state.filter = 'y'
    expect(views.changes()).toEqual(['Filter'])
    expect(views.saveKey()).toBe(false)
    await vi.waitFor(() => expect(state.views).toEqual([{ id: 'a', name: 'Mine', filter: 'y', isDefault: true }]))
    expect(views.changes()).toEqual([])
  })

  it('selects a view, reverts to it, and goes back to the built-in one', () => {
    const { state, views } = setup([
      { id: 'a', name: 'Mine', filter: 'x' },
      { id: 'b', name: 'Late', filter: 'z' }
    ])
    open(views)
    document.body.findAll('.pm-saved-view-main')[2].click()
    expect(state.activeId).toBe('b')
    expect(state.filter).toBe('z')

    state.filter = 'q'
    open(views)
    document.body.querySelector<HTMLButtonElement>('[aria-label="Revert changes"]')?.click()
    expect(state.filter).toBe('z')

    open(views)
    document.body.findAll('.pm-saved-view-main')[0].click()
    expect(state.activeId).toBeNull()
    expect(state.shown).toEqual([state.views[1], state.views[1], null])
  })

  it('returns to the built-in view when the active one is deleted', async () => {
    const { state, views } = setup(
      [
        { id: 'a', name: 'Mine', filter: 'x' },
        { id: 'b', name: 'Late', filter: 'z' }
      ],
      'a'
    )
    open(views)
    rows()[1].querySelector<HTMLButtonElement>('.pm-saved-view-action[aria-label="Delete view"]')?.click()
    await vi.waitFor(() => expect(state.views.map((view) => view.id)).toEqual(['b']))
    expect(state.activeId).toBeNull()
  })

  it('shows the active view in its slot, with Save while it has changes', async () => {
    const { state, views } = setup([{ id: 'a', name: 'Mine', filter: 'x' }])
    const parent = document.body.createDiv()
    views.mountSlot(parent)
    views.sync('3 tasks')
    const button = parent.find('.pm-vh-saved-view')
    const save = parent.find('.pm-vh-save-view')
    expect(button?.find('.pm-chip-btn-label')?.textContent).toBe('All tasks')
    expect(parent.find('.pm-vh-count')?.textContent).toBe('3 tasks')

    state.activeId = 'a'
    state.filter = 'y'
    views.sync('2 tasks')
    expect(button?.find('.pm-chip-btn-label')?.textContent).toBe('Mine')
    expect(button?.hasClass('pm-vh-saved-view--dirty')).toBe(true)
    expect(save?.hasClass('pm-hidden')).toBe(false)
    save?.click()
    await vi.waitFor(() => expect(state.views[0].filter).toBe('y'))
  })
})
