/** The mocked backend's phone control: no phone at first, and one that waits once a code is shown. */
import type { PhoneStatus } from '../../src/lib/api'

const NONE: PhoneStatus = { signedIn: true, code: null, phones: [] }
/** The phone the fixture pairs. */
const PHONE = {
  id: 1,
  name: 'iPhone · Safari',
  number: null,
  shared: false,
  connected: true,
  seen: 0,
  alerts: false
}
const CODE: PhoneStatus = {
  ...NONE,
  code: {
    id: 1,
    link: 'https://sync.nexumai.dev/m/#key',
    // A stand-in for the code: a white square with a black one in it.
    qrSvg:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path fill="#fff" d="M0 0h9v9H0z"/><path d="M3 3h3v3H3z"/></svg>'
  }
}
let status = NONE

/** The phone's commands. Asking for the status while a code is shown is the phone scanning it. */
export const phoneReplies: Record<string, () => PhoneStatus> = {
  phone_status: () =>
    (status = status.code ? { ...NONE, phones: [{ ...PHONE, number: '123 456' }] } : status),
  phone_add: () => (status = CODE),
  phone_allow: () => (status = { ...NONE, phones: [PHONE] }),
  phone_remove: () => (status = NONE)
}
