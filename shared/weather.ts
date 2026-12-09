// Store weather: turns the National Weather Service (api.weather.gov) forecast into one row per day.
// Used by the Worker (to build the forecast) and the UI (types, tips).

export type Sky = 'sunny' | 'partly' | 'cloudy' | 'rain' | 'storm' | 'snow' | 'fog'

export interface DayForecast {
  date: string // YYYY-MM-DD, store-local
  high: number | null // °F
  low: number | null // °F
  summary: string // e.g. "Chance Rain Showers"
  sky: Sky
  precipChance: number | null // %
  windMph: number | null // top of the forecast range
}

export interface Forecast {
  storeId: number
  available: boolean // false when the store has no known location or the weather service is down
  updatedAt: number | null
  days: DayForecast[]
}

/** How far ahead the weather service forecasts. */
export const FORECAST_DAYS = 7

// Forecasts are per city, which is as precise as the weather service's grid needs.
// Matched against the store's address, so a store in a new city needs an entry here.
const CITY_COORDINATES: { city: string; lat: number; lon: number }[] = [
  { city: 'Jonesboro', lat: 35.8423, lon: -90.7043 },
  { city: 'Conway', lat: 35.0887, lon: -92.4421 },
  { city: 'Lakeland', lat: 35.2306, lon: -89.7406 },
  { city: 'Mountain Home', lat: 36.3354, lon: -92.3852 },
  { city: 'Oxford', lat: 34.3665, lon: -89.5192 },
  { city: 'Paragould', lat: 36.0584, lon: -90.4973 },
  { city: 'Trumann', lat: 35.6737, lon: -90.5071 },
]

export function storeLocation(address: string): { lat: number; lon: number } | null {
  const a = address.toLowerCase()
  const hit = CITY_COORDINATES.find((c) => a.includes(c.city.toLowerCase()))
  return hit ? { lat: hit.lat, lon: hit.lon } : null
}

export function skyFrom(text: string): Sky {
  const t = text.toLowerCase()
  if (/thunder|t-storm/.test(t)) return 'storm'
  if (/snow|sleet|flurr|ice|freezing|wintry/.test(t)) return 'snow'
  if (/rain|shower|drizzle/.test(t)) return 'rain'
  if (/fog|haze|smoke|mist/.test(t)) return 'fog'
  if (/partly|mostly sunny|mostly clear/.test(t)) return 'partly'
  if (/cloud|overcast/.test(t)) return 'cloudy'
  if (/sunny|clear|fair/.test(t)) return 'sunny'
  return 'cloudy'
}

/** The parts of a weather service forecast period we use. */
export interface NwsPeriod {
  startTime: string // ISO with the store's UTC offset, e.g. 2026-12-09T18:00:00-06:00
  isDaytime: boolean
  temperature: number
  temperatureUnit?: string
  probabilityOfPrecipitation?: { value: number | null } | null
  windSpeed?: string // "5 to 10 mph"
  shortForecast: string
}

const toF = (p: NwsPeriod) => (p.temperatureUnit === 'C' ? Math.round((p.temperature * 9) / 5 + 32) : p.temperature)
const windOf = (p?: NwsPeriod) => {
  const nums = p?.windSpeed?.match(/\d+/g)?.map(Number) ?? []
  return nums.length ? Math.max(...nums) : null
}

/** Folds day and night periods into one row per local date (night belongs to the date it starts). */
export function dailyForecast(periods: NwsPeriod[]): DayForecast[] {
  const byDate = new Map<string, { day?: NwsPeriod; night?: NwsPeriod }>()
  for (const p of periods) {
    const date = p.startTime.slice(0, 10)
    const e = byDate.get(date) ?? {}
    if (p.isDaytime) e.day ??= p
    else e.night ??= p
    byDate.set(date, e)
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, { day, night }]) => {
      const main = day ?? night!
      const chances = [day, night].map((p) => p?.probabilityOfPrecipitation?.value).filter((v): v is number => typeof v === 'number')
      const winds = [windOf(day), windOf(night)].filter((v): v is number => v != null)
      return {
        date,
        high: day ? toF(day) : null,
        low: night ? toF(night) : null,
        summary: main.shortForecast,
        sky: skyFrom(main.shortForecast),
        precipChance: chances.length ? Math.max(...chances) : null,
        windMph: winds.length ? Math.max(...winds) : null,
      }
    })
}

/** A short heads-up for someone working that day, or '' when there's nothing worth saying. */
export function weatherTip(day: DayForecast, shiftStartMin?: number): string {
  const p = day.precipChance ?? 0
  if (day.sky === 'snow' && p >= 50) return 'Snow likely. Leave a little early; roads may be slick.'
  if (day.sky === 'storm' && p >= 40) return 'Storms possible. Give yourself extra time.'
  if (day.sky === 'rain' && p >= 60) return 'Rain likely. Bring a jacket.'
  if (day.low != null && day.low <= 25 && shiftStartMin != null && shiftStartMin < 8 * 60) return 'Cold early start. Bundle up.'
  return ''
}
