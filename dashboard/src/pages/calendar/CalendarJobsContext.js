import { createContext } from 'react'

// Set by CalendarTab when it is shown with Operations Hub jobs (the install
// schedule, or the Deal Hub calendar where Operations is on). Read by
// AppointmentCard, so no grid has to pass jobs through.
//
// { jobOf(appointment) → job | null, onOpenJob(job), install: boolean,
//   onEditBooking(appointment) — the install schedule only: a click on a
//   booking opens Edit booking, not the job (James, 10 Dec) }
export const CalendarJobsContext = createContext(null)
