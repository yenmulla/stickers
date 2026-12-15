const https = require('https');

const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const PLAYSTORE_LINK = 'https://play.google.com/store/apps/details?id=com.twitsticker.app';
const WEB_LINK = 'https://gifsticker.site';
const DEFAULT_FROM = 'TwitSticker <updates@gifsticker.site>';

function generateEmailHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>TwitSticker - Turn Tweets into WhatsApp Stickers</title>
  <style>
    body { margin: 0; padding: 0; background-color: #0b0e14; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #e2e8f0; }
    .container { max-width: 580px; margin: 0 auto; background: #0f172a; border-radius: 16px; overflow: hidden; border: 1px solid #1e293b; }
    .header { background: linear-gradient(180deg, #131f33 0%, #0f172a 100%); padding: 42px 28px 30px; text-align: center; }
    .badge { display: inline-block; background: rgba(37, 211, 102, 0.12); border: 1px solid rgba(37, 211, 102, 0.35); color: #25D366; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1.5px; padding: 5px 16px; border-radius: 20px; margin-bottom: 18px; }
    .title { margin: 0; font-size: 28px; font-weight: 800; color: #ffffff; line-height: 1.25; }
    .subtitle { margin: 14px auto 0; font-size: 16px; color: #94a3b8; max-width: 460px; line-height: 1.5; }
    .body-content { padding: 32px 30px; }
    .card { background: #162032; border: 1px solid #22344d; border-radius: 12px; padding: 18px 20px; margin-bottom: 14px; }
    .card-title { font-size: 16px; font-weight: 700; color: #ffffff; margin: 0 0 6px; }
    .card-text { font-size: 14px; color: #94a3b8; margin: 0; line-height: 1.5; }
    .btn-container { text-align: center; margin: 34px 0 24px; }
    .btn-primary { display: inline-block; background: #25D366; color: #020617 !important; font-weight: 800; font-size: 16px; text-decoration: none; padding: 16px 36px; border-radius: 12px; box-shadow: 0 4px 20px rgba(37, 211, 102, 0.3); }
    .btn-secondary { display: inline-block; color: #94a3b8 !important; font-weight: 600; font-size: 14px; text-decoration: underline; margin-top: 14px; }
    .divider { height: 1px; background: #1e293b; margin: 28px 0; }
    .footer { padding: 24px 30px; text-align: center; font-size: 12px; color: #64748b; background: #0b0e14; }
    .footer a { color: #25D366; text-decoration: none; }
  </style>
</head>
<body>
  <div style="padding: 24px 12px;">
    <div class="container">
      
      <!-- Header -->
      <div class="header">
        <div class="badge">Now Available for Testing</div>
        <h1 class="title">Turn Any Tweet into a WhatsApp Sticker</h1>
        <p class="subtitle">Bring funny videos, viral memes, and clips from Twitter and X straight into your WhatsApp chats.</p>
      </div>

      <!-- Main Body -->
      <div class="body-content">
        <p style="font-size: 15px; line-height: 1.6; color: #cbd5e1; margin-top: 0;">
          Ever seen a hilarious clip on Twitter or X and wanted to send it to your WhatsApp group as an animated sticker?
        </p>
        <p style="font-size: 15px; line-height: 1.6; color: #cbd5e1;">
          With <strong>TwitSticker</strong>, creating animated stickers takes just seconds. No editing skills or complicated tools needed.
        </p>

        <!-- CTA Button -->
        <div class="btn-container">
          <a href="${PLAYSTORE_LINK}" class="btn-primary" target="_blank">
            Try It on Google Play
          </a>
          <br>
          <a href="${WEB_LINK}" class="btn-secondary" target="_blank">
            Or test the web version at gifsticker.site
          </a>
        </div>

        <div class="divider"></div>

        <h3 style="font-size: 17px; color: #ffffff; margin: 0 0 16px; font-weight: 700;">Why You Will Love TwitSticker:</h3>

        <!-- Feature 1 -->
        <div class="card">
          <div class="card-title">Share Straight from Twitter and X</div>
          <p class="card-text">Found a great video? Just tap Share in the X app, choose TwitSticker, and your sticker is created on the spot.</p>
        </div>

        <!-- Feature 2 -->
        <div class="card">
          <div class="card-title">One-Tap Add to WhatsApp</div>
          <p class="card-text">Add your new stickers directly to your personal sticker collection in WhatsApp with a single tap.</p>
        </div>

        <!-- Feature 3 -->
        <div class="card">
          <div class="card-title">Smooth and Lively Animations</div>
          <p class="card-text">Every sticker is automatically converted and formatted so it plays cleanly in all your chats.</p>
        </div>

        <!-- Feature 4 -->
        <div class="card">
          <div class="card-title">100% Free and Fast</div>
          <p class="card-text">No fees, no subscriptions, and no slow loading. Ready when you need a quick laugh.</p>
        </div>

        <div class="divider"></div>

        <p style="font-size: 14px; color: #94a3b8; line-height: 1.6; margin-bottom: 0;">
          Be among the first to try it out. Install the test build, create your first sticker pack, and let us know what you think.
        </p>
      </div>

      <!-- Footer -->
      <div class="footer">
        <p style="margin: 0 0 8px;">
          TwitSticker &bull; Free Twitter to WhatsApp Sticker Maker
        </p>
        <p style="margin: 0;">
          <a href="${PLAYSTORE_LINK}">Google Play</a> &bull; <a href="${WEB_LINK}">Website</a> &bull; <a href="${WEB_LINK}/privacy.html">Privacy Policy</a>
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
      subject,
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
  const targetEmail = process.argv[2] || process.env.TO_EMAIL || 'moonjeff@proton.me';
  const fromEmail = process.argv[3] || process.env.FROM_EMAIL || DEFAULT_FROM;
  
  console.log('--------------------------------------------------');
  console.log(`Sending marketing email via Resend...`);
  console.log(`To:   ${targetEmail}`);
  console.log(`From: ${fromEmail}`);
  console.log('--------------------------------------------------');

  try {
    const result = await sendEmail({
      to: targetEmail,
      subject: 'Turn Any Tweet into a WhatsApp Sticker - TwitSticker Early Access',
      html: generateEmailHtml(),
      from: fromEmail
    });
    console.log('Email sent successfully!');
    console.log('Email ID:', result.data.id);
  } catch (err) {
    console.error('Resend API Error:');
    if (err && err.error) {
      console.error(JSON.stringify(err.error, null, 2));
    } else {
      console.error(err);
    }
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { sendEmail, generateEmailHtml };
