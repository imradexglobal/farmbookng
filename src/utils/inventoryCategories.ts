import type { OrderItem } from '../types/farm';

export function normalizeInventoryCategory(category: string | null | undefined): string {
  return String(category ?? '').trim().toLowerCase();
}

export function isFeedItem(item: Pick<OrderItem, 'category'>): boolean {
  return normalizeInventoryCategory(item.category) === 'feed';
}

export function isEggItem(item: Pick<OrderItem, 'category'>): boolean {
  return normalizeInventoryCategory(item.category) === 'egg';
}

export function isNonEggInventoryItem(item: Pick<OrderItem, 'category'>): boolean {
  const category = normalizeInventoryCategory(item.category);
  return category !== 'egg' && category !== 'other';
}
