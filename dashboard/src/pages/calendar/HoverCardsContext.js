import { createContext } from 'react'

// True while the calendar has a dialog open over the board (Edit booking,
// the booking form, Links). Every booking's hover card stays shut then:
// clicking a booking opened Edit booking AND, 0.4s later, the hover card
// over it — two cards at once (10 Dec).
export const HoverCardsQuiet = createContext(false)
