import upstream from './upstream.js';
import {
  handleAppRoutes
} from './router.js';

// Preserve any named exports or non-fetch handlers supplied by future upstream updates.
export * from './upstream.js';
export default {
  ...upstream,
  async fetch(request, env, ctx) {
    const response = await handleAppRoutes(request, env, ctx);
    return response ?? upstream.fetch(request, env, ctx);
  },
};
