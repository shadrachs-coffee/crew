import { addDays, fmtWeek, mondayOf } from '../../../shared/dates'
import { localToday } from '../lib/util'
import { IconButton, Select } from './kit'

/** Prev / week select / next. `min`/`max` are Mondays. */
export function WeekPicker({ week, onChange, back = 8, ahead = 13 }: { week: string; onChange: (w: string) => void; back?: number; ahead?: number }) {
  const thisWeek = mondayOf(localToday())
  const options: string[] = []
  for (let i = -back; i < ahead; i++) options.push(addDays(thisWeek, i * 7))
  if (!options.includes(week)) options.push(week)
  options.sort()
  return (
    <div className="flex items-center gap-1">
      <IconButton icon="chevronLeft" label="Previous week" onClick={() => onChange(addDays(week, -7))} disabled={week <= options[0]} />
      <Select aria-label="Week" value={week} onChange={(e) => onChange(e.target.value)} className="w-auto min-w-[11.5rem] tabular-nums">
        {options.map((w) => (
          <option key={w} value={w}>
            {fmtWeek(w)}
            {w === thisWeek ? ' · this week' : ''}
          </option>
        ))}
      </Select>
      <IconButton icon="chevronRight" label="Next week" onClick={() => onChange(addDays(week, 7))} disabled={week >= options[options.length - 1]} />
    </div>
  )
}
