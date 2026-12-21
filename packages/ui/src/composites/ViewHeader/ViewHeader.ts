import { createMenu, isPhone, type PlatformMenu } from '#platform'
import { showMenuBelow } from '#dom'
import { ChipButton } from '#primitives/ChipButton'
import { SplitButton } from '#primitives/SplitButton'
import { t } from '@dotpm/core'
import { openTunePopover, type TuneItem } from './tunePopover'
import { openTuneSheet, type TuneSheetProps } from './tuneSheet'

/**
 * Classes the header adds one at a time while its row overflows: the query and option
 * labels and the count drop first, then the query and options fold into the Tune button,
 * then the breadcrumb folds its ancestors, then the primary action loses its label, then
 * the mode, saved view and scope labels, then the mode crumb itself. The title truncates
 * only after the last one. The Tune levels are skipped when the view gives Tune nothing to
 * list, since it is where the folded controls, the mode included, are reached.
 */
const COMPACT_LEVELS = ['pm-vh--icons', 'pm-vh--tuned', 'pm-vh--folded', 'pm-vh--tight', 'pm-vh--terse', 'pm-vh--bare']
const TUNE_LEVELS = new Set(['pm-vh--tuned', 'pm-vh--bare'])

/** A phone lays the header out as two rows whatever its width, so nothing is measured there. */
const PHONE_LEVELS = ['pm-vh--phone', 'pm-vh--folded', 'pm-vh--bare']

/** Tune and the More menu list the controls in this order, a section each. */
const SECTIONS = [undefined, 'query', 'options'] as const

/**
 * One query control or view option. The header draws it in its slot, lists it in Tune
 * when the row folds, and on a phone gives it a tab in the sheet or a place in More.
 */
export interface HeaderControl {
  icon: string
  label: string
  /** The row slot it sits in. Without one it is reached only through Tune and More (the view mode). */
  slot?: 'query' | 'options'
  /** Its value as Tune and More name it ("5", "Priority +1", "Week"). */
  state?: () => string
  /** While true, its chip hides and Tune, the sheet and More leave it out. */
  hidden?: () => boolean
  /** Opens its popover or menu under `anchor`: its chip, or Tune once the row folds. */
  open?: (anchor: HTMLElement) => void
  /** Sets its chip's whole face, when drawn and on every `sync`. Without it the chip shows the icon and label. */
  chip?: (button: ChipButton) => void
  /**
   * Draws the control itself instead of a chip (the search box, the zoom stepper) and returns
   * what `sync` runs. One with no `open` is drawn this way in its Tune row too.
   */
  render?: (parent: HTMLElement) => () => void
  /** Its tab in the phone's sheet. */
  sheet?: { badge?: () => string | number; render: (parent: HTMLElement, changed: () => void) => void }
  /** Its place in the phone's More menu: one item that opens it ("Scale: Week"), or the items `more` adds. */
  more?: true | ((menu: PlatformMenu, anchor: HTMLElement) => void)
}

export interface HeaderAction {
  icon: string
  label: string
  run: (anchor: HTMLElement) => void
}

/**
 * The one row every task view shows, as fixed slots: context (breadcrumb and scope), view
 * (saved view and count), query, view options and actions. An empty slot takes no space.
 * `bar` holds the optional second row for applied filters.
 *
 * The orchestrator fills context and view itself and describes the rest: `setControls`
 * for the query controls and options, `setAction` for the primary action. When the row
 * is too narrow, the query and options slots give way to `tune`, one button whose popover
 * lists the same controls with their state. On a phone the header is two rows: the title,
 * search and a "More" menu, then the saved view and Tune, which opens a sheet with a tab
 * per control that has one. The action becomes a floating button over the view.
 */
export class ViewHeader {
  readonly el: HTMLElement
  readonly context: HTMLElement
  readonly view: HTMLElement
  readonly query: HTMLElement
  readonly options: HTMLElement
  readonly actions: HTMLElement
  readonly bar: HTMLElement
  readonly tune: ChipButton
  private readonly row: HTMLElement
  private readonly observer: ResizeObserver
  private readonly phone = isPhone()
  private controls: HeaderControl[] = []
  private sheet: Pick<TuneSheetProps, 'clear' | 'doneLabel'> | null = null
  private syncs: (() => void)[] = []
  private extraActions: HeaderAction[] = []
  private more: ChipButton | null = null

  constructor(parentEl: HTMLElement) {
    this.el = parentEl.createDiv('pm-vh')
    this.row = this.el.createDiv({ cls: 'pm-vh-row', attr: { role: 'toolbar' } })
    this.context = this.row.createDiv('pm-vh-slot pm-vh-context')
    this.view = this.row.createDiv('pm-vh-slot pm-vh-view')
    this.row.createDiv('pm-vh-spacer')
    this.query = this.row.createDiv('pm-vh-slot pm-vh-query')
    this.options = this.row.createDiv('pm-vh-slot pm-vh-options')
    const tuneSlot = this.row.createDiv('pm-vh-slot pm-vh-tune')
    this.tune = new ChipButton(tuneSlot)
      .setIcon('sliders-horizontal')
      .setLabel('')
      .setAriaLabel(t('header.viewOptions'))
      .setTooltip(t('header.viewOptions'))
      .onClick(() => {
        if (this.phone && this.sheet) openTuneSheet(this.tune.el, { ...this.sheet, tabs: this.sheetTabs() })
        else if (this.controls.length) openTunePopover(this.tune.el, this.tuneSections())
      })
    this.actions = this.row.createDiv('pm-vh-slot pm-vh-actions')
    this.bar = this.el.createDiv('pm-vh-bar')
    this.observer = new ResizeObserver(() => this.fit())
    this.observer.observe(this.row)
    if (this.phone) this.el.addClasses(PHONE_LEVELS)
  }

  /**
   * Draws the controls into their slots, once per header. `sheet` is the phone sheet's
   * footer: its Clear all and the words of its closing button ("Show 42 tasks").
   */
  setControls(controls: HeaderControl[], sheet: Pick<TuneSheetProps, 'clear' | 'doneLabel'>): this {
    this.controls = controls
    this.sheet = sheet
    for (const control of controls) {
      if (control.slot) this.syncs.push(drawControl(control.slot === 'query' ? this.query : this.options, control))
    }
    this.addMoreButton()
    this.sync()
    return this
  }

  /** The primary action, with `extra` actions behind its chevron, or in More on a phone. */
  setAction(action: HeaderAction, extra: HeaderAction[] = []): this {
    const button = new SplitButton(this.actions).setIcon(action.icon).setLabel(action.label)
    button.onClick(() => action.run(button.el))
    if (extra.length) {
      button.onMenu(t('header.moreToAdd'), (anchor) => {
        const menu = createMenu()
        for (const item of extra) addActionItem(menu, item, button.el)
        showMenuBelow(menu, anchor, 'right')
      })
    }
    this.extraActions = extra
    this.addMoreButton()
    return this
  }

  /** Brings every control up to date with the view, then fits the row. */
  sync(): void {
    for (const sync of this.syncs) sync()
    this.fit()
  }

  /** Picks the richest level that fits. Call after changing what a slot holds. */
  fit(): void {
    if (this.phone) return
    this.el.removeClasses(COMPACT_LEVELS)
    this.el.addClass('pm-vh--measuring')
    for (const level of COMPACT_LEVELS) {
      if (this.row.scrollWidth <= this.row.clientWidth) break
      if (TUNE_LEVELS.has(level) && !this.controls.length) continue
      this.el.addClass(level)
    }
    this.el.removeClass('pm-vh--measuring')
  }

  destroy(): void {
    this.observer.disconnect()
    this.el.remove()
  }

  private shown(): HeaderControl[] {
    return this.controls.filter((control) => !control.hidden?.())
  }

  private tuneSections(): TuneItem[][] {
    const shown = this.shown()
    return SECTIONS.map((slot) =>
      shown
        .filter((control) => control.slot === slot)
        .map((control) => ({
          icon: control.icon,
          label: control.label,
          state: control.state?.(),
          onOpen: control.open,
          control: control.open ? undefined : control.render
        }))
    )
  }

  private sheetTabs(): TuneSheetProps['tabs'] {
    return this.shown().flatMap(({ label, sheet }) => (sheet ? [{ id: label, label, ...sheet }] : []))
  }

  /** The phone's More button, once there is something for it to list. */
  private addMoreButton(): void {
    if (!this.phone || this.more) return
    if (!this.extraActions.length && !this.controls.some((control) => control.more)) return
    const more = new ChipButton(this.row.createDiv('pm-vh-slot pm-vh-more'))
      .setIcon('ellipsis-vertical')
      .setLabel('')
      .setAriaLabel(t('header.more'))
    more.onClick(() => {
      const menu = createMenu()
      this.fillMore(menu, more.el)
      showMenuBelow(menu, more.el, 'right')
    })
    this.more = more
  }

  private fillMore(menu: PlatformMenu, anchor: HTMLElement): void {
    const listed = this.shown().filter((control) => control.more)
    const sections = [
      ...SECTIONS.map((slot) =>
        listed.filter((control) => control.slot === slot).map((control) => () => addMoreItems(menu, control, anchor))
      ),
      this.extraActions.map((action) => () => addActionItem(menu, action, anchor))
    ].filter((section) => section.length)
    for (const [index, section] of sections.entries()) {
      if (index) menu.addSeparator()
      for (const add of section) add()
    }
  }
}

/** The control's chip, or what it draws itself, returning what keeps it current. */
function drawControl(parent: HTMLElement, control: HeaderControl): () => void {
  if (control.render) return control.render(parent)
  const button = new ChipButton(parent).setAriaLabel(control.label)
  button.onClick(() => control.open?.(button.el))
  return () => {
    if (control.chip) control.chip(button)
    else button.setIcon(control.icon).setLabel(control.label)
    button.el.toggleClass('pm-hidden', !!control.hidden?.())
  }
}

function addMoreItems(menu: PlatformMenu, control: HeaderControl, anchor: HTMLElement): void {
  if (typeof control.more === 'function') {
    control.more(menu, anchor)
    return
  }
  const state = control.state?.()
  menu.addItem((item) =>
    item
      .setTitle(state ? `${control.label}: ${state}` : control.label)
      .setIcon(control.icon)
      .onClick(() => control.open?.(anchor))
  )
}

function addActionItem(menu: PlatformMenu, action: HeaderAction, anchor: HTMLElement): void {
  menu.addItem((item) =>
    item
      .setTitle(action.label)
      .setIcon(action.icon)
      .onClick(() => action.run(anchor))
  )
}
