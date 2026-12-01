import * as authService from '../services/authService.js';
import { sendSuccess, unauthorized } from '@marketplace/shared';

export async function handleRegister(req, res, next) {
  try {
    const result = await authService.register(req.body);
    return sendSuccess(res, result, 201);
  } catch (err) {
    next(err);
  }
}

export async function handleLogin(req, res, next) {
  try {
    const result = await authService.login(req.body);
    return sendSuccess(res, result, 200);
  } catch (err) {
    next(err);
  }
}

function getUserId(req) {
  const userId = req.user?.id || req.headers['x-user-id'];
  if (!userId) {
    throw unauthorized('User identity missing', 'UNAUTHORIZED');
  }
  return userId;
}

export async function handleMe(req, res, next) {
  try {
    const user = await authService.getMe(getUserId(req));
    return sendSuccess(res, user, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleUpdateMe(req, res, next) {
  try {
    const user = await authService.updateMe(getUserId(req), req.body);
    return sendSuccess(res, user, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleAddAddress(req, res, next) {
  try {
    const user = await authService.addAddress(getUserId(req), req.body);
    return sendSuccess(res, user, 201);
  } catch (err) {
    next(err);
  }
}

export async function handleSetDefaultAddress(req, res, next) {
  try {
    const user = await authService.setDefaultAddress(getUserId(req), req.params.addressId);
    return sendSuccess(res, user, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleDeleteAddress(req, res, next) {
  try {
    const user = await authService.deleteAddress(getUserId(req), req.params.addressId);
    return sendSuccess(res, user, 200);
  } catch (err) {
    next(err);
  }
}

export async function handleInternalStats(req, res, next) {
  try {
    const stats = await authService.getStats();
    return sendSuccess(res, stats, 200);
  } catch (err) {
    next(err);
  }
}
