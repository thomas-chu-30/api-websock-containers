'use strict';

const adapter = process.env.ADAPTER;
if (adapter !== 'api' && adapter !== 'websocket') {
  throw new Error('ADAPTER must be api or websocket');
}
// Load in the same Node process (no shell), so SIGTERM reaches Nest directly.
require(`../dist/apps/${adapter}/src/main.js`);
