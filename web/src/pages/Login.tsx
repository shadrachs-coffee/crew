import { useState, type FormEvent } from 'react'
import { api, queryClient, useApi } from '../lib/api'
import { Button, ErrorNote, Field, Input, Logo } from '../ui/kit'
import { fmtPhone } from '../../../shared/dates'

export function LoginPage() {
  const [step, setStep] = useState<'phone' | 'code'>('phone')
  const [phone, setPhone] = useState('')
  const [normalized, setNormalized] = useState('')
  const [code, setCode] = useState('')
  const [demoCode, setDemoCode] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const demo = useApi<{ label: string; name: string; phone: string }[]>('/auth/demo-accounts', { retry: false })

  const start = async (e?: FormEvent) => {
    e?.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ phone: string; demoCode?: string }>('/auth/start', { body: { phone } })
      setNormalized(r.phone)
      setDemoCode(r.demoCode ?? null)
      setCode('')
      setStep('code')
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  const verify = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('/auth/verify', { body: { phone: normalized, code } })
      await queryClient.invalidateQueries()
      window.location.href = '/'
    } catch (err) {
      setError(err)
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="animate-scale-in w-full max-w-sm rounded-2xl border border-line bg-surface p-6 shadow-md">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <Logo className="h-14 w-14" />
          <div>
            <div className="text-[28px] font-semibold tracking-[-0.03em]">Crew</div>
            <div className="text-[13px] text-muted">Shadrach's Coffee</div>
          </div>
        </div>
        {step === 'phone' ? (
          <form onSubmit={start} className="flex flex-col gap-4">
            <Field label="Phone number" hint="We'll text you a sign-in code.">
              <Input type="tel" inputMode="tel" autoComplete="tel" placeholder="(870) 555-0123" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
            </Field>
            <ErrorNote error={error} />
            <Button type="submit" variant="primary" loading={busy} disabled={phone.replace(/\D/g, '').length < 10}>
              Text me a code
            </Button>
            {!!demo.data?.length && (
              <div className="mt-2 flex flex-col gap-1.5 border-t border-line pt-4">
                <div className="text-[11px] font-medium uppercase tracking-wide text-faint">Demo accounts</div>
                {demo.data.map((d) => (
                  <button key={d.phone} type="button" onClick={() => setPhone(fmtPhone(d.phone))} className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-hover">
                    <span>
                      {d.name} <span className="text-faint">· {d.label}</span>
                    </span>
                    <span className="tabular-nums text-muted">{fmtPhone(d.phone)}</span>
                  </button>
                ))}
              </div>
            )}
          </form>
        ) : (
          <form onSubmit={verify} className="flex flex-col gap-4">
            <Field label={`Code sent to ${fmtPhone(normalized)}`}>
              <Input inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} autoFocus className="text-center text-lg tabular-nums tracking-[0.3em]" />
            </Field>
            {demoCode && (
              <div className="rounded-[10px] border border-dashed border-line-strong px-3 py-2 text-[12.5px] text-muted">
                Demo mode (no texts are sent). Your code is <span className="font-semibold tabular-nums text-ink">{demoCode}</span>
              </div>
            )}
            {!demoCode && <div className="text-[12.5px] text-muted">If this number is on a Crew team, a text is on its way.</div>}
            <ErrorNote error={error} />
            <Button type="submit" variant="primary" loading={busy} disabled={code.length < 6}>
              Sign in
            </Button>
            <div className="flex justify-between">
              <Button variant="ghost" size="sm" onClick={() => setStep('phone')}>
                Change number
              </Button>
              <Button variant="ghost" size="sm" onClick={() => start()}>
                Send a new code
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
