// Format each instant in the browser's zone, including its historical DST
// offset. Serialized timestamps and timezone-less CSV fields stay untouched.
const two = n => String(n).padStart(2, '0')
export function localStamp(value) {
  const d = new Date(value)
  if (!Number.isFinite(d.getTime())) return 'Unknown time'
  return `${d.getFullYear()}-${two(d.getMonth()+1)}-${two(d.getDate())} ${d.toTimeString().slice(0,8)}`
}
export const localMinute = value => localStamp(value).slice(0,16)
