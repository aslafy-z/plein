import { describe, expect, it } from 'vitest'
import { pastedPoint } from './pastedPoint'

const CAPITOLE = { lat: 43.6045, lng: 1.444 }

describe('pastedPoint', () => {
  it.each([
    '43.6045, 1.4440',
    '43.6045,1.4440',
    ' 43.6045 1.4440 ',
    '(43.6045, 1.4440)',
    '43.6045°, 1.4440°',
    '43,6045; 1,4440',
    '43,6045 1,4440',
    '43,6045, 1,4440',
    '43°36\'16.2"N 1°26\'38.4"E',
    '43° 36′ 16,2″ N, 1° 26′ 38,4″ E',
    '1°26\'38.4"E 43°36\'16.2"N',
    '43.6045° N, 1.4440° E',
    'geo:43.6045,1.4440',
    'geo:43.6045,1.4440;u=35',
    'geo:0,0?q=43.6045,1.4440(Capitole)',
    'https://www.google.com/maps/@43.6045,1.4440,15z',
    'https://www.google.com/maps?q=43.6045,1.4440',
    'https://www.google.com/maps/search/?api=1&query=43.6045%2C1.4440',
    'https://maps.apple.com/?ll=43.6045,1.4440&q=Repère',
    'https://www.openstreetmap.org/#map=15/43.6045/1.4440',
    'https://www.openstreetmap.org/?mlat=43.6045&mlon=1.4440#map=12/43.7/1.5',
    'Ma position : https://www.google.com/maps?q=43.6045,1.4440',
  ])('reads « %s »', (text) => {
    expect(pastedPoint(text)).toEqual(CAPITOLE)
  })

  it('takes the place marked in a link before the centre of its map', () => {
    const link = 'https://www.google.com/maps/place/Capitole/@43.7,1.5,12z/data=!3m1!4b1!8m2!3d43.6045!4d1.4440'
    expect(pastedPoint(link)).toEqual(CAPITOLE)
  })

  it('takes the destination of directions, not the centre of their map', () => {
    const dir = 'https://www.google.com/maps/dir/Toulouse/Bordeaux/@44.2123,0.3456,9z'
    const stops = '/data=!4m14!4m13!1m5!1m1!1s0x12a!2m2!1d1.4440!2d43.6045!1m5!1m1!1s0xd5!2m2!1d-0.5792!2d44.8378!3e0'
    expect(pastedPoint(dir + stops)).toEqual({ lat: 44.8378, lng: -0.5792 })
    expect(pastedPoint('https://www.google.com/maps/dir/?api=1&destination=43.6045,1.4440')).toEqual(CAPITOLE)
    expect(pastedPoint(dir)).toBeNull()
  })

  it.each([
    ['38.7223, -9.1393', { lat: 38.7223, lng: -9.1393 }],
    ['38.7223 −9.1393', { lat: 38.7223, lng: -9.1393 }],
    ['38°43\'20.3"N 9°08\'21.5"W', { lat: 38.72231, lng: -9.13931 }],
    ['38°43\'20.3"N 9°08\'21.5"O', { lat: 38.72231, lng: -9.13931 }],
    ['-33.8568, 151.2153', { lat: -33.8568, lng: 151.2153 }],
    ['43.604512345, -0.0000001', { lat: 43.60451, lng: 0 }],
  ])('keeps the side of « %s »', (text, point) => {
    expect(pastedPoint(text)).toEqual(point)
  })

  it.each([
    '',
    'Toulouse',
    '31 12',
    '31000',
    '31, 12',
    '12.5',
    '95.2, 1.4',
    '43.6, 181.5',
    '43°36\'N 1°26\'N',
    '43.6045, 1.4440 Toulouse',
    '8 rue du 8 mai 1945',
    'A62 km 12,5',
    'geo:0,0?q=Toulouse',
    'https://maps.app.goo.gl/AbCd1234',
    'https://www.google.com/maps/place/Toulouse',
    'https://example.org/%E0%A4%A',
  ])('leaves « %s » to the search', (text) => {
    expect(pastedPoint(text)).toBeNull()
  })
})
