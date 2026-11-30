import { describe, test, expect, vi, afterEach } from 'vitest';
import { createOrderSchema, createReturnSchema } from '../src/validators/orderValidator.js';
import { Order } from '../src/models/Order.js';
import { ReturnRequest } from '../src/models/ReturnRequest.js';
import { createReturn } from '../src/services/returnService.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('orderValidator schemas', () => {
  test('normalizes quantity alias and addressLine1 in createOrderSchema', () => {
    const parsed = createOrderSchema.parse({
      items: [{ productId: '507f1f77bcf86cd799439011', quantity: 2 }],
      shippingAddress: {
        fullName: 'Dhruv Bansal',
        addressLine1: '42 MG Road',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560001'
      }
    });

    expect(parsed.items).toEqual([{ productId: '507f1f77bcf86cd799439011', qty: 2 }]);
    expect(parsed.shippingAddress.street).toBe('42 MG Road');
    expect(parsed.paymentMethod).toBe('demo_card');
  });

  test('rejects invalid ObjectIds in createReturnSchema', () => {
    const res = createReturnSchema.safeParse({
      orderId: 'bad-id',
      subOrderId: '507f1f77bcf86cd799439011',
      reason: 'Damaged box',
      items: [{ productId: 'p1', qty: 1 }]
    });
    expect(res.success).toBe(false);
  });
});

describe('createReturn quantity guards', () => {
  const deliveredOrder = () => ({
    customerId: { toString: () => 'cust-1' },
    subOrders: {
      id: (subId) =>
        subId === 'sub-1'
          ? {
              status: 'delivered',
              deliveredAt: new Date(),
              vendorId: { toString: () => 'vend-1' },
              items: [
                {
                  productId: { toString: () => 'prod-1' },
                  title: 'USB-C Hub',
                  unitPrice: 150000,
                  qty: 2
                }
              ]
            }
          : null
    }
  });

  test('rejects duplicate productId lines whose combined qty exceeds purchased qty', async () => {
    vi.spyOn(Order, 'findById').mockResolvedValue(deliveredOrder());
    vi.spyOn(ReturnRequest, 'find').mockResolvedValue([]);

    await expect(
      createReturn('cust-1', {
        orderId: 'ord-1',
        subOrderId: 'sub-1',
        reason: 'Trying duplicate lines',
        items: [
          { productId: 'prod-1', qty: 2 },
          { productId: 'prod-1', qty: 1 }
        ]
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'RETURN_QTY_EXCEEDED' });
  });

  test('accounts for prior open returns when validating remaining returnable qty', async () => {
    vi.spyOn(Order, 'findById').mockResolvedValue(deliveredOrder());
    vi.spyOn(ReturnRequest, 'find').mockResolvedValue([
      { items: [{ productId: 'prod-1', qty: 1 }] }
    ]);

    await expect(
      createReturn('cust-1', {
        orderId: 'ord-1',
        subOrderId: 'sub-1',
        reason: 'Second unit also faulty',
        items: [{ productId: 'prod-1', qty: 2 }]
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'RETURN_QTY_EXCEEDED' });
  });
});
