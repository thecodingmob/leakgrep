// LeakGrep scan: Context.dev scrape/screenshot (when CONTEXT_API_KEY set)
// plus direct HTML money-path checks. Evidence-based findings only.
const dns = require("dns").promises;
const net = require("net");
const { guard, cacheGet, cacheSet, cleanText, fetchWithTimeout } = require("./_guard");

const PRIVATE = [/^10\./, /^127\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./, /^0\./, /^::1$/, /^f[cd]/i, /^fe80:/i];

async function assertPublicUrl(input) {
  let v = cleanText(input, 300);
  if (!v) throw Object.assign(new Error("Paste your website link first."), { status: 400 });
  if (!/^https?:\/\//i.test(v)) v = "https://" + v;
  let u;
  try { u = new URL(v); } catch { throw Object.assign(new Error("That link does not look valid."), { status: 400 }); }
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password ||
      (u.port && !["80", "443"].includes(u.port)) ||
      /^(localhost|.*\.(local|internal|lan))$/i.test(u.hostname) ||
      net.isIP(u.hostname)) {
    throw Object.assign(new Error("That address cannot be scanned."), { status: 400 });
  }
  const addrs = await dns.lookup(u.hostname, { all: true }).catch(() => []);
  if (!addrs.length || addrs.some(a => PRIVATE.some(r => r.test(a.address)))) {
    throw Object.assign(new Error("That address cannot be scanned."), { status: 400 });
  }
  u.hash = "";
  return u;
}

const strip = h => h.replace(/<script[\s\S]*?<\/script>/gi, " ")
  .replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();
const attr = (tag, name) => {
  const m = tag.match(new RegExp(name + "\\s*=\\s*[\"']([^\"']*)[\"']", "i"));
  return m ? m[1].trim() : "";
};

async function checkLinks(links, base) {
  const same = [...new Set(links.map(h => { try { return new URL(h, base).href; } catch { return null; } })
    .filter(h => h && new URL(h).hostname === base.hostname))].slice(0, 8);
  const broken = [];
  await Promise.all(same.map(async href => {
    try {
      const r = await fetchWithTimeout(href, { method: "GET", redirect: "follow",
        headers: { "User-Agent": "LeakGrepBot/1.0 (+money-path check)" } }, 5000);
      if (r.status >= 400) broken.push({ href, status: r.status });
    } catch { broken.push({ href, status: "no response" }); }
  }));
  return broken;
}

async function contextScan(url) {
  const key = process.env.CONTEXT_API_KEY;
  if (!key) return { demo: true, screenshot: null, markdown: "" };
  try {
    const r = await fetchWithTimeout("https://api.context.dev/v1/web/scrape", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ url: url.href, formats: { markdown: true, screenshot: true },
        screenshotParams: { area: "viewport" } }),
    }, 25000);
    if (!r.ok) return { demo: false, screenshot: null, markdown: "", contextError: r.status };
    const d = await r.json().catch(() => ({}));
    const md = d.markdown?.data || d.data?.markdown || (typeof d.markdown === "string" ? d.markdown : "");
    const shot = d.screenshot?.data || d.screenshot?.url || d.data?.screenshot || null;
    return { demo: false, screenshot: typeof shot === "string" ? shot : null, markdown: String(md || "") };
  } catch { return { demo: false, screenshot: null, markdown: "", contextError: "timeout" }; }
}

async function scan(input) {
  const url = await assertPublicUrl(input);
  const cacheKey = "scan:" + url.href;
  const cached = cacheGet(cacheKey);
  if (cached) return { ...cached, cached: true };

  const t0 = Date.now();
  let html = "", finalUrl = url.href, httpStatus = null;
  try {
    const r = await fetchWithTimeout(url.href, { redirect: "follow",
      headers: { "User-Agent": "LeakGrepBot/1.0 (+money-path check)" } }, 12000);
    httpStatus = r.status; finalUrl = r.url || url.href;
    html = (await r.text()).slice(0, 600000);
  } catch { /* finding below */ }
  const loadMs = Date.now() - t0;
  const ctx = await contextScan(url);
  const text = strip(html) + " " + strip(ctx.markdown);
  const lower = text.toLowerCase();
  const links = [...html.matchAll(/<a\b[^>]*>/gi)].map(m => attr(m[0], "href")).filter(Boolean);
  const findings = [];
  const add = (severity, title, evidence, fix) =>
    findings.push({ severity, title, evidence, fix });

  if (!html) add("critical", "Website did not respond",
    `LeakGrep could not load ${url.hostname} within 12 seconds.`,
    "Check hosting/DNS, then rescan. A site that does not load cannot sell.");
  if (httpStatus && httpStatus >= 400) add("critical", "Homepage returns an error",
    `Homepage responded with HTTP ${httpStatus}.`, "Fix the server error and rescan.");
  if (url.protocol !== "https:") add("high", "No HTTPS",
    "The link uses http://, so browsers may warn visitors away.",
    "Install an SSL certificate and redirect http to https.");

  const wa = links.filter(h => /wa\.me|api\.whatsapp\.com|whatsapp:/i.test(h));
  const waBad = wa.filter(h => {
    const num = (h.match(/wa\.me\/([^?#]+)/i)?.[1] || h.match(/phone=([^&#]+)/i)?.[1] || "")
      .replace(/\D/g, "");
    return num.length < 10 || num.length > 15;
  });
  if (!wa.length) add("high", "No WhatsApp button found",
    "No wa.me or WhatsApp link was found on the homepage.",
    "Add a WhatsApp button linking to https://wa.me/234XXXXXXXXXX with your full number.");
  else if (waBad.length) add("critical", "WhatsApp button looks broken",
    `Found WhatsApp link with an invalid number format: ${waBad[0].slice(0, 90)}`,
    "Use https://wa.me/234XXXXXXXXXX (country code + number, digits only).");

  const pay = links.filter(h => /paystack|flutterwave|stripe|paypal|checkout|\/cart|buy-now|order-now/i.test(h));
  const deadCta = links.filter(h => /^(#|javascript:|)$/i.test(h.trim()));
  if (deadCta.length >= 3) add("high", "Buttons that go nowhere",
    `${deadCta.length} links on the page point to "#" or empty targets.`,
    "Point every Buy/Order/Contact button to a real page, checkout or WhatsApp chat.");
  if (!pay.length && /(buy|order|shop|price|₦|ngn)/i.test(text)) add("medium",
    "No online payment/checkout link found",
    "The page mentions buying/prices but no checkout or payment link was detected.",
    "Add a Paystack/Flutterwave payment link or a clear WhatsApp order button.");

  const forms = [...html.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map(m => m[0]);
  const badForms = forms.filter(f => {
    const action = attr(f.match(/<form\b[^>]*>/i)[0], "action");
    return (!action || action === "#") && !/onsubmit|addEventListener/i.test(f);
  });
  if (forms.length && badForms.length) add("high", "Contact/order form may not submit",
    `${badForms.length} of ${forms.length} form(s) have no action target.`,
    "Connect the form to a real endpoint/email and test a submission end to end.");
  if (!forms.length && !wa.length && !/mailto:|tel:/i.test(html)) add("high",
    "No way to contact you found", "No form, WhatsApp, email or phone link detected.",
    "Add at least one working contact route above the fold.");

  const hasPrice = /(₦|NGN|\$|£)\s?[\d,]{3,}/i.test(text);
  if (!hasPrice && /(shop|buy|order|product|service|package)/i.test(text)) add("medium",
    "No prices shown", "No price (e.g. ₦25,000) was found in the page text.",
    "Show starting prices. Hidden prices make ready buyers leave to ask competitors.");

  const promoDates = [...text.matchAll(/\b(20\d{2})[-/](0?[1-9]|1[0-2])[-/](0?[1-9]|[12]\d|3[01])\b/g)]
    .map(m => new Date(+m[1], +m[2] - 1, +m[3])).filter(d => d < new Date());
  if (promoDates.length && /(promo|offer|discount|sale|deal|ends|valid)/i.test(text))
    add("medium", "Expired promo may still be live",
      `Found a past date (${promoDates[0].toISOString().slice(0, 10)}) near promo/offer wording.`,
      "Remove or update expired offers; stale promos kill trust at checkout.");

  if (!/(refund|returns?|money.back)/i.test(lower)) add("medium", "No refund/returns info",
    "No refund or returns wording was found.", "Add a short refund/returns policy and link it in the footer.");
  if (!/(privacy|terms)/i.test(lower)) add("low", "No privacy/terms links found",
    "Privacy/terms wording was not detected.", "Add privacy and terms pages; payment providers and buyers look for them.");
  if (!/[\w.+-]+@[\w-]+\.[\w.]+/.test(text) && !/(\+?234|0)[789][01]\d{8}/.test(text.replace(/[\s-]/g, "")))
    add("medium", "No email or phone number visible",
      "No email address or Nigerian phone number was found in page text.",
      "Show a support email and phone/WhatsApp number in the footer.");

  if (!/<meta[^>]+name=["']viewport["']/i.test(html)) add("high", "Not mobile-ready",
    "No viewport meta tag found; the page may render zoomed-out on phones.",
    'Add <meta name="viewport" content="width=device-width, initial-scale=1">.');
  if (!/<title>[^<]{3,}<\/title>/i.test(html)) add("low", "Missing page title",
    "No meaningful <title> tag found.", "Add a clear title with business name + what you sell.");
  if (loadMs > 6000 && html) add("medium", "Slow homepage response",
    `Homepage took about ${(loadMs / 1000).toFixed(1)}s to respond in this scan.`,
    "Compress images and reduce heavy scripts; slow pages lose mobile buyers.");

  const broken = html ? await checkLinks(links, new URL(finalUrl)) : [];
  if (broken.length) add("high", "Broken links found",
    broken.slice(0, 3).map(b => `${b.href} (${b.status})`).join("; "),
    "Fix or remove broken links, especially on product, price and contact pages.");

  const weight = { critical: 22, high: 13, medium: 7, low: 3 };
  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  const score = Math.max(5, 100 - findings.reduce((s, f) => s + weight[f.severity], 0));
  const result = {
    demo: ctx.demo, url: finalUrl, hostname: url.hostname, score,
    grade: score >= 85 ? "Tight" : score >= 65 ? "Leaking" : score >= 40 ? "Serious leaks" : "Money path broken",
    totalLeaks: findings.length, leaks: findings.slice(0, 3),
    lockedLeaks: Math.max(0, findings.length - 3),
    screenshot: ctx.screenshot, loadMs, httpStatus,
    note: ctx.demo
      ? "Demo mode: direct HTML checks only. Add CONTEXT_API_KEY for Context.dev scrape + screenshot proof."
      : "Findings are evidence from this scan only. LeakGrep does not invent lost-lead numbers.",
    scannedAt: new Date().toISOString(),
  };
  cacheSet(cacheKey, result, 6 * 3600_000);
  return result;
}

module.exports = async (req, res) => {
  if (!guard(req, res, { route: "scan", perIpPerHour: 5, globalPerDay: 200 })) return;
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    res.status(200).json(await scan(body.url));
  } catch (e) {
    res.status(e.status || 502).json({ error: e.message || "Scan failed. Check the link and try again." });
  }
};
module.exports.scan = scan;
