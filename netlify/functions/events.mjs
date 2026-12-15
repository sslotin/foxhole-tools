import { getStore } from '@netlify/blobs'
import { eventsHandler } from './_shared/handlers.mjs'

export default eventsHandler({ store: () => getStore({ name: 'site-events-v1', consistency: 'strong' }) })
