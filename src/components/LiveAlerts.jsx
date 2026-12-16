import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { myNotifications, markNotificationsRead } from '../lib/notify'
import Icon from './Icon'

// new alerts pop up in the corner while the dashboard is open (checked every 8 seconds), so the shop sees
// "farmer accepted, pay now" and "payment confirmed, list it" without refreshing the page
export default function LiveAlerts() {
  const [shown, setShown] = useState([])
  const seen = useRef(null)
  const nav = useNavigate()

  useEffect(() => {
    let alive = true
    const check = async () => {
      try {
        const list = await myNotifications()
        if (!alive) return
        const unread = list.filter((n) => !n.read_at)
        if (seen.current === null) {
          // first look after opening the page: only alerts from the last 2 minutes pop up, older ones stay in the bell
          seen.current = new Set(list.map((n) => n.id))
          const recent = unread.filter((n) => Date.now() - new Date(n.created_at).getTime() < 120000)
          if (recent.length) setShown(recent.slice(0, 3))
          return
        }
        const added = unread.filter((n) => !seen.current.has(n.id))
        list.forEach((n) => seen.current.add(n.id))
        if (added.length) setShown((s) => [...added, ...s.filter((x) => !added.some((a) => a.id === x.id))].slice(0, 3))
      } catch { /* try again on the next check */ }
    }
    check()
    const t = setInterval(check, 8000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  const close = (n) => setShown((s) => s.filter((x) => x.id !== n.id))
  const act = (n, to) => {
    markNotificationsRead([n.id]).catch(() => {})
    close(n)
    nav(to)
  }

  if (shown.length === 0) return null
  return (
    <div className="pointer-events-none fixed right-3 top-3 z-[60] grid w-[min(92vw,370px)] gap-2 sm:right-5 sm:top-5" aria-live="polite">
      {shown.map((n) => {
        const a = actionFor(n)
        return (
          <div key={n.id} role="alert" className="pointer-events-auto animate-pop rounded-2xl border border-line bg-white p-4 shadow-[0_18px_40px_-18px_rgb(0_0_0/.45)]">
            <div className="flex items-start gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-haldi-soft text-forest-deep"><Icon name={a?.icon ?? 'bell'} size={17} /></span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold leading-snug text-ink">{n.title}</p>
                {n.body && <p className="mt-1 line-clamp-3 text-[13.5px] text-muted">{n.body}</p>}
              </div>
              <button onClick={() => close(n)} className="-mr-1 -mt-1 rounded-full p-1.5 text-muted hover:bg-cream-2" aria-label="Close"><Icon name="x" size={15} /></button>
            </div>
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <button className="btn-ghost btn-sm" onClick={() => close(n)}>Close</button>
              {a && <button className="btn-primary btn-sm" onClick={() => act(n, a.to)}>{a.label}</button>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// the main button of each pop-up: what the shop should do next
function actionFor(n) {
  if (n.kind === 'farmer_answer' && /accepted/i.test(n.title) && n.link) return { label: 'Pay now', icon: 'wallet', to: n.link + (n.link.includes('?') ? '&' : '?') + 'pay=1' }
  if (n.kind === 'payment_answer' && /confirmed/i.test(n.title)) return { label: 'List it on the app', icon: 'store', to: '/manager/shop' }
  if (n.link) return { label: 'Open', icon: 'arrow', to: n.link }
  return null
}
