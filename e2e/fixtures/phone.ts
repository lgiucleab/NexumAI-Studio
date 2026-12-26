/** The mocked backend's phone control: off at first, for a signed-in user. */
import type { PhoneStatus } from '../../src/lib/api'

const OFF: PhoneStatus = {
  enabled: false,
  signedIn: true,
  link: null,
  qrSvg: null,
  number: null,
  phones: []
}
const ON: PhoneStatus = {
  ...OFF,
  enabled: true,
  link: 'https://sync.nexumai.dev/m/#key',
  // A stand-in for the code: a white square with a black one in it.
  qrSvg:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path fill="#fff" d="M0 0h9v9H0z"/><path d="M3 3h3v3H3z"/></svg>',
  number: '123 456',
  phones: [{ name: 'iPhone · Safari', connected: true }]
}
let status = OFF

/** The phone's commands. */
export const phoneReplies: Record<string, () => PhoneStatus> = {
  phone_status: () => status,
  phone_enable: () => (status = ON),
  phone_disable: () => (status = OFF)
}
