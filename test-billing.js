// Checks billing and account rules against fake Firebase and Paystack services. No network, no real accounts.
const assert = require('assert');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const Module = require('module');

const DAY = 24 * 60 * 60 * 1000;
const realNow = Date.now();
let clock = realNow;
Date.now = () => clock;

const users = new Map(); // uid -> Firebase user record
const payments = new Map(); // reference -> Paystack transaction
const paystackCalls = [];
let subscriptionStatus = 'active';
let failSubscriptionDisable = false;

function addUser(uid, extra = {}) {
  users.set(uid, { uid, email: `${uid}@example.test`, emailVerified: true, disabled: false, customClaims: undefined, ...extra });
}

const notFound = () => Object.assign(new Error('no user'), { code: 'auth/user-not-found' });
const fakeAuth = {
  async getUser(uid) {
    await new Promise(r => setImmediate(r)); // lets simultaneous requests overlap, as they do in production
    if (!users.has(uid)) throw notFound();
    return structuredClone(users.get(uid));
  },
  async getUserByEmail(email) {
    const user = [...users.values()].find(u => u.email === email);
    if (!user) throw notFound();
    return structuredClone(user);
  },
  async setCustomUserClaims(uid, claims) {
    assert(JSON.stringify(claims).length <= 1000, `claims too large for Firebase: ${JSON.stringify(claims).length}`);
    users.get(uid).customClaims = structuredClone(claims);
  },
  async deleteUser(uid) { users.delete(uid); },
  async verifyIdToken(token) { return JSON.parse(token); }
};

function fakePaystack(options, onResponse) {
  const req = new EventEmitter();
  let body = '';
  req.write = chunk => { body += chunk; };
  req.destroy = () => {};
  req.end = () => {
    paystackCalls.push(`${options.method} ${options.path}`);
    let status = 200;
    let data = {};
    if (options.path.startsWith('/transaction/verify/')) data = payments.get(options.path.split('/').pop());
    else if (options.path === '/subscription/disable') status = failSubscriptionDisable ? 500 : 200;
    else if (options.path.startsWith('/subscription/')) data = { status: subscriptionStatus, email_token: 'tok' };
    const res = new EventEmitter();
    res.statusCode = status;
    onResponse(res);
    res.emit('data', JSON.stringify({ status: status === 200, data }));
    res.emit('end');
  };
  return req;
}

const originalLoad = Module._load;
Module._load = function (name, ...rest) {
  if (name === 'firebase-admin/app') return { initializeApp() {}, cert: x => x, getApps: () => [] };
  if (name === 'firebase-admin/auth') return { getAuth: () => fakeAuth };
  if (name === 'https') return { request: fakePaystack };
  return originalLoad.call(this, name, ...rest);
};
process.env.FIREBASE_SERVICE_ACCOUNT_JSON = '{}';
process.env.PAYSTACK_SECRET_KEY = 'test-secret';
process.env.PAYSTACK_PLAN_YEARLY = 'PLN_year';
const billing = require('./services/authAndBilling');

function call(handler, req) {
  return new Promise(resolve => {
    const res = { statusCode: 200, status(c) { res.statusCode = c; return res; }, json(body) { resolve({ status: res.statusCode, body }); }, send(body) { resolve({ status: res.statusCode, body }); } };
    handler({ headers: {}, body: {}, ...req }, res);
  });
}
const verify = (uid, reference) => call(billing.handlePaystackVerify, { user: { uid }, body: { reference } });
function webhook(event, data, signature) {
  const raw = Buffer.from(JSON.stringify({ event, data }));
  const signed = crypto.createHmac('sha512', 'test-secret').update(raw).digest('hex');
  return call(billing.handlePaystackWebhook, { body: raw, headers: { 'x-paystack-signature': signature ?? signed } });
}
function pay(uid, reference, planId = 'monthly', extra = {}) {
  const tx = { status: 'success', reference, paid_at: new Date(clock).toISOString(), metadata: { uid, planId }, customer: { customer_code: `CUS_${uid}`, email: `${uid}@example.test` }, ...extra };
  payments.set(reference, tx);
  return tx;
}
const claims = uid => users.get(uid).customClaims || {};
const daysLeft = uid => Math.round(((claims(uid).proExpiresAt || clock) - clock) / DAY);
async function signedIn(token) {
  const req = { headers: { authorization: `Bearer ${JSON.stringify(token)}` } };
  await new Promise(resolve => billing.optionalAuth(req, {}, resolve));
  return req.user;
}

const tests = {
  async 'one payment counts once, however often it is reported'() {
    addUser('once');
    const tx = pay('once', 'ref1');
    await Promise.all([verify('once', 'ref1'), webhook('charge.success', tx), webhook('charge.success', tx)]);
    await webhook('charge.success', tx);
    assert.strictEqual(daysLeft('once'), 31);
  },
  async 'an old payment cannot restart an expired plan'() {
    addUser('expired');
    pay('expired', 'old1');
    await verify('expired', 'old1');
    clock += 40 * DAY;
    const result = await verify('expired', 'old1');
    assert.strictEqual(result.status, 400);
    assert(daysLeft('expired') < 0);
  },
  async 'a second real payment adds its own time'() {
    addUser('twice');
    pay('twice', 'a1');
    await verify('twice', 'a1');
    clock += DAY;
    pay('twice', 'a2', 'yearly');
    await verify('twice', 'a2');
    assert(daysLeft('twice') >= 30 + 365);
    await verify('twice', 'a1');
    assert(daysLeft('twice') <= 30 + 366);
  },
  async 'many renewals stay within the claim size limit and still count once'() {
    addUser('loyal');
    const txs = [];
    for (let i = 0; i < 30; i++) {
      txs.push(pay('loyal', `loyal-payment-reference-${i}`));
      await webhook('charge.success', txs[i]);
      clock += 31 * DAY;
    }
    const before = claims('loyal').proExpiresAt;
    for (const tx of txs) await webhook('charge.success', tx);
    assert.strictEqual(claims('loyal').proExpiresAt, before);
  },
  async 'accounts from before this change keep their time and cannot reuse old payments'() {
    const oldPayment = pay('legacy', 'legacy1');
    const olderPayment = pay('legacy', 'legacy0');
    clock += 1000;
    const proExpiresAt = clock + 20 * DAY;
    addUser('legacy', { customClaims: { pro: true, plan: 'pro_monthly', proExpiresAt, proUpdatedAt: clock, paystackReference: 'legacy1' } });
    await verify('legacy', oldPayment.reference);
    await verify('legacy', olderPayment.reference);
    assert.strictEqual(claims('legacy').proExpiresAt, proExpiresAt);
    clock += DAY;
    pay('legacy', 'legacy2');
    await verify('legacy', 'legacy2');
    assert.strictEqual(daysLeft('legacy'), 19 + 31);
  },
  async 'someone else\'s payment is refused'() {
    addUser('payer');
    addUser('thief');
    pay('payer', 'mine');
    assert.strictEqual((await verify('thief', 'mine')).status, 403);
    pay('payer', 'nameless', 'monthly', { metadata: {} });
    assert.strictEqual((await verify('thief', 'nameless')).status, 403);
    assert.strictEqual(daysLeft('thief'), 0);
  },
  async 'renewals use the plan that was paid for and reach the right account'() {
    addUser('renewer', { customClaims: { paystackCustomerCode: 'CUS_renewer' } });
    const renewal = (ref, customer) => ({ reference: ref, paid_at: new Date(clock).toISOString(), plan: { plan_code: 'PLN_year' }, customer });
    await webhook('charge.success', renewal('r1', { email: 'renewer@example.test', customer_code: 'CUS_renewer' }));
    assert(daysLeft('renewer') >= 365);
    addUser('squatter', { emailVerified: false });
    await webhook('charge.success', renewal('r2', { email: 'squatter@example.test', customer_code: 'CUS_real_owner' }));
    assert.strictEqual(daysLeft('squatter'), 0);
  },
  async 'cancelling keeps the time already paid for'() {
    addUser('canceller');
    await webhook('charge.success', pay('canceller', 'c1'));
    await webhook('subscription.create', { subscription_code: 'SUB_1', customer: { email: 'canceller@example.test', customer_code: 'CUS_canceller' } });
    assert.strictEqual(daysLeft('canceller'), 31);
    assert.strictEqual(claims('canceller').paystackSubscriptionCode, 'SUB_1');
    await webhook('subscription.disable', { subscription_code: 'SUB_1', customer: { email: 'canceller@example.test', customer_code: 'CUS_canceller' } });
    assert.strictEqual(daysLeft('canceller'), 31);
    assert.strictEqual(claims('canceller').paystackSubscriptionCode, undefined);
  },
  async 'webhooks without a valid signature are refused'() {
    addUser('forged');
    for (const signature of ['', 'abc', 'f'.repeat(128)]) {
      assert.strictEqual((await webhook('charge.success', pay('forged', 'x1'), signature)).status, 401);
    }
    assert.strictEqual(daysLeft('forged'), 0);
  },
  async 'disabled, deleted and signed-out accounts lose access'() {
    const now = Math.floor(clock / 1000);
    addUser('active');
    assert.strictEqual((await signedIn({ uid: 'active', auth_time: now })).uid, 'active');
    addUser('disabled', { disabled: true });
    assert.strictEqual(await signedIn({ uid: 'disabled', auth_time: now }), null);
    assert.strictEqual(await signedIn({ uid: 'deleted', auth_time: now }), null);
    addUser('signedout', { tokensValidAfterTime: new Date(clock).toUTCString() });
    assert.strictEqual(await signedIn({ uid: 'signedout', auth_time: now - 3600 }), null);
  },
  async 'account deletion needs a recent sign-in and stops the subscription first'() {
    const remove = (uid, signedInAt, confirm = true) => call(billing.handleDeleteAccount, { user: { uid, signedInAt }, body: { confirm } });
    addUser('leaver', { customClaims: { paystackSubscriptionCode: 'SUB_9' } });
    assert.strictEqual((await remove('leaver', clock, false)).status, 400);
    assert.strictEqual((await remove('leaver', clock - DAY)).body.code, 'REAUTH_REQUIRED');
    failSubscriptionDisable = true;
    assert.strictEqual((await remove('leaver', clock)).status, 502);
    assert(users.has('leaver'), 'account must survive when the subscription could not be cancelled');
    failSubscriptionDisable = false;
    paystackCalls.length = 0;
    assert.strictEqual((await remove('leaver', clock)).status, 200);
    assert(!users.has('leaver'));
    assert(paystackCalls.includes('POST /subscription/disable'));
  }
};

(async () => {
  console.log('--- Billing & Accounts Test ---');
  const log = console.log;
  let failed = 0;
  for (const [name, run] of Object.entries(tests)) {
    console.log = console.warn = console.error = () => {};
    let error = null;
    try { await run(); } catch (e) { error = e; }
    console.log = console.warn = console.error = log;
    if (error) failed++;
    console.log(`${error ? '✗' : '✓'} ${name}${error ? `\n    ${error.stack}` : ''}`);
  }
  process.exit(failed ? 1 : 0);
})();
