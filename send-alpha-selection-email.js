const https = require('https');

const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const TESTING_LINK = 'https://play.google.com/apps/testing/com.twitsticker.app';
const PLAYSTORE_LINK = 'https://play.google.com/store/apps/details?id=com.twitsticker.app';
const WEB_LINK = 'https://gifsticker.site';
const DEFAULT_FROM = 'TwitSticker <updates@gifsticker.site>';
const SAMPLE_RECIPIENT = 'moonjeff@proton.me';
const SUBJECT = "You're in — Official TwitSticker Android Alpha Access";

// Real alpha tester signups fetched from Firestore `alpha_testers`
// (excludes test-verify@gifsticker.site from firestore_rules_test)
const ALPHA_TESTERS = [
  'geoffreymwangi371@gmail.com',
  'jflavg@gmail.com',
  'ngunjirijohnkart@gmail.com',
  'mawirarobert34@gmail.com',
  'garubasalim@gmail.com',
  'bkabka@gmail.com',
  'matinmmmaina@gmail.com',
  'felipe.gr18.pro@gmail.com'
  'felipe.gr18.pro@gmail.com',
  'valentinenkwonta@gmail.com',
  'princemagwere259@gmail.com',
  'riad65879@gmail.com',
  'makokwamate3@gmail.com'
];

function generateAlphaSelectionEmailHtml() {
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>Welcome to the TwitSticker Alpha</title>
</head>
<body style="margin:0; padding:0; background-color:#f4f5f7; -webkit-font-smoothing:antialiased; -moz-osx-font-smoothing:grayscale; font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; color:#1e293b;">

  <!-- Hidden Inbox Preheader -->
  <div style="display:none; max-height:0; overflow:hidden; mso-hide:all; font-size:1px; line-height:1px; color:#f4f5f7;">
    You've been selected to test the official TwitSticker Android app. Opt in on Google Play and download in 2 quick steps.
  </div>

  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f4f5f7; padding:36px 16px;">
    <tr>
      <td align="center">

        <!-- Main Card -->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px; background-color:#ffffff; border-radius:14px; border:1px solid #e2e8f0; overflow:hidden; box-shadow:0 4px 24px rgba(15, 23, 42, 0.05);">

          <!-- Top Accent Bar -->
          <tr>
            <td style="height:4px; background:linear-gradient(90deg, #16a34a 0%, #25D366 55%, #0ea5e9 100%); font-size:0; line-height:0;">&nbsp;</td>
          </tr>

          <!-- Brand Header -->
          <tr>
            <td style="padding:32px 40px 24px 40px; border-bottom:1px solid #f1f5f9;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    <span style="display:inline-block; width:10px; height:10px; background-color:#25D366; border-radius:50%; margin-right:8px; vertical-align:middle;"></span>
                    <span style="font-size:17px; font-weight:800; letter-spacing:-0.3px; color:#0f172a; vertical-align:middle;">TwitSticker</span>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block; background-color:#ecfdf5; color:#15803d; border:1px solid #bbf7d0; font-size:11px; font-weight:700; letter-spacing:0.8px; text-transform:uppercase; padding:4px 10px; border-radius:999px;">
                      Alpha Access
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Hero Copy -->
          <tr>
            <td style="padding:36px 40px 12px 40px;">
              <h1 style="margin:0 0 14px 0; font-size:26px; font-weight:800; line-height:1.25; letter-spacing:-0.5px; color:#0f172a;">
                You've been selected to test the official TwitSticker app.
              </h1>
              <p style="margin:0 0 16px 0; font-size:15px; line-height:1.68; color:#475569;">
                Hi there,
              </p>
              <p style="margin:0 0 24px 0; font-size:15px; line-height:1.68; color:#475569;">
                Thank you for signing up early. Your Google account has been approved for our closed alpha on Google Play, giving you first access to the official <strong style="color:#0f172a;">TwitSticker</strong> Android app before public launch.
              </p>
            </td>
          </tr>

          <!-- Steps Section -->
          <tr>
            <td style="padding:0 40px 28px 40px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:12px;">

                <!-- Step 1 -->
                <tr>
                  <td style="padding:24px 24px 20px 24px; border-bottom:1px solid #e2e8f0;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td width="34" valign="top" style="padding-top:2px;">
                          <div style="width:24px; height:24px; border-radius:50%; background-color:#0f172a; color:#ffffff; font-size:12px; font-weight:700; line-height:24px; text-align:center;">1</div>
                        </td>
                        <td valign="top">
                          <div style="font-size:15px; font-weight:700; color:#0f172a; margin:0 0 6px 0;">
                            Join the Testing Program
                          </div>
                          <p style="margin:0 0 16px 0; font-size:14px; line-height:1.6; color:#475569;">
                            Open the Google Play testing page and tap <strong style="color:#0f172a;">Become a Tester</strong> to activate early access on your account.
                          </p>
                          <a href="${TESTING_LINK}" target="_blank" style="display:inline-block; background-color:#16a34a; color:#ffffff; font-size:14px; font-weight:600; text-decoration:none; padding:11px 22px; border-radius:8px;">
                            Join the Testing Program &rarr;
                          </a>
                          <p style="margin:10px 0 0 0; font-size:12px; line-height:1.5; color:#94a3b8; word-break:break-all;">
                            ${TESTING_LINK}
                          </p>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>

                <!-- Step 2 -->
                <tr>
                  <td style="padding:22px 24px 24px 24px;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td width="34" valign="top" style="padding-top:2px;">
                          <div style="width:24px; height:24px; border-radius:50%; background-color:#e2e8f0; color:#0f172a; font-size:12px; font-weight:700; line-height:24px; text-align:center;">2</div>
                        </td>
                        <td valign="top">
                          <div style="font-size:15px; font-weight:700; color:#0f172a; margin:0 0 6px 0;">
                            Download from Google Play
                          </div>
                          <p style="margin:0 0 16px 0; font-size:14px; line-height:1.6; color:#475569;">
                            Once you have opted in, visit the Play Store listing below to install <strong style="color:#0f172a;">TwitSticker</strong> on your Android device.
                          </p>
                          <a href="${PLAYSTORE_LINK}" target="_blank" style="display:inline-block; background-color:#0f172a; color:#ffffff; font-size:14px; font-weight:600; text-decoration:none; padding:11px 22px; border-radius:8px;">
                            Get It on Google Play &rarr;
                          </a>
                          <p style="margin:10px 0 0 0; font-size:12px; line-height:1.5; color:#94a3b8; word-break:break-all;">
                            ${PLAYSTORE_LINK}
                          </p>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>

              </table>
            </td>
          </tr>

          <!-- Helpful Note Callout -->
          <tr>
            <td style="padding:0 40px 28px 40px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f0fdf4; border-left:3px solid #16a34a; border-radius:0 8px 8px 0;">
                <tr>
                  <td style="padding:14px 18px; font-size:13px; line-height:1.6; color:#166534;">
                    <strong>Quick tip:</strong> Make sure you are signed into Google Play with the same email address that received this invite so the install button unlocks right away.
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Feedback & Sign-off -->
          <tr>
            <td style="padding:0 40px 36px 40px;">
              <p style="margin:0 0 16px 0; font-size:14px; line-height:1.65; color:#475569;">
                As an alpha tester, your feedback directly shapes the app. If you notice any bugs or have ideas for features you'd love to see, just hit reply &mdash; we read every message.
              </p>
              <p style="margin:0; font-size:14px; line-height:1.65; color:#0f172a; font-weight:600;">
                Thanks for helping us build TwitSticker,<br>
                <span style="color:#475569; font-weight:400;">The TwitSticker Team</span>
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding:22px 40px; background-color:#f8fafc; border-top:1px solid #f1f5f9; text-align:center;">
              <p style="margin:0 0 8px 0; font-size:12px; color:#64748b;">
                <a href="${TESTING_LINK}" target="_blank" style="color:#475569; text-decoration:none; font-weight:600;">Testing Program</a>
                &nbsp;&nbsp;&middot;&nbsp;&nbsp;
                <a href="${PLAYSTORE_LINK}" target="_blank" style="color:#475569; text-decoration:none; font-weight:600;">Google Play</a>
                &nbsp;&nbsp;&middot;&nbsp;&nbsp;
                <a href="${WEB_LINK}" target="_blank" style="color:#475569; text-decoration:none; font-weight:600;">gifsticker.site</a>
              </p>
              <p style="margin:0; font-size:11px; color:#94a3b8;">
                You received this email because you signed up for the TwitSticker Alpha program.
              </p>
            </td>
          </tr>

        </table>

      </td>
    </tr>
  </table>
</body>
</html>`;
}

function resendRequest(path, payloadObj) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(payloadObj);
    const options = {
      hostname: 'api.resend.com',
      path,
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    };

    const req = https.request(options, res => {
      let data = '';
      res.on('data', chunk => (data += chunk));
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

async function sendSample(to = SAMPLE_RECIPIENT) {
  const html = generateAlphaSelectionEmailHtml();
  console.log('--------------------------------------------------');
  console.log('Sending SAMPLE alpha selection email via Resend...');
  console.log(`To:      ${to}`);
  console.log(`From:    ${DEFAULT_FROM}`);
  console.log(`Subject: [SAMPLE] ${SUBJECT}`);
  console.log('--------------------------------------------------');

  const result = await resendRequest('/emails', {
    from: DEFAULT_FROM,
    to: [to],
    subject: `[SAMPLE] ${SUBJECT}`,
    html
  });
  console.log('Sample email sent successfully! Email ID:', result.data.id);
  return result;
}

async function broadcastToAlphaTesters(recipients = ALPHA_TESTERS) {
  const html = generateAlphaSelectionEmailHtml();
  const batchPayload = recipients.map(email => ({
    from: DEFAULT_FROM,
    to: [email],
    subject: SUBJECT,
    html
  }));

  console.log('==================================================');
  console.log('Broadcasting Alpha Selection Email via Resend...');
  console.log(`From:    ${DEFAULT_FROM}`);
  console.log(`Subject: ${SUBJECT}`);
  console.log(`Total:   ${recipients.length} recipients`);
  console.log('==================================================');

  const result = await resendRequest('/emails/batch', batchPayload);
  console.log('Broadcast sent successfully!');
  if (result.data && result.data.data) {
    console.log(`Dispatched ${result.data.data.length} emails.`);
  }
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--broadcast')) {
    await broadcastToAlphaTesters();
  } else {
    const customTarget = args.find(a => a.includes('@')) || SAMPLE_RECIPIENT;
    await sendSample(customTarget);
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error('Failed:', err);
    process.exit(1);
  });
}

module.exports = {
  ALPHA_TESTERS,
  SUBJECT,
  TESTING_LINK,
  PLAYSTORE_LINK,
  DEFAULT_FROM,
  generateAlphaSelectionEmailHtml,
  sendSample,
  broadcastToAlphaTesters
};
