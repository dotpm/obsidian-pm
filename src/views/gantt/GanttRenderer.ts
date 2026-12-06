import type PMPlugin from '#main'
import type { StatusConfig, FlatTask } from '@dotpm/core'
import type { ProjectScope } from '#store'
import type { GanttCanvas, LabelSource } from '@dotpm/ui'
import type { DragState } from './GanttDragHandler'
import type { LinkState } from './GanttLinkHandler'
import type { TaskPageHost } from '../shell/taskPageHost'

export { renderGridLines, renderTodayLine, renderTimelineHeader } from '@dotpm/ui'
export { renderTaskBar, renderMilestoneLabels, renderDependencyArrows } from './GanttTaskBarRenderer'

/** The drawing surfaces plus everything the interactive layer needs to edit through them. */
export interface RendererContext extends GanttCanvas {
  plugin: PMPlugin
  scope: ProjectScope
  /** Resolved once per render pass. */
  statuses: StatusConfig[]
  /** The timeline label fields past the title, in order. */
  labelFields: string[]
  labelSource: LabelSource
  flatTasks: FlatTask[]
  drag: DragState
  link: LinkState
  onRefresh: () => Promise<void>
  /** Where a task opened from the timeline goes, when it is hosted. */
  taskHost: TaskPageHost | null
  cleanupFns: (() => void)[]
}
