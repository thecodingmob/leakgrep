// LeakGrep Paystack webhook: HMAC-SHA512 signature verify, idempotent record.
// Test charges (domain:"test") recorded as paystack_test/test_success and
// never count as revenue. Storage: Supabase leakgrep_payments when
// SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set (see supabase/schema.sql);
// until then verified events are acknowledged and must be reconciled from
// the Paystack dashboard before fulfilling.
const crypto = require("crypto");

const EXPECTED_KOBO = {
  business: () => Number(process.env.PAYSTACK_BUSINESS_KOBO) || 2500000,
  agency: () => Number(process.env.PAYSTACK_AGENCY_KOBO) || 15000000,
};

async function record(row) {
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) return false;
  const r = await fetch(`${url}/rest/v1/leakgrep_payments?on_conflict=reference`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error(`Supabase record failed (${r.status})`);
  return true;
}

async function handleCharge(data) {
  const meta = data.metadata || {};
  const plan = String(meta.plan || "").toLowerCase();
  if (!data.reference || !EXPECTED_KOBO[plan]) return;
  if (data.currency && data.currency !== "NGN") return;
  if (Number(data.amount) < EXPECTED_KOBO[plan]()) return; // underpaid: never fulfil
  const isTest = String(data.domain || "").toLowerCase() === "test";
  await record({
    reference: data.reference, plan, site: meta.site || null,
    email: data.customer?.email || null, amount_kobo: Number(data.amount),
    currency: "NGN", provider: isTest ? "paystack_test" : "paystack",
    status: isTest ? "test_success" : "success", raw: data,
  });
}

async function handleRefund(data) {
  const reference = data.transaction_reference || data.reference || data.transaction?.reference;
  if (!reference) return;
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !key) return;
  await fetch(`${url}/rest/v1/leakgrep_payments?reference=eq.${encodeURIComponent(reference)}`, {
    method: "PATCH",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "refunded" }),
  }).catch(() => {});
}

const handler = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const secret = process.env.PAYSTACK_SECRET_KEY || "";
  if (!secret) return res.status(503).json({ error: "Webhook not configured." });
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks);
  const signature = String(req.headers["x-paystack-signature"] || "");
  const expected = crypto.createHmac("sha512", secret).update(raw).digest("hex");
  const a = Buffer.from(signature), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: "Invalid signature." });
  }
  let event;
  try { event = JSON.parse(raw.toString("utf8")); }
  catch { return res.status(400).json({ error: "Bad payload." }); }
  try {
    if (event.event === "charge.success") await handleCharge(event.data || {});
    else if (String(event.event || "").startsWith("refund.") &&
             event.event !== "refund.failed") await handleRefund(event.data || {});
  } catch {
    return res.status(500).json({ error: "Processing failed." }); // Paystack retries
  }
  res.status(200).json({ received: true });
};
handler.config = { api: { bodyParser: false } };
module.exports = handler;
