import { describe, expect, it } from 'vitest';
import { formatTransactionReference, getNextLocalSequence, validateOrderItems } from '../transactionValidation';
import type { OrderItem } from '../../types/farm';

const item = (patch: Partial<OrderItem> = {}): OrderItem => ({
  productName: 'Layer Feed',
  productUniqueId: 'Layer Feed_1',
  category: 'Feed',
  quantity: 2,
  unitPrice: 1000,
  discount: 0,
  totalPrice: 2000,
  ...patch,
});

describe('transaction validation', () => {
  it('requires at least one line item', () => {
    expect(validateOrderItems([], 'Sale')[0].message).toContain('at least one product');
  });

  it('rejects invalid quantity and excessive discounts', () => {
    const issues = validateOrderItems([item({ quantity: 0, discount: 3000 })], 'Sale');
    expect(issues.map((issue) => issue.message).join(' ')).toContain('quantity must be greater than zero');
    expect(issues.map((issue) => issue.message).join(' ')).toContain('discount cannot exceed');
  });

  it('requires line totals to equal quantity times price less discount', () => {
    expect(validateOrderItems([item({ totalPrice: 1900 })], 'Sale').map((issue) => issue.message).join(' ')).toContain('line total must equal quantity × price less discount');
  });

  it('requires the document total to equal the sum of its line totals', () => {
    expect(validateOrderItems([item()], 'Purchase', 1900).map((issue) => issue.message).join(' ')).toContain('Transaction total must equal the sum of its line totals');
  });

  it('creates stable human-readable references and safe local sequences', () => {
    expect(getNextLocalSequence([1, 8, 3])).toBe(9);
    expect(formatTransactionReference('Sale', 9, 2026)).toBe('INV-2026-000009');
    expect(formatTransactionReference('Purchase', 9, 2026)).toBe('PUR-2026-000009');
  });
});
