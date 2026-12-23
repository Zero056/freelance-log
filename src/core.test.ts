import { beforeEach, describe, expect, it } from 'vitest'
import * as c from './core'

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime()
const now = at(28, 12)
let s: c.State, p: c.Project, t: c.Task
const task = (subject: string, over: Partial<c.TaskInput> = {}) => c.saveTask(s, null, { subject, projectId: p.id, parentId: null, progress: 0, done: false, billable: true, ...over }, 1)
const edit = (x: c.Task, over: Partial<c.TaskInput>) => c.saveTask(s, x.id, { ...x, ...over }, now)
const log = (taskId: string, start: number, end: number) => c.saveEntry(s, null, { taskId, start, end, note: '' }, now)
beforeEach(() => {
  s = c.emptyState()
  p = c.saveProject(s, null, { name: 'Shop', client: 'Mona', rate: 20, currency: 'USD', color: '#0b6b5d', archived: false })
  t = task('Checkout')
})

describe('timer', () => {
  it('records start, end, subject, progress and note', () => {
    c.startTask(s, t.id, at(23, 9))
    const e = c.endTask(s, { subject: 'Checkout page', end: at(23, 10, 30), progress: 60, note: ' form ', done: false }, now)
    expect(e).toMatchObject({ start: at(23, 9), end: at(23, 10, 30), progress: 60, note: 'form' })
    expect(t).toMatchObject({ subject: 'Checkout page', progress: 60, done: false })
    expect(c.running(s)).toBeUndefined()
  })
  it('allows one running task', () => {
    c.startTask(s, t.id, at(23, 9))
    expect(() => c.startTask(s, task('B').id, at(23, 10))).toThrow('End the running')
  })
  it('done means 100, and starting again reopens', () => {
    c.startTask(s, t.id, at(23, 9))
    c.endTask(s, { subject: 'x', end: at(23, 10), progress: 10, note: '', done: true }, now)
    expect(t).toMatchObject({ progress: 100, done: true })
    c.startTask(s, t.id, at(23, 11)); expect(t.done).toBe(false)
  })
  it('rejects backwards and future ends and leaves the timer running', () => {
    c.startTask(s, t.id, at(23, 9))
    for (const end of [at(23, 8), at(23, 9), now + 1, NaN]) expect(() => c.endTask(s, { subject: 'x', end, progress: 0, note: '', done: false }, now)).toThrow()
    expect(c.running(s)).toBeDefined()
  })
  it('rejects overlaps but allows touching entries', () => {
    log(t.id, at(23, 9), at(23, 10)); log(t.id, at(23, 10), at(23, 11))
    expect(() => log(t.id, at(23, 9, 30), at(23, 9, 40))).toThrow('overlap')
  })
})

describe('subtasks', () => {
  it('inherit project, roll time up, and move and delete with the parent', () => {
    const q = c.saveProject(s, null, { ...p, name: 'Q' })
    const sub = task('Sub', { parentId: t.id, projectId: q.id }), deep = task('Deep', { parentId: sub.id })
    expect(sub.projectId).toBe(p.id)
    expect(c.taskPath(s, deep)).toBe('Checkout / Sub / Deep')
    log(t.id, at(23, 9), at(23, 10)); log(deep.id, at(23, 10), at(23, 12))
    expect(c.trackedMs(s, t.id, now)).toBe(3 * 3600e3)
    edit(t, { projectId: q.id }); expect(deep.projectId).toBe(q.id)
    expect(() => edit(t, { parentId: deep.id })).toThrow('itself')
    c.deleteTask(s, t.id); expect(s.tasks).toEqual([]); expect(s.entries).toEqual([])
  })
})

describe('timesheet', () => {
  it('splits work that crosses midnight', () => {
    log(t.id, at(23, 23), at(24, 1, 30))
    expect(c.sumMinutes(c.timesheet(s, '2026-12-23', now))).toBe(60)
    expect(c.sumMinutes(c.timesheet(s, '2026-12-24', now))).toBe(90)
    expect(c.timesheet(s, '2026-12-25', now)).toEqual([])
    expect(c.timesheetCsv(s, '2026-12-23', now)).toContain('23:00,24:00,60,1,')
  })
  it('includes the running task and prices only billable work', () => {
    log(task('Free', { billable: false }).id, at(23, 8), at(23, 9)); c.startTask(s, t.id, at(23, 9))
    const r = c.timesheet(s, '2026-12-23', at(23, 9, 45))
    expect(r.map(x => [x.minutes, x.amount, x.live])).toEqual([[60, 0, false], [45, 15, true]])
  })
  it('crosses month and year ends', () => {
    expect(c.addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(c.weekOf('2026-12-23')[0]).toBe('2026-12-20')
  })
  it('escapes CSV', () => {
    edit(t, { subject: '=SUM(1), "x"' }); log(t.id, at(23, 9), at(23, 10))
    expect(c.timesheetCsv(s, '2026-12-23', now)).toContain(`"'=SUM(1), ""x"""`)
  })
})

describe('bills', () => {
  const bill = () => c.createBill(s, p.id, '2026-12-23', '2026-12-24', now)
  it('bills each entry once, inside the dates, and stays fixed', () => {
    const sub = task('Sub', { parentId: t.id })
    log(t.id, at(23, 9), at(23, 10, 20)); log(sub.id, at(24, 9), at(24, 9, 10)); log(t.id, at(25, 9), at(25, 10))
    log(task('Free', { billable: false }).id, at(23, 12), at(23, 13))
    const b = bill()
    expect(b.lines).toEqual([{ subject: 'Checkout', minutes: 80, amount: 26.67 }, { subject: 'Checkout / Sub', minutes: 10, amount: 3.33 }])
    expect(b).toMatchObject({ number: 1, total: 30, minutes: 90 })
    expect(bill).toThrow('no unbilled')
    c.saveProject(s, p.id, { ...p, rate: 99 }); expect(b.total).toBe(30)
  })
  it('locks billed time until the bill is deleted', () => {
    const e = log(t.id, at(23, 9), at(23, 10)), b = bill()
    expect(() => c.deleteEntry(s, e.id)).toThrow(); expect(() => c.deleteTask(s, t.id)).toThrow(); expect(() => c.deleteProject(s, p.id)).toThrow()
    expect(() => c.saveEntry(s, e.id, { taskId: t.id, start: 1, end: 2, note: '' }, now)).toThrow()
    c.deleteBill(s, b.id); c.deleteEntry(s, e.id); expect(bill).toThrow('no unbilled')
  })
  it('skips the running timer and needs a rate', () => {
    c.startTask(s, t.id, at(23, 9)); expect(bill).toThrow('no unbilled')
    p.rate = 0; expect(bill).toThrow('rate')
  })
  it('escapes HTML', () => {
    edit(t, { subject: '<img src=x>' }); log(t.id, at(23, 9), at(23, 10))
    expect(c.billHtml(bill())).not.toContain('<img')
  })
})

describe('backup', () => {
  it('round-trips and rejects damaged data', () => {
    log(t.id, at(23, 9), at(23, 10)); c.createBill(s, p.id, '2026-12-23', '2026-12-23', now)
    const j = JSON.stringify(s); expect(c.parseState(j)).toEqual(s)
    const broken: ((x: any) => void)[] = [x => { x.version = 2 }, x => { x.tasks[0].projectId = 'no' }, x => { x.tasks[0].parentId = x.tasks[0].id }, x => { x.entries[0].end = 0 }, x => { x.projects[0].color = 'red" onload="' }, x => { x.bills = [] }]
    for (const f of broken) { const x = JSON.parse(j); f(x); expect(() => c.parseState(JSON.stringify(x))).toThrow('not a valid') }
    expect(() => c.parseState('null')).toThrow('not a valid')
  })
})
