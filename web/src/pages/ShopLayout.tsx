import { useEffect, useState } from 'react'
import { POSITION_LABEL, type ShiftPosition } from '../../../shared/constants'
import { layoutPositions, positionList, positionsOutsideLayout, type ShopLayout } from '../../../shared/shopLayout'
import { api, useAction, useApi, type Store } from '../lib/api'
import { Button, Checkbox, ErrorNote, Loading, Panel, PositionSwatch, Segmented, toast } from '../ui/kit'

/**
 * Store settings → Shop layout. A manager says how their shop is set up (one or two drive-thru lanes,
 * which other positions they use); the schedule then offers only those positions. shared/shopLayout.ts
 */
export function ShopLayoutPanel({ store }: { store: Store }) {
  const q = useApi<{ layout: ShopLayout; positions: ShiftPosition[]; upcoming: Record<string, number>; isDefault: boolean }>(`/schedule/layout?storeId=${store.id}`)
  const [draft, setDraft] = useState<ShopLayout | null>(null)
  useEffect(() => {
    if (q.data) setDraft(q.data.layout)
  }, [q.data])
  const save = useAction(() => api<{ outside: ShiftPosition[] }>('/schedule/layout', { method: 'PUT', body: { storeId: store.id, layout: draft } }))

  if (q.isLoading || !q.data || !draft) return <Loading />
  const set = (patch: Partial<ShopLayout>) => setDraft({ ...draft, ...patch })
  const positions = layoutPositions(draft)
  const changed = JSON.stringify(draft) !== JSON.stringify(q.data.layout)
  // Upcoming shifts that use a position this layout drops.
  const dropped = positionsOutsideLayout(draft, Object.keys(q.data.upcoming))
  const droppedShifts = dropped.reduce((a, p) => a + (q.data!.upcoming[p] ?? 0), 0)

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <Panel title="Shop layout">
        <p className="mb-5 text-[13px] text-muted">How {store.name} is set up. The schedule only offers the positions you use here.</p>
        <div className="flex flex-col gap-5">
          <div>
            <div className="mb-2 text-[13.5px] font-medium">Drive-thru windows</div>
            <Segmented
              value={String(draft.windows) as '1' | '2'}
              onChange={(v) => set({ windows: v === '2' ? 2 : 1 })}
              options={[
                { value: '1', label: 'One window' },
                { value: '2', label: 'Two: Left and Right' },
              ]}
            />
          </div>
          <div>
            <div className="mb-2 text-[13.5px] font-medium">Hot bars</div>
            <Segmented
              value={String(draft.hotBars) as '1' | '2'}
              onChange={(v) => set({ hotBars: v === '2' ? 2 : 1 })}
              options={[
                { value: '1', label: 'One hot bar' },
                { value: '2', label: 'Two: Left and Right' },
              ]}
            />
          </div>
          <div>
            <div className="mb-2 text-[13.5px] font-medium">Other positions you schedule</div>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <Checkbox checked={draft.middle} onChange={(v) => set({ middle: v })} label="Middle" />
              <Checkbox checked={draft.lineBuster} onChange={(v) => set({ lineBuster: v })} label="Line Buster" />
              <Checkbox checked={draft.floater} onChange={(v) => set({ floater: v })} label="Floater" />
            </div>
          </div>
        </div>
      </Panel>

      <Panel title="Positions on your schedule">
        <div className="flex flex-wrap gap-2">
          {positions.map((p) => (
            <span key={p} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-[13px]">
              <PositionSwatch position={p} />
              {POSITION_LABEL[p]}
            </span>
          ))}
        </div>
        <p className="mt-3 text-[12.5px] text-muted">Left and Right share a color. Team preferences for Window and Hot Bar cover both sides.</p>
      </Panel>

      {changed && droppedShifts > 0 && (
        <div className="border border-line bg-surface p-3 text-[13px]" style={{ borderLeft: '3px solid var(--status-warning)' }}>
          <span className="font-medium">
            {droppedShifts} upcoming shift{droppedShifts === 1 ? '' : 's'} use{droppedShifts === 1 ? 's' : ''} {positionList(dropped)}.
          </span>{' '}
          <span className="text-muted">They stay on the schedule. When you edit one, pick one of the new positions before saving.</span>
        </div>
      )}
      {save.error && <ErrorNote error={save.error} />}
      <div className="flex items-center gap-3">
        <Button variant="primary" disabled={!changed} loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => toast('Shop layout saved.') })}>
          Save layout
        </Button>
        {changed && (
          <Button variant="ghost" onClick={() => setDraft(q.data!.layout)}>
            Undo changes
          </Button>
        )}
      </div>
    </div>
  )
}
