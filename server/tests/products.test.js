const request = require('supertest');
const express = require('express');

// Prevent side-effects from Redis client and Firebase during tests by mocking
jest.mock('../lib/cache', () => ({ get: jest.fn(), set: jest.fn(), delPattern: jest.fn(), clearAll: jest.fn(), client: null }));
jest.mock('../middleware/requireAuth', () => ({ requireAuth: (req, res, next) => next() }));
jest.mock('../middleware/requireAdmin', () => ({ requireAdmin: (req, res, next) => next() }));
jest.mock('../middleware/validateRequest', () => (schema) => (req, res, next) => next());

jest.mock('../models/Product', () => ({ find: jest.fn(), countDocuments: jest.fn() }));
const Product = require('../models/Product');
const productsRouter = require('../routes/products');

describe('GET /api/products pagination', () => {
  let app;
  beforeAll(() => {
    app = express();
    app.use('/api/products', productsRouter);
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  afterAll(async () => {
    try {
      const cache = require('../lib/cache');
      if (cache && cache.client && typeof cache.client.disconnect === 'function') {
        await cache.client.disconnect();
      }
    } catch (e) {
      // ignore
    }
  });

  test('returns paginated results and meta', async () => {
    const fakeProducts = Array.from({ length: 3 }).map((_, i) => ({ productId: i + 1, name: `p${i + 1}` }));
    Product.find.mockImplementationOnce(() => ({
      sort: () => ({
        skip: () => ({
          limit: () => ({
            lean: () => Promise.resolve(fakeProducts),
          }),
        }),
      }),
    }));
    Product.countDocuments.mockResolvedValueOnce(10);

    const res = await request(app).get('/api/products?page=1&limit=3');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('data');
    expect(res.body.meta).toMatchObject({ page: 1, limit: 3, total: 10 });
  });

  test('rejects operator-style nested product query keys', async () => {
    const res = await request(app).get('/api/products?category[$ne]=all');
    expect(res.status).toBe(400);
  });

  test('rejects nested product ID values', async () => {
    const res = await request(app).get('/api/products?id[$ne]=1');
    expect(res.status).toBe(400);
  });
});

describe('GET /api/products exclude cache key', () => {
  const catalog = [
    { productId: 0, name: 'Zero Id Item', category: 'Nutrition' },
    { productId: 1, name: 'Whey Protein', category: 'Nutrition' },
    { productId: 2, name: 'Creatine', category: 'Nutrition' },
  ];

  let app;
  let store;
  let cache;

  beforeAll(() => {
    cache = require('../lib/cache');
    app = express();
    app.use('/api/products', productsRouter);
  });

  beforeEach(() => {
    store = new Map();
    cache.get.mockImplementation(async (key) => (store.has(key) ? store.get(key) : null));
    cache.set.mockImplementation(async (key, value) => {
      store.set(key, value);
      return true;
    });

    const filterCatalog = (filter = {}) => catalog.filter((item) => {
      if (filter.category && item.category !== filter.category) return false;
      if (filter.productId && Object.prototype.hasOwnProperty.call(filter.productId, '$ne')) {
        if (item.productId === filter.productId.$ne) return false;
      }
      return true;
    });

    Product.find.mockImplementation((filter) => {
      const results = filterCatalog(filter);
      return {
        sort: () => ({
          skip: () => ({
            limit: () => ({
              lean: () => Promise.resolve(results),
            }),
          }),
        }),
      };
    });
    Product.countDocuments.mockImplementation((filter) => Promise.resolve(filterCatalog(filter).length));
  });

  afterEach(() => {
    jest.resetAllMocks();
  });

  test('uses separate cache entries for different exclude IDs', async () => {
    const first = await request(app).get('/api/products?category=Nutrition&limit=4&exclude=1');
    expect(first.status).toBe(200);
    expect(first.headers['x-cache']).toBe('MISS');
    expect(first.body.data.map((p) => p.productId)).toEqual([0, 2]);

    const second = await request(app).get('/api/products?category=Nutrition&limit=4&exclude=2');
    expect(second.status).toBe(200);
    expect(second.headers['x-cache']).toBe('MISS');
    expect(second.body.data.map((p) => p.productId)).toEqual([0, 1]);
    expect(Product.find).toHaveBeenLastCalledWith(
      { category: 'Nutrition', productId: { $ne: 2 } },
      null
    );
  });

  test('does not share cache entry between excluded and unfiltered requests', async () => {
    const excluded = await request(app).get('/api/products?category=Nutrition&limit=4&exclude=1');
    expect(excluded.status).toBe(200);
    expect(excluded.headers['x-cache']).toBe('MISS');
    expect(excluded.body.data.map((p) => p.productId)).toEqual([0, 2]);

    const unfiltered = await request(app).get('/api/products?category=Nutrition&limit=4');
    expect(unfiltered.status).toBe(200);
    expect(unfiltered.headers['x-cache']).toBe('MISS');
    expect(unfiltered.body.data.map((p) => p.productId)).toEqual([0, 1, 2]);
    expect(Product.find).toHaveBeenLastCalledWith({ category: 'Nutrition' }, null);
  });

  test('treats exclude=0 as distinct from no exclude', async () => {
    const unfiltered = await request(app).get('/api/products?category=Nutrition&limit=4');
    expect(unfiltered.status).toBe(200);
    expect(unfiltered.body.data.map((p) => p.productId)).toEqual([0, 1, 2]);

    const excludeZero = await request(app).get('/api/products?category=Nutrition&limit=4&exclude=0');
    expect(excludeZero.status).toBe(200);
    expect(excludeZero.headers['x-cache']).toBe('MISS');
    expect(excludeZero.body.data.map((p) => p.productId)).toEqual([1, 2]);
    expect(Product.find).toHaveBeenLastCalledWith(
      { category: 'Nutrition', productId: { $ne: 0 } },
      null
    );
  });

  test('still hits cache for repeated requests with the same normalized exclude ID', async () => {
    const first = await request(app).get('/api/products?category=Nutrition&limit=4&exclude=1');
    expect(first.status).toBe(200);
    expect(first.headers['x-cache']).toBe('MISS');

    const second = await request(app).get('/api/products?category=Nutrition&limit=4&exclude=01');
    expect(second.status).toBe(200);
    expect(second.headers['x-cache']).toBe('HIT');
    expect(second.body.data.map((p) => p.productId)).toEqual([0, 2]);
    expect(Product.find).toHaveBeenCalledTimes(1);
  });
});
