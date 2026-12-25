import { describe, expect, it } from 'vitest'
import { fullTankSavingCents } from './fullTank'

describe('fullTankSavingCents', () => {
  const andorra = { roomLitres: 25, priceMilli: 1460, arrivalMilli: 1840 }

  it('counts the litres that fit at the gap of the two prices', () => {
    expect(fullTankSavingCents(andorra)).toBe(950)
  })

  it('has to pay for the time of a stop the plan does without, and says what the pump saves', () => {
    // 4 minutes of refuelling and the detour, at 35 c: 1.40 € and 3.50 €
    expect(fullTankSavingCents({ ...andorra, extraStopMin: 2 })).toBe(950)
    expect(fullTankSavingCents({ ...andorra, extraStopMin: 10 })).toBeNull()
  })

  it('leaves out what is under 5 €, and a dearer pump', () => {
    // Luxembourg to Nancy
    expect(fullTankSavingCents({ roomLitres: 25, priceMilli: 1720, arrivalMilli: 1800 })).toBeNull()
    expect(fullTankSavingCents({ roomLitres: 25, priceMilli: 1840, arrivalMilli: 1460 })).toBeNull()
  })
})
