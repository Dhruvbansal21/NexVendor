/** Probe every backend service's /health. Shared by /health/all and the admin dashboard. */
const targets = () => ({
  auth: process.env.AUTH_URL || 'http://127.0.0.1:4001',
  vendor: process.env.VENDOR_URL || 'http://127.0.0.1:4002',
  catalogue: process.env.CATALOGUE_URL || 'http://127.0.0.1:4003',
  orders: process.env.ORDERS_URL || 'http://127.0.0.1:4004',
  payments: process.env.PAYMENTS_URL || 'http://127.0.0.1:4005',
  notifications: process.env.NOTIFICATIONS_URL || 'http://127.0.0.1:4006'
});

export async function collectHealth() {
  const entries = await Promise.all(
    Object.entries(targets()).map(async ([name, url]) => {
      try {
        const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(4000) });
        return [name, await r.json()];
      } catch (err) {
        return [name, { status: 'DOWN', error: err.message }];
      }
    })
  );
  const services = Object.fromEntries(entries);
  const statuses = Object.values(services);
  const healthyCount = statuses.filter((s) => s.status === 'OK').length;
  return {
    gateway: 'OK',
    healthyCount,
    totalCount: statuses.length,
    allHealthy: healthyCount === statuses.length,
    checkedAt: new Date().toISOString(),
    services
  };
}
