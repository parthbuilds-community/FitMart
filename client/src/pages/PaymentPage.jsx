// src/pages/PaymentPage.jsx

import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { auth } from "../auth/firebase";
import { getAuthHeaders } from "../utils/getAuthHeaders";
import Navbar from "../components/Navbar";

const API = import.meta.env.VITE_API_URL || "http://localhost:5000";
const RAZORPAY_KEY = import.meta.env.VITE_RAZORPAY_KEY_ID;

function useRazorpayScript() {
  const [status, setStatus] = useState(
    window.Razorpay ? "loaded" : "loading"
  );

  useEffect(() => {
    if (window.Razorpay) return;

    const script = document.createElement("script");

    script.src = "https://checkout.razorpay.com/v1/checkout.js";

    script.onload = () => {
      setStatus("loaded");
    };

    script.onerror = () => {
      console.error("Failed to load Razorpay script");
      setStatus("failed");
    };

    document.body.appendChild(script);

    return () => {
      if (document.body.contains(script)) {
        document.body.removeChild(script);
      }
    };
  }, []);

  return status;
}

export default function PaymentPage() {
  const navigate = useNavigate();
  const location = useLocation();

  const rzpStatus = useRazorpayScript();
  const rzpReady = rzpStatus === "loaded";
  const sdkReady = rzpReady && Boolean(RAZORPAY_KEY);

  const [paying, setPaying] = useState(false);
  const [error, setError] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const errorRef = useRef(null);
  // Server total the customer has been shown when it differs from the cart's.
  const confirmedTotal = useRef(null);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (!location.state?.items?.length) {
      navigate("/checkout", { replace: true });
    }
  }, [location.state, navigate]);

  if (!location.state?.items?.length) {
    return null;
  }

  const {
    items = [],
    total = 0,
    subtotal = 0,
    discountAmt = 0,
    discountPercent = 0,
    discountApplied = false,
    address = null,
  } = location.state || {};

  const busy = paying;

  const fmt = (n) =>
    new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0,
    }).format(n);

  const showError = (message) => {
    setError(message);

    setTimeout(() => {
      errorRef.current?.focus();
    }, 0);
  };

  const finishOrder = async (paymentId, paidTotal) => {
    navigate("/payment-confirmation", {
      state: {
        items,
        total: paidTotal,
        subtotal: paidTotal,
        discountAmt: 0,
        discountPercent: 0,
        discountApplied: false,
        paymentId,
        address,
      },
    });
  };

  const handlePay = async () => {
    if (!rzpReady) {
      showError("Payment SDK not loaded. Please refresh.");
      return;
    }

    if (!RAZORPAY_KEY) {
      showError("Payment provider not configured.");
      return;
    }

    const user = auth.currentUser;

    if (!user) {
      navigate("/auth");
      return;
    }

    if (!address?.id) {
      showError("Select a shipping address at checkout.");
      return;
    }

    setPaying(true);
    setError(null);

    try {
      const headers = await getAuthHeaders();

      // The server prices the cart; the client never sends an amount.
      const quoteRes = await fetch(`${API}/api/quotes`, {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({
          addressId: address.id,
          idempotencyKey: crypto.randomUUID(),
        }),
      });

      if (!quoteRes.ok) {
        const e = await quoteRes.json().catch(() => ({}));
        throw new Error(e.error?.message || e.error || "Could not price your cart");
      }

      const { data: quote } = await quoteRes.json();
      const quotedTotal = quote.totalMinor / 100;

      if (quotedTotal !== total && confirmedTotal.current !== quotedTotal) {
        confirmedTotal.current = quotedTotal;
        throw new Error(
          `The amount payable is ${fmt(quotedTotal)}. Discounts are not applied. Press Pay again to continue.`
        );
      }

      const orderRes = await fetch(`${API}/api/payment/create-order`, {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({ quoteId: quote.id }),
      });

      if (!orderRes.ok) {
        const e = await orderRes.json().catch(() => ({}));
        throw new Error(e.error || "Could not create order");
      }

      const order = await orderRes.json();

      const options = {
        key: RAZORPAY_KEY,
        amount: order.amount,
        currency: order.currency,
        name: "FitMart",
        description: `Order #${order.id}`,
        order_id: order.id,

        prefill: {
          name: user.displayName || "",
          email: user.email || "",
        },

        theme: {
          color: "#1c1917",
        },

        handler: async (response) => {
          try {
            const headers = await getAuthHeaders();

            const verifyRes = await fetch(
              `${API}/api/payment/verify-payment`,
              {
                method: "POST",
                headers,
                credentials: "include",
                body: JSON.stringify(response),
              }
            );

            if (!verifyRes.ok) {
              const e = await verifyRes.json().catch(() => ({}));
              throw new Error(e.error || "Payment verification failed");
            }

            await finishOrder(response.razorpay_payment_id, quotedTotal);
          } catch (err) {
            showError(err.message);
            setPaying(false);
          }
        },

        modal: {
          ondismiss: () => {
            setPaying(false);

            showError(
              "Payment was cancelled"
            );
          },
        },
      };

      const rzp = new window.Razorpay(options);

      rzp.on("payment.failed", (resp) => {
        setPaying(false);

        showError(
          `Payment failed: ${resp.error?.description || "Unknown error"
          }`
        );
      });

      rzp.open();
    } catch (err) {
      showError(err.message);
      setPaying(false);
    }
  };

  return (
    <div
      className="min-h-screen bg-stone-50"
      style={{ fontFamily: "'DM Sans', sans-serif" }}
    >
      <Navbar
        variant="home"
        menuOpen={menuOpen}
        setMenuOpen={setMenuOpen}
      />

      <style>
        {`@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600&family=DM+Serif+Display&display=swap');`}
      </style>

      <div className="max-w-xl mx-auto px-4 sm:px-5 py-10 sm:py-16">
        <p className="text-xs tracking-[0.2em] uppercase text-stone-400 mb-2 sm:mb-3">
          Checkout
        </p>

        <h1
          style={{ fontFamily: "'DM Serif Display', serif" }}
          className="text-3xl sm:text-4xl text-stone-900 mb-7 sm:mb-10"
        >
          Payment
        </h1>

        {/* Order summary card */}
        <div
          className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-7 mb-4 sm:mb-5
                        hover:border-stone-300 transition-all duration-300"
        >
          <p className="text-xs tracking-[0.2em] uppercase text-stone-400 mb-4">
            Order Summary
          </p>

          <div className="space-y-3 mb-5">
            {address && (
              <div className="bg-stone-50 border border-stone-200 rounded-lg p-3 mb-2">
                <div className="text-sm font-medium text-stone-900">
                  Shipping to
                </div>

                <div className="text-sm text-stone-700">
                  {address.label} — {address.line1}
                  {address.line2 ? `, ${address.line2}` : ""}
                </div>

                <div className="text-sm text-stone-700">
                  {address.city}
                  {address.state ? `, ${address.state}` : ""}{" "}
                  {address.zip}
                </div>
              </div>
            )}

            {items.map(({ product, quantity }) => (
              <div
                key={product.productId}
                className="flex items-center gap-3"
              >
                <img
                  src={product.image}
                  alt={product.name}
                  onError={(e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src =
                      "/assets/placeholder-product.png";
                  }}
                  className="w-10 h-10 object-cover rounded-lg bg-stone-100 shrink-0"
                />

                <div className="flex-1 min-w-0">
                  <p className="text-sm text-stone-900 truncate">
                    {product.name}
                  </p>

                  <p className="text-xs text-stone-400">
                    Qty {quantity}
                  </p>
                </div>

                <p className="text-sm text-stone-900 shrink-0">
                  {fmt(product.price * quantity)}
                </p>
              </div>
            ))}
          </div>

          <div className="h-px bg-stone-200 mb-4" />

          <div className="space-y-2">
            {subtotal !== total && (
              <div className="flex justify-between text-sm text-stone-500">
                <span>Subtotal</span>
                <span>{fmt(subtotal)}</span>
              </div>
            )}

            {discountApplied && (
              <div className="flex justify-between text-sm text-stone-500">
                <span>Welcome {discountPercent}% off</span>
                <span>−{fmt(discountAmt)}</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <span className="text-sm text-stone-500">
                Total payable
              </span>

              <span
                style={{ fontFamily: "'DM Serif Display', serif" }}
                className="text-2xl sm:text-3xl text-stone-900"
              >
                {fmt(total)}
              </span>
            </div>
          </div>
        </div>

        {/* Error banner */}
        {error && (
          <div
            ref={errorRef}
            role="alert"
            aria-live="assertive"
            tabIndex={-1}
            className="bg-red-50 border border-red-100 rounded-2xl px-4 sm:px-5 py-4 mb-4 sm:mb-5 outline-none"
          >
            <p className="text-red-600 text-sm leading-relaxed">
              {error}
            </p>
          </div>
        )}

        {/* SDK loading */}
        {rzpStatus === "loading" && (
          <div className="bg-stone-100 border border-stone-200 rounded-2xl px-4 py-3 mb-4">
            <p className="text-sm text-stone-600">
              Loading payment SDK...
            </p>
          </div>
        )}

        {/* Missing key warning */}
        {!RAZORPAY_KEY && (
          <div className="bg-yellow-50 border border-yellow-200 rounded-2xl px-4 py-3 mb-4">
            <p className="text-sm text-yellow-700">
              Payment provider not configured — contact admin.
            </p>
          </div>
        )}

        {/* Pay button */}
        <button
          onClick={handlePay}
          disabled={busy || !sdkReady}
          className="w-full bg-stone-900 text-white text-sm px-8 py-4 rounded-full
                     hover:bg-stone-700 transition-colors disabled:opacity-50
                     disabled:cursor-not-allowed flex items-center justify-center gap-2
                     min-h-13 active:scale-[0.98]"
        >
          {paying ? (
            <>
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              Opening payment…
            </>
          ) : !RAZORPAY_KEY ? (
            "Payment unavailable"
          ) : rzpStatus === "loading" ? (
            "Loading payment..."
          ) : (
            `Pay ${fmt(total)} →`
          )}
        </button>

        <p className="text-xs text-stone-400 text-center mt-3 sm:mt-4">
          100% secure · powered by Razorpay
        </p>

        {/* Back button */}
        <button
          onClick={() => navigate("/checkout")}
          className="w-full mt-4 border border-stone-200 text-stone-400 text-sm
                     px-8 py-3.5 rounded-full hover:bg-stone-100 transition-colors
                     min-h-12 active:scale-[0.98]"
        >
          ← Back to cart
        </button>
      </div>
    </div>
  );
}