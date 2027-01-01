# LeakGrep
"Your website dey leak customers. We find the holes."
Free scan (top 3 leaks) -> paid full report + weekly rescan monitoring.
Business ₦25,000/yr, Agency ₦150,000/yr (Paystack, NGN).

## Env vars (Vercel project: leakgrep)
- CONTEXT_API_KEY — Context.dev scrape/screenshot (demo-labelled HTML-only without it)
- PAYSTACK_SECRET_KEY — sk_test_ first (test checkout locked to PAYSTACK_TEST_EMAILS,
  default thisismegoodness@gmail.com), then sk_live_ only on approval
- PAYSTACK_TEST_EMAILS, PAYSTACK_BUSINESS_KOBO, PAYSTACK_AGENCY_KOBO (optional)
- SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (optional; run supabase/schema.sql)

Webhook URL: https://<domain>/api/paystack-webhook (set Test and Live separately in Paystack).
