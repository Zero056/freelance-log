// Time tracking and billing rules. Pure functions over State: no DOM, no storage.
export interface Project { id: string; name: string; client: string; rate: number; currency: string; color: string; archived: boolean }
export interface Task { id: string; subject: string; projectId: string; parentId: string | null; progress: number; done: boolean; billable: boolean; createdAt: number }
export interface Entry { id: string; taskId: string; start: number; end: number | null; progress: number | null; note: string; billId: string | null }
export interface BillLine { subject: string; minutes: number; amount: number }
export interface Bill { id: string; number: number; projectId: string; projectName: string; client: string; rate: number; currency: string; from: string; to: string; createdAt: number; lines: BillLine[]; minutes: number; total: number; paid: boolean }
export interface State { version: 1; projects: Project[]; tasks: Task[]; entries: Entry[]; bills: Bill[]; nextBill: number }

export const emptyState = (): State => ({ version: 1, projects: [], tasks: [], entries: [], bills: [], nextBill: 1 })
export const newId = () => crypto.randomUUID()
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
export const toMinutes = (ms: number) => Math.round(ms / 60000)

const need = <T>(v: T | undefined, what: string): T => { if (v === undefined) throw new Error(`${what} no longer exists.`); return v }
export const getTask = (s: State, id: string) => need(s.tasks.find(t => t.id === id), 'This task')
export const getProject = (s: State, id: string) => need(s.projects.find(p => p.id === id), 'This project')
export const getEntry = (s: State, id: string) => need(s.entries.find(e => e.id === id), 'This time entry')
export const running = (s: State) => s.entries.find(e => e.end === null)

/* ---------- days (local calendar, safe across clock changes) ---------- */
export const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
export const dayStart = (key: string) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).getTime() }
export const addDays = (key: string, n: number) => { const [y, m, d] = key.split('-').map(Number); return dayKey(new Date(y, m - 1, d + n).getTime()) }
export const weekOf = (key: string) => { const dow = new Date(dayStart(key)).getDay(); return Array.from({ length: 7 }, (_, i) => addDays(key, i - dow)) }

/* ---------- tasks ---------- */
export const descendants = (s: State, id: string): string[] =>
  s.tasks.filter(t => t.parentId === id).flatMap(t => [t.id, ...descendants(s, t.id)])
export const taskPath = (s: State, t: Task): string => t.parentId ? `${taskPath(s, getTask(s, t.parentId))} / ${t.subject}` : t.subject
const isBilled = (s: State, ids: string[]) => s.entries.some(e => e.billId && ids.includes(e.taskId))
export const trackedMs = (s: State, taskId: string, now: number) => {
  const ids = new Set([taskId, ...descendants(s, taskId)])
  return s.entries.filter(e => ids.has(e.taskId)).reduce((n, e) => n + (e.end ?? now) - e.start, 0)
}

export type TaskInput = Pick<Task, 'subject' | 'projectId' | 'parentId' | 'progress' | 'done' | 'billable'>
export function saveTask(s: State, id: string | null, input: TaskInput, now: number): Task {
  const subject = input.subject.trim()
  if (!subject) throw new Error('Enter a subject for the task.')
  // A subtask always belongs to its parent's project, so its time lands on the right bill.
  const projectId = input.parentId ? getTask(s, input.parentId).projectId : getProject(s, input.projectId).id
  const clean = { ...input, subject, projectId, progress: clampProgress(input.progress) }
  if (!id) {
    const t: Task = { id: newId(), createdAt: now, ...clean }
    s.tasks.push(t)
    return t
  }
  const t = getTask(s, id), below = descendants(s, id)
  if (input.parentId && [id, ...below].includes(input.parentId)) throw new Error('A task cannot be a subtask of itself.')
  if (t.projectId !== projectId && isBilled(s, [id, ...below])) throw new Error('This task has billed time, so its project cannot change.')
  if (clean.done && running(s)?.taskId === id) throw new Error('End the running timer before marking this task done.')
  Object.assign(t, clean)
  for (const c of s.tasks) if (below.includes(c.id)) c.projectId = projectId
  return t
}
export function deleteTask(s: State, id: string) {
  const ids = [id, ...descendants(s, id)]
  if (isBilled(s, ids)) throw new Error('This task has billed time. Delete the bill first.')
  s.tasks = s.tasks.filter(t => !ids.includes(t.id))
  s.entries = s.entries.filter(e => !ids.includes(e.taskId))
}
const clampProgress = (n: number) => Math.min(100, Math.max(0, Math.round(n) || 0))

/* ---------- projects ---------- */
export type ProjectInput = Omit<Project, 'id'>
export function saveProject(s: State, id: string | null, input: ProjectInput): Project {
  const name = input.name.trim()
  if (!name) throw new Error('Enter a project name.')
  if (!Number.isFinite(input.rate) || input.rate < 0) throw new Error('Enter an hourly rate of 0 or more.')
  const clean = { ...input, name, client: input.client.trim() }
  if (id) return Object.assign(getProject(s, id), clean)
  const p = { id: newId(), ...clean }
  s.projects.push(p)
  return p
}
export function deleteProject(s: State, id: string) {
  if (s.tasks.some(t => t.projectId === id) || s.bills.some(b => b.projectId === id))
    throw new Error('This project has tasks or bills. Archive it instead.')
  s.projects = s.projects.filter(p => p.id !== id)
}

/* ---------- timer and entries ---------- */
export function startTask(s: State, taskId: string, now: number): Entry {
  if (running(s)) throw new Error('End the running task first.')
  const t = getTask(s, taskId)
  checkOverlap(s, null, now, now + 1)
  t.done = false
  const e: Entry = { id: newId(), taskId, start: now, end: null, progress: null, note: '', billId: null }
  s.entries.push(e)
  return e
}
export interface EndInput { subject: string; end: number; progress: number; note: string; done: boolean }
export function endTask(s: State, input: EndInput, now: number): Entry {
  const e = need(running(s), 'The running timer')
  const subject = input.subject.trim()
  if (!subject) throw new Error('Enter a subject for the task.')
  checkRange(e.start, input.end, now)
  checkOverlap(s, e.id, e.start, input.end)
  const t = getTask(s, e.taskId)
  t.subject = subject
  t.progress = input.done ? 100 : clampProgress(input.progress)
  t.done = input.done
  Object.assign(e, { end: input.end, progress: t.progress, note: input.note.trim() })
  return e
}
export function saveEntry(s: State, id: string | null, input: { taskId: string; start: number; end: number; note: string }, now: number): Entry {
  const existing = id ? getEntry(s, id) : null
  if (existing?.billId) throw new Error('This time is on a bill. Delete the bill to edit it.')
  if (existing?.end === null) throw new Error('End the running task before editing its time.')
  getTask(s, input.taskId)
  checkRange(input.start, input.end, now)
  checkOverlap(s, id, input.start, input.end)
  const clean = { ...input, note: input.note.trim() }
  if (existing) return Object.assign(existing, clean)
  const e: Entry = { id: newId(), progress: null, billId: null, ...clean }
  s.entries.push(e)
  return e
}
export function deleteEntry(s: State, id: string) {
  if (getEntry(s, id).billId) throw new Error('This time is on a bill. Delete the bill first.')
  s.entries = s.entries.filter(e => e.id !== id)
}
function checkRange(start: number, end: number, now: number) {
  if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error('Enter a start and an end time.')
  if (end <= start) throw new Error('The end must be after the start.')
  if (end > now) throw new Error('The end cannot be in the future.')
}
function checkOverlap(s: State, id: string | null, start: number, end: number) {
  const hit = s.entries.find(e => e.id !== id && start < (e.end ?? Infinity) && end > e.start)
  if (hit) throw new Error(`These times overlap with "${getTask(s, hit.taskId).subject}".`)
}

/* ---------- timesheet ---------- */
export interface Slice { entry: Entry; task: Task; project: Project; start: number; end: number; live: boolean; minutes: number; amount: number }
/** Work inside one local day. Entries that cross midnight are split between the days. */
export function timesheet(s: State, key: string, now: number): Slice[] {
  const from = dayStart(key), to = dayStart(addDays(key, 1))
  return s.entries
    .filter(e => e.start < to && (e.end ?? now) > from)
    .map(e => {
      const task = getTask(s, e.taskId), project = getProject(s, task.projectId)
      const start = Math.max(e.start, from), end = Math.min(e.end ?? now, to)
      const minutes = toMinutes(end - start)
      return { entry: e, task, project, start, end, live: e.end === null, minutes, amount: task.billable ? round2(minutes * project.rate / 60) : 0 }
    })
    .sort((a, b) => a.start - b.start)
}
export const sumMinutes = (x: { minutes: number }[]) => x.reduce((n, i) => n + i.minutes, 0)
export function moneyByCurrency(items: { currency: string; amount: number }[]): [string, number][] {
  const m = new Map<string, number>()
  for (const i of items) if (i.amount) m.set(i.currency, round2((m.get(i.currency) ?? 0) + i.amount))
  return [...m]
}

/* ---------- bills ---------- */
/** Finished, billable, not-yet-billed entries that started within [from, to], both days included. */
export function unbilledEntries(s: State, projectId: string, from: string, to: string) {
  const a = dayStart(from), b = dayStart(addDays(to, 1))
  return s.entries.filter(e => {
    const t = getTask(s, e.taskId)
    return t.projectId === projectId && t.billable && e.end !== null && !e.billId && e.start >= a && e.start < b
  })
}
export function billLines(s: State, entries: Entry[], rate: number): BillLine[] {
  const m = new Map<string, number>()
  for (const e of entries) m.set(e.taskId, (m.get(e.taskId) ?? 0) + toMinutes(e.end! - e.start))
  return [...m].map(([id, minutes]) => ({ subject: taskPath(s, getTask(s, id)), minutes, amount: round2(minutes * rate / 60) }))
}
export const billTotal = (lines: BillLine[]) => round2(lines.reduce((n, l) => n + l.amount, 0))
export function createBill(s: State, projectId: string, from: string, to: string, now: number): Bill {
  const p = getProject(s, projectId)
  if (!from || !to || from > to) throw new Error('Choose a start date that is not after the end date.')
  if (p.rate <= 0) throw new Error('Set an hourly rate on the project first.')
  const entries = unbilledEntries(s, projectId, from, to), lines = billLines(s, entries, p.rate)
  if (!sumMinutes(lines)) throw new Error('There is no unbilled time in these dates.')
  // Everything is copied, so later edits to the project or tasks never change an issued bill.
  const bill: Bill = { id: newId(), number: s.nextBill++, projectId, projectName: p.name, client: p.client, rate: p.rate, currency: p.currency, from, to, createdAt: now, lines, minutes: sumMinutes(lines), total: billTotal(lines), paid: false }
  for (const e of entries) e.billId = bill.id
  s.bills.push(bill)
  return bill
}
export function deleteBill(s: State, id: string) {
  s.bills = s.bills.filter(b => b.id !== id)
  for (const e of s.entries) if (e.billId === id) e.billId = null
}

/* ---------- formatting and export ---------- */
export const fmtMinutes = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
export const fmtClock = (ms: number) => { const t = Math.max(0, Math.floor(ms / 1000)); return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map(n => String(n).padStart(2, '0')).join(':') }
export const fmtMoney = (n: number, cur: string) => `${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`
export const hhmm = (t: number) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
export const esc = (v: unknown) => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const cell = (v: string | number) => {
  // A leading = + - @ in text would run as a formula in Excel.
  const t = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v)
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
}
export function timesheetCsv(s: State, key: string, now: number) {
  const rows = timesheet(s, key, now), end = dayStart(addDays(key, 1))
  const out: (string | number)[][] = [['Date', 'Project', 'Client', 'Task', 'Start', 'End', 'Minutes', 'Hours', 'Progress %', 'Note', 'Amount', 'Currency']]
  for (const r of rows) out.push([key, r.project.name, r.project.client, taskPath(s, r.task), hhmm(r.start), r.live ? 'running' : r.end === end ? '24:00' : hhmm(r.end), r.minutes, round2(r.minutes / 60), r.entry.progress ?? '', r.entry.note, r.amount, r.project.currency])
  out.push(['Total', '', '', '', '', '', sumMinutes(rows), round2(sumMinutes(rows) / 60), '', '', '', ''])
  return '\uFEFF' + out.map(r => r.map(cell).join(',')).join('\r\n')
}
export function billHtml(b: Bill) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bill ${b.number}</title><style>body{font:16px/1.5 system-ui,sans-serif;color:#12312c;max-width:720px;margin:0 auto;padding:32px 20px}h1{margin:0 0 4px}table{width:100%;border-collapse:collapse;margin:28px 0}td,th{padding:10px 6px;border-bottom:1px solid #c9d6d2;text-align:start}td+td,th+th{text-align:end;white-space:nowrap}tfoot td{font-weight:700;border-bottom:0}</style></head><body><h1>Bill ${b.number}</h1><p>${b.client ? `For ${esc(b.client)}<br>` : ''}Project: <span dir="auto">${esc(b.projectName)}</span><br>Issued ${dayKey(b.createdAt)}<br>Work from ${b.from} to ${b.to}<br>Rate: ${fmtMoney(b.rate, esc(b.currency))} per hour</p><table><thead><tr><th>Task</th><th>Time</th><th>Amount</th></tr></thead><tbody>${b.lines.map(l => `<tr><td dir="auto">${esc(l.subject)}</td><td>${fmtMinutes(l.minutes)}</td><td>${fmtMoney(l.amount, esc(b.currency))}</td></tr>`).join('')}</tbody><tfoot><tr><td>Total</td><td>${fmtMinutes(b.minutes)}</td><td>${fmtMoney(b.total, esc(b.currency))}</td></tr></tfoot></table>${b.paid ? '<p>Paid</p>' : ''}</body></html>`
}

/** Parses a backup or saved data, and rejects anything the app could not safely show. */
export function parseState(json: string): State {
  const bad = (): never => { throw new Error('This file is not a valid Freelance Log backup.') }
  let s: State
  try { s = JSON.parse(json) } catch { return bad() }
  if (!s || s.version !== 1 || !Number.isInteger(s.nextBill)) bad()
  const str = (o: any, ...k: string[]) => k.every(x => typeof o[x] === 'string')
  const num = (o: any, ...k: string[]) => k.every(x => Number.isFinite(o[x]))
  const list = (a: unknown, ok: (o: any) => boolean) => { if (!Array.isArray(a) || !a.every(o => o && str(o, 'id') && ok(o)) || new Set(a.map(o => o.id)).size !== a.length) bad() }
  list(s.projects, p => str(p, 'name', 'client', 'currency') && num(p, 'rate') && /^#[0-9a-f]{6}$/i.test(p.color))
  const projects = new Set(s.projects.map(p => p.id))
  list(s.tasks, t => str(t, 'subject') && num(t, 'progress', 'createdAt') && projects.has(t.projectId))
  const tasks = new Map(s.tasks.map(t => [t.id, t]))
  for (const t of s.tasks) {
    const seen = new Set<string>()
    for (let c: Task | undefined = t; c; c = c.parentId ? tasks.get(c.parentId) ?? bad() : undefined) { if (seen.has(c.id)) bad(); seen.add(c.id) }
  }
  list(s.bills, b => str(b, 'projectName', 'client', 'currency', 'from', 'to') && num(b, 'number', 'rate', 'total', 'minutes', 'createdAt') && projects.has(b.projectId) && Array.isArray(b.lines) && b.lines.every((l: any) => l && str(l, 'subject') && num(l, 'minutes', 'amount')))
  const bills = new Set(s.bills.map(b => b.id))
  list(s.entries, e => str(e, 'note') && num(e, 'start') && tasks.has(e.taskId) && (e.end === null || (num(e, 'end') && e.end > e.start)) && (e.progress === null || num(e, 'progress')) && (e.billId === null || bills.has(e.billId)))
  if (s.entries.filter(e => e.end === null).length > 1) bad()
  return s
}
