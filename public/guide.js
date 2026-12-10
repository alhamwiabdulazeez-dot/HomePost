'use strict';
// Content for the landlord pages. The browser loads this to draw the pages and the server reads the same
// text so search engines see it. Check the facts against GOV.UK now and then, and update "checked".
const GUIDE = {
  checked: 'December 2026',
  // SpareRoom Rental Index: average room rent in Hull, adverts with bills included. Updated quarterly.
  hull: { rent: 507, period: 'July to September 2026', source: 'https://www.spareroom.co.uk/content/info-landlords/average-rent-uk-top-cities/' },
  rentARoom: 7500,
  title: 'How to let a room in your home (England)',
  intro: 'A plain-English checklist for homeowners and tenants who want to take in a lodger. It is for people who live in the home themselves. Rules are different if you do not live there.',
  sections: [
    ['1. Check you are allowed to', [
      'Before advertising, ask your mortgage lender and your home insurer. If you rent your home or it is leasehold, check your agreement and ask your landlord or freeholder.',
    ]],
    ['2. Know what a lodger is', [
      'A lodger lives in your home with you. If you or your family share a kitchen, bathroom or living room with them, they are usually an “excluded occupier”, who has fewer legal rights than a tenant.',
      'A written agreement helps both of you. Include the rent, when it is due, the deposit, bills, house rules and the notice period.',
    ]],
    ['3. Check their Right to Rent', [
      'In England you must check that a lodger aged 18 or over has the legal right to rent, before they move in.',
    ]],
    ['4. Make the home safe', [
      'If you have gas appliances and your lodger pays rent, get a gas safety check every year from a registered engineer, and give your lodger a copy of the record.',
      'Make sure the electrics, any appliances you provide and the furniture are safe. Fit a smoke alarm on every floor and a carbon monoxide alarm near fuel-burning appliances, and keep escape routes clear.',
    ]],
    ['5. Check whether you need a licence', [
      'A home rented to 5 or more people from more than one household, who share facilities, needs a House in Multiple Occupation (HMO) licence. Some councils also license smaller shared homes, so ask your council (in Hull, Hull City Council) if you plan to have more than one lodger.',
    ]],
    ['6. Tax and bills', [
      'Under the Rent a Room Scheme you can receive up to £7,500 a year tax-free for letting furnished accommodation in your own home. It is £3,750 if you share the income with someone else. Above that you need to complete a tax return.',
      'If you get the single person council tax discount, you may lose it. Tell your council when your lodger moves in.',
    ]],
    ['7. Deposits and notice', [
      'Live-in landlords are not legally required to put a lodger’s deposit in a protection scheme, but give a receipt and write down what it covers.',
      'To end the arrangement with an excluded occupier you need to give “reasonable notice”, usually the same length as the rent period (for example one month if rent is monthly). Different rules apply if you do not share living space.',
    ]],
  ],
  links: [
    ['GOV.UK: Rent a room in your home', 'https://www.gov.uk/rent-room-in-your-home'],
    ['GOV.UK: Right to Rent checks', 'https://www.gov.uk/check-tenant-right-to-rent-documents'],
    ['HSE: gas safety for landlords', 'https://www.hse.gov.uk/gas/landlords/safetycheckswho.htm'],
    ['GOV.UK: HMO licensing', 'https://www.gov.uk/house-in-multiple-occupation-licence'],
  ],
  disclaimer: 'This is general information for England, not legal or tax advice. Rules change, so check the official pages below before you rely on it.',
};
if (typeof module !== 'undefined') module.exports = GUIDE;
