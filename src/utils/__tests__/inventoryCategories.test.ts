import { describe, expect, it } from 'vitest';
import { isEggItem, isFeedItem, isNonEggInventoryItem, normalizeInventoryCategory } from '../inventoryCategories';

describe('inventory category classification', () => {
  it('normalizes whitespace and capitalization', () => {
    expect(normalizeInventoryCategory('  FEED ')).toBe('feed');
    expect(isFeedItem({ category: '  feed ' })).toBe(true);
    expect(isEggItem({ category: 'EGG' })).toBe(true);
  });

  it('treats feed and medication as inventory but not eggs or other items', () => {
    expect(isNonEggInventoryItem({ category: ' Feed ' })).toBe(true);
    expect(isNonEggInventoryItem({ category: 'Vitamins' })).toBe(true);
    expect(isNonEggInventoryItem({ category: ' egg ' })).toBe(false);
    expect(isNonEggInventoryItem({ category: 'Other' })).toBe(false);
  });
});
