// The partner legal framework: one agreement in three parts, and the plain summary shown before accepting it.
// Client-safe (no server imports, no data reads).
// Wording changes need DEALER_TERMS_VERSION (./shared) bumped, so every dealer is asked to accept again.
import { DEALER_TERMS_VERSION } from './shared';

/**
 * COUNSEL / MANAGEMENT: confirm these before dealers rely on the agreement. The whole document reads them from here.
 * A `null` is printed as a plain description (never as a made-up address or mailbox).
 */
export const LEGAL_ENTITY: {
  /** The exact registered name, e.g. with "Private Limited" or "LLP". */
  registeredName: string;
  /** Registered office address on one line. */
  officeAddress: string | null;
  /** The mailbox for legal notices and privacy grievances. */
  legalEmail: string | null;
  jurisdiction: string;
  effectiveDate: string;
} = {
  registeredName: 'INDFURN',
  officeAddress: null,
  legalEmail: null,
  jurisdiction: 'Manjeri / Malappuram, Kerala, India',
  effectiveDate: '14 December 2026',
};

export const LEGAL_VERSION = `${DEALER_TERMS_VERSION}.0`;

export type LegalPartId = 'part-1' | 'part-2' | 'part-3';
export type LegalClause = { title: string; text: string; items?: string[] };
export type LegalPart = { id: LegalPartId; numeral: 'I' | 'II' | 'III'; title: string; notice?: { title: string; text: string }; clauses: LegalClause[] };

const ENTITY = LEGAL_ENTITY.registeredName;
const ADDRESS = LEGAL_ENTITY.officeAddress ?? 'the address stated on INDFURN’s tax invoices';
const CONTACT = LEGAL_ENTITY.legalEmail ? `by email to ${LEGAL_ENTITY.legalEmail}` : 'through your assigned INDFURN salesperson, who will pass it to INDFURN management';
const DOCUMENT_ID = `IND-LGL-PA-${String(DEALER_TERMS_VERSION).padStart(2, '0')}`;

/** Clauses are numbered by part and position ("clause 2.3"), so keep the cross-references right when moving one. */
const PARTS: LegalPart[] = [
  {
    id: 'part-1',
    numeral: 'I',
    title: 'Portal access, pricing and team responsibility',
    clauses: [
      { title: 'Limited licence', text: 'INDFURN grants the Partner a limited, non-exclusive, non-transferable and revocable business-to-business licence to use the Portal only for showroom presentation and trade ordering with INDFURN.' },
      { title: 'Ownership', text: 'The product photographs, designs, drawings, specifications, product codes, catalogues and software, and the names INDFURN, VESLA and Wonderwud, belong to INDFURN or its licensors and are protected by the Copyright Act, 1957, the Trade Marks Act, 1999 and other law. Nothing passes to the Partner except the licence in clause 1.1.' },
      {
        title: 'Restrictions',
        text: 'Each of the following is a material breach. The Partner must not do, or let anyone do, any of them:',
        items: [
          'copy, alter or make derivative works from Portal content, except as clause 2.3 allows;',
          'use a photograph, design or specification to make or source a copy of an INDFURN product;',
          'share a Partner ID, password, invitation, verification code or registered phone;',
          'scrape or bulk extract the Portal, call its programming interfaces directly, reverse engineer it or resell it;',
          'bypass or try to bypass a device lock, access control, price setting or watermark, or reach another firm’s account.',
        ],
      },
      { title: 'One registered phone', text: 'Each login works on one registered phone. Access from any other device is refused and recorded. A new phone needs a new code from INDFURN or, for a Sub-User, from the Partner Principal.' },
      { title: 'Prices are indicative', text: 'Any price shown (suggested retail price, Dealer Price or a price with a markup) is confidential and indicative, not an offer. A sale is concluded only on INDFURN’s written Proforma Invoice or Tax Invoice, subject to stock. Adding to the cart or sending an enquiry is not an order.' },
      { title: 'GST and changes', text: 'A suggested retail price includes GST. A Dealer Price, and any price built on it, excludes GST, which is charged at the rate in force at the time of supply. INDFURN decides which prices and brand collections the Partner sees, and may change them, or product availability, without notice. An invoice already issued is not affected.' },
      { title: 'The firm answers for its team', text: 'The Partner Principal confirms authority to bind the firm, must make sure that each Sub-User works for or represents the firm and keeps this agreement, and must switch off at once the login of anyone who leaves. The firm and the Partner Principal are jointly and severally liable for every act and omission of every Sub-User, even though INDFURN approves each team login. A Sub-User is also bound personally.' },
      { title: 'Report a problem at once', text: 'Tell INDFURN immediately about a lost or stolen phone, a departed Sub-User or suspected misuse. Activity under a Partner ID is treated as the Partner’s, unless it results from a fault in INDFURN’s systems or happens after INDFURN has been told the login is compromised.' },
      { title: 'Suspension and ending', text: 'INDFURN may suspend, restrict or end any login, or the firm’s access, immediately and without notice for a suspected breach, non-payment, commercial misuse, a requirement of law or withdrawal of the Portal. The Partner may stop using the Portal on written notice. The licence then ends. Duties on confidentiality, ownership, indemnity, liability and jurisdiction continue.' },
      { title: 'Indemnity and liability', text: 'The Partner will indemnify INDFURN and its owners, officers and employees against losses, claims and costs, including reasonable legal costs, caused by a breach or misuse by the Partner or any Sub-User. The Portal is provided as available, with no warranty that it is uninterrupted or free of error. So far as the law permits, INDFURN is not liable for lost profit, business, goodwill or data, or for indirect or consequential loss, from using or being unable to use it. This does not exclude liability that cannot be excluded by law, or change the terms of a written invoice.' },
    ],
  },
  {
    id: 'part-2',
    numeral: 'II',
    title: 'Confidentiality, anti-leak and legal action (NDA)',
    notice: {
      title: 'Legal consequences of a leak',
      text: 'Unauthorised disclosure of INDFURN trade prices, catalogues or credentials can lead to immediate revocation of access, court proceedings for an injunction and damages and, where the facts disclose an offence, a criminal complaint.',
    },
    clauses: [
      {
        title: 'What is confidential',
        text: 'Everything that is not public and reaches you through the Portal, or from INDFURN in connection with it, including:',
        items: [
          'trade, dealer and markup prices, price lists, discounts, credit and payment terms;',
          'unpublished and pre-launch designs and collections;',
          'specifications, product codes, sourcing and manufacturing details, and your assigned catalogues;',
          'Partner IDs, passwords, verification codes, invitations and the Portal’s security measures.',
        ],
      },
      {
        title: 'No leaking',
        text: 'Keep it secret and use it only to trade with INDFURN. You must not, yourself or through anyone else:',
        items: [
          'forward, upload, print or export a priced screen, price list or catalogue;',
          'photograph, screenshot, screen-record or film a priced screen;',
          'post any of it to a messaging group, social media, website or marketplace;',
          'give it to a competitor, broker, agent, manufacturer or anyone not authorised, or use it to compete with INDFURN.',
        ],
      },
      { title: 'What you may share', text: 'You may give your own genuine prospective customers the price-free lookbooks and product photographs made by the Portal’s lookbook and share buttons, unaltered and only to sell genuine INDFURN products, and may tell them a product’s maximum retail price. This never covers a priced screen, a trade, dealer or markup price, or publication on a website, marketplace, social media page or broadcast group without INDFURN’s written consent. Dealing with INDFURN, and sharing between your firm’s own authorised logins, is not a breach.' },
      { title: 'Exceptions', text: 'Information is not confidential to the extent you prove that it is public other than through a breach, was lawfully received free of restriction, or was developed independently. A disclosure required by law or a court is not a breach, if INDFURN is told promptly where the law allows.' },
      { title: 'Every copy can be traced', text: 'Priced screens carry a watermark showing the Partner ID, firm name, mobile number and date, and an account reference code derived from the Partner ID. Lookbooks carry the preparer’s name, the firm, the date and a reference number. No one may remove, crop, cover or defeat any of these.' },
      { title: 'Attribution', text: 'A leaked photograph, screenshot or file bearing your identifier is agreed to be prima facie evidence that it came from your account. You may rebut this with credible evidence. INDFURN may also rely on other evidence, and admissibility follows the Bharatiya Sakshya Adhiniyam, 2023.' },
      { title: 'After a leak, or when access ends', text: 'Tell INDFURN at once about any leak and help to recover and delete the material. When access is suspended or ends, or on written request, stop using all confidential information, delete lookbooks, photographs and copies from every device, account and chat, remove the app, and confirm this in writing if asked. Records the law requires you to keep remain confidential.' },
      { title: 'Remedies', text: 'A leak is likely to cause INDFURN irreparable harm that money alone would not repair. INDFURN may revoke access immediately; seek an injunction, including ex parte interim relief, under the Code of Civil Procedure, 1908 and the Specific Relief Act, 1963; and claim damages, any liquidated damages separately agreed in writing, an account of profits and its legal costs.' },
      { title: 'Civil and criminal action', text: 'INDFURN may take civil and criminal proceedings under the Indian Contract Act, 1872, the Information Technology Act, 2000 (including Sections 43, 66, 72 and 72A), the Copyright Act, 1957, the Bharatiya Nyaya Sanhita, 2023 and other law, so far as each applies to the facts. These remedies are in addition to one another.' },
      { title: 'How long this lasts', text: 'These duties continue after access ends, for as long as the information remains confidential.' },
      { title: 'Governing law and courts', text: `Indian law governs this agreement. The competent civil courts at ${LEGAL_ENTITY.jurisdiction} have exclusive jurisdiction over civil disputes arising from it. Criminal complaints are to be laid before the court or authority competent under law and, so far as the law allows, the parties intend these to be those at the same place. The parties will try to settle a dispute in good faith within 30 days of written notice. This does not delay urgent relief from a court.` },
    ],
  },
  {
    id: 'part-3',
    numeral: 'III',
    title: 'Privacy, security logs and electronic acceptance',
    clauses: [
      {
        title: 'What INDFURN holds',
        text: `${ENTITY} is the Data Fiduciary for:`,
        items: [
          'your firm: name, city, address, logo, brands, price view and INDFURN salesperson;',
          'each person: name, mobile number, Partner ID, role and any team photo, and a record of each acceptance (version, time, name, firm and a fingerprint of the text accepted), kept even if the login is removed;',
          'security data: your password in hashed form only, a device key kept in a cookie on your phone (INDFURN stores only its hash), a description of the browser and device, sign-in records and, for refused attempts, the time, reason, device and a shortened IP address;',
          'your Wishlist: the designs each login saves, and when, which INDFURN’s sales and management team can see to track product interest;',
          'what you submit: enquiries, lookbook requests (with any customer name or note you type), complaints with their photos and voice notes, and your notification subscription if you turn on alerts.',
        ],
      },
      { title: 'Cookies', text: 'The Portal uses only the cookies and device storage needed for sign-in, security, your price-visibility choice and your cart. It has no advertising or analytics trackers.' },
      { title: 'Security and activity logs', text: 'INDFURN records sign-ins, refused devices, enquiries, lookbook exports and complaints for anti-leak security, trade compliance and partner service. It also counts how often each product page is opened, without recording who opened it. The hosting service also keeps technical request logs (page, time and IP address). These records may be used as evidence.' },
      { title: 'Purpose and consent', text: 'This data is used to run the Portal you ask for, to perform this agreement, to keep the Portal secure and to meet legal duties. By accepting, you consent to this processing under the Digital Personal Data Protection Act, 2023 (“DPDP Act”).' },
      { title: 'Who sees it', text: 'A dealer firm can read only its own data. Your salesperson and authorised INDFURN managers see your firm’s enquiries, complaints and saved Wishlist items. Each login sees only its own Wishlist. The Partner Principal sees the names, mobile numbers, photos and device status of the firm’s team logins. Cloud hosting, database, storage and notification providers process data for INDFURN, some possibly outside India, subject to the DPDP Act. WhatsApp handles the messages you choose to send through it. Authorities receive data where the law requires. INDFURN does not sell partner data.' },
      { title: 'Retention and safeguards', text: 'Data is kept while you trade with INDFURN, and afterwards as long as tax, accounting and other law requires or legal claims need. INDFURN uses encrypted connections, role-based access and device restriction. No system is completely secure, and a personal data breach will be notified as the law requires.' },
      { title: 'Your rights', text: 'You may ask for a summary of your personal data, its correction, completion, updating or erasure, and may nominate a person to exercise your rights, subject to legal retention duties. You may withdraw consent by written request. Portal access then ends, because it cannot be provided without this data. Earlier processing and your confidentiality duties are not affected.' },
      { title: 'Grievances', text: `Send a privacy or grievance notice ${CONTACT}, stating your Partner ID and what you are asking for. INDFURN will acknowledge it and respond within a reasonable period, and within any time the law requires. If it is not resolved, you may approach the Data Protection Board of India once the relevant provisions of the DPDP Act are in force.` },
      { title: 'Electronic contract validity', text: 'This is an electronic contract. Under Section 10A of the Information Technology Act, 2000, a contract is not unenforceable only because it was formed by electronic means. Ticking the acceptance box and choosing “Accept & Continue” is your acceptance, and no physical signature is needed.' },
      { title: 'Changes and general terms', text: `INDFURN may amend this agreement, and a new version must be accepted before the Portal can be used further. It is the whole agreement on Portal access. It does not replace a written dealership, supply or credit agreement, but prevails over it on Portal use and confidentiality. If a provision is unenforceable, the rest remains in force. Delay in enforcing a right is not a waiver of it. Portal access creates no agency, franchise, partnership, employment or exclusive dealership. Notices to INDFURN are to be given in writing at ${ADDRESS}, or ${CONTACT}. Notices to the Partner may be sent to the registered mobile number or shown in the Portal.` },
    ],
  },
];

export const PARTNER_AGREEMENT = {
  title: 'INDFURN Partner Access, Confidentiality & Privacy Agreement',
  documentId: DOCUMENT_ID,
  /** The control block, in order. */
  control: [
    ['Document ID', DOCUMENT_ID],
    ['Version', LEGAL_VERSION],
    ['Effective date', LEGAL_ENTITY.effectiveDate],
    ['Applies to', 'Every dealer firm admitted to the INDFURN partner portal, its owner and its team logins'],
    ['Governing law', 'Laws of the Republic of India'],
  ] as [label: string, value: string][],
  preamble: [
    `This agreement is between ${ENTITY}, having its office at ${ADDRESS} (“INDFURN”), and the dealer firm approved for the INDFURN partner portal (the “Partner”). It binds the firm, the person holding its owner login (the “Partner Principal”) and every person holding a team login (a “Sub-User”).`,
    'Its three parts are read together. By accepting it, or by using the partner portal (the “Portal”), you agree to all of it. If you do not agree, do not use the Portal.',
  ],
  parts: PARTS,
};

/** The one agreement page. `from` names the screen Back returns to on a cold open. */
export const legalPath = (from?: 'terms' | 'account') => `/dealer/legal/agreement${from ? `?from=${from}` : ''}`;

/** The four points on the consent screen. The agreement itself is what binds. */
export const LEGAL_SUMMARY: readonly { title: string; text: string; note?: string }[] = [
  { title: 'Keep prices & catalogues private', text: 'For your firm only. Never screenshot or forward them to outsiders.', note: 'Price-free photos for your customers are fine.' },
  { title: 'Traceable account access', text: 'Priced screens carry your account code. Activity and Wishlist saves are recorded and seen by INDFURN.' },
  { title: 'One registered phone', text: 'Works on this phone only. Firm owners answer for their team.' },
  { title: 'Misuse & legal action', text: 'Unauthorised sharing ends access and may lead to legal action.' },
];

/** Team logins are "DL1001-S1": they accept as users of the firm, not on its behalf. */
export const isTeamPartnerId = (partnerId: string) => /-S\d+$/.test(partnerId);

/** The tick-box sentence, around the firm's name. A team login cannot bind the firm, so its wording differs. */
export const acceptanceWording = (team: boolean) => ({
  before: team ? 'I have read and agree to the INDFURN Partner Agreement as an authorised user of ' : 'I have read and agree to the INDFURN Partner Agreement on behalf of ',
  after: '.',
});

export const ACCEPTANCE_RECORD_NOTE = 'Your acceptance is recorded with your Partner ID, firm name, and time.';
