// Dusk to Dawn registration. Runs inside the Deadly Dozen backend at /dusk2dawn and shares its
// database, Razorpay keys, email and ADMIN_KEY. Entries are kept in their own table, d2d_registrations.
// Set D2D_REGISTRATION_OPEN=true on Render to open the form.
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const event = require('./dusk2dawn-event');

const env = process.env;
const KEY_ID = env.RAZORPAY_KEY_ID || '';
const KEY_SECRET = env.RAZORPAY_KEY_SECRET || '';
const RZP_API = env.RAZORPAY_API_BASE || 'https://api.razorpay.com/v1';
const isOpen = () => env.D2D_REGISTRATION_OPEN === 'true';

const router = express.Router();
let pool, getMailer = () => null, emailFrom = '';

function register(app, opts) {
  ({ pool, getMailer, emailFrom } = opts);
  app.use('/dusk2dawn', router);
  // A problem here must never stop the Deadly Dozen server from starting.
  ensureSchema().then(() => console.log(`Dusk to Dawn ready at /dusk2dawn; open=${isOpen()}`))
    .catch(e => console.error('Dusk to Dawn table setup failed:', e));
}

const safeEqual = (a, b) => {
  const h = s => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};
const hmac = (body, secret) => crypto.createHmac('sha256', secret).update(body).digest('hex');
const wrap = fn => (req, res) => fn(req, res).catch(err => {
  console.error(err);
  if (!res.headersSent) res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
});

async function ensureSchema() {
  await pool.query(`CREATE TABLE IF NOT EXISTS d2d_registrations (
    id TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    status TEXT NOT NULL DEFAULT 'pending',
    category TEXT NOT NULL,
    entry_type TEXT NOT NULL,
    team_name TEXT,
    runners JSONB NOT NULL,
    contact_email TEXT NOT NULL,
    base_amount INT NOT NULL,
    gst_amount INT NOT NULL,
    total_amount INT NOT NULL,
    waiver_accepted_at TIMESTAMPTZ NOT NULL,
    cert_name TEXT, cert_type TEXT, cert_data BYTEA,
    razorpay_order_id TEXT UNIQUE,
    razorpay_payment_id TEXT,
    paid_at TIMESTAMPTZ
  )`);
}

function price(cat, entryType) {
  const base = entryType === 'group' ? cat.groupFee : cat.fee;
  const gst = Math.round(base * event.gstPercent / 100);
  return { base, gst, total: base + gst };
}

function ageOn(dob, dateStr) {
  const d = new Date(dob + 'T00:00:00Z');
  const on = dateStr ? new Date(dateStr + 'T00:00:00Z') : new Date();
  let age = on.getUTCFullYear() - d.getUTCFullYear();
  if (on.getUTCMonth() < d.getUTCMonth() || (on.getUTCMonth() === d.getUTCMonth() && on.getUTCDate() < d.getUTCDate())) age--;
  return age;
}

const FIELDS = {
  firstName: 'first name', lastName: 'last name', email: 'email address', phone: 'phone number', gender: 'gender',
  dob: 'date of birth', tshirt: 'T-shirt size', bloodGroup: 'blood group', emName: 'emergency contact name', emPhone: 'emergency contact number', medical: 'medical answer'
};
const LEAD_FIELDS = { address: 'address', city: 'city', state: 'state', pincode: 'pincode', country: 'country', nationality: 'nationality' };
const OPTIONAL = ['medicalDetails', 'club', 'instagram'];
const phoneOk = p => /^\+?\d{10,15}$/.test(p.replace(/[\s-]/g, ''));

function cleanRunner(raw, i, cat, total) {
  const who = total > 1 ? `Runner ${i + 1}: ` : '';
  const need = i === 0 ? { ...FIELDS, ...LEAD_FIELDS } : FIELDS;
  const r = {};
  for (const k of [...Object.keys(need), ...OPTIONAL]) r[k] = String((raw && raw[k]) || '').trim().slice(0, 300);
  for (const [k, label] of Object.entries(need)) if (!r[k]) throw new Error(`${who}please enter the ${label}.`);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) throw new Error(`${who}the email address doesn't look right.`);
  if (!phoneOk(r.phone)) throw new Error(`${who}the phone number needs at least 10 digits.`);
  if (!phoneOk(r.emPhone)) throw new Error(`${who}the emergency contact number needs at least 10 digits.`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.dob) || isNaN(new Date(r.dob))) throw new Error(`${who}the date of birth isn't valid.`);
  const age = ageOn(r.dob, event.date);
  if (age < cat.minAge || age > 99) throw new Error(`${who}runners must be ${cat.minAge} to 99 years old for the ${cat.name}.`);
  if (!event.tshirtSizes.includes(r.tshirt)) throw new Error(`${who}please choose a T-shirt size.`);
  if (r.medical === 'Yes' && !r.medicalDetails) throw new Error(`${who}please describe the medical condition.`);
  return r;
}

router.get('/', (req, res) => {
  if (!req.originalUrl.split('?')[0].endsWith('/')) return res.redirect(301, req.baseUrl + '/');
  res.sendFile(path.join(__dirname, 'dusk2dawn.html'));
});
router.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'dusk2dawn-admin.html')));
router.get('/api/event', (req, res) => res.json({ ...event, open: isOpen() }));

router.post('/api/register', wrap(async (req, res) => {
  if (!isOpen()) return res.status(403).json({ error: 'Registration is not open yet.' });
  const b = req.body || {};
  const cat = event.categories.find(c => c.id === b.category);
  const entryType = b.entryType === 'group' ? 'group' : 'solo';
  let runners, cert = null;
  try {
    if (!cat) throw new Error('Please choose a category.');
    if (entryType === 'group' && !cat.groupFee) throw new Error(`Group entry isn't available for the ${cat.name}.`);
    if (b.waiver !== true) throw new Error('Please accept the waiver.');
    const count = entryType === 'group' ? event.groupSize : 1;
    if (!Array.isArray(b.runners) || b.runners.length !== count) throw new Error(`This entry needs ${count} runner${count > 1 ? 's' : ''}.`);
    runners = b.runners.map((r, i) => cleanRunner(r, i, cat, count));
    if (cat.certificate) {
      const c = b.certificate || {};
      const data = Buffer.from(String(c.data || ''), 'base64');
      const head = data.subarray(0, 4).toString('hex');
      const type = head === '25504446' ? 'application/pdf' : head.startsWith('ffd8ff') ? 'image/jpeg' : head === '89504e47' ? 'image/png' : null;
      if (!data.length) throw new Error('Please upload your finisher certificate.');
      if (!type) throw new Error('The certificate must be a PDF, JPG or PNG file.');
      if (data.length > 3 * 1024 * 1024) throw new Error('The certificate must be smaller than 3 MB.');
      cert = { name: String(c.name || 'certificate').replace(/[^\w. -]/g, '_').slice(0, 120), type, data };
    }
  } catch (e) { return res.status(400).json({ error: e.message }); }

  const p = price(cat, entryType);
  const id = 'D2D-' + crypto.randomBytes(5).toString('hex').toUpperCase();
  await pool.query(
    `INSERT INTO d2d_registrations (id, category, entry_type, team_name, runners, contact_email, base_amount, gst_amount, total_amount, waiver_accepted_at, cert_name, cert_type, cert_data)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now(),$10,$11,$12)`,
    [id, cat.id, entryType, entryType === 'group' ? String(b.teamName || '').trim().slice(0, 100) : null, JSON.stringify(runners), runners[0].email,
      p.base, p.gst, p.total, cert && cert.name, cert && cert.type, cert && cert.data]);
  res.json({ ok: true, id, total: p.total });
}));

router.post('/api/order', wrap(async (req, res) => {
  if (!isOpen()) return res.status(403).json({ error: 'Registration is not open yet.' });
  if (!KEY_ID || !KEY_SECRET) return res.status(500).json({ error: 'Online payment is not set up yet.' });
  const { rows: [r] } = await pool.query('SELECT id, status, total_amount, razorpay_order_id FROM d2d_registrations WHERE id = $1', [String((req.body || {}).id || '')]);
  if (!r) return res.status(404).json({ error: 'Registration not found.' });
  if (r.status === 'paid') return res.json({ ok: true, paid: true });
  let orderId = r.razorpay_order_id;
  if (!orderId) {
    const rz = await fetch(RZP_API + '/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(KEY_ID + ':' + KEY_SECRET).toString('base64') },
      body: JSON.stringify({ amount: r.total_amount * 100, currency: 'INR', receipt: r.id, notes: { registrationId: r.id, event: 'Dusk to Dawn' } })
    });
    const order = await rz.json();
    if (!rz.ok) { console.error('Razorpay order error', order); return res.status(502).json({ error: 'Could not start the payment. Please try again.' }); }
    orderId = order.id;
    await pool.query('UPDATE d2d_registrations SET razorpay_order_id = $1 WHERE id = $2', [orderId, r.id]);
  }
  res.json({ ok: true, keyId: KEY_ID, orderId, amount: r.total_amount * 100 });
}));

// Marks an order paid once. Returns the id, or null if the order isn't ours.
async function markPaid(orderId, paymentId) {
  const { rows: [r] } = await pool.query(
    `UPDATE d2d_registrations SET status = 'paid', razorpay_payment_id = $2, paid_at = now()
     WHERE razorpay_order_id = $1 AND status <> 'paid' RETURNING *`, [orderId, paymentId]);
  if (r) { sendEmail(r).catch(e => console.error('Email failed for', r.id, e.message)); return r.id; }
  const { rows: [old] } = await pool.query('SELECT id FROM d2d_registrations WHERE razorpay_order_id = $1', [orderId]);
  return old ? old.id : null;
}

router.post('/api/verify', wrap(async (req, res) => {
  const b = req.body || {};
  const expected = KEY_SECRET && hmac(`${b.razorpay_order_id}|${b.razorpay_payment_id}`, KEY_SECRET);
  if (!expected || !safeEqual(expected, b.razorpay_signature || '')) return res.status(400).json({ error: 'The payment could not be verified.' });
  const id = await markPaid(b.razorpay_order_id, b.razorpay_payment_id);
  if (!id) return res.status(404).json({ error: 'Registration not found.' });
  res.json({ ok: true, id });
}));


async function sendEmail(r) {
  const mailer = getMailer();
  if (!mailer) return console.warn('Email not set up; no confirmation sent for', r.id);
  const cat = event.categories.find(c => c.id === r.category) || { name: r.category };
  const names = r.runners.map(x => `  ${x.firstName} ${x.lastName} (T-shirt ${x.tshirt})`).join('\n');
  await mailer.sendMail({
    from: `"${event.name}" <${emailFrom}>`,
    to: r.contact_email,
    subject: `You're registered for ${event.name} (${r.id})`,
    text: `Hi ${r.runners[0].firstName},

Your entry for ${event.name} is confirmed.

Registration ID: ${r.id}
Category: ${cat.name}${r.entry_type === 'group' ? ` (group of ${event.groupSize}${r.team_name ? ', ' + r.team_name : ''})` : ''}
Date: ${event.date || 'To be announced'}
Venue: ${event.venue}
Reporting time: ${cat.report || ''}
Amount paid: Rs ${r.total_amount.toLocaleString('en-IN')}
Payment ID: ${r.razorpay_payment_id}

Runners:
${names}

Questions? Call ${event.contactPhone}.

See you at the beach!
Team ${event.name}`
  });
}

// ---------- Organiser report ----------
function admin(req, res, next) {
  if (!env.ADMIN_KEY) return res.status(500).json({ error: 'ADMIN_KEY is not set on the server.' });
  if (!safeEqual(req.get('x-admin-key') || '', env.ADMIN_KEY)) return res.status(403).json({ error: 'Wrong admin key.' });
  next();
}
const LIST = `SELECT id, created_at, status, category, entry_type, team_name, runners, base_amount, gst_amount, total_amount,
  cert_name, razorpay_order_id, razorpay_payment_id, paid_at FROM d2d_registrations ORDER BY created_at DESC`;
router.get('/api/admin/registrations', admin, wrap(async (req, res) => res.json((await pool.query(LIST)).rows)));
router.get('/api/admin/certificate/:id', admin, wrap(async (req, res) => {
  const { rows: [r] } = await pool.query('SELECT cert_name, cert_type, cert_data FROM d2d_registrations WHERE id = $1', [req.params.id]);
  if (!r || !r.cert_data) return res.status(404).json({ error: 'No certificate' });
  res.set({ 'Content-Type': r.cert_type, 'Content-Disposition': `attachment; filename="${r.cert_name}"`, 'X-Content-Type-Options': 'nosniff' }).send(r.cert_data);
}));
router.get('/api/admin/export.csv', admin, wrap(async (req, res) => {
  const { rows } = await pool.query(LIST);
  const cell = v => {
    let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
    if (/^[=@\t\r]|^[+-](?!\d+$)/.test(s)) s = "'" + s; // stop spreadsheet formulas
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const rf = [...Object.keys(FIELDS), 'medicalDetails', ...Object.keys(LEAD_FIELDS), 'club', 'instagram'];
  const out = [['registration_id', 'registered_at', 'status', 'category', 'entry_type', 'team_name', 'runner_no', ...rf, 'entry_total', 'payment_id', 'paid_at'].map(cell).join(',')];
  // The entry total is on runner 1 only, so the column adds up correctly for groups.
  for (const r of rows) r.runners.forEach((x, i) => out.push([r.id, r.created_at, r.status, r.category, r.entry_type, r.team_name, i + 1,
    ...rf.map(k => x[k]), i === 0 ? r.total_amount : '', r.razorpay_payment_id, r.paid_at].map(cell).join(',')));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="dusk2dawn-registrations.csv"' }).send('\ufeff' + out.join('\r\n'));
}));

module.exports = { register, markPaid };
