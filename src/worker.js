// magicpizzaguy.com - serves the site and screens inquiries before they reach Google Forms.
//
// Optional settings (Cloudflare > magicpizzaguy > Settings > Variables and Secrets):
//   TURNSTILE_SITE_KEY   Turnstile site key (turns on the human check)
//   TURNSTILE_SECRET     Turnstile secret key (secret)
//   GFORM_SECRET_ENTRY   entry ID of the hidden "Verification" question, e.g. entry.123456789
//   GFORM_SECRET_VALUE   the answer that question requires (secret)

const FORM_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSedeMDV5ArtvYwGQI2owI9y57vaPcMfxVhndW8mxxwaMTWXRw/formResponse';
const F = { name: 'entry.203320001', email: 'entry.810525457', details: 'entry.270821485' };

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const validEmail = (v) => /^[^\s@~]+@[^\s@]+\.[a-z]{2,}$/i.test(v);

// Patterns seen in the spam that hit the form.
const LINK = /(https?:\/\/|www\.|\[url|<a\s|href=|\.(ru|cc|cn|xyz|top|click)\b|telegra\.ph|t\.me\/)/i;
const SPAM_WORDS = /(lead\s?gen|contact form|your website'?s? form|seo\b|backlink|crypto|bitcoin|jackpot|casino|deposit available|credit available|scam|loan|dating|profile, take a look|tourist catalog|earnings|per month)/i;
const SPAM_EMAIL = /(leadgen|leadgeneration|touristferry|fextemp|merepost|letters?mail|notboxletters|belettersmail|mail\.ru|@gmx\.)/i;
const NON_LATIN = /[Ѐ-ӿ԰-֏ঀ-৿؀-ۿ฀-๿一-鿿]/;
const GIBBERISH = /[bcdfghjklmnpqrstvwxz]{6,}/i;

function looksLikeSpam(name, email, details) {
  const all = `${name}\n${details}`;
  if (LINK.test(all) || SPAM_WORDS.test(all) || SPAM_EMAIL.test(email) || NON_LATIN.test(all)) return true;
  // Bot names like "Robertvex", "MichaelHob", "Jeremygus": a first name glued to a short tag.
  if (/^[A-Z][a-z]{3,}(vex|Vex|hob|Hob|gus|Gus|Wex|wex|Nus|nus|Tes|tes|Lax|lax)$/.test(name)) return true;
  // Gibberish messages that just mention the site's own address.
  if (/magicpizzaguy\.com/i.test(details) && details.split(/\s+/).length < 12) return true;
  if (/\d{3,}/.test(name) || name.length > 60 || /^[A-Z0-9]{12,}$/.test(name.replace(/\s/g, ''))) return true;
  if (GIBBERISH.test(details.replace(/magicpizzaguy\.com/gi, ''))) return true;
  if (/^\s*\S+\s*$/.test(details) && details.length < 10) return true; // one random token like "k3omeo"
  return false;
}

async function handleInquiry(request, env) {
  let d;
  try { d = await request.json(); } catch { return json({ ok: false, error: 'Could not read the form.' }, 400); }

  const name = clean(d.name, 120);
  const email = clean(d.email, 200);
  const details = clean(d.details, 4000);

  if (!validEmail(email)) return json({ ok: false, error: 'Please enter a valid email address.' }, 400);
  if (details.length < 5) return json({ ok: false, error: 'Please add a few details about your event.' }, 400);

  // Bots: hidden field filled, or form sent faster than a person could type it. Pretend it worked.
  if (clean(d.website, 200) || Number(d.elapsed) < 4000) return json({ ok: true });

  if (env.TURNSTILE_SECRET) {
    const body = new FormData();
    body.append('secret', env.TURNSTILE_SECRET);
    body.append('response', clean(d.token, 4096));
    body.append('remoteip', request.headers.get('CF-Connecting-IP') || '');
    const ts = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body })
      .then((r) => r.json()).catch(() => ({ success: false }));
    if (!ts.success) return json({ ok: false, error: 'The human check didn’t go through. Please try again.' }, 400);
  }

  if (looksLikeSpam(name, email, details)) return json({ ok: true });

  const out = new URLSearchParams();
  out.append(F.name, name);
  out.append(F.email, email);
  out.append(F.details, details);
  if (env.GFORM_SECRET_ENTRY && env.GFORM_SECRET_VALUE) out.append(env.GFORM_SECRET_ENTRY, env.GFORM_SECRET_VALUE);
  out.append('fvv', '1');
  out.append('pageHistory', '0');

  const res = await fetch(FORM_URL, { method: 'POST', body: out, redirect: 'manual' }).catch(() => null);
  if (!res || res.status >= 400) {
    console.log('Google Form rejected inquiry', res && res.status);
    return json({ ok: false, error: 'Your inquiry couldn’t be sent right now.' }, 502);
  }
  return json({ ok: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/config') return json({ turnstileSiteKey: env.TURNSTILE_SITE_KEY || '' });
    if (url.pathname === '/api/inquiry') {
      if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);
      return handleInquiry(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
