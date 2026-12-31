// server/routes/payment.js
const Rewards = require("../models/Rewards");
const rewardsConfig = require("../config/rewardsConfig");
const express = require("express");
const Razorpay = require("razorpay");
const crypto = require("crypto");
const mongoose = require("mongoose");
const router = express.Router();

const Cart = require("../models/Cart");
const Product = require("../models/Product");
const { requireAuth } = require("../middleware/requireAuth");
const { sendFirstPurchaseEmail } = require("../services/firstPurchaseEmailService");
const { createOrderFromQuote, assertQuoteInStock } = require("../services/orderService");
const { getPayableQuote, QuoteError } = require("../services/quoteService");
const { CheckoutQuote } = require("../models/CheckoutQuote");

const razorpay = process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET
  ? new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    })
  : null;

// ── Shared helper: release reserved stock for all cart items ───────────────
// Mirrors the logic in server/routes/cart.js  DELETE /:userId
async function releaseAndClearCart(userId) {
  const cart = await Cart.findOne({ userId });
  if (!cart || !cart.items.length) return;

  for (const item of cart.items) {
    const prod = await Product.findOne({ productId: Number(item.productId) });
    if (prod) {
      prod.reserved = Math.max(0, (prod.reserved || 0) - item.quantity);
      await prod.save();
    }
  }

  cart.items = [];
  await cart.save();
}

function sendPaymentError(res, err, context) {
  if (err instanceof QuoteError) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error(`${context} error:`, err);
  return res.status(500).json({ error: "Payment request failed" });
}

const isNonEmptyString = (value) => typeof value === "string" && value.trim() !== "";

/**
 * @route   POST /create-order
 * @desc    Creates a Razorpay order for a quote; body: { quoteId }.
 *          The amount always comes from the stored quote.
 * @access  Private
 */
router.post("/create-order", requireAuth, async (req, res) => {
  try {
    const { quoteId } = req.body || {};
    if (!isNonEmptyString(quoteId)) {
      return res.status(400).json({ error: "quoteId is required" });
    }
    if (!razorpay) {
      return res.status(503).json({ error: "Payment provider not configured" });
    }

    const quote = await getPayableQuote(quoteId, req.user.uid);
    const order = await razorpay.orders.create({
      amount: quote.totalMinor,
      currency: quote.currency,
      receipt: `q_${quote._id}`, // 26 chars; Razorpay allows 40
    });

    await CheckoutQuote.updateOne(
      { _id: quote._id },
      { $addToSet: { razorpayOrderIds: order.id } },
    );

    res.json(order);
  } catch (err) {
    sendPaymentError(res, err, "create-order");
  }
});

/**
 * @route   POST /verify-payment
 * @desc    Verifies the signature, confirms amount and status with Razorpay,
 *          then creates the order from the quote;
 *          body: { razorpay_order_id, razorpay_payment_id, razorpay_signature }
 * @access  Private
 */
router.post("/verify-payment", requireAuth, async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
    if (![razorpay_order_id, razorpay_payment_id, razorpay_signature].every(isNonEmptyString)) {
      return res.status(400).json({ error: "Missing required payment fields" });
    }
    if (!razorpay) {
      return res.status(503).json({ error: "Payment provider not configured" });
    }
    const safeUserId = req.user.uid;
    const safePaymentId = razorpay_payment_id.trim();
    const safeOrderId = razorpay_order_id.trim();

    const expected = Buffer.from(
      crypto
        .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
        .update(`${safeOrderId}|${safePaymentId}`)
        .digest("hex"),
    );
    const received = Buffer.from(razorpay_signature);
    if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) {
      return res.status(400).json({ error: "Signature mismatch — payment not verified" });
    }

    const Order = require("../models/Order");
    if (await Order.findOne({ paymentId: safePaymentId, userId: safeUserId })) {
      return res.json({ success: true, message: "Order already created" });
    }

    const quote = await CheckoutQuote.findOne({
      userId: safeUserId,
      razorpayOrderIds: safeOrderId,
    }).lean();
    if (!quote) {
      return res.status(404).json({ error: "No quote found for this payment" });
    }

    const payment = await razorpay.payments.fetch(safePaymentId);
    if (
      payment.order_id !== safeOrderId ||
      Number(payment.amount) !== quote.totalMinor ||
      payment.currency !== quote.currency ||
      !["authorized", "captured"].includes(payment.status)
    ) {
      return res.status(400).json({ error: "Payment does not match the quote" });
    }
    // Razorpay timestamps are in seconds.
    if (payment.created_at * 1000 > new Date(quote.expiresAt).getTime()) {
      return res.status(410).json({ error: "Quote expired before payment" });
    }

    // Claim the quote so it can only ever produce one order.
    const claimed = await CheckoutQuote.findOneAndUpdate(
      { _id: quote._id, status: { $in: ["active", "expired"] } },
      { $set: { status: "consumed" } },
    );
    if (!claimed) {
      return res.status(409).json({ error: "This quote has already been used" });
    }

    let order;
    try {
      await assertQuoteInStock(quote);
      if (payment.status === "authorized") {
        await razorpay.payments.capture(safePaymentId, quote.totalMinor, quote.currency);
      }
      order = await createOrderFromQuote(quote, safePaymentId);
    } catch (createErr) {
      await CheckoutQuote.updateOne({ _id: quote._id }, { $set: { status: claimed.status } });
      console.error("verify-payment order creation failed:", createErr);
      return res.status(409).json({
        error: "Order could not be created. Contact support with your payment ID.",
      });
    }

    // STEP 4: Award FitRewards points after successful payment
    try {
      let rewards = await Rewards.findOne({ userId: safeUserId });

      if (!rewards) {
        rewards = await Rewards.create({
          userId: safeUserId,
          pointsBalance: 0,
          transactions: [],
        });
      }

      const alreadyCredited = rewards.transactions.some(
        (transaction) => transaction.orderId === String(order._id)
      );

      if (!alreadyCredited) {
        const purchaseAmount =
          order.totalAmount || order.total || order.amount || 0;

        let points = Math.floor(
          Number(purchaseAmount) * rewardsConfig.POINTS_PER_RUPEE
        );

        if (rewards.transactions.length === 0) {
          points += rewardsConfig.FIRST_PURCHASE_BONUS;
        }

        rewards.transactions.push({
          type: "earned",
          points,
          source: "purchase",
          orderId: String(order._id),
          description: "Points earned from purchase",
          createdAt: new Date(),
        });

        rewards.pointsBalance += points;
        await rewards.save();
      }
    } catch (rewardError) {
      console.error("Reward earning failed:", rewardError.message);
    }

    // STEP 4: Send first-purchase email (non-blocking)
    // Email sending should not fail the payment flow
    sendFirstPurchaseEmail(safeUserId, order).catch((err) => {
      console.error("First-purchase email service error:", err.message);
      // Don't throw — email failure should not break payment success
    });

    res.json({ success: true, order });

  } catch (err) {
    sendPaymentError(res, err, "verify-payment");
  }
});

/**
 * @route   POST /clear-cart
 * @desc    Releases all reserved stock and clears the user's cart without creating an order;
 *          body: { userId }
 * @access  Private
 */
router.post("/clear-cart", requireAuth, async (req, res) => {
  try {
    const { userId } = req.body;
    if (typeof userId !== "string" || !userId.trim()) {
      return res.status(400).json({ error: "userId is required" });
    }
    const safeUserId = userId.trim();
    if (req.user.uid !== safeUserId) {
      return res.status(403).json({ error: "Forbidden — userId must match the authenticated user" });
    }

    await releaseAndClearCart(safeUserId);
    res.json({ success: true });
  } catch (err) {
    console.error("clear-cart error:", err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
