import { type App, type HoverParent, Keymap } from 'obsidian'

export interface MarkdownLinkOptions {
  app: App
  sourcePath: string
  /** Leave out inside a modal: Obsidian draws hover previews below modals. */
  hoverParent?: HoverParent
  open?: (linktext: string, event: MouseEvent) => Promise<void>
}

const linktextOf = (link: HTMLElement): string => link.getAttribute('data-href') || link.getAttribute('href') || ''

/** Gives the links in markdown from `MarkdownRenderer.render` the click and hover behavior of reading view. */
export function handleMarkdownLinks(el: HTMLElement, options: MarkdownLinkOptions): void {
  const { app, sourcePath, hoverParent, open } = options

  const follow = (event: MouseEvent, link: HTMLElement) => {
    const linktext = linktextOf(link)
    if (!linktext || event.button > 1) return
    event.preventDefault()
    if (open) void open(linktext, event)
    else void app.workspace.openLinkText(linktext, sourcePath, Keymap.isModEvent(event))
  }
  el.on('click', 'a.internal-link', follow)
  el.on('auxclick', 'a.internal-link', follow)

  if (hoverParent) {
    el.on('mouseover', 'a.internal-link', (event, link) => {
      app.workspace.trigger('hover-link', {
        event,
        source: 'preview',
        hoverParent,
        targetEl: link,
        linktext: linktextOf(link),
        sourcePath
      })
    })
  }

  // Electron ignores a file:// link opened in a new window, and every external link here has target="_blank".
  el.on('click', 'a.external-link', (event, link) => {
    const href = link.getAttribute('href')
    if (!href?.startsWith('file://')) return
    event.preventDefault()
    activeWindow.open(href)
  })
}
