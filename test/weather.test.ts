import { describe, expect, it } from 'vitest'
import { dailyForecast, skyFrom, storeLocation, weatherTip, type DayForecast, type NwsPeriod } from '../shared/weather'

const period = (startTime: string, isDaytime: boolean, temperature: number, shortForecast: string, precip: number | null = 0, windSpeed = '5 mph'): NwsPeriod => ({
  startTime,
  isDaytime,
  temperature,
  temperatureUnit: 'F',
  probabilityOfPrecipitation: { value: precip },
  windSpeed,
  shortForecast,
})

describe('storeLocation', () => {
  it('matches the city in a store address', () => {
    expect(storeLocation('2916 South Caraway Road, Jonesboro, AR')).toEqual({ lat: 35.8423, lon: -90.7043 })
    expect(storeLocation('2113 Hwy 62 E, Mountain Home, AR')).not.toBeNull()
    expect(storeLocation('8906 U.S. 64, Lakeland, TN')).not.toBeNull()
  })
  it('returns null for an unknown city', () => {
    expect(storeLocation('1 Main St, Little Rock, AR')).toBeNull()
  })
})

describe('skyFrom', () => {
  it.each([
    ['Sunny', 'sunny'],
    ['Clear', 'sunny'],
    ['Mostly Sunny', 'partly'],
    ['Partly Cloudy', 'partly'],
    ['Mostly Cloudy', 'cloudy'],
    ['Chance Rain Showers', 'rain'],
    ['Showers And Thunderstorms Likely', 'storm'],
    ['Rain And Snow Likely', 'snow'],
    ['Patchy Fog', 'fog'],
  ] as const)('%s → %s', (text, sky) => expect(skyFrom(text)).toBe(sky))
})

describe('dailyForecast', () => {
  it('folds day and night into one row per local date', () => {
    const days = dailyForecast([
      period('2026-12-09T14:00:00-06:00', true, 55, 'Sunny'),
      period('2026-12-09T18:00:00-06:00', false, 38, 'Clear', 10, '5 to 10 mph'),
      period('2026-12-10T06:00:00-06:00', true, 48, 'Chance Rain Showers', 60, '10 to 20 mph'),
      period('2026-12-10T18:00:00-06:00', false, 30, 'Rain Likely', 70),
    ])
    expect(days).toEqual([
      { date: '2026-12-09', high: 55, low: 38, summary: 'Sunny', sky: 'sunny', precipChance: 10, windMph: 10 },
      { date: '2026-12-10', high: 48, low: 30, summary: 'Chance Rain Showers', sky: 'rain', precipChance: 70, windMph: 20 },
    ])
  })
  it('handles a forecast that starts at night', () => {
    const [d] = dailyForecast([period('2026-12-09T18:00:00-06:00', false, 38, 'Partly Cloudy', null)])
    expect(d).toMatchObject({ date: '2026-12-09', high: null, low: 38, sky: 'partly', precipChance: null })
  })
  it('converts Celsius', () => {
    const [d] = dailyForecast([{ ...period('2026-12-09T06:00:00-06:00', true, 10, 'Sunny'), temperatureUnit: 'C' }])
    expect(d.high).toBe(50)
  })
})

describe('weatherTip', () => {
  const day = (o: Partial<DayForecast>): DayForecast => ({ date: '2026-12-10', high: 50, low: 35, summary: '', sky: 'sunny', precipChance: 0, windMph: 5, ...o })
  it('warns about likely snow, storms and rain', () => {
    expect(weatherTip(day({ sky: 'snow', precipChance: 60 }))).toMatch(/Snow likely/)
    expect(weatherTip(day({ sky: 'storm', precipChance: 40 }))).toMatch(/Storms/)
    expect(weatherTip(day({ sky: 'rain', precipChance: 70 }))).toMatch(/Rain likely/)
    expect(weatherTip(day({ sky: 'rain', precipChance: 30 }))).toBe('')
  })
  it('warns about cold early starts only', () => {
    expect(weatherTip(day({ low: 20 }), 5 * 60 + 30)).toMatch(/Cold early start/)
    expect(weatherTip(day({ low: 20 }), 11 * 60)).toBe('')
  })
})
