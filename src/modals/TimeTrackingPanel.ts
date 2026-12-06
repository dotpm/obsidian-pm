import { type Task, TASK_TYPE_SPECS, totalLoggedHours, today, t } from '@dotpm/core'
import { renderAddButton, IconButton } from '@dotpm/ui'

export function renderTimeTrackingPanel(container: HTMLElement, task: Task): void {
  if (!TASK_TYPE_SPECS[task.type].span) return

  const timeSection = container.createDiv('pm-modal-section')
  const timeHeader = timeSection.createDiv('pm-modal-section-header')
  const logged = totalLoggedHours(task)
  const est = task.timeEstimate ?? 0
  const timeLabel = est > 0 ? t('time.heading', { logged, estimate: est }) : t('time.headingLogged', { logged })
  timeHeader.createEl('h4', { text: timeLabel, cls: 'pm-modal-section-title' })

  const estRow = timeSection.createDiv('pm-time-est-row')
  estRow.createSpan({ text: t('time.estimate'), cls: 'pm-time-label' })
  const estInput = estRow.createEl('input', { type: 'number', cls: 'pm-prop-text pm-time-est-input' })
  estInput.value = est > 0 ? String(est) : ''
  estInput.placeholder = t('time.hours')
  estInput.min = '0'
  estInput.step = '0.5'
  estInput.addEventListener('change', () => {
    const v = parseFloat(estInput.value)
    task.timeEstimate = isNaN(v) || v <= 0 ? undefined : v
  })

  const logList = timeSection.createDiv('pm-time-log-list')
  const renderLogs = () => {
    logList.empty()
    if (!task.timeLogs) task.timeLogs = []
    const logs = task.timeLogs
    for (let i = 0; i < logs.length; i++) {
      const log = logs[i]
      const row = logList.createDiv('pm-time-log-row')

      const dateInput = row.createEl('input', { type: 'date', cls: 'pm-prop-date pm-time-log-date' })
      dateInput.value = log.date
      dateInput.addEventListener('change', () => {
        log.date = dateInput.value
      })

      const hoursInput = row.createEl('input', { type: 'number', cls: 'pm-prop-text pm-time-log-hours' })
      hoursInput.value = String(log.hours)
      hoursInput.min = '0'
      hoursInput.step = '0.25'
      hoursInput.placeholder = t('time.hours')
      hoursInput.addEventListener('change', () => {
        log.hours = parseFloat(hoursInput.value) || 0
      })

      const noteInput = row.createEl('input', { type: 'text', cls: 'pm-prop-text pm-time-log-note' })
      noteInput.value = log.note
      noteInput.placeholder = t('time.notePlaceholder')
      noteInput.addEventListener('change', () => {
        log.note = noteInput.value
      })

      new IconButton(row)
        .setIcon('x')
        .setTooltip(t('time.removeLog'))
        .onClick(() => {
          logs.splice(i, 1)
          renderLogs()
        })
    }
  }
  renderLogs()

  renderAddButton(timeSection, t('time.logTime'), () => {
    if (!task.timeLogs) task.timeLogs = []
    task.timeLogs.push({
      date: today().toString(),
      hours: 0,
      note: ''
    })
    renderLogs()
  })
}
