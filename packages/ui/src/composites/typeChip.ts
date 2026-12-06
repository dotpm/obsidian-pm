import { type MessageKey, type TaskType, t } from '@dotpm/core'
import { Chip } from '#primitives/Chip'

/** The chip each task type other than a plain task shows beside its title. */
const TYPE_CHIPS: Partial<Record<TaskType, { label: MessageKey; tooltip: MessageKey; color: string }>> = {
  milestone: { label: 'chip.milestone', tooltip: 'taskForm.typeMilestone', color: 'var(--color-purple)' },
  subtask: { label: 'chip.subtask', tooltip: 'taskForm.typeSubtask', color: 'var(--color-green)' },
  meeting: { label: 'chip.meeting', tooltip: 'taskForm.typeMeeting', color: 'var(--color-cyan)' }
}

export function renderTypeChip(parent: HTMLElement, type: TaskType): void {
  const chip = TYPE_CHIPS[type]
  if (!chip) return
  new Chip(parent)
    .setLabel(t(chip.label))
    .setVariant('solid')
    .setSize('sm')
    .setColor(chip.color)
    .setTooltip(t(chip.tooltip))
}
