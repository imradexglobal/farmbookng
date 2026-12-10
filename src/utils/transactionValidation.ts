import type { OrderItem, OrderType } from '../types/farm';
import { isEggItem } from './inventoryCategories';

export interface ValidationIssue {
  field: string;
  message: string;
}

export function validateOrderItems(items: OrderItem[], orderType: OrderType, documentTotal?: number): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (items.length === 0) {
    issues.push({ field: 'items', message: 'Add at least one product before saving.' });
    return issues;
  }

  items.forEach((item, index) => {
    const prefix = `items.${index}`;
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
      issues.push({ field: `${prefix}.quantity`, message: `${item.productName}: quantity must be greater than zero.` });
    }
    if (!Number.isFinite(item.unitPrice) || item.unitPrice < 0) {
      issues.push({ field: `${prefix}.unitPrice`, message: `${item.productName}: price cannot be negative.` });
    }
    if (!Number.isFinite(item.discount) || item.discount < 0) {
      issues.push({ field: `${prefix}.discount`, message: `${item.productName}: discount cannot be negative.` });
    }
    const subtotal = item.quantity * item.unitPrice;
    if (item.discount > subtotal) {
      issues.push({ field: `${prefix}.discount`, message: `${item.productName}: discount cannot exceed the line subtotal.` });
    }
    if (!Number.isFinite(item.totalPrice) || item.totalPrice < 0) {
      issues.push({ field: `${prefix}.totalPrice`, message: `${item.productName}: line total is invalid.` });
    } else if (
      Number.isFinite(item.quantity) && item.quantity > 0 &&
      Number.isFinite(item.unitPrice) && item.unitPrice >= 0 &&
      Number.isFinite(item.discount) && item.discount >= 0 &&
      Math.abs(item.totalPrice - (item.quantity * item.unitPrice - item.discount)) > 0.005
    ) {
      issues.push({ field: `${prefix}.totalPrice`, message: `${item.productName}: line total must equal quantity × price less discount.` });
    }
    if (orderType === 'Sale' && isEggItem(item) && !Number.isInteger(item.quantity)) {
      issues.push({ field: `${prefix}.quantity`, message: `${item.productName}: egg sales must use whole crates or pieces.` });
    }
  });

  if (documentTotal !== undefined) {
    if (!Number.isFinite(documentTotal) || documentTotal < 0) {
      issues.push({ field: 'totalAmount', message: 'Transaction total must be a valid non-negative amount.' });
    } else {
      const itemTotal = items.reduce((sum, item) => sum + (Number.isFinite(item.totalPrice) ? item.totalPrice : 0), 0);
      if (Math.abs(documentTotal - itemTotal) > 0.005) {
        issues.push({ field: 'totalAmount', message: 'Transaction total must equal the sum of its line totals.' });
      }
    }
  }

  return issues;
}

export function getNextLocalSequence(values: number[], fallback = 1): number {
  const valid = values.filter((value) => Number.isFinite(value) && value >= 0);
  return (valid.length ? Math.max(...valid) : fallback - 1) + 1;
}

export function formatTransactionReference(type: OrderType, sequence: number, year = new Date().getFullYear()): string {
  const prefix = type === 'Sale' ? 'INV' : type === 'Purchase' ? 'PUR' : 'TRX';
  return `${prefix}-${year}-${String(sequence).padStart(6, '0')}`;
}
