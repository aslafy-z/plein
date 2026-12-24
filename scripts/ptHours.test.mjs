import { describe, expect, it } from 'vitest'
import { hoursFile, readDay, readStation } from './ptHours.mjs'

const page = (days, services = []) => ({
  HorarioPosto: Object.fromEntries(['DiasUteis', 'Sabado', 'Domingo', 'Feriado'].map((k, i) => [k, days[i]])),
  Servicos: services.map((Descritivo) => ({ Descritivo })),
})

describe('readDay', () => {
  it.each([
    ['Aberto 24 horas', '24'],
    ['Fechado', 'x'],
    ['07:00-22:00', '07:00-22:00'],
    [' 07:00 - 00:00 ', '07:00-00:00'],
    // Unknown, never closed
    ['00:00-00:00', ''],
    ['07:00-07:00', ''],
    ['Desconhecido', ''],
    ['', ''],
    [null, ''],
    [undefined, ''],
    // Not understood
    ['Consultar loja', null],
    ['07:00-25:00', null],
  ])('%j → %j', (text, day) => expect(readDay(text)).toBe(day))
})

describe('readStation', () => {
  it('has no week for a page without hours', () => {
    expect(readStation(page([null, null, null, null]))).toEqual({ week: null, services: 0, unread: [] })
    expect(readStation({ HorarioPosto: null, Servicos: null })).toEqual({ week: null, services: 0, unread: [] })
  })

  it('does not believe a station closed every day', () => {
    expect(readStation(page(Array(4).fill('Fechado'))).week).toBeNull()
  })

  it('keeps the days it knows, and reports the others', () => {
    expect(readStation(page(['07:00-22:00', 'à volta das 8', 'Fechado', '00:00-00:00'], ['Lavagem', 'Wifi', 'Calibragem de pneus']))).toEqual({
      week: ['07:00-22:00', '', 'x', ''],
      services: 0b101,
      unread: ['à volta das 8'],
    })
  })
})

describe('hoursFile', () => {
  it('writes each week once, the most common first, and leaves out a station with nothing', () => {
    const all = Array(4).fill('Aberto 24 horas')
    const shop = ['08:00-20:00', '08:00-20:00', 'Fechado', 'Fechado']
    const file = hoursFile([
      [1, page(shop, ['Loja de Conveniência'])],
      [2, page(all)],
      [3, page(all)],
      [4, page([])],
      [5, page([], ['Lavagem'])],
    ])
    expect(file).toEqual({
      weeks: [['24', '24', '24', '24'], ['08:00-20:00', '08:00-20:00', 'x', 'x']],
      stations: { 1: [1, 2], 2: [0, 0], 3: [0, 0], 5: [-1, 1] },
      unread: [],
    })
  })
})
