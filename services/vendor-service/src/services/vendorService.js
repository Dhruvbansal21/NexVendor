import crypto from 'node:crypto';
import { Vendor } from '../models/Vendor.js';
import { conflict, notFound, forbidden, internalRequest, logger, emitEvent, parsePagination } from '@marketplace/shared';

function generateSlug(text) {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\w-]+/g, '')
    .replace(/--+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '');
}

export async function onboardVendor({ userId, storeName, description, contactEmail, contactPhone, file }) {
  let vendor = await Vendor.findOne({ userId });

  let slug = generateSlug(storeName);
  // Ensure unique slug
  const existingSlug = await Vendor.findOne({ slug, userId: { $ne: userId } });
  if (existingSlug) {
    slug = `${slug}-${Date.now().toString().slice(-4)}`;
  }

  const kycDoc = file ? {
    docId: crypto.randomUUID(),
    filename: file.filename,
    originalName: file.originalname,
    mimeType: file.mimetype,
    size: file.size,
    filePath: file.path,
    uploadedAt: new Date()
  } : null;

  if (vendor) {
    if (vendor.status === 'verified') {
      throw conflict('Vendor store is already verified', 'VENDOR_ALREADY_VERIFIED');
    }
    if (vendor.status === 'pending') {
      throw conflict('Vendor application is already pending review', 'APPLICATION_PENDING');
    }

    // Status was rejected: vendor re-applies
    vendor.storeName = storeName;
    vendor.slug = slug;
    vendor.description = description || '';
    vendor.contactEmail = contactEmail;
    vendor.contactPhone = contactPhone;
    vendor.status = 'pending';
    vendor.rejectionReason = null;
    if (kycDoc) {
      vendor.kycDocs.push(kycDoc);
    }
    await vendor.save();
    return vendor.toJSON();
  }

  vendor = await Vendor.create({
    userId,
    storeName,
    slug,
    description: description || '',
    contactEmail,
    contactPhone,
    status: 'pending',
    kycDocs: kycDoc ? [kycDoc] : []
  });

  return vendor.toJSON();
}

export async function getMyVendor(userId) {
  const vendor = await Vendor.findOne({ userId });
  if (!vendor) {
    throw notFound('Vendor profile not found for this user', 'VENDOR_NOT_FOUND');
  }
  return vendor.toJSON();
}

export async function getVendors({ status, page = 1, limit = 12, isPublic = true }) {
  const query = {};
  if (isPublic) {
    query.status = 'verified';
  } else if (status) {
    query.status = status;
  }

  const { page: safePage, limit: safeLimit, skip } = parsePagination({ page, limit }, { defaultLimit: 12 });
  const [vendors, total] = await Promise.all([
    Vendor.find(query).skip(skip).limit(safeLimit).sort({ createdAt: -1 }),
    Vendor.countDocuments(query)
  ]);

  const data = isPublic ? vendors.map(v => v.toPublicJSON()) : vendors.map(v => v.toJSON());
  return {
    vendors: data,
    page: safePage,
    limit: safeLimit,
    total
  };
}

export async function getVendorById(vendorId, requestingUser = null) {
  const vendor = await Vendor.findById(vendorId);
  if (!vendor) {
    throw notFound('Vendor not found', 'VENDOR_NOT_FOUND');
  }

  const isOwner = requestingUser && requestingUser.id === vendor.userId.toString();
  const isAdmin = requestingUser && requestingUser.role === 'admin';

  if (!isAdmin && !isOwner && vendor.status !== 'verified') {
    throw notFound('Vendor not found or not currently active', 'VENDOR_NOT_FOUND');
  }

  return (!isAdmin && !isOwner) ? vendor.toPublicJSON() : vendor.toJSON();
}

export async function verifyVendor(vendorId, correlationId) {
  const vendor = await Vendor.findById(vendorId);
  if (!vendor) {
    throw notFound('Vendor not found', 'VENDOR_NOT_FOUND');
  }

  vendor.status = 'verified';
  vendor.verifiedAt = new Date();
  vendor.rejectionReason = null;
  await vendor.save();

  // Sync snapshot to Catalogue Service
  const catalogueUrl = process.env.CATALOGUE_URL || 'http://127.0.0.1:4003';
  try {
    await internalRequest(`${catalogueUrl}/internal/vendors/${vendor._id}/status-changed`, {
      method: 'POST',
      body: { status: 'verified', storeName: vendor.storeName },
      correlationId
    });
  } catch (err) {
    logger.warn({ err: err.message, vendorId }, '[Vendor-Service] Failed to notify catalogue service of status change');
  }

  await emitStatusChanged(vendor, correlationId);
  return vendor.toJSON();
}

export async function rejectVendor(vendorId, reason, correlationId) {
  const vendor = await Vendor.findById(vendorId);
  if (!vendor) {
    throw notFound('Vendor not found', 'VENDOR_NOT_FOUND');
  }

  vendor.status = 'rejected';
  vendor.rejectionReason = reason;
  await vendor.save();

  // Sync snapshot to Catalogue Service
  const catalogueUrl = process.env.CATALOGUE_URL || 'http://127.0.0.1:4003';
  try {
    await internalRequest(`${catalogueUrl}/internal/vendors/${vendor._id}/status-changed`, {
      method: 'POST',
      body: { status: 'rejected', storeName: vendor.storeName },
      correlationId
    });
  } catch (err) {
    logger.warn({ err: err.message, vendorId }, '[Vendor-Service] Failed to notify catalogue service of status change');
  }

  await emitStatusChanged(vendor, correlationId, reason);
  return vendor.toJSON();
}

export async function getKycDoc(vendorId, docId, requestingUser) {
  if (!requestingUser) {
    throw forbidden('Authentication required to access KYC documents', 'UNAUTHORIZED');
  }

  const vendor = await Vendor.findById(vendorId);
  if (!vendor) {
    throw notFound('Vendor not found', 'VENDOR_NOT_FOUND');
  }

  const isOwner = requestingUser.id === vendor.userId.toString();
  const isAdmin = requestingUser.role === 'admin';

  if (!isAdmin && !isOwner) {
    throw forbidden('Not authorized to access private KYC documents', 'FORBIDDEN');
  }

  const doc = vendor.kycDocs.find(d => d.docId === docId);
  if (!doc) {
    throw notFound('KYC Document not found', 'DOCUMENT_NOT_FOUND');
  }

  return doc;
}

export async function getVendorByUserId(userId) {
  const vendor = await Vendor.findOne({ userId });
  if (!vendor) {
    throw notFound('Vendor not found for user', 'VENDOR_NOT_FOUND');
  }
  return vendor.toJSON();
}

async function emitStatusChanged(vendor, correlationId, reason = null) {
  await emitEvent(
    'vendor.status_changed',
    {
      vendorId: vendor._id.toString(),
      userId: vendor.userId.toString(),
      storeName: vendor.storeName,
      status: vendor.status,
      reason
    },
    {
      dedupeKey: `vendor.status_changed:${vendor._id}:${vendor.status}:${Date.now()}`,
      correlationId
    }
  );
}

async function syncCatalogue(vendor, correlationId) {
  const catalogueUrl = process.env.CATALOGUE_URL || 'http://127.0.0.1:4003';
  try {
    await internalRequest(`${catalogueUrl}/internal/vendors/${vendor._id}/status-changed`, {
      method: 'POST',
      body: { status: vendor.status, storeName: vendor.storeName },
      correlationId
    });
  } catch (err) {
    logger.warn({ err: err.message, vendorId: String(vendor._id) }, '[Vendor-Service] Failed to notify catalogue service of status change');
  }
}

/** Admin: suspend a store. Hides its catalogue and holds its payouts (escrow stays intact). */
export async function suspendVendor(vendorId, reason, correlationId) {
  const vendor = await Vendor.findById(vendorId);
  if (!vendor) throw notFound('Vendor not found', 'VENDOR_NOT_FOUND');
  if (vendor.status !== 'verified') {
    throw conflict('Only verified vendors can be suspended', 'INVALID_VENDOR_STATE');
  }
  vendor.status = 'suspended';
  vendor.suspensionReason = reason;
  await vendor.save();
  await syncCatalogue(vendor, correlationId);
  await emitStatusChanged(vendor, correlationId, reason);
  return vendor.toJSON();
}

/** Admin: lift a suspension. */
export async function reinstateVendor(vendorId, correlationId) {
  const vendor = await Vendor.findById(vendorId);
  if (!vendor) throw notFound('Vendor not found', 'VENDOR_NOT_FOUND');
  if (vendor.status !== 'suspended') throw conflict('Vendor is not suspended', 'INVALID_VENDOR_STATE');
  vendor.status = 'verified';
  vendor.suspensionReason = null;
  await vendor.save();
  await syncCatalogue(vendor, correlationId);
  await emitStatusChanged(vendor, correlationId);
  return vendor.toJSON();
}

/** Admin commission rule: applies to FUTURE orders only (the ledger snapshots the rate at sale time). */
export async function setCommission(vendorId, commissionPct) {
  const vendor = await Vendor.findByIdAndUpdate(vendorId, { $set: { commissionPct } }, { new: true, runValidators: true });
  if (!vendor) throw notFound('Vendor not found', 'VENDOR_NOT_FOUND');
  return vendor.toJSON();
}

/** Vendor self-service profile edit (payout account, contact, description). */
export async function updateMyProfile(userId, patch) {
  const vendor = await Vendor.findOne({ userId });
  if (!vendor) throw notFound('Vendor profile not found for this user', 'VENDOR_NOT_FOUND');
  for (const k of ['payoutAccountId', 'description', 'contactPhone', 'contactEmail']) {
    if (patch[k] !== undefined) vendor[k] = patch[k];
  }
  await vendor.save();
  return vendor.toJSON();
}

export async function getStats() {
  const [totalVendors, pendingVendors, verifiedVendors, rejectedVendors, suspendedVendors] = await Promise.all([
    Vendor.countDocuments(),
    Vendor.countDocuments({ status: 'pending' }),
    Vendor.countDocuments({ status: 'verified' }),
    Vendor.countDocuments({ status: 'rejected' }),
    Vendor.countDocuments({ status: 'suspended' })
  ]);

  return {
    totalVendors,
    pendingVendors,
    verifiedVendors,
    rejectedVendors,
    suspendedVendors
  };
}
