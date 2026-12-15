const https = require('https');

const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const OPT_IN_LINK = 'https://play.google.com/apps/testing/com.twitsticker.app';
const PLAYSTORE_LINK = 'https://play.google.com/store/apps/details?id=com.twitsticker.app';
const WEB_LINK = 'https://gifsticker.site';
const DEFAULT_FROM = 'TwitSticker <updates@gifsticker.site>';
const SUBJECT = 'Important: Join the TwitSticker Testing Program on Google Play';

function generateTesterEmailHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Join TwitSticker Tester Program</title>
  <style>
    body { margin: 0; padding: 0; background-color: #0b0e14; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #e2e8f0; }
    .container { max-width: 580px; margin: 0 auto; background: #0f172a; border-radius: 16px; overflow: hidden; border: 1px solid #1e293b; }
    .header { background: linear-gradient(180deg, #131f33 0%, #0f172a 100%); padding: 40px 28px 28px; text-align: center; }
    .badge { display: inline-block; background: rgba(37, 211, 102, 0.12); border: 1px solid rgba(37, 211, 102, 0.35); color: #25D366; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px; padding: 5px 16px; border-radius: 20px; margin-bottom: 18px; }
    .title { margin: 0; font-size: 26px; font-weight: 800; color: #ffffff; line-height: 1.3; }
    .subtitle { margin: 12px auto 0; font-size: 15px; color: #94a3b8; max-width: 480px; line-height: 1.5; }
    .body-content { padding: 32px 30px; }
    .step-card { background: #162032; border: 1px solid #22344d; border-radius: 12px; padding: 20px; margin-bottom: 16px; }
    .step-number { display: inline-block; background: #25D366; color: #020617; font-weight: 800; font-size: 12px; padding: 2px 10px; border-radius: 12px; margin-bottom: 8px; text-transform: uppercase; }
    .step-title { font-size: 16px; font-weight: 700; color: #ffffff; margin: 0 0 6px; }
    .step-text { font-size: 14px; color: #94a3b8; margin: 0 0 14px; line-height: 1.5; }
    .btn-step { display: inline-block; background: #25D366; color: #020617 !important; font-weight: 800; font-size: 14px; text-decoration: none; padding: 12px 24px; border-radius: 10px; }
    .btn-step-secondary { display: inline-block; background: #1e293b; color: #ffffff !important; border: 1px solid #334155; font-weight: 700; font-size: 14px; text-decoration: none; padding: 12px 24px; border-radius: 10px; }
    .divider { height: 1px; background: #1e293b; margin: 26px 0; }
    .footer { padding: 24px 30px; text-align: center; font-size: 12px; color: #64748b; background: #0b0e14; }
    .footer a { color: #25D366; text-decoration: none; }
  </style>
</head>
<body>
  <div style="padding: 24px 12px;">
    <div class="container">
      
      <!-- Header -->
      <div class="header">
        <div class="badge">Early Access &bull; Action Required</div>
        <h1 class="title">Join the Testing Program First</h1>
        <p class="subtitle">To download TwitSticker on Google Play, your Google account needs to join the tester group first.</p>
      </div>

      <!-- Main Body -->
      <div class="body-content">
        <p style="font-size: 15px; line-height: 1.6; color: #cbd5e1; margin-top: 0;">
          Hi,
        </p>
        <p style="font-size: 15px; line-height: 1.6; color: #cbd5e1;">
          Because TwitSticker is currently in early preview on Google Play, Google requires testers to accept the test invite before the download button becomes active.
        </p>
        <p style="font-size: 15px; line-height: 1.6; color: #cbd5e1;">
          Please follow these 2 quick steps:
        </p>

        <!-- Step 1 -->
        <div class="step-card">
          <div class="step-number">Step 1</div>
          <div class="step-title">Join the Tester Program</div>
          <p class="step-text">
            Click the link below and tap <strong>Become a Tester</strong> using the Google account signed in on your phone.
          </p>
          <a href="${OPT_IN_LINK}" class="btn-step" target="_blank">
            Join the Tester Program
          </a>
        </div>

        <!-- Step 2 -->
        <div class="step-card">
          <div class="step-number">Step 2</div>
          <div class="step-title">Download on Google Play</div>
          <p class="step-text">
            Once you accept the invite, the app page will unlock immediately. Tap below to install TwitSticker and start making stickers.
          </p>
          <a href="${PLAYSTORE_LINK}" class="btn-step-secondary" target="_blank">
            Download on Google Play
          </a>
        </div>

        <div class="divider"></div>

        <p style="font-size: 14px; color: #94a3b8; line-height: 1.6; margin-bottom: 0;">
          If you prefer to try it without installing, you can also use the web version anytime at <a href="${WEB_LINK}" style="color: #25D366; text-decoration: underline;" target="_blank">gifsticker.site</a>.
        </p>
      </div>

      <!-- Footer -->
      <div class="footer">
        <p style="margin: 0 0 8px;">
          TwitSticker &bull; Free Twitter to WhatsApp Sticker Maker
        </p>
        <p style="margin: 0;">
          <a href="${OPT_IN_LINK}">Join Testers</a> &bull; <a href="${PLAYSTORE_LINK}">Google Play</a> &bull; <a href="${WEB_LINK}">Website</a>
        </p>
      </div>

    </div>
  </div>
</body>
</html>`;
}

function sendEmail({ to, subject, html, from }) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({
      from: from || DEFAULT_FROM,
      to: Array.isArray(to) ? to : [to],
      subject: subject || SUBJECT,
      html
    });

    const options = {
      hostname: 'api.resend.com',
      path: '/emails',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    };

    const req = https.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ status: res.statusCode, data: parsed });
          } else {
            reject({ status: res.statusCode, error: parsed });
          }
        } catch (e) {
          reject({ status: res.statusCode, error: data });
        }
      });
    });

    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function main() {
  const targetEmail = process.argv[2] || 'moonjeff@proton.me';
  
  console.log('--------------------------------------------------');
  console.log(`Sending tester invite preview email via Resend...`);
  console.log(`To:      ${targetEmail}`);
  console.log(`From:    ${DEFAULT_FROM}`);
  console.log(`Subject: ${SUBJECT}`);
  console.log('--------------------------------------------------');

  try {
    const result = await sendEmail({
      to: targetEmail,
      subject: SUBJECT,
      html: generateTesterEmailHtml(),
      from: DEFAULT_FROM
    });
    console.log('Sample email sent successfully!');
    console.log('Email ID:', result.data.id);
  } catch (err) {
    console.error('Failed to send:', err);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { sendEmail, generateTesterEmailHtml, SUBJECT, OPT_IN_LINK, PLAYSTORE_LINK, DEFAULT_FROM };

