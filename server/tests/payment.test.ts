import crypto from "node:crypto";
import express from "express";
import request from "supertest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

import { createQuote } from "../services/quoteService";
import { CheckoutQuote } from "../models/CheckoutQuote";

const Product = require("../models/Product");
const Cart = require("../models/Cart");
const Order = require("../models/Order");
const UserProfile = require("../models/UserProfile");
const Rewards = require("../models/Rewards");

const mockRazorpay = {
  orders: { create: jest.fn() },
  payments: { fetch: jest.fn(), capture: jest.fn() },
};
jest.mock("razorpay", () => jest.fn(() => mockRazorpay));
jest.mock("../services/firstPurchaseEmailService", () => ({
  sendFirstPurchaseEmail: jest.fn(async () => undefined),
}));
jest.mock("../middleware/requireAuth", () => ({
  requireAuth: (req: { user?: unknown }, _res: unknown, next: () => void) => {
    req.user = { uid: "u1" };
    next();
  },
}));

process.env.RAZORPAY_KEY_ID = "test_id";
process.env.RAZORPAY_KEY_SECRET = "test_secret";

const app = express();
app.use(express.json());
app.use("/api/payment", require("../routes/payment"));

let mongoServer: MongoMemoryServer;
beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  await Order.init();
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all(
    [CheckoutQuote, Product, Cart, Order, UserProfile, Rewards].map((m: any) => m.deleteMany({})),
  );
  mockRazorpay.orders.create.mockResolvedValue({ id: "order_1" });
  await Product.create({ productId: 1, name: "Whey", price: 2000, stock: 1, reserved: 1 });
  await Cart.create({ userId: "u1", items: [{ productId: 1, quantity: 1 }] });
  await UserProfile.create({
    userId: "u1",
    name: "Test",
    email: "t@example.com",
    phone: "9999999999",
    addresses: [
      { id: "a1", line1: "1 St", city: "Jaipur", state: "RJ", zip: "302001", country: "IN" },
    ],
  });
});

async function startCheckout() {
  const quote = await createQuote("u1", { addressId: "a1", idempotencyKey: "key-12345678" });
  await request(app)
    .post("/api/payment/create-order")
    .send({ quoteId: String(quote._id), amount: 1 })
    .expect(200);
  return quote;
}

function verify() {
  const signature = crypto
    .createHmac("sha256", "test_secret")
    .update("order_1|pay_1")
    .digest("hex");
  return request(app).post("/api/payment/verify-payment").send({
    razorpay_order_id: "order_1",
    razorpay_payment_id: "pay_1",
    razorpay_signature: signature,
  });
}

function providerPayment(overrides: Record<string, unknown> = {}) {
  mockRazorpay.payments.fetch.mockResolvedValue({
    order_id: "order_1",
    amount: 200000,
    currency: "INR",
    status: "captured",
    created_at: Math.floor(Date.now() / 1000),
    ...overrides,
  });
}

test("the client-sent amount is ignored", async () => {
  await startCheckout();
  expect(mockRazorpay.orders.create).toHaveBeenCalledWith(
    expect.objectContaining({ amount: 200000, currency: "INR" }),
  );
});

test("a request with only an amount is rejected", async () => {
  await request(app).post("/api/payment/create-order").send({ amount: 1 }).expect(400);
});

test("an underpaid payment creates no order", async () => {
  await startCheckout();
  providerPayment({ amount: 100 });
  await verify().expect(400);
  expect(await Order.countDocuments()).toBe(0);
});

test("the order comes from the quote even if the cart changed", async () => {
  await startCheckout();
  await Product.create({ productId: 2, name: "Bench", price: 9000, stock: 5, reserved: 3 });
  await Cart.updateOne({ userId: "u1" }, { $push: { items: { productId: 2, quantity: 3 } } });
  providerPayment();

  await verify().expect(200);
  await verify().expect(200);

  const orders = await Order.find().lean();
  expect(orders).toHaveLength(1);
  expect(orders[0].totalMinor).toBe(200000);
  expect(orders[0].items).toHaveLength(1);
  const cart = await Cart.findOne({ userId: "u1" }).lean();
  expect(cart.items.map((i: any) => Number(i.productId))).toEqual([2]);
  const whey = await Product.findOne({ productId: 1 }).lean();
  expect([whey.stock, whey.reserved]).toEqual([0, 0]);
});

test("an authorized payment is captured for the quoted amount", async () => {
  await startCheckout();
  providerPayment({ status: "authorized" });
  await verify().expect(200);
  expect(mockRazorpay.payments.capture).toHaveBeenCalledWith("pay_1", 200000, "INR");
});
