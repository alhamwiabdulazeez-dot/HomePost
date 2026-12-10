'use strict';
// Email sending. With RESEND_API_KEY set, mail goes out through Resend (https://resend.com).
// Without it, emails are saved to the `outbox` table and printed to the console so you can test the flow.
const { db } = require('./db');

const API_KEY = process.env.RESEND_API_KEY || '';
const MAIL_FROM = process.env.MAIL_FROM || 'HomePost <onboarding@resend.dev>';
const REPLY_TO = process.env.REPLY_TO || ''; // where replies to notification emails go (a real inbox you read)
const BASE_URL = (process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function layout(title, bodyHtml) {
  return `<!doctype html><html><body style="margin:0;background:#f6f7fa;font-family:Arial,Helvetica,sans-serif;color:#17233a">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:12px;overflow:hidden">
<tr><td style="background:#0f1f3d;padding:18px 24px;border-bottom:3px solid #c9a227;font-family:'Segoe UI',Helvetica,Arial,sans-serif;font-size:26px;font-weight:700;letter-spacing:-0.5px;color:#fff">homepost<span style="color:#c9a227">.</span></td></tr>
<tr><td style="padding:24px;line-height:1.55"><h2 style="margin:0 0 12px;font-family:Georgia,serif">${esc(title)}</h2>${bodyHtml}</td></tr>
<tr><td style="padding:16px 24px;background:#f0f2f7;color:#5f6b7e;font-size:12px">You are receiving this because of activity on your HomePost account. Manage your account at <a href="${BASE_URL}/dashboard" style="color:#5f6b7e">${BASE_URL}</a>.</td></tr>
</table></td></tr></table></body></html>`;
}
const button = (href, label) => `<p><a href="${esc(href)}" style="display:inline-block;background:#c9a227;color:#0f1f3d;text-decoration:none;font-weight:bold;padding:11px 20px;border-radius:8px">${esc(label)}</a></p>`;

async function sendMail({ to, subject, text, html, replyTo }) {
  try {
    if (!API_KEY) {
      db.prepare('INSERT INTO outbox (to_email, subject, body, created_at) VALUES (?,?,?,?)').run(to, subject, text, Date.now());
      console.log(`[mail:dev] to=${to} subject="${subject}" (set RESEND_API_KEY to send for real)`);
      return true;
    }
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: MAIL_FROM, to: [to], subject, text, html, ...((replyTo || REPLY_TO) ? { reply_to: replyTo || REPLY_TO } : {}) }),
    });
    if (!r.ok) { console.error('[mail] provider error', r.status, (await r.text()).slice(0, 200)); return false; }
    return true;
  } catch (e) { console.error('[mail] failed:', e.message); return false; }
}

const gbp = (n) => '£' + Number(n).toLocaleString('en-GB');
const date = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

const templates = {
  welcome: (u) => ({
    subject: 'Welcome to HomePost',
    text: `Hi ${u.name},\n\nWelcome to HomePost. Browsing is always free. To sell or let a property, create a listing from your account.\n\n${BASE_URL}/dashboard`,
    html: layout('Welcome to HomePost', `<p>Hi ${esc(u.name)},</p><p>Your account is ready. Browsing and contacting sellers is always free. To sell or let a property, create a listing from your account.</p>${button(BASE_URL + '/dashboard', 'Go to my account')}`),
  }),
  enquiryToSeller: ({ seller, buyer, listing, message, phone }) => ({
    subject: `New enquiry: ${listing.title}`,
    replyTo: buyer.email,
    text: `Hi ${seller.name},\n\n${buyer.name} sent an enquiry about "${listing.title}":\n\n${message}\n\nReply to: ${buyer.email}${phone ? '\nPhone: ' + phone : ''}\n\n${BASE_URL}/dashboard`,
    html: layout('New enquiry', `<p>Hi ${esc(seller.name)},</p><p><strong>${esc(buyer.name)}</strong> sent an enquiry about <strong>${esc(listing.title)}</strong>:</p><blockquote style="margin:12px 0;padding:10px 14px;background:#f6f7fa;border-left:3px solid #c9a227;white-space:pre-wrap">${esc(message)}</blockquote><p>Reply to <a href="mailto:${esc(buyer.email)}">${esc(buyer.email)}</a>${phone ? ' or call ' + esc(phone) : ''}. You can also reply directly to this email.</p>${button(BASE_URL + '/dashboard', 'View in dashboard')}`),
  }),
  enquiryReceipt: ({ buyer, listing }) => ({
    subject: `We've sent your message: ${listing.title}`,
    text: `Hi ${buyer.name},\n\nYour message about "${listing.title}" has been sent to the seller. They will reply to ${buyer.email}.\n\n${BASE_URL}/listing/${listing.id}`,
    html: layout('Message sent', `<p>Hi ${esc(buyer.name)},</p><p>Your message about <strong>${esc(listing.title)}</strong> has been sent to the seller. They will reply to ${esc(buyer.email)}.</p>${button(BASE_URL + '/listing/' + listing.id, 'View the property')}`),
  }),
  receipt: ({ seller, listing, kind, amountPence, until, reference }) => {
    const what = kind === 'featured' ? 'Featured boost' : 'Listing fee';
    return {
      subject: `Receipt: ${what} for ${listing.title}`,
      text: `Hi ${seller.name},\n\nThanks for your payment of £${(amountPence / 100).toFixed(2)} (${what}) for "${listing.title}".\n${kind === 'featured' ? 'Featured until' : 'Live until'}: ${date(until)}\nReference: ${reference}\n\n${BASE_URL}/dashboard`,
      html: layout('Payment received', `<p>Hi ${esc(seller.name)},</p><p>Thanks for your payment of <strong>£${(amountPence / 100).toFixed(2)}</strong> (${esc(what)}) for <strong>${esc(listing.title)}</strong>.</p><p>${kind === 'featured' ? 'Featured until' : 'Live until'}: <strong>${esc(date(until))}</strong><br>Reference: ${esc(reference)}</p>${button(BASE_URL + '/listing/' + listing.id, 'View your listing')}`),
    };
  },
  expiring: ({ seller, listing }) => ({
    subject: `Your listing expires soon: ${listing.title}`,
    text: `Hi ${seller.name},\n\nYour listing "${listing.title}" expires on ${date(listing.paid_until)}. Renew to keep it live.\n\n${BASE_URL}/pay/${listing.id}`,
    html: layout('Your listing expires soon', `<p>Hi ${esc(seller.name)},</p><p>Your listing <strong>${esc(listing.title)}</strong> expires on <strong>${esc(date(listing.paid_until))}</strong>. Renew now to keep it live. Renewing early adds time to your current expiry.</p>${button(BASE_URL + '/pay/' + listing.id, 'Renew listing')}`),
  }),
  freeListing: ({ seller, listing, left }) => ({
    subject: `New free listing to check: ${listing.title}`,
    text: `${seller.name} (${seller.email}) published a free listing: ${listing.title}\n${BASE_URL}/listing/${listing.id}\nFree places left: ${left}`,
    html: layout('New free listing', `<p><strong>${esc(seller.name)}</strong> (${esc(seller.email)}) published a free listing: <strong>${esc(listing.title)}</strong>.</p><p>Please check it looks genuine. Free places left: ${left}.</p>${button(BASE_URL + '/listing/' + listing.id, 'View the listing')}`),
  }),
  listingRemoved: ({ seller, listing, reason }) => ({
    subject: `Your listing was removed: ${listing.title}`,
    text: `Hi ${seller.name},\n\nYour listing "${listing.title}" has been removed from HomePost.${reason ? '\n\nReason: ' + reason : ''}\n\nIf you think this is a mistake, reply to this email.`,
    html: layout('Your listing was removed', `<p>Hi ${esc(seller.name)},</p><p>Your listing <strong>${esc(listing.title)}</strong> has been removed from HomePost.</p>${reason ? `<p><strong>Reason:</strong> ${esc(reason)}</p>` : ''}<p>If you think this is a mistake, reply to this email.</p>`),
  }),
  searchAlert: ({ user, label, listings }) => ({
    subject: `${listings.length} new propert${listings.length === 1 ? 'y' : 'ies'} for "${label}"`,
    text: `Hi ${user.name},\n\nNew properties matching your saved search "${label}":\n\n` + listings.map((l) => `- ${l.title}, ${l.city} - ${gbp(l.price)}${l.listing_type === 'rent' ? ' pcm' : ''}\n  ${BASE_URL}/listing/${l.id}`).join('\n') + `\n\nManage saved searches: ${BASE_URL}/dashboard`,
    html: layout(`New matches for "${label}"`, `<p>Hi ${esc(user.name)},</p>` + listings.map((l) => `<p style="margin:0 0 14px;padding:12px;border:1px solid #e1e5ec;border-radius:8px"><a href="${BASE_URL}/listing/${l.id}" style="font-weight:bold;color:#0f1f3d;text-decoration:none">${esc(l.title)}</a><br>${esc(l.city)} · ${l.bedrooms} bed · <strong>${gbp(l.price)}${l.listing_type === 'rent' ? ' pcm' : ''}</strong></p>`).join('') + button(BASE_URL + '/dashboard', 'Manage saved searches')),
  }),
};

function send(templateName, to, data) {
  const t = templates[templateName](data);
  return sendMail({ to, ...t });
}

module.exports = { send, sendMail, BASE_URL };
