// @vitest-environment happy-dom
import type { App } from 'obsidian'
import { beforeAll, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import { handleMarkdownLinks } from './markdownLinks'

type Delegated = (this: HTMLElement, ev: Event, delegateTarget: HTMLElement) => unknown

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'on', {
    configurable: true,
    value(this: HTMLElement, type: string, selector: string, listener: Delegated) {
      this.addEventListener(type, (ev) => {
        const match = ev.target instanceof Element ? ev.target.closest<HTMLElement>(selector) : null
        if (match && this.contains(match)) listener.call(this, ev, match)
      })
    }
  })
})

describe('handleMarkdownLinks', () => {
  let el: HTMLElement
  let openLinkText: Mock<(linktext: string, sourcePath: string, newLeaf: unknown) => Promise<void>>
  let trigger: Mock<(name: string, data: unknown) => void>
  let app: App

  const link = (cls: string, attrs: Record<string, string>) => el.createEl('a', { cls, attr: attrs })
  const fire = (target: Element, type: string, init: MouseEventInit = {}) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
    target.dispatchEvent(event)
    return event
  }

  beforeEach(() => {
    el = createDiv()
    openLinkText = vi.fn<(linktext: string, sourcePath: string, newLeaf: unknown) => Promise<void>>(() =>
      Promise.resolve()
    )
    trigger = vi.fn<(name: string, data: unknown) => void>()
    app = { workspace: { openLinkText, trigger } } as unknown as App
  })

  it('opens a note link from the source note, in a new tab on mod-click', () => {
    handleMarkdownLinks(el, { app, sourcePath: 'Projects/Launch.md' })
    const a = link('internal-link', { 'data-href': 'Budget', href: 'Budget' })

    expect(fire(a, 'click').defaultPrevented).toBe(true)
    fire(a, 'click', { ctrlKey: true })

    expect(openLinkText.mock.calls).toEqual([
      ['Budget', 'Projects/Launch.md', false],
      ['Budget', 'Projects/Launch.md', 'tab']
    ])
  })

  it('opens a middle-clicked link in a new tab and ignores other buttons', () => {
    handleMarkdownLinks(el, { app, sourcePath: '' })
    const a = link('internal-link', { 'data-href': 'Budget' })

    fire(a, 'auxclick', { button: 1 })
    fire(a, 'auxclick', { button: 2 })

    expect(openLinkText.mock.calls).toEqual([['Budget', '', 'tab']])
  })

  it('falls back to href and skips a link with neither', () => {
    handleMarkdownLinks(el, { app, sourcePath: '' })
    fire(link('internal-link', { href: 'Notes/Plan' }), 'click')
    fire(link('internal-link', {}), 'click')

    expect(openLinkText.mock.calls).toEqual([['Notes/Plan', '', false]])
  })

  it('hands the link to the caller when it opens notes itself', () => {
    const open = vi.fn<(linktext: string, event: MouseEvent) => Promise<void>>(() => Promise.resolve())
    handleMarkdownLinks(el, { app, sourcePath: '', open })
    fire(link('internal-link', { 'data-href': 'Budget' }), 'click')

    expect(open).toHaveBeenCalledWith('Budget', expect.any(MouseEvent))
    expect(openLinkText).not.toHaveBeenCalled()
  })

  it('asks Page preview for a hover only when given a hover parent', () => {
    const hoverParent = { hoverPopover: null }
    handleMarkdownLinks(el, { app, sourcePath: 'Projects/Launch.md', hoverParent })
    const a = link('internal-link', { 'data-href': 'Budget' })
    fire(a, 'mouseover')

    expect(trigger).toHaveBeenCalledWith('hover-link', {
      event: expect.any(MouseEvent),
      source: 'preview',
      hoverParent,
      targetEl: a,
      linktext: 'Budget',
      sourcePath: 'Projects/Launch.md'
    })

    const other = createDiv()
    handleMarkdownLinks(other, { app, sourcePath: '' })
    fire(other.createEl('a', { cls: 'internal-link', attr: { 'data-href': 'Budget' } }), 'mouseover')
    expect(trigger).toHaveBeenCalledTimes(1)
  })

  it('opens file links itself and leaves web links to the browser', () => {
    const open = vi.fn<(url: string) => void>()
    vi.stubGlobal('activeWindow', { open })
    handleMarkdownLinks(el, { app, sourcePath: '' })

    const file = fire(link('external-link', { href: 'file:///C:/docs/spec.pdf' }), 'click')
    const web = fire(link('external-link', { href: 'https://example.com' }), 'click')

    expect(file.defaultPrevented).toBe(true)
    expect(web.defaultPrevented).toBe(false)
    expect(open.mock.calls).toEqual([['file:///C:/docs/spec.pdf']])
    vi.unstubAllGlobals()
  })
})
