// LeakGrep Paystack checkout. Email-based (no account needed for MVP).
// Secret key lives only in Vercel env (PAYSTACK_SECRET_KEY), never in chat/code.
const crypto = require("crypto");
const { guard, cleanText, fetchWithTimeout } = require("./_guard");

const PLANS = {
  business: { env: "PAYSTACK_BUSINESS_KOBO", fallback: 2500000 },  // ₦25,000/yr
  agency:   { env: "PAYSTACK_AGENCY_KOBO",   fallback: 15000000 }, // ₦150,000/yr
};
const amountFor = plan => {
  const n = Number(process.env[PLANS[plan].env]);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : PLANS[plan].fallback;
};

module.exports = async (req, res) => {
  if (!guard(req, res, { route: "checkout", perIpPerHour: 20, globalPerDay: 500 })) return;
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const plan = String(body.plan || "").toLowerCase();
  const email = cleanText(body.email, 120).toLowerCase();
  const site = cleanText(body.site, 300);
  if (!PLANS[plan]) return res.status(400).json({ error: "Choose the Business or Agency plan." });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return res.status(400).json({ error: "Enter a valid email first — your full report goes there." });
  }
  const secret = process.env.PAYSTACK_SECRET_KEY || "";
  if (!secret) return res.status(503).json({ error: "Checkout is not switched on yet. Email thisismegoodness@gmail.com and we will sort you out." });
  // Test-mode guard: while a sk_test_ key is in production, only allowlisted
  // emails may check out, so nobody upgrades free with a test card.
  if (secret.startsWith("sk_test_")) {
    const allowed = (process.env.PAYSTACK_TEST_EMAILS || "thisismegoodness@gmail.com")
      .split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    if (!allowed.includes(email)) {
      return res.status(503).json({ error: "Checkout is not switched on yet. Email thisismegoodness@gmail.com and we will sort you out." });
    }
  }
  const reference = `lg_${plan}_${crypto.randomBytes(9).toString("hex")}`;
  const origin = `https://${req.headers.host}`;
  try {
    const r = await fetchWithTimeout("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email, amount: amountFor(plan), currency: "NGN", reference,
        callback_url: `${origin}/pricing.html?paid=1`,
        metadata: { plan, product: "LeakGrep", site },
      }),
    }, 20000);
    const data = await r.json().catch(() => null);
    if (!r.ok || !data?.status || !data.data?.authorization_url) {
      return res.status(502).json({ error: "Paystack could not start checkout. Please try again." });
    }
    res.status(200).json({ authorization_url: data.data.authorization_url, reference, plan });
  } catch {
    res.status(502).json({ error: "Paystack could not start checkout. Please try again." });
  }
};
