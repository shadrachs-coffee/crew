import { Hono } from 'hono'
import { intParam, storeById, type AppEnv } from '../lib/core'
import { dailyForecast, storeLocation, type Forecast, type NwsPeriod } from '../../../shared/weather'

// Forecasts come from the National Weather Service (free, no key; it asks for a descriptive User-Agent).
const NWS = 'https://api.weather.gov'
const HEADERS = { 'User-Agent': 'Crew scheduling app (github.com/shadrachs-coffee/crew)', Accept: 'application/geo+json' }
const FRESH_MS = 60 * 60_000 // refetch at most hourly per store
const STALE_MS = 12 * 60 * 60_000 // if the weather service is down, keep showing a forecast up to this old

// Per-isolate caches. Plenty at this scale; a cold isolate just asks the weather service again.
const forecastUrls = new Map<string, string>()
const forecasts = new Map<number, { at: number; data: Forecast }>()

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`Weather service ${res.status} for ${url}`)
  return res.json() as Promise<T>
}

async function fetchForecast(storeId: number, lat: number, lon: number): Promise<Forecast> {
  const key = `${lat},${lon}`
  let url = forecastUrls.get(key)
  if (!url) {
    const point = await getJson<{ properties: { forecast: string } }>(`${NWS}/points/${key}`)
    url = point.properties.forecast
    forecastUrls.set(key, url)
  }
  const fc = await getJson<{ properties: { periods: NwsPeriod[] } }>(url)
  return { storeId, available: true, updatedAt: Date.now(), days: dailyForecast(fc.properties.periods) }
}

export const weatherRoutes = new Hono<AppEnv>()

// Any signed-in person can see a store's forecast; it's public information.
weatherRoutes.get('/', async (c) => {
  const storeId = intParam(c.req.query('storeId'), 'storeId')
  const store = await storeById(c.get('db'), storeId)
  const loc = storeLocation(store.address)
  const none: Forecast = { storeId, available: false, updatedAt: null, days: [] }
  if (!loc) return c.json(none)

  const cached = forecasts.get(storeId)
  if (cached && Date.now() - cached.at < FRESH_MS) return c.json(cached.data)
  try {
    const data = await fetchForecast(storeId, loc.lat, loc.lon)
    forecasts.set(storeId, { at: Date.now(), data })
    return c.json(data)
  } catch (err) {
    console.error(err)
    if (cached && Date.now() - cached.at < STALE_MS) return c.json(cached.data)
    return c.json(none)
  }
})
