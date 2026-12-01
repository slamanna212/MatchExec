// Keep the Docker probe independent of curl and bound its network lifetime.
// Usage: healthcheck.cjs [path]   (default /api/health; probe-live passes /api/health/live)
const http = require('node:http');
const path = process.argv[2] || '/api/health';
const request = http.get({ hostname: '127.0.0.1', port: process.env.PORT || 3000, path }, (response) => {
  response.resume();
  process.exit(response.statusCode >= 200 && response.statusCode < 400 ? 0 : 1);
});
request.on('error', () => process.exit(1));
setTimeout(() => { request.destroy(); process.exit(1); }, 9000).unref();
