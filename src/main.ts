import logo from './zerozoom.png'
import '@fontsource-variable/readex-pro'
import './style.css'
import { App } from '@capacitor/app'
import * as c from './core'
import { load, save, shareFile } from './platform'

const { esc } = c
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!
const view = $('#view'), dock = $('#dock'), sheet = $<HTMLDialogElement>('#sheet'), toastEl = $('#toast')
const COLORS = ['#0b6b5d', '#2f5fd0', '#a63d8f', '#c2412d', '#6b7a1e', '#5b4bb5', '#0f7c9c', '#7a5230']
const CURRENCIES = ['USD', 'EUR', 'EGP', 'SAR', 'AED', 'GBP']
const TABS = { tasks: 'Tasks', sheet: 'Timesheet', projects: 'Projects', bills: 'Bills' }
type Tab = keyof typeof TABS

let state: c.State
let tab: Tab = 'tasks'
let day = c.dayKey(Date.now())
let filter = '', showDone = false

/* ---------- helpers ---------- */
let toastTimer = 0
function toast(msg: string) {
  // A modal dialog covers the page, so the message has to live inside it while one is open.
  ;(sheet.open ? sheet : document.body).append(toastEl)
  toastEl.textContent = msg; toastEl.classList.add('on')
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => toastEl.classList.remove('on'), 3500)
}
/** Applies a change to a copy, so a rejected change or a failed save never leaves half-made state. */
async function change<T>(fn: (s: c.State) => T): Promise<T> {
  const draft = structuredClone(state), out = fn(draft), before = state
  state = draft
  try { await save(draft) } catch { if (state === draft) state = before; throw new Error('Could not save to this phone. Free some storage and try again.') }
  render()
  return out
}
const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const longDay = (k: string) => new Date(c.dayStart(k)).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
const local = (t: number) => `${c.dayKey(t)}T${c.hhmm(t)}`
const money = (items: { currency: string; amount: number }[]) => c.moneyByCurrency(items).map(([cur, n]) => c.fmtMoney(n, esc(cur))).join(' + ')
const btn = (act: string, label: string, cls = '', id = '') => `<button type="button" class="${cls}" data-act="${act}" data-id="${esc(id)}">${label}</button>`
const field = (label: string, control: string) => `<label class="field"><span>${label}</span>${control}</label>`
const options = (list: [string, string][], sel: string) => list.map(([v, l]) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(l)}</option>`).join('')
const empty = (title: string, body: string, action = '') => `<div class="empty"><h2>${title}</h2><p>${body}</p>${action}</div>`
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z"/></svg>'

/* ---------- screens ---------- */
function tasksView() {
  const now = Date.now(), projects = state.projects.filter(p => !p.archived)
  if (!projects.length) return `<header><h1>Tasks</h1></header>${empty('Start with a project', 'A project holds your tasks and the hourly rate used for its bills.', btn('project', 'Add project', 'primary'))}`
  if (filter && !projects.some(p => p.id === filter)) filter = ''
  const live = c.running(state)
  const shows = (t: c.Task): boolean => (showDone || !t.done || live?.taskId === t.id) || state.tasks.some(k => k.parentId === t.id && shows(k))
  const row = (t: c.Task, depth: number): string => {
    if (!shows(t)) return ''
    const p = c.getProject(state, t.projectId), on = live?.taskId === t.id
    return `<li class="task${t.done ? ' done' : ''}" style="--depth:${Math.min(depth, 4)};--c:${p.color}">
      <button type="button" class="body" data-act="task" data-id="${t.id}"><b dir="auto">${esc(t.subject)}</b>
        <span class="meta"><span>${c.fmtMinutes(c.toMinutes(c.trackedMs(state, t.id, now)))}</span><span>${t.done ? 'Done' : `${t.progress}%`}</span>${t.billable ? '' : '<span>Not billed</span>'}</span>
        <span class="bar"><i style="width:${t.progress}%"></i></span></button>
      ${on ? btn('end', 'End', 'punch live') : `<button type="button" class="punch" data-act="start" data-id="${t.id}" aria-label="Start ${esc(t.subject)}">${PLAY}Start</button>`}
    </li>${state.tasks.filter(k => k.parentId === t.id).map(k => row(k, depth + 1)).join('')}`
  }
  const groups = projects.filter(p => !filter || p.id === filter).map(p => {
    const rows = state.tasks.filter(t => t.projectId === p.id && !t.parentId).map(t => row(t, 0)).join('')
    return rows ? `<section><h2 class="group" style="--c:${p.color}" dir="auto">${esc(p.name)}</h2><ul>${rows}</ul></section>` : ''
  }).join('')
  return `<header><h1>Tasks</h1>${btn('new-task', 'Add task', 'primary')}</header>
    <div class="filters"><select data-change="filter" aria-label="Project">${options([['', 'All projects'], ...projects.map(p => [p.id, p.name] as [string, string])], filter)}</select>
    <label class="check"><input type="checkbox" data-change="done"${showDone ? ' checked' : ''}> Show done</label></div>
    ${groups || empty('No open tasks here', 'Add a task, then press Start when you begin working on it.')}`
}

function timesheetView() {
  const now = Date.now(), rows = c.timesheet(state, day, now), today = c.dayKey(now)
  const week = c.weekOf(day).map(k => ({ k, m: c.sumMinutes(c.timesheet(state, k, now)) })), max = Math.max(480, ...week.map(w => w.m))
  const a = c.dayStart(day), span = c.dayStart(c.addDays(day, 1)) - a
  const per = new Map<string, c.Slice[]>()
  for (const r of rows) per.set(r.project.id, [...(per.get(r.project.id) ?? []), r])
  const cash = money(rows.map(r => ({ currency: r.project.currency, amount: r.amount })))
  return `<header><h1>Timesheet</h1>${rows.length ? btn('share-day', 'Share', 'quiet') : ''}</header>
    <div class="week">${btn('week', '‹', 'nav', '-7').replace('<button', '<button aria-label="Previous week"')}${week.map(w => `<button type="button" data-act="day" data-id="${w.k}" class="${w.k === day ? 'sel' : ''}${w.k === today ? ' today' : ''}" aria-label="${longDay(w.k)}, ${c.fmtMinutes(w.m)}"><i><u style="height:${w.m / max * 100}%"></u></i>${new Date(c.dayStart(w.k)).toLocaleDateString('en-GB', { weekday: 'narrow' })}<b>${+w.k.slice(8)}</b></button>`).join('')}${btn('week', '›', 'nav', '7').replace('<button', '<button aria-label="Next week"')}</div>
    <div class="dayhead"><h2>${longDay(day)}</h2><p class="total">${c.fmtMinutes(c.sumMinutes(rows))}</p>${cash ? `<p>${cash} earned</p>` : ''}</div>
    <div class="ruler" aria-hidden="true"><div>${rows.map(r => `<i class="${r.live ? 'live' : ''}" style="--c:${r.project.color};left:${(r.start - a) / span * 100}%;width:${(r.end - r.start) / span * 100}%"></i>`).join('')}</div><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
    ${rows.length ? `<ul class="entries">${rows.map(r => `<li style="--c:${r.project.color}"><button type="button" class="body" data-act="${r.live ? 'end' : 'entry'}" data-id="${r.entry.id}">
        <span class="when">${time(r.start)}<br>${r.live ? 'now' : time(r.end)}</span>
        <span class="what"><b dir="auto">${esc(c.taskPath(state, r.task))}</b><span class="meta"><span dir="auto">${esc(r.project.name)}</span>${r.entry.progress === null ? '' : `<span>${r.entry.progress}%</span>`}${r.entry.billId ? '<span>Billed</span>' : ''}</span>${r.entry.note ? `<span class="note" dir="auto">${esc(r.entry.note)}</span>` : ''}</span>
        <span class="dur">${c.fmtMinutes(r.minutes)}</span></button></li>`).join('')}</ul>
      ${per.size > 1 ? `<h2 class="sub">By project</h2><ul class="sums">${[...per.values()].map(l => `<li style="--c:${l[0].project.color}"><span dir="auto">${esc(l[0].project.name)}</span><b>${c.fmtMinutes(c.sumMinutes(l))}</b></li>`).join('')}</ul>` : ''}` : empty('No work on this day', 'Time appears here when you start a task. Forgot the timer? Add the time yourself.')}
    ${state.tasks.length ? btn('new-entry', 'Add time', 'wide') : ''}`
}

function projectsView() {
  const now = Date.now()
  const card = (p: c.Project) => {
    const ms = state.tasks.filter(t => t.projectId === p.id && !t.parentId).reduce((n, t) => n + c.trackedMs(state, t.id, now), 0)
    return `<li style="--c:${p.color}"><button type="button" class="body" data-act="project" data-id="${p.id}"><b dir="auto">${esc(p.name)}</b><span class="meta">${p.client ? `<span dir="auto">${esc(p.client)}</span>` : ''}<span>${c.fmtMoney(p.rate, esc(p.currency))} per hour</span><span>${c.fmtMinutes(c.toMinutes(ms))}</span></span></button></li>`
  }
  const open = state.projects.filter(p => !p.archived), old = state.projects.filter(p => p.archived)
  return `<header><h1>Projects</h1>${btn('project', 'Add project', 'primary')}</header>
    ${open.length ? `<ul class="plain">${open.map(card).join('')}</ul>` : empty('No projects yet', 'Add one for each client job, with its hourly rate.')}
    ${old.length ? `<h2 class="sub">Archived</h2><ul class="plain">${old.map(card).join('')}</ul>` : ''}
    <h2 class="sub">Backup</h2><p class="hint">Your data is only on this phone. Save a backup before changing phones or uninstalling.</p>
    <div class="row">${btn('backup', 'Save backup')}${btn('restore', 'Restore backup')}</div>`
}

const span = (projectId: string): [string, string] => {
  const starts = c.unbilledEntries(state, projectId, '2000-01-01', c.dayKey(Date.now())).map(e => e.start)
  return [c.dayKey(starts.length ? Math.min(...starts) : Date.now()), c.dayKey(Date.now())]
}
function billsView() {
  const due = state.projects.map(p => ({ p, lines: c.billLines(state, c.unbilledEntries(state, p.id, ...span(p.id)), p.rate) })).filter(x => c.sumMinutes(x.lines))
  const bills = [...state.bills].reverse()
  return `<header><h1>Bills</h1></header>
    ${due.length ? `<h2 class="sub first">Ready to bill</h2><ul class="plain">${due.map(({ p, lines }) => `<li class="split" style="--c:${p.color}"><div class="body"><b dir="auto">${esc(p.name)}</b><span class="meta"><span>${c.fmtMinutes(c.sumMinutes(lines))}</span><span>${c.fmtMoney(c.billTotal(lines), esc(p.currency))}</span></span></div>${btn('new-bill', 'Create bill', 'primary', p.id)}</li>`).join('')}</ul>` : ''}
    ${bills.length ? `<h2 class="sub${due.length ? '' : ' first'}">Created</h2><ul class="plain">${bills.map(b => `<li style="--c:${c.getProject(state, b.projectId).color}"><button type="button" class="body" data-act="bill" data-id="${b.id}"><b dir="auto">Bill ${b.number}, ${esc(b.projectName)}</b><span class="meta"><span>${c.fmtMoney(b.total, esc(b.currency))}</span><span>${b.paid ? 'Paid' : 'Not paid'}</span></span></button></li>`).join('')}</ul>` : ''}
    ${due.length || bills.length ? '' : empty('Nothing to bill yet', 'Finished work on billable tasks shows up here, priced at the project rate.')}`
}

const VIEWS: Record<Tab, () => string> = { tasks: tasksView, sheet: timesheetView, projects: projectsView, bills: billsView }
function render() {
  view.innerHTML = VIEWS[tab]() + `<div class="zz"><img src="${logo}" alt="ZeroZoom" width="400" height="88"></div>`
  const e = c.running(state)
  dock.innerHTML = `${e ? `<div class="running"><div><b dir="auto">${esc(c.getTask(state, e.taskId).subject)}</b><span>Started ${time(e.start)}</span></div><strong data-clock="${e.start}">${c.fmtClock(Date.now() - e.start)}</strong>${btn('end', 'End', 'endbtn')}</div>` : ''}
    <nav>${Object.entries(TABS).map(([k, l]) => `<button type="button" data-act="tab" data-id="${k}"${k === tab ? ' aria-current="page"' : ''}>${l}</button>`).join('')}</nav>`
}
setInterval(() => { for (const el of document.querySelectorAll<HTMLElement>('[data-clock]')) el.textContent = c.fmtClock(Date.now() - +el.dataset.clock!) }, 1000)

/* ---------- sheets ---------- */
let onSubmit: ((f: FormData) => Promise<void>) | null = null
function openSheet(title: string, body: string, submit?: { label: string; cls?: string; run: (f: FormData) => Promise<void> }, extra = '') {
  onSubmit = submit?.run ?? null
  sheet.innerHTML = `<form novalidate><div class="head"><h2 tabindex="-1" autofocus>${title}</h2>${btn('close', 'Close', 'quiet')}</div>${body}<p class="error" role="alert"></p>${submit ? `<button class="wide ${submit.cls ?? 'primary'}">${submit.label}</button>` : ''}${extra}</form>`
  if (!sheet.open) sheet.showModal()
  sheet.scrollTop = 0
}
const progressField = (n: number) => `<label class="field"><span>Progress <output>${n}%</output></span><input type="range" name="progress" min="0" max="100" step="5" value="${n}"></label>`
const checkbox = (name: string, label: string, on: boolean) => `<label class="check"><input type="checkbox" name="${name}"${on ? ' checked' : ''}> ${label}</label>`
const text = (f: FormData, k: string) => String(f.get(k) ?? '')
const stamp = (f: FormData, k: string, original?: number) => {
  // datetime-local has no seconds: keep the exact time when the field was not touched.
  const v = text(f, k)
  return original !== undefined && v === local(original) ? original : new Date(v).getTime()
}

function endSheet(then?: string) {
  const e = c.running(state)
  if (!e) return
  const t = c.getTask(state, e.taskId), end = Date.now()
  openSheet('End task', `${then ? `<p class="hint">End this one to start "${esc(c.getTask(state, then).subject)}".</p>` : ''}
    <p class="worked">${c.fmtClock(end - e.start)}</p>
    ${field('Subject', `<input name="subject" dir="auto" value="${esc(t.subject)}">`)}
    ${progressField(t.progress)}
    ${checkbox('done', 'Task is done', false)}
    ${field('What did you get done?', '<textarea name="note" rows="2" dir="auto"></textarea>')}
    ${field(`Ended (started ${time(e.start)})`, `<input type="datetime-local" name="end" value="${local(end)}">`)}`,
    { label: then ? 'End and start next' : 'End task', cls: 'marigold', run: async f => {
      await change(s => {
        c.endTask(s, { subject: text(f, 'subject'), end: stamp(f, 'end', end), progress: +text(f, 'progress'), note: text(f, 'note'), done: f.has('done') }, Date.now())
        if (then) c.startTask(s, then, Date.now())
      })
      sheet.close(); toast(then ? 'Task ended. Next one started.' : 'Task ended.')
    } }, btn('discard', 'Discard this time', 'danger wide', e.id))
}

function taskSheet(id: string | null, parent = '') {
  const t = id ? c.getTask(state, id) : null
  const parentId = t?.parentId ?? parent
  const below = t ? [t.id, ...c.descendants(state, t.id)] : []
  const projectId = parentId ? c.getTask(state, parentId).projectId : t?.projectId ?? (filter || state.projects.find(p => !p.archived)!.id)
  const history = t ? state.entries.filter(e => e.taskId === t.id && e.end).sort((a, b) => b.start - a.start) : []
  openSheet(t ? 'Task' : parentId ? 'New subtask' : 'New task', `
    ${field('Subject', `<input name="subject" dir="auto" value="${esc(t?.subject ?? '')}">`)}
    ${field('Project', `<select name="projectId" ${parentId ? 'disabled' : ''}>${options(state.projects.filter(p => !p.archived || p.id === projectId).map(p => [p.id, p.name]), projectId)}</select>`)}
    ${field('Subtask of', `<select name="parentId">${options([['', 'None, this is a main task'], ...state.tasks.filter(k => !below.includes(k.id)).map(k => [k.id, `${c.getProject(state, k.projectId).name}: ${c.taskPath(state, k)}`] as [string, string])], parentId)}</select>`)}
    ${progressField(t?.progress ?? 0)}
    ${checkbox('billable', 'Include in bills', t?.billable ?? true)}
    ${t ? checkbox('done', 'Task is done', t.done) : ''}
    ${history.length ? `<h3>Time on this task</h3><ul class="history">${history.map(e => `<li><button type="button" data-act="entry" data-id="${e.id}"><span>${new Date(e.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time(e.start)} to ${time(e.end!)}</span><b>${e.progress === null ? '' : `${e.progress}%`}</b></button></li>`).join('')}</ul>` : ''}`,
    { label: t ? 'Save task' : 'Add task', run: async f => {
      const p = text(f, 'parentId') || null
      await change(s => c.saveTask(s, id, { subject: text(f, 'subject'), parentId: p, projectId: text(f, 'projectId') || projectId, progress: f.has('done') && !t?.done ? 100 : +text(f, 'progress'), done: f.has('done'), billable: f.has('billable') }, Date.now()))
      sheet.close(); toast(t ? 'Task saved.' : 'Task added.')
    } }, t ? `<div class="row">${btn('subtask', 'Add subtask', '', t.id)}${btn('del-task', 'Delete task', 'danger', t.id)}</div>` : '')
}

function entrySheet(id: string | null) {
  const e = id ? c.getEntry(state, id) : null
  if (e?.billId) return billSheet(e.billId)
  const isToday = day === c.dayKey(Date.now())
  const end = e?.end ?? (isToday ? Date.now() : c.dayStart(day) + 10 * 3600e3), start = e?.start ?? end - 3600e3
  openSheet(e ? 'Edit time' : 'Add time', `
    ${field('Task', `<select name="taskId">${options(state.tasks.map(t => [t.id, `${c.getProject(state, t.projectId).name}: ${c.taskPath(state, t)}`]), e?.taskId ?? '')}</select>`)}
    ${field('Start', `<input type="datetime-local" name="start" value="${local(start)}">`)}
    ${field('End', `<input type="datetime-local" name="end" value="${local(end)}">`)}
    ${field('Note', `<textarea name="note" rows="2" dir="auto">${esc(e?.note ?? '')}</textarea>`)}`,
    { label: e ? 'Save time' : 'Add time', run: async f => {
      await change(s => c.saveEntry(s, id, { taskId: text(f, 'taskId'), start: stamp(f, 'start', e?.start), end: stamp(f, 'end', e?.end ?? undefined), note: text(f, 'note') }, Date.now()))
      sheet.close(); toast(e ? 'Time saved.' : 'Time added.')
    } }, e ? btn('discard', 'Delete time', 'danger wide', e.id) : '')
}

function projectSheet(id: string | null) {
  const p = id ? c.getProject(state, id) : null, color = p?.color ?? COLORS[state.projects.length % COLORS.length]
  const currency = p?.currency ?? state.projects.at(-1)?.currency ?? 'USD'
  openSheet(p ? 'Project' : 'New project', `
    ${field('Name', `<input name="name" dir="auto" value="${esc(p?.name ?? '')}">`)}
    ${field('Client (optional)', `<input name="client" dir="auto" value="${esc(p?.client ?? '')}">`)}
    <div class="row">${field('Rate per hour', `<input name="rate" type="number" inputmode="decimal" min="0" step="any" value="${p?.rate ?? ''}">`)}
    ${field('Currency', `<select name="currency">${options([...new Set([...CURRENCIES, currency])].map(x => [x, x]), currency)}</select>`)}</div>
    <fieldset><legend>Color</legend>${COLORS.map((x, i) => `<input type="radio" name="color" value="${x}" style="--c:${x}" aria-label="Color ${i + 1}"${x === color ? ' checked' : ''}>`).join('')}</fieldset>
    ${p ? checkbox('archived', 'Archived', p.archived) : ''}`,
    { label: p ? 'Save project' : 'Add project', run: async f => {
      if (f.has('archived') && c.running(state) && c.getTask(state, c.running(state)!.taskId).projectId === id) throw new Error('End the running task before archiving its project.')
      await change(s => c.saveProject(s, id, { name: text(f, 'name'), client: text(f, 'client'), rate: Number(text(f, 'rate') || 0), currency: text(f, 'currency'), color: text(f, 'color') || color, archived: f.has('archived') }))
      sheet.close(); toast(p ? 'Project saved.' : 'Project added.')
    } }, p ? btn('del-project', 'Delete project', 'danger wide', p.id) : '')
}

const billTable = (lines: c.BillLine[], cur: string) => `<table>${lines.map(l => `<tr><td dir="auto">${esc(l.subject)}</td><td>${c.fmtMinutes(l.minutes)}</td><td>${c.fmtMoney(l.amount, esc(cur))}</td></tr>`).join('')}<tr class="sum"><td>Total</td><td>${c.fmtMinutes(c.sumMinutes(lines))}</td><td>${c.fmtMoney(c.billTotal(lines), esc(cur))}</td></tr></table>`
function newBillSheet(id: string) {
  const p = c.getProject(state, id), [from, to] = span(id)
  const preview = (a: string, b: string) => { const l = a && b ? c.billLines(state, c.unbilledEntries(state, id, a, b), p.rate) : []; return l.length ? billTable(l, p.currency) : '<p class="hint">No unbilled time in these dates.</p>' }
  openSheet(`Bill for ${esc(p.name)}`, `<div class="row">${field('From', `<input type="date" name="from" value="${from}">`)}${field('To', `<input type="date" name="to" value="${to}">`)}</div><div id="preview">${preview(from, to)}</div>`,
    { label: 'Create bill', run: async f => {
      const b = await change(s => c.createBill(s, id, text(f, 'from'), text(f, 'to'), Date.now()))
      billSheet(b.id); toast('Bill created.')
    } })
  sheet.querySelector('form')!.addEventListener('change', ev => { const f = new FormData(ev.currentTarget as HTMLFormElement); $('#preview').innerHTML = preview(text(f, 'from'), text(f, 'to')) })
}
function billSheet(id: string) {
  const b = state.bills.find(x => x.id === id)!
  openSheet(`Bill ${b.number}`, `<p class="hint"><span dir="auto">${esc(b.projectName)}</span>${b.client ? ` for <span dir="auto">${esc(b.client)}</span>` : ''}<br>${b.from} to ${b.to}, ${c.fmtMoney(b.rate, esc(b.currency))} per hour</p>${billTable(b.lines, b.currency)}`, undefined,
    `${btn('share-bill', 'Share bill', 'primary wide', id)}<div class="row">${btn('paid', b.paid ? 'Mark as not paid' : 'Mark as paid', '', id)}${btn('del-bill', 'Delete bill', 'danger', id)}</div>`)
}
/** In-app confirmation: names what will be lost. */
function confirmSheet(title: string, body: string, label: string, run: () => Promise<void>) {
  openSheet(title, `<p>${body}</p>`, { label, cls: 'dangerfill', run })
}
const removal = (title: string, body: string, label: string, done: string, fn: (s: c.State) => void) =>
  confirmSheet(title, body, label, async () => { await change(fn); sheet.close(); toast(done) })

/* ---------- actions ---------- */
const actions: Record<string, (id: string) => unknown> = {
  tab: id => { tab = id as Tab; render(); scrollTo(0, 0) },
  close: () => sheet.close(),
  start: async id => { if (c.running(state)) endSheet(id); else { await change(s => c.startTask(s, id, Date.now())); toast('Task started.') } },
  end: () => endSheet(),
  task: id => taskSheet(id),
  'new-task': () => taskSheet(null),
  subtask: id => taskSheet(null, id),
  entry: id => entrySheet(id),
  'new-entry': () => entrySheet(null),
  project: id => projectSheet(id || null),
  'new-bill': id => newBillSheet(id),
  bill: id => billSheet(id),
  day: id => { day = id; render() },
  week: id => { day = c.addDays(day, +id); render() },
  discard: id => removal('Delete this time?', 'The recorded time is removed from the timesheet. The task stays.', 'Delete time', 'Time deleted.', s => c.deleteEntry(s, id)),
  'del-task': id => removal('Delete this task?', `"${esc(c.getTask(state, id).subject)}", its subtasks and all their recorded time will be deleted.`, 'Delete task', 'Task deleted.', s => c.deleteTask(s, id)),
  'del-project': id => removal('Delete this project?', `"${esc(c.getProject(state, id).name)}" will be deleted.`, 'Delete project', 'Project deleted.', s => c.deleteProject(s, id)),
  'del-bill': id => removal('Delete this bill?', 'Its time becomes unbilled again, so you can edit it or bill it later.', 'Delete bill', 'Bill deleted.', s => c.deleteBill(s, id)),
  paid: async id => { await change(s => { const b = s.bills.find(x => x.id === id)!; b.paid = !b.paid }); billSheet(id) },
  'share-bill': id => { const b = state.bills.find(x => x.id === id)!; return shareFile(`bill-${b.number}.html`, c.billHtml(b), 'text/html') },
  'share-day': () => shareFile(`timesheet-${day}.csv`, c.timesheetCsv(state, day, Date.now()), 'text/csv'),
  backup: () => shareFile(`freelance-log-backup-${c.dayKey(Date.now())}.json`, JSON.stringify(state), 'application/json'),
  restore: () => {
    const i = document.createElement('input')
    i.type = 'file'; i.accept = '.json,application/json'
    i.onchange = async () => {
      try {
        const next = c.parseState(await i.files![0].text())
        confirmSheet('Restore this backup?', `It has ${next.projects.length} projects, ${next.tasks.length} tasks and ${next.bills.length} bills. It replaces everything now in the app.`, 'Restore backup', async () => {
          await change(s => { Object.assign(s, next) }); sheet.close(); toast('Backup restored.')
        })
      } catch (e) { toast((e as Error).message) }
    }
    i.click()
  },
}
const fail = (e: unknown) => {
  const msg = (e as Error).message, slot = sheet.open && sheet.querySelector('.error')
  if (slot) { slot.textContent = msg; slot.scrollIntoView({ block: 'center' }) } else toast(msg)
}
document.addEventListener('click', async ev => {
  const el = (ev.target as Element).closest<HTMLElement>('[data-act]')
  if (el) try { await actions[el.dataset.act!](el.dataset.id ?? '') } catch (e) { fail(e) }
})
let busy = false
sheet.addEventListener('submit', async ev => {
  ev.preventDefault()
  if (busy || !onSubmit) return
  busy = true
  try { await onSubmit(new FormData(ev.target as HTMLFormElement)) } catch (e) { fail(e) } finally { busy = false }
})
sheet.addEventListener('close', () => { document.body.append(toastEl) })
view.addEventListener('change', ev => {
  const el = ev.target as HTMLInputElement
  if (el.dataset.change === 'filter') filter = el.value
  if (el.dataset.change === 'done') showDone = el.checked
  if (el.dataset.change) render()
})
sheet.addEventListener('input', ev => {
  const el = ev.target as HTMLInputElement
  if (el.name === 'progress') el.closest('label')!.querySelector('output')!.textContent = `${el.value}%`
  if (el.name === 'parentId') {
    const p = sheet.querySelector<HTMLSelectElement>('[name=projectId]')!
    p.disabled = !!el.value
    if (el.value) p.value = c.getTask(state, el.value).projectId
  }
})
App.addListener('backButton', () => { if (sheet.open) sheet.close(); else if (tab !== 'tasks') actions.tab('tasks'); else App.minimizeApp() })
let lastToday = day
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !state) return
  const today = c.dayKey(Date.now())
  if (day === lastToday) day = today
  lastToday = today
  render()
})

try { state = await load(); render() }
catch (e) { view.innerHTML = empty('Your data could not be opened', `Nothing was changed or deleted. Close the app and open it again.<br><small>${esc((e as Error).message)}</small>`) }
