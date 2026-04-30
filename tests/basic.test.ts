import { z } from 'zod';

describe('Schema Validation', () => {
  const ProductSchema = z.object({
    sku: z.string(),
    price: z.number().int().positive(),
  });

  it('should validate a correct product', () => {
    const product = { sku: 'SKU-001', price: 1000 };
    expect(ProductSchema.parse(product)).toEqual(product);
  });

  it('should throw on invalid product', () => {
    const product = { sku: 'SKU-001', price: '10.5' };
    expect(() => ProductSchema.parse(product)).toThrow();
  });
});
