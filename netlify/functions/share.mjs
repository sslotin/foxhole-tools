import { getStore } from '@netlify/blobs'
import { shareHandler } from './_shared/handlers.mjs'

export default shareHandler({ store: () => getStore({ name: 'site-shares-v1', consistency: 'strong' }) })
