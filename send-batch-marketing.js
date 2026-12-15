const https = require('https');
const { generateEmailHtml } = require('./send-marketing-email');

const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const FROM_EMAIL = 'TwitSticker <updates@gifsticker.site>';
const SUBJECT = 'Turn Any Tweet into a WhatsApp Sticker - TwitSticker Early Access';

const recipients = [
  '254fadhili@gmail.com',
  'FXjames822@gmail.com',
  'Jameskenji9@gmail.com',
  'Jonmachkar97@gmail.com',
  'Kodakjagaban254@gmail.com',
  'Levicharles637@gmail.com',
  'Mikemusyoka294@gmail.com',
  'aishahafidh5@gmail.com',
  'awwalsuleiman641@gmail.com',
  'benlor89@gmail.com',
  'bigtofficial4@gmail.com',
  'bmuriuki544@gmail.com',
  'bmuuo497@gmail.com',
  'brioskibbi@gmail.com',
  'byronb096@gmail.com',
  'byronbalozi@gmail.com',
  'charleyshiks@gmail.com',
  'derrick.bundi27@gmail.com',
  'dezgachagua@gmail.com',
  'eliudonserio0@gmail.com',
  'elviswani2@gmail.com',
  'gachokilevi@gmail.com',
  'geoffreymwangi371@gmail.com',
  'grothsebastian980@gmail.com',
  'humeniuknyapara7@gmail.com',
  'juniormutisya3@gmail.com',
  'justharunmusa@gmail.com',
  'kiprotichibuh@gmail.com',
  'levvylegacy@gmail.com',
  'magetojob3@gmail.com',
  'manassehtaliban95@gmail.com',
  'martinmugobwa1@gmail.com',
  'meiriapekevin@gmail.com',
  'moozmoses21@gmail.com',
  'munenevc@gmail.com',
  'mwangitoriii@gmail.com',
  'nyaparahumeniuk053@gmail.com',
  'ochiengoluoch2@gmail.com',
  'odhiamboc004@gmail.com',
  'omwacharles@gmail.com',
  'petern21k@gmail.com',
  'rodah.nyambu@gmail.com',
  'rodahkamau947@gmail.com',
  'shadracknelian@gmail.com',
  'stanmwangiyc@gmail.com',
  'teddymueni04@gmail.com',
  'totaroy313@gmail.com',
  'wachiraw624@gmail.com',
  'yenmulla1111@gmail.com',
  'yogecaleb@gmail.com'
];

async function sendBatch(batchRecipients) {
  const html = generateEmailHtml();
  const batchPayload = batchRecipients.map(email => ({
    from: FROM_EMAIL,
    to: [email],
    subject: SUBJECT,
    html: html
  }));

  const payloadString = JSON.stringify(batchPayload);

  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.resend.com',
      path: '/emails/batch',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payloadString)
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
    req.write(payloadString);
    req.end();
  });
}

async function run() {
  console.log('==================================================');
  console.log(`Starting Batch Marketing Email Campaign`);
  console.log(`From:    ${FROM_EMAIL}`);
  console.log(`Subject: ${SUBJECT}`);
  console.log(`Total:   ${recipients.length} recipients`);
  console.log('==================================================');

  try {
    const result = await sendBatch(recipients);
    console.log('Batch sent successfully!');
    if (result.data && result.data.data) {
      console.log(`Successfully dispatched ${result.data.data.length} individual emails.`);
      console.log('Sample Resend IDs:');
      result.data.data.slice(0, 5).forEach((item, index) => {
        console.log(`  [${index + 1}] ${recipients[index]} -> ID: ${item.id}`);
      });
      if (result.data.data.length > 5) {
        console.log(`  ... and ${result.data.data.length - 5} more.`);
      }
    }
  } catch (err) {
    console.error('Failed to send batch:', err);
    process.exit(1);
  }
}

run();

