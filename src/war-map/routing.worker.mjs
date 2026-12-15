import { routingSession } from './routing-session.mjs'

const receive = routingSession(message => self.postMessage(message))
self.onmessage = event => receive(event.data)
