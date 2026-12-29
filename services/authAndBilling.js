const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');

let firebaseAuth = null;
let firebaseReady = false;

function findLocalServiceAccountFile() {
  const rootDir = path.resolve(__dirname, '..');
  const explicit = path.join(rootDir, 'firebase-service-account.json');
  if (fs.existsSync(explicit)) return explicit;
  try {
    const files = fs.readdirSync(rootDir);
    const match = files.find(f => f.endsWith('.json') && f.includes('firebase-adminsdk'));
    if (match) return path.join(rootDir, match);
  } catch (e) {}
  return null;
}

function initFirebaseAdmin() {
  if (firebaseReady && firebaseAuth) return true;
  try {
    const { initializeApp, cert, getApps } = require('firebase-admin/app');
    const { getAuth } = require('firebase-admin/auth');

    if (getApps().length > 0) {
      firebaseAuth = getAuth();
      firebaseReady = true;
      return true;
    }

    const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || findLocalServiceAccountFile();

    if (rawJson && rawJson.trim()) {
      const trimmed = rawJson.trim();
      const parsed = trimmed.startsWith('{')
        ? JSON.parse(trimmed)
        : JSON.parse(Buffer.from(trimmed, 'base64').toString('utf8'));
      initializeApp({ credential: cert(parsed) });
      firebaseAuth = getAuth();
      firebaseReady = true;
      console.log('[Auth] Firebase Admin initialized from FIREBASE_SERVICE_ACCOUNT_JSON');
      return true;
    }

    if (credPath && fs.existsSync(credPath)) {
      const parsed = JSON.parse(fs.readFileSync(credPath, 'utf8'));
      initializeApp({ credential: cert(parsed) });
      firebaseAuth = getAuth();
      firebaseReady = true;
      console.log(`[Auth] Firebase Admin initialized from ${path.basename(credPath)}`);
      return true;
    }

    return false;
  } catch (err) {
    console.warn('[Auth] Firebase Admin init skipped:', err.message);
    return false;
  }
}

initFirebaseAdmin();

function getPaystackSecretKey() {
  return (process.env.PAYSTACK_SECRET_KEY || '').trim();
}

function getPaystackPlans() {
  const currency = (process.env.PAYSTACK_CURRENCY || 'USD').trim().toUpperCase();
  return [
    {
      id: 'monthly',
      label: '1 Month',
      price: '$1.49',
      sublabel: '$1.49 / mo',
      badge: null,
      durationDays: 31,
      amountSubunits: parseInt(process.env.PAYSTACK_AMOUNT_MONTHLY || '149', 10),
      planCode: (process.env.PAYSTACK_PLAN_MONTHLY || '').trim(),
      currency
    },
    {
      id: '6months',
      label: '6 Months',
      price: '$6',
      sublabel: '$1.00 / mo · Save 33%',
      badge: 'Save 33%',
      durationDays: 183,
      amountSubunits: parseInt(process.env.PAYSTACK_AMOUNT_6MONTHS || '600', 10),
      planCode: (process.env.PAYSTACK_PLAN_6MONTHS || '').trim(),
      currency
    },
    {
      id: 'yearly',
      label: '1 Year',
      price: '$10',
      sublabel: '$0.83 / mo · Save 44%',
      badge: 'Best Value',
      durationDays: 366,
      amountSubunits: parseInt(process.env.PAYSTACK_AMOUNT_YEARLY || '1000', 10),
      planCode: (process.env.PAYSTACK_PLAN_YEARLY || '').trim(),
      currency
    }
  ];
}

function getPublicConfig() {
  const apiKey = process.env.FIREBASE_WEB_API_KEY || '';
  const authDomain = process.env.FIREBASE_WEB_AUTH_DOMAIN || '';
  const projectId = process.env.FIREBASE_WEB_PROJECT_ID || 'app-92db9b7e';
  const appId = process.env.FIREBASE_WEB_APP_ID || '';

  const plans = getPaystackPlans().map(({ id, label, price, sublabel, badge, currency }) => ({
    id,
    label,
    price,
    sublabel,
    badge,
    currency
  }));

  const firebaseConfig = apiKey ? { apiKey, authDomain, projectId } : null;
  if (firebaseConfig && appId) firebaseConfig.appId = appId;

  return {
    firebaseConfigured: Boolean(apiKey && authDomain && projectId),
    firebaseAdminConfigured: firebaseReady,
    paystackConfigured: Boolean(getPaystackSecretKey()),
    plans,
    firebase: firebaseConfig
  };
}

/** The plan a Paystack charge paid for. Renewals carry no metadata of ours, only Paystack's own plan code. */
function findPaidPlan(data) {
  const plans = getPaystackPlans();
  const planCode = data?.plan_object?.plan_code || data?.plan?.plan_code || (typeof data?.plan === 'string' ? data.plan : '');
  return plans.find(p => p.id === getMetadata(data).planId)
    || plans.find(p => p.planCode && p.planCode === planCode)
    || plans[0];
}

/** Paystack returns metadata as an object or as a JSON string, depending on the call. */
function getMetadata(data) {
  const meta = data?.metadata;
  if (typeof meta !== 'string') return meta || {};
  try {
    return JSON.parse(meta) || {};
  } catch (e) {
    return {};
  }
}

/**
 * Helper to call Paystack REST API (https://api.paystack.co)
 */
function paystackRequest(method, apiPath, bodyObj = null) {
  return new Promise((resolve, reject) => {
    const secretKey = getPaystackSecretKey();
    if (!secretKey) {
      return reject(new Error('Paystack is not configured on the server yet (set PAYSTACK_SECRET_KEY).'));
    }

    const payload = bodyObj ? JSON.stringify(bodyObj) : null;
    const headers = {
      Authorization: `Bearer ${secretKey}`,
      Accept: 'application/json'
    };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = https.request({
      hostname: 'api.paystack.co',
      port: 443,
      path: apiPath,
      method,
      headers,
      timeout: 15000
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data || '{}');
          if (res.statusCode >= 200 && res.statusCode < 300 && parsed.status !== false) {
            resolve(parsed);
          } else {
            const err = new Error(parsed.message || `Paystack API error (${res.statusCode})`);
            err.statusCode = res.statusCode;
            reject(err);
          }
        } catch (e) {
          reject(new Error(`Invalid response from Paystack (${res.statusCode})`));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Paystack request timed out'));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function isClaimsProActive(claims) {
  if (!claims || !claims.pro) return false;
  if (claims.proExpiresAt && Date.now() > Number(claims.proExpiresAt)) {
    return false;
  }
  return true;
}

// A login token stays valid for up to an hour, so also look at the account itself: that is how signed-out,
// disabled or deleted accounts lose access. Cached briefly to avoid asking Google on every request.
const ACCOUNT_CACHE_MS = 60 * 1000;
const accountCache = new Map(); // uid -> { at, record }

async function getAccount(uid) {
  const cached = accountCache.get(uid);
  if (cached && Date.now() - cached.at < ACCOUNT_CACHE_MS) return cached.record;
  const record = await firebaseAuth.getUser(uid);
  accountCache.set(uid, { at: Date.now(), record });
  return record;
}

setInterval(() => {
  for (const [uid, entry] of accountCache) {
    if (Date.now() - entry.at > ACCOUNT_CACHE_MS) accountCache.delete(uid);
  }
}, 5 * 60 * 1000).unref();

/**
 * Middleware: verifies Firebase ID token if present, attaches req.user.
 */
async function optionalAuth(req, res, next) {
  req.user = null;
  if (!firebaseReady || !firebaseAuth) return next();

  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return next();

  const idToken = authHeader.slice(7).trim();
  if (!idToken) return next();

  let decoded;
  try {
    decoded = await firebaseAuth.verifyIdToken(idToken);
  } catch (err) {
    return next();
  }

  let account = null;
  try {
    account = await getAccount(decoded.uid);
  } catch (err) {
    if (err.code === 'auth/user-not-found') return next();
    // Google is unreachable: the signed token is still good evidence, so don't lock everyone out
    console.warn('[Auth] Could not check account status:', err.message);
  }
  if (account) {
    const signedOutAt = account.tokensValidAfterTime ? Date.parse(account.tokensValidAfterTime) : 0;
    if (account.disabled || decoded.auth_time * 1000 < signedOutAt) return next();
  }

  const claims = account ? (account.customClaims || {}) : decoded;
  const activePro = isClaimsProActive(claims);
  req.user = {
    uid: decoded.uid,
    email: decoded.email || null,
    emailVerified: Boolean(decoded.email_verified || (account && account.emailVerified)),
    signedInAt: decoded.auth_time * 1000,
    isPro: activePro
  };
  next();
}

/**
 * Middleware: requires a valid signed-in Firebase user.
 */
function requireAuth(req, res, next) {
  if (!firebaseReady || !firebaseAuth) {
    return res.status(503).json({
      error: 'User accounts are not configured on the server yet (set FIREBASE_SERVICE_ACCOUNT_JSON).',
      code: 'AUTH_NOT_CONFIGURED'
    });
  }
  if (!req.user) {
    return res.status(401).json({
      error: 'Please sign in to continue.',
      code: 'AUTH_REQUIRED'
    });
  }
  next();
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REMEMBERED_PAYMENTS = 12;

// Claims are read, changed and written back, so handle one change per account at a time. Paystack's webhook and
// the visitor's return to the site often arrive together.
const accountQueues = new Map();
function withAccountLock(uid, task) {
  const previous = accountQueues.get(uid) || Promise.resolve();
  const run = previous.catch(() => {}).then(task);
  const tail = run.catch(() => {}).then(() => {
    if (accountQueues.get(uid) === tail) accountQueues.delete(uid);
  });
  accountQueues.set(uid, tail);
  return run;
}

async function saveClaims(uid, claims) {
  await firebaseAuth.setCustomUserClaims(uid, claims);
  accountCache.delete(uid);
  return claims;
}

function paymentKey(reference) {
  return crypto.createHash('sha256').update(String(reference)).digest('base64url').slice(0, 10);
}

/**
 * Adds one payment's Pro time to an account, exactly once however often it is reported.
 *
 * Used payments are remembered in the account's claims (which only this server can write). Claims are small, so only
 * the latest are listed; anything paid at or before `paystackSettledAt` is already counted too. Time runs from the
 * payment date, so an old payment can never restart an expired plan.
 */
function applyPayment(uid, { reference, paidAt, plan, customerCode }) {
  return withAccountLock(uid, async () => {
    const existing = (await firebaseAuth.getUser(uid)).customClaims || {};
    const isLegacy = !Array.isArray(existing.paystackPaid);
    let paid = isLegacy ? [] : existing.paystackPaid;
    // Accounts from before this list existed: everything paid up to their last update was already credited
    let settledAt = Number(isLegacy ? existing.proUpdatedAt : existing.paystackSettledAt) || 0;

    const key = paymentKey(reference);
    const alreadyCounted = existing.paystackReference === reference || paid.some(([k]) => k === key) || paidAt <= settledAt;
    if (alreadyCounted) return existing;

    paid = [...paid, [key, paidAt]].sort((a, b) => a[1] - b[1]);
    while (paid.length > MAX_REMEMBERED_PAYMENTS) settledAt = Math.max(settledAt, paid.shift()[1]);

    const paidUntil = Number(existing.pro && existing.proExpiresAt) || 0;
    const claims = {
      ...existing,
      pro: true,
      plan: `pro_${plan.id}`,
      proExpiresAt: Math.max(paidUntil, paidAt) + plan.durationDays * DAY_MS,
      proUpdatedAt: Date.now(),
      paystackReference: String(reference),
      paystackPaid: paid,
      paystackSettledAt: settledAt
    };
    if (customerCode) claims.paystackCustomerCode = String(customerCode);
    return saveClaims(uid, claims);
  });
}

/** Remembers (or forgets) the recurring subscription, without changing how long Pro lasts. */
function setSubscriptionCode(uid, { subscriptionCode, customerCode, onlyIf }) {
  return withAccountLock(uid, async () => {
    const existing = (await firebaseAuth.getUser(uid)).customClaims || {};
    if (onlyIf && existing.paystackSubscriptionCode !== onlyIf) return existing;
    const claims = { ...existing };
    if (subscriptionCode) claims.paystackSubscriptionCode = String(subscriptionCode);
    else delete claims.paystackSubscriptionCode;
    if (customerCode) claims.paystackCustomerCode = String(customerCode);
    return saveClaims(uid, claims);
  });
}

function getPaidAt(data) {
  const time = Date.parse(data?.paid_at || data?.paidAt || data?.transaction_date || data?.created_at || data?.createdAt || '');
  return Number.isFinite(time) ? Math.min(time, Date.now()) : Date.now();
}

function getAppOrigin(req) {
  if (process.env.APP_BASE_URL) {
    return process.env.APP_BASE_URL.replace(/\/+$/, '');
  }
  const proto = req.headers['x-forwarded-proto']?.split(',')[0].trim() || req.protocol || 'http';
  const host = req.headers['x-forwarded-host']?.split(',')[0].trim() || req.get('host');
  return `${proto}://${host}`;
}

/**
 * GET /api/auth/me - Returns fresh user profile & Pro status directly from Firebase Admin
 */
async function handleGetMe(req, res) {
  try {
    const userRecord = await firebaseAuth.getUser(req.user.uid);
    const claims = userRecord.customClaims || {};
    const activePro = isClaimsProActive(claims);
    res.json({
      uid: userRecord.uid,
      email: userRecord.email || null,
      displayName: userRecord.displayName || null,
      photoURL: userRecord.photoURL || null,
      emailVerified: Boolean(userRecord.emailVerified),
      isPro: activePro,
      plan: activePro ? (claims.plan || 'pro') : 'free',
      proExpiresAt: activePro ? (claims.proExpiresAt || null) : null,
      hasSubscriptionManage: Boolean(claims.paystackSubscriptionCode)
    });
  } catch (err) {
    console.error('[Auth] /api/auth/me error:', err.message);
    res.status(500).json({ error: 'Failed to load account status' });
  }
}

/**
 * POST /api/billing/paystack/initialize - Starts a Paystack hosted checkout / subscription
 */
async function handlePaystackInitialize(req, res) {
  try {
    if (!getPaystackSecretKey()) {
      return res.status(503).json({
        error: 'Paystack is not configured on the server yet (set PAYSTACK_SECRET_KEY in .env).'
      });
    }

    const planId = (req.body && req.body.planId) ? String(req.body.planId).trim() : 'yearly';
    const plan = getPaystackPlans().find(p => p.id === planId);
    if (!plan) {
      return res.status(400).json({ error: 'Invalid plan selected.' });
    }

    const userRecord = await firebaseAuth.getUser(req.user.uid);
    const email = userRecord.email;
    if (!email) {
      return res.status(400).json({ error: 'Your account needs an email address to subscribe with Paystack.' });
    }

    const origin = getAppOrigin(req);
    const payload = {
      email,
      amount: plan.amountSubunits,
      // Not "/": the Android app opens links to the homepage, which would pull web payers out of their browser
      callback_url: `${origin}/index.html?pro=paystack`,
      metadata: {
        uid: req.user.uid,
        planId: plan.id,
        custom_fields: [
          { display_name: 'Plan', variable_name: 'plan', value: `GifSticker Pro (${plan.label})` }
        ]
      }
    };

    // If a Paystack Plan Code (PLN_...) is configured, attach it so Paystack uses the plan's exact currency & recurring amount
    if (plan.planCode) {
      payload.plan = plan.planCode;
    } else if (plan.currency) {
      payload.currency = plan.currency;
    }

    const result = await paystackRequest('POST', '/transaction/initialize', payload);
    res.json({
      authorization_url: result.data.authorization_url,
      access_code: result.data.access_code,
      reference: result.data.reference
    });
  } catch (err) {
    console.error('[Paystack] initialize error:', err.message);
    res.status(500).json({ error: err.message || 'Could not initialize Paystack checkout.' });
  }
}

/**
 * POST /api/billing/paystack/verify - Verifies transaction immediately after Paystack redirect
 */
async function handlePaystackVerify(req, res) {
  try {
    const reference = (req.body && req.body.reference) ? String(req.body.reference).trim() : '';
    if (!reference) {
      return res.status(400).json({ error: 'Missing Paystack transaction reference.' });
    }

    const result = await paystackRequest('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
    const tx = result.data || {};

    if (tx.status !== 'success') {
      return res.status(400).json({ error: `Payment status is "${tx.status || 'incomplete'}".` });
    }

    // Checkout always records who is paying, so a payment without a matching account is not this visitor's
    if (String(getMetadata(tx).uid || '') !== req.user.uid) {
      return res.status(403).json({ error: 'This payment belongs to a different account.' });
    }

    const plan = findPaidPlan(tx);
    const claims = await applyPayment(req.user.uid, {
      reference: tx.reference || reference,
      paidAt: getPaidAt(tx),
      plan,
      customerCode: tx.customer?.customer_code
    });
    if (!isClaimsProActive(claims)) {
      return res.status(400).json({ error: 'This payment was already used and its Pro time has ended.' });
    }

    console.log(`[Paystack] Verified ref ${reference} -> Pro (${plan.id}) for ${req.user.uid}`);
    res.json({
      success: true,
      isPro: true,
      plan: claims.plan,
      proExpiresAt: claims.proExpiresAt
    });
  } catch (err) {
    console.error('[Paystack] verify error:', err.message);
    res.status(500).json({ error: err.message || 'Could not verify Paystack payment.' });
  }
}

/**
 * POST /api/billing/paystack/manage-link - Generates Paystack hosted link to manage/cancel subscription
 */
async function handlePaystackManageLink(req, res) {
  try {
    const userRecord = await firebaseAuth.getUser(req.user.uid);
    const subCode = userRecord.customClaims && userRecord.customClaims.paystackSubscriptionCode;
    if (!subCode) {
      return res.status(400).json({
        error: 'No recurring Paystack subscription code found on your account (one-time pass expires automatically).'
      });
    }
    const result = await paystackRequest('GET', `/subscription/${encodeURIComponent(subCode)}/manage/link`);
    res.json({ url: result.data.link });
  } catch (err) {
    console.error('[Paystack] manage-link error:', err.message);
    res.status(500).json({ error: err.message || 'Could not generate subscription management link.' });
  }
}

async function resolveUidFromPaystackData(data) {
  const uid = getMetadata(data).uid;
  if (uid) return String(uid);
  const email = data?.customer?.email;
  if (!email) return null;
  let user;
  try {
    user = await firebaseAuth.getUserByEmail(email);
  } catch (e) {
    if (e.code === 'auth/user-not-found') return null;
    throw e;
  }
  // Anyone can type any address when signing up, so an email alone doesn't prove it is the paying customer
  const customerCode = user.customClaims && user.customClaims.paystackCustomerCode;
  const isSameCustomer = customerCode ? customerCode === data.customer.customer_code : user.emailVerified;
  if (!isSameCustomer) {
    console.warn(`[Paystack Webhook] Ignored event: customer does not match account ${user.uid}`);
    return null;
  }
  return user.uid;
}

/**
 * POST /api/billing/paystack/webhook - Verifies x-paystack-signature (HMAC-SHA512) & syncs Pro status
 */
async function handlePaystackWebhook(req, res) {
  const secretKey = getPaystackSecretKey();
  if (!secretKey) {
    return res.status(503).send('Paystack not configured');
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
  const signature = req.headers['x-paystack-signature'];
  const expectedSig = crypto.createHmac('sha512', secretKey).update(rawBody).digest('hex');

  const isSigned = typeof signature === 'string'
    && signature.length === expectedSig.length
    && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSig));
  if (!isSigned) {
    console.warn('[Paystack Webhook] Invalid x-paystack-signature');
    return res.status(401).send('Invalid signature');
  }

  if (!firebaseReady || !firebaseAuth) {
    // Not a 200: Paystack then keeps retrying, so the payment isn't lost
    return res.status(503).json({ error: 'Accounts are temporarily unavailable' });
  }

  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch (e) {
    return res.status(400).send('Invalid JSON');
  }

  try {
    const data = event.data || {};
    const uid = await resolveUidFromPaystackData(data);

    if (uid) {
      const customerCode = data.customer?.customer_code || null;
      if (event.event === 'charge.success' && data.reference) {
        const plan = findPaidPlan(data);
        await applyPayment(uid, { reference: data.reference, paidAt: getPaidAt(data), plan, customerCode });
        console.log(`[Paystack Webhook] charge.success -> Pro (${plan.id}) for ${uid}`);
      } else if (event.event === 'subscription.create' && data.subscription_code) {
        // The matching charge.success adds the paid time
        await setSubscriptionCode(uid, { subscriptionCode: data.subscription_code, customerCode });
        console.log(`[Paystack Webhook] subscription.create -> saved for ${uid}`);
      } else if (event.event === 'subscription.disable') {
        // Time already paid for is kept: Pro ends by itself at proExpiresAt
        await setSubscriptionCode(uid, { subscriptionCode: null, onlyIf: data.subscription_code });
        console.log(`[Paystack Webhook] subscription.disable -> renewal ended for ${uid}`);
      }
    }

    res.status(200).json({ received: true });
  } catch (err) {
    console.error('[Paystack Webhook] Error:', err.message);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
}

const RECENT_SIGN_IN_MS = 10 * 60 * 1000;

/** Stops a recurring Paystack subscription, so a deleted account is never charged again. */
async function cancelSubscription(subscriptionCode) {
  let subscription;
  try {
    subscription = (await paystackRequest('GET', `/subscription/${encodeURIComponent(subscriptionCode)}`)).data || {};
  } catch (err) {
    if (err.statusCode === 404) return;
    throw err;
  }
  if (!['active', 'attention'].includes(subscription.status)) return;
  await paystackRequest('POST', '/subscription/disable', { code: subscriptionCode, token: subscription.email_token });
}

/**
 * POST /api/auth/delete-account - Permanently deletes the signed-in account (needs a recent sign-in)
 */
async function handleDeleteAccount(req, res) {
  if (!req.body || req.body.confirm !== true) {
    return res.status(400).json({ error: 'Please confirm that you want to delete your account.' });
  }
  if (Date.now() - req.user.signedInAt > RECENT_SIGN_IN_MS) {
    return res.status(401).json({ error: 'Please sign in again to delete your account.', code: 'REAUTH_REQUIRED' });
  }
  const { uid } = req.user;
  try {
    await withAccountLock(uid, async () => {
      const claims = (await firebaseAuth.getUser(uid)).customClaims || {};
      if (claims.paystackSubscriptionCode) {
        try {
          await cancelSubscription(claims.paystackSubscriptionCode);
        } catch (err) {
          console.error('[Auth] Could not cancel subscription before deletion:', err.message);
          err.publicMessage = 'We could not cancel your subscription, so your account was not deleted. Please try again, or email support@gifsticker.site.';
          throw err;
        }
      }
      await firebaseAuth.deleteUser(uid);
      accountCache.delete(uid);
    });
    console.log(`[Auth] Account ${uid} deleted at the user's request`);
    res.json({ success: true });
  } catch (err) {
    console.error('[Auth] delete-account error:', err.message);
    res.status(502).json({ error: err.publicMessage || 'Could not delete your account. Please try again.' });
  }
}

module.exports = {
  initFirebaseAdmin,
  getPublicConfig,
  optionalAuth,
  requireAuth,
  handleGetMe,
  handleDeleteAccount,
  handlePaystackInitialize,
  handlePaystackVerify,
  handlePaystackManageLink,
  handlePaystackWebhook
};
