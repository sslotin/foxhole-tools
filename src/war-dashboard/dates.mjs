// Use the browser's zone for every timestamp, including DST changes inside a band.
export const dates = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
