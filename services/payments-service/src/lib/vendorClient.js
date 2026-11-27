import { internalRequest } from '@marketplace/shared';

const vendorUrl = () => process.env.VENDOR_URL || 'http://127.0.0.1:4002';

export async function getVendor(vendorId, correlationId) {
  const res = await internalRequest(`${vendorUrl()}/internal/vendors/${vendorId}`, { correlationId });
  return res.data;
}

export async function getVendorByUser(userId, correlationId) {
  try {
    const res = await internalRequest(`${vendorUrl()}/internal/vendors/by-user/${userId}`, { correlationId });
    return res.data;
  } catch (err) {
    if (err.statusCode === 404) return null;
    throw err;
  }
}
