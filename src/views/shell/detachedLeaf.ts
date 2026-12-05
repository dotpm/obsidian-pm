import { type App, WorkspaceLeaf } from 'obsidian'

/**
 * A leaf that is never added to the workspace. Obsidian views need one to be built, and a
 * shell that hosts a view in its own pane has no tab to give them. The constructor is not
 * in the public typings.
 */
export const DetachedLeaf = WorkspaceLeaf as unknown as new (app: App) => WorkspaceLeaf
