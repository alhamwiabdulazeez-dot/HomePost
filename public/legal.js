'use strict';
// Legal pages. EDIT THE FIVE LINES BELOW before launch, then have a solicitor review the wording.
const BIZ = {
  name: 'HomePost',                        // your company or trading name, e.g. 'HomePost Ltd'
  address: 'United Kingdom',               // registered office / postal address
  number: '',                              // company number, only if a limited company
  email: 'hello@homepostuk.co.uk',         // contact email shown to users (replies reach your Gmail via REPLY_TO)
  updated: '10 December 2026',
};

const LEGAL = {
  terms: { title: 'Terms of use', sections: [
    ['About these terms', [`HomePost (“we”, “us”) is operated by ${BIZ.name}, ${BIZ.address}${BIZ.number ? ' (' + BIZ.number + ')' : ''}. By creating an account or using the site you agree to these terms. Last updated ${BIZ.updated}.`,
      'HomePost is an advertising marketplace. We let sellers and landlords advertise properties and let buyers and renters contact them. We are not an estate agent, we are not a party to any sale or tenancy, and we do not check the properties, the people or the details given.']],
    ['Your account', ['You must be 18 or over. Give accurate details and keep your password private. You are responsible for activity on your account. You can delete your account at any time from your account page.']],
    ['Browsing and contacting sellers', ['Browsing and contacting sellers is free. Do not use contact details from the site to send spam or unrelated marketing.']],
    ['Listing fees', ['Sellers pay a fee for each listing to keep it live for a set period (the price and period are shown before you pay). An optional Featured boost is also available for a separate fee. Payments are taken by Stripe; we never see your card details. Fees are shown in pounds sterling and include VAT where it applies.',
      'We may offer a free first listing as a launch offer. It is limited to one per person and a limited number of listings, can be withdrawn at any time for new listings, and renewing is charged at the normal fee.',
      'Because a listing goes live as soon as you pay, you ask us to start the service immediately and you agree that once it is live you lose the 14-day right to cancel, except where the law says otherwise. If a listing is removed by us for a reason that is our fault, we will refund the unused part of the fee. If we remove a listing because it broke these terms, the fee is not refunded.']],
    ['What you may post', ['You must be the owner of the property or authorised by the owner to advertise it, and everything you post must be accurate, lawful and not misleading. You must have the right to use any photos. Do not post anything discriminatory, fraudulent, offensive or that infringes someone else’s rights. Landlords and agents must follow the law on lettings, including any rules on fees and on describing properties.',
      'You keep ownership of what you post, and you give us a licence to display it on HomePost and in related search and email services while your listing is live.']],
    ['Reports and removal', ['Anyone logged in can report a listing. We may remove listings, suspend accounts or refuse service where we reasonably believe these terms have been broken, or where the law requires it.']],
    ['Our responsibility', ['We do not guarantee that any listing is accurate, available or lawful, or that the site will always be available. Take your own advice, view properties in person, and never send money before you have checked a property and the person you are dealing with is genuine.',
      'Nothing in these terms limits liability that cannot be limited by law, including for death or personal injury caused by negligence or for fraud. Otherwise, our total liability to you is limited to the fees you paid us in the 12 months before the claim, and we are not liable for losses we could not reasonably have foreseen, or for business losses.']],
    ['Changes and law', ['We may update these terms; for important changes we will tell you by email or on the site. These terms are governed by the law of England and Wales, and disputes go to the courts of England and Wales (if you live in Scotland or Northern Ireland you may use your local courts).']],
    ['Contact', [`Questions or complaints: ${BIZ.email}.`]],
  ] },

  privacy: { title: 'Privacy policy', sections: [
    ['Who we are', [`${BIZ.name} (${BIZ.address}) is the controller of your personal data. Contact us about your data at ${BIZ.email}. Last updated ${BIZ.updated}.`]],
    ['What we collect and why', [
      'Account details: your name, email address, password (stored only as a one-way hash) and optional phone number. We use these to run your account (contract).',
      'Listings and photos you post, including the address and postcode, which are shown publicly (contract).',
      'Messages you send to sellers: the seller receives your message, name, email and any phone number you add (contract).',
      'Saved properties, saved searches and the email alerts you ask for (contract / your request).',
      'Payment records: the amount, date and a reference from Stripe. Card details go directly to Stripe and are never stored by us (contract and legal obligation to keep accounts).',
      'Location: if you press “Near me”, your browser sends us your approximate coordinates for that search only. We do not store them.',
      'Technical data: a session cookie to keep you logged in and short-term server logs for security and fault-finding (legitimate interests).',
      'Visit counts: to see how many people use the site, we count visits using a one-way code made from your connection and browser details and a random key that changes every day. We do not store your IP address or set a cookie for this, and we cannot recognise you across days (legitimate interests).']],
    ['Who receives your data', ['We use trusted providers to run the service: Stripe (payments), Resend (sending email), postcodes.io (turning postcodes into map locations), OpenStreetMap and the Leaflet library (maps) and our hosting provider. They process data only to provide their service. Map providers see your IP address when map tiles load. We do not sell your data.']],
    ['How long we keep it', ['We keep your account data until you delete your account. Payment records are kept for six years for tax and accounting. Deleting your account removes your profile, listings, messages and saved items.']],
    ['Your rights', [`Under UK data protection law you can ask to see, correct, delete or export your data, and object to or restrict some uses. Email ${BIZ.email}. You can delete your account yourself from your account page. If you are unhappy, you can complain to the Information Commissioner’s Office (ico.org.uk).`]],
    ['Emails', ['We send emails you need (welcome, receipts, enquiries, expiry reminders) and saved-search alerts you asked for. You can stop alerts from your account page. We do not send marketing emails.']],
  ] },

  cookies: { title: 'Cookies', sections: [
    ['What we use', ['HomePost uses only what is needed to work. We do not use advertising or analytics cookies, so there is no cookie banner.',
      'Session cookie: keeps you logged in (essential, removed when you log out or after it expires).',
      'Browser storage: remembers your light/dark choice and, briefly, the page to return to after you log in.']],
    ['Third parties', ['Maps load from OpenStreetMap and the Leaflet library, and card payments happen on Stripe’s own page. These providers may set their own technical cookies; see their policies. If we add analytics or advertising later, we will ask for your consent first.']],
    ['Control', ['You can clear or block cookies in your browser settings, but you will not be able to log in without the session cookie.']],
  ] },
};

function pageLegal(key) {
  const d = LEGAL[key];
  document.title = `${d.title} – HomePost`;
  show(h('div', { class: 'legal' }, h('h1', {}, d.title),
    h('p', { class: 'meta' }, `Last updated ${BIZ.updated}`),
    ...d.sections.flatMap(([head, paras]) => [h('h2', {}, head), ...paras.map((p) => h('p', {}, p))])));
}
