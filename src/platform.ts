import { Capacitor } from '@capacitor/core'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Preferences } from '@capacitor/preferences'
import { Share } from '@capacitor/share'
import { emptyState, parseState, type State } from './core'

const KEY = 'state'
export async function load(): Promise<State> {
  const { value } = await Preferences.get({ key: KEY })
  return value ? parseState(value) : emptyState()
}
// Writes are queued so an older state can never land after a newer one.
let queue: Promise<unknown> = Promise.resolve()
export function save(s: State): Promise<void> {
  const value = JSON.stringify(s)
  const next = queue.catch(() => {}).then(() => Preferences.set({ key: KEY, value }))
  queue = next
  return next
}
export async function shareFile(name: string, data: string, type: string) {
  if (!Capacitor.isNativePlatform()) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click()
    return
  }
  const { uri } = await Filesystem.writeFile({ path: name, data, directory: Directory.Cache, encoding: Encoding.UTF8 })
  try { await Share.share({ title: name, files: [uri] }) }
  catch (e) { if (!/cancel/i.test(String((e as Error).message))) throw e }
}
