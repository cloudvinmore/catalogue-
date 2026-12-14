// The partner legal framework: three documents, one place. Client-safe (no server imports, no data reads).
// Wording changes need DEALER_TERMS_VERSION (./shared) bumped, so every dealer is asked to accept again.
import { DEALER_TERMS_VERSION } from './shared';

/**
 * COUNSEL / MANAGEMENT: confirm these before dealers rely on the documents. Every document reads them from here.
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

export type LegalSlug = 'terms' | 'nda' | 'privacy';
export type LegalClause = { title?: string; text: string; items?: string[] };
export type LegalNotice = { title: string; text: string };
export type LegalSection = { title: string; notice?: LegalNotice; clauses: LegalClause[] };
export type LegalDocument = {
  slug: LegalSlug;
  title: string;
  /** Tab label. */
  short: string;
  documentId: string;
  /** The control block, in order. */
  control: [label: string, value: string][];
  preamble: string[];
  notice?: LegalNotice;
  sections: LegalSection[];
};

const ENTITY = LEGAL_ENTITY.registeredName;
const ADDRESS = LEGAL_ENTITY.officeAddress ?? 'the address stated on INDFURN’s tax invoices';
const CONTACT = LEGAL_ENTITY.legalEmail ? `by email to ${LEGAL_ENTITY.legalEmail}` : 'through your assigned INDFURN salesperson, who will pass it to INDFURN management';
const PARTIES_NOTE = 'Every dealer firm admitted to the INDFURN partner portal, its owner and its team logins';
const GOVERNING_LAW = 'Laws of the Republic of India';

const documentId = (kind: string) => `IND-LGL-${kind}-${String(DEALER_TERMS_VERSION).padStart(2, '0')}`;
const control = (id: string, extra: [string, string][]): [string, string][] => [
  ['Document ID', id],
  ['Version', LEGAL_VERSION],
  ['Effective date', LEGAL_ENTITY.effectiveDate],
  ['Applies to', PARTIES_NOTE],
  ['Governing law', GOVERNING_LAW],
  ...extra,
];

const TERMS: LegalDocument = {
  slug: 'terms',
  title: 'Master Partner Portal Terms of Access',
  short: 'Terms of Access',
  documentId: documentId('PTA'),
  control: control(documentId('PTA'), [['Electronic contract', 'Information Technology Act, 2000, Section 10A']]),
  preamble: [
    `These Master Partner Portal Terms of Access (the “Terms”) are a legally binding agreement between ${ENTITY}, having its office at ${ADDRESS} (“INDFURN”), and the dealer firm approved for access to the INDFURN partner portal (the “Authorised Partner”).`,
    'The Confidentiality, Non-Disclosure & Anti-Leak Schedule (Schedule A) and the Security Monitoring, Audit & Privacy Policy form part of these Terms. By accepting these Terms electronically, or by using the Portal, you agree to be bound by all three documents. If you do not agree, do not use the Portal.',
  ],
  notice: {
    title: 'Electronic binding consent',
    text: 'This is an electronic contract. Under Section 10A of the Information Technology Act, 2000, a contract is not unenforceable only because it was formed by electronic means. Ticking the acceptance box and choosing “Accept & Continue” is your acceptance, and no physical signature is needed.',
  },
  sections: [
    {
      title: 'Definitions and interpretation',
      clauses: [
        { title: 'Authorised Partner', text: 'The dealer firm INDFURN has approved for access to the Portal, including its proprietor, partners or directors. The “Partner Principal” is the person who holds the firm’s owner login.' },
        { title: 'Portal', text: 'The INDFURN partner portal, including its web and installable applications, digital catalogues, lookbook documents, cart, enquiry and complaint tools, and every screen, file and communication they produce.' },
        { title: 'Confidential Commercial Information', text: 'The information described in clause 1.1 of Schedule A, including trade and dealer pricing, markups, discount structures, unpublished designs, specifications and assigned brand collections.' },
        { title: 'Authorised Device', text: 'The one personal device registered to a Partner ID through INDFURN’s registration process, or through a re-install code issued by INDFURN or, for a Sub-User, by the Partner Principal.' },
        { title: 'Sub-User', text: 'Any person other than the Partner Principal who holds a team login under the Authorised Partner after INDFURN’s approval.' },
        { title: 'Interpretation', text: 'A “Partner ID” is the identifier INDFURN assigns to each login. Headings are for convenience only. “Including” means including without limitation. A reference to a statute includes its amendments and re-enactments.' },
      ],
    },
    {
      title: 'Scope of limited licence and proprietary ownership',
      clauses: [
        { title: 'Licence', text: 'INDFURN grants the Authorised Partner a limited, non-exclusive, revocable, non-transferable and non-sublicensable business-to-business licence to use the Portal solely for internal showroom presentation and trade ordering with INDFURN.' },
        { title: 'Ownership', text: 'All product photography, designs, drawings, specifications, SKUs, digital catalogues and software, and the trade marks and brand names INDFURN, VESLA and Wonderwud, remain the exclusive property of INDFURN or its licensors, protected under the Copyright Act, 1957, the Trade Marks Act, 1999 and other applicable law. No ownership or right passes to the Authorised Partner except the licence above.' },
        { title: 'Permitted customer use', text: 'The Authorised Partner may give its own genuine prospective customers the price-free lookbooks and product photographs produced by the Portal’s own lookbook and share functions, unaltered and only to sell genuine INDFURN products, and may tell a customer the maximum retail price of a product. This permission never covers a copy or image of a priced screen, any trade, dealer or markup price, or publication on a public website, marketplace, social media page or broadcast group without INDFURN’s prior written consent.' },
        {
          title: 'Restrictions',
          text: 'The Authorised Partner must not, and must not allow any person to:',
          items: [
            'copy, modify, reproduce or create works derived from Portal content, except as clause 2.3 permits;',
            'use photographs, designs or specifications to manufacture, commission or source copies of INDFURN products;',
            'remove or obscure any watermark, reference number or proprietary notice;',
            'reverse engineer the Portal, or resell it or make it available to any third party.',
          ],
        },
      ],
    },
    {
      title: 'Authorised device access and credential security',
      clauses: [
        { title: 'One device', text: 'Each Partner ID is strictly restricted to one Authorised Device. Access from any other device is refused and recorded.' },
        {
          title: 'Material breach',
          text: 'Each of the following is a material breach of these Terms:',
          items: [
            'sharing a Partner ID, password, invitation, verification code or Authorised Device;',
            'automated scraping, crawling, bulk extraction, or direct calls to the Portal’s programming interfaces;',
            'bypassing, or attempting to bypass, device restrictions, access controls, price settings, watermarks or other security measures;',
            'accessing, or attempting to access, another partner’s data or account.',
          ],
        },
        { title: 'Duty to report', text: 'The Authorised Partner must inform INDFURN immediately of a lost or stolen device, a departed or dismissed Sub-User, or any suspected unauthorised use, and the Partner Principal must switch off a departed Sub-User’s login at once.' },
        { title: 'Responsibility for activity', text: 'Activity under a Partner ID is treated as that of the Authorised Partner, unless it results from a fault in INDFURN’s systems or takes place after INDFURN has been told the login is compromised.' },
      ],
    },
    {
      title: 'Commercial pricing, indicative quotes and GST',
      clauses: [
        { title: 'Nature of displayed prices', text: 'Any price shown in the Portal, whether suggested retail price (SRP), Dealer Price or Partner Markup, is confidential and indicative. It is not an offer capable of acceptance. A sale is concluded only on INDFURN’s written Proforma Invoice or Tax Invoice and is subject to stock availability.' },
        { title: 'GST', text: 'A suggested retail price is stated inclusive of GST. A Dealer Price, and a price built on it, is stated exclusive of GST, which is charged at the rate in force at the time of supply.' },
        { title: 'Assigned price view', text: 'INDFURN decides which price view, if any, the Authorised Partner receives. The Partner Principal may restrict what Sub-Users see within that view.' },
        { title: 'Changes without notice', text: 'INDFURN may revise prices, price views, assigned brand collections and product availability at any time without prior notice, without affecting a written invoice already issued.' },
        { title: 'Cart and enquiries', text: 'Adding a product to the cart or sending an enquiry is not an order and binds neither party.' },
      ],
    },
    {
      title: 'Dealer principal accountability and sub-team liability',
      clauses: [
        { title: 'Joint and several liability', text: 'The Authorised Partner and the Partner Principal are jointly and severally liable for every act and omission of every Sub-User registered under the firm, including every viewing, export, share or disclosure.' },
        { title: 'Supervision of Sub-Users', text: 'The Partner Principal must ensure that each Sub-User currently works for or represents the firm, has accepted these Terms, and is bound by confidentiality duties no less strict than Schedule A.' },
        { title: 'Effect of approval', text: 'INDFURN’s approval of a Sub-User does not reduce the liability of the Authorised Partner or the Partner Principal.' },
        { title: 'Authority', text: 'A Partner Principal accepting these Terms confirms authority to bind the firm. A Sub-User accepting them is bound personally and acts as an authorised user of the firm.' },
      ],
    },
    {
      title: 'Suspension, immediate revocation and survival',
      clauses: [
        { title: 'INDFURN’s rights', text: 'INDFURN may suspend, restrict or permanently terminate the access of the Authorised Partner or of any login immediately and without prior notice on suspected breach, payment default, commercial misuse, a requirement of law, or withdrawal of the Portal.' },
        { title: 'Ending access', text: 'The Authorised Partner may stop using the Portal at any time on written notice. Obligations already incurred are not affected.' },
        { title: 'Effect of termination', text: 'On termination the licence ends at once and the Authorised Partner must comply with section 5 of Schedule A.' },
        { title: 'Survival', text: 'The obligations on confidentiality, intellectual property, indemnity, limitation of liability, governing law and jurisdiction, including Schedule A, survive termination indefinitely.' },
      ],
    },
    {
      title: 'Indemnification and limitation of liability',
      clauses: [
        { title: 'Indemnity', text: 'The Authorised Partner shall indemnify INDFURN and its owners, officers and employees against losses, commercial damages, claims and costs, including reasonable legal costs, caused by unauthorised disclosure, misuse of the Portal, or breach of these Terms by the Authorised Partner or any Sub-User.' },
        { title: 'No warranty', text: 'The Portal is provided as available. INDFURN does not warrant that it will be uninterrupted or free of error, or that every item of catalogue information is free of error.' },
        { title: 'Excluded losses', text: 'To the fullest extent the law permits, INDFURN is not liable for loss of profit, business, goodwill or data, or for indirect or consequential loss, arising from the use of, or inability to use, the Portal.' },
        { title: 'Liability that remains', text: 'Nothing in these Terms excludes liability that cannot be excluded by law, or changes the terms of sale of goods supplied under a written invoice.' },
      ],
    },
    {
      title: 'Governing law, dispute resolution and exclusive jurisdiction',
      clauses: [
        { title: 'Governing law', text: 'These Terms are governed by the laws of India.' },
        { title: 'Exclusive jurisdiction', text: `The competent civil courts at ${LEGAL_ENTITY.jurisdiction} have exclusive jurisdiction over any civil dispute arising from these Terms. Criminal complaints are to be laid before the court or authority competent under law, and, so far as the law allows, the parties intend these to be the courts and authorities at ${LEGAL_ENTITY.jurisdiction}.` },
        { title: 'Good-faith resolution', text: 'The parties shall try in good faith to resolve a dispute within 30 days of written notice. This does not delay or limit INDFURN’s right to seek urgent interim or injunctive relief at any time.' },
        { title: 'Amendments', text: 'INDFURN may amend these documents. A new version must be accepted before the Portal can be used further.' },
        { title: 'Whole agreement and severability', text: 'These three documents are the whole agreement on access to the Portal. They do not replace a written dealership, supply or credit agreement, but prevail over it on Portal use and confidentiality. If a provision is unenforceable, the rest remains in force. Delay in enforcing a right is not a waiver of it.' },
        { title: 'No agency', text: 'Portal access creates no agency, franchise, partnership, employment or exclusive dealership.' },
        { title: 'Notices', text: `Notices to INDFURN are to be given in writing at ${ADDRESS}, or ${CONTACT}. Notices to the Authorised Partner may be sent to the registered mobile number or shown in the Portal.` },
      ],
    },
  ],
};

const NDA: LegalDocument = {
  slug: 'nda',
  title: 'Confidentiality, Non-Disclosure & Anti-Leak Schedule (NDA)',
  short: 'Non-Disclosure Schedule',
  documentId: documentId('NDA'),
  control: control(documentId('NDA'), [['Forms part of', `Schedule A to the Partner Terms (${documentId('PTA')})`]]),
  preamble: [
    'This Schedule A forms part of the Master Partner Portal Terms of Access. Words defined there have the same meaning here. It binds the Authorised Partner, the Partner Principal and every Sub-User from first access to the Portal.',
  ],
  sections: [
    {
      title: 'Classification of confidential information',
      clauses: [
        {
          title: 'Meaning',
          text: '“Confidential Commercial Information” means all non-public information made available through the Portal or by INDFURN in connection with it, whether or not marked confidential, including:',
          items: [
            'trade, dealer and markup pricing and price lists;',
            'discount structures, credit and payment terms and other commercial terms;',
            'unpublished, new and pre-launch designs and collections;',
            'product specifications, SKUs, sourcing and manufacturing details;',
            'the brand catalogues assigned to the Authorised Partner;',
            'Partner IDs, passwords, verification codes and invitations; and',
            'the structure, security measures and operation of the Portal.',
          ],
        },
        { title: 'Exclusions', text: 'Information is not confidential to the extent the Authorised Partner proves that it is public other than through a breach, was lawfully received from a third party free of restriction, or was developed independently. A disclosure required by law or a court order is not a breach, provided INDFURN is told promptly where the law allows.' },
      ],
    },
    {
      title: 'Strict non-disclosure and anti-circulation covenant',
      clauses: [
        { title: 'Duty of confidence', text: 'The Authorised Partner shall keep Confidential Commercial Information secret, use it only to trade with INDFURN, and protect it with no less than reasonable care.' },
        {
          title: 'Absolute prohibitions',
          text: 'The Authorised Partner must not, directly or through another person:',
          items: [
            'forward, send or upload a priced screen, price list or catalogue;',
            'photograph, screenshot, screen-record or film a priced screen;',
            'print or export a priced screen;',
            'post Confidential Commercial Information to a WhatsApp or other messaging group, social media, website or marketplace;',
            'disclose it to a competitor, broker, agent, manufacturer or any unauthorised third party; or',
            'use it to compete with INDFURN or to obtain copies of INDFURN designs.',
          ],
        },
        { title: 'What is not a breach', text: 'Use permitted by clause 2.3 of the Terms, communication with INDFURN, and use between the firm’s own authorised logins are not breaches of this Schedule.' },
        { title: 'Notice of a leak', text: 'On becoming aware of any leak, the Authorised Partner shall tell INDFURN immediately and help to recover and delete the material.' },
        { title: 'Duration', text: 'These obligations continue indefinitely after access ends, for as long as the information remains confidential.' },
      ],
    },
    {
      title: 'Forensic traceability and attribution',
      clauses: [
        { title: 'Identifiers', text: 'Priced Portal views carry a unique per-account watermark showing the Partner ID, firm name, registered mobile number and date, and an account reference code derived cryptographically from the Partner ID. Lookbook documents carry the preparer’s name, the firm, the date and a reference number.' },
        { title: 'Evidential effect', text: 'A leaked photograph, screenshot or PDF bearing a Partner’s identifier is agreed to be prima facie evidence that it came from that Partner account. The Authorised Partner may rebut this with credible evidence. INDFURN may also rely on any other evidence, and admissibility is governed by the Bharatiya Sakshya Adhiniyam, 2023.' },
        { title: 'No tampering', text: 'No person may remove, obscure, crop, alter or defeat a watermark, reference code or reference number.' },
      ],
    },
    {
      title: 'Legal remedies, injunctive relief and civil and criminal liability',
      notice: {
        title: 'Legal consequences of a leak',
        text: 'Unauthorised disclosure of INDFURN trade prices, catalogues or credentials can lead to immediate revocation of access, court proceedings for an injunction and damages, and, where the facts disclose an offence, a criminal complaint.',
      },
      clauses: [
        { title: 'Irreparable harm', text: 'The Authorised Partner acknowledges that unauthorised leakage is likely to cause INDFURN irreparable commercial harm that money alone would not adequately compensate.' },
        { title: 'Injunctive relief', text: 'INDFURN may seek immediate injunctive relief from a competent court, including ex-parte ad interim relief where the court sees fit, under the Code of Civil Procedure, 1908 and the Specific Relief Act, 1963.' },
        { title: 'Damages and costs', text: 'INDFURN may claim actual damages, any liquidated damages separately agreed in writing, an account of profits and recovery of its legal costs, in accordance with the Indian Contract Act, 1872 and other applicable law.' },
        { title: 'Civil and criminal proceedings', text: 'INDFURN reserves the right to take civil and criminal proceedings under the Indian Contract Act, 1872, the Information Technology Act, 2000 (including Sections 43, 66, 72 and 72A), the Copyright Act, 1957, the Bharatiya Nyaya Sanhita, 2023 and any other law, in each case to the extent the provision applies to the facts.' },
        { title: 'Cumulative remedies', text: 'These remedies are in addition to revocation of access and to every other right of INDFURN. Using one does not exclude another.' },
      ],
    },
    {
      title: 'Return and destruction of materials on revocation',
      clauses: [
        { title: 'Cessation of use', text: 'On suspension, revocation or termination, or on INDFURN’s written request, all use of Confidential Commercial Information shall stop immediately.' },
        { title: 'Deletion', text: 'The Authorised Partner shall delete all downloaded price-free lookbooks, product photographs and copies of Confidential Commercial Information from every device, storage account and messaging application under its control, and remove the installed Portal application.' },
        { title: 'Confirmation', text: 'On request, the Partner Principal shall confirm the deletion in writing.' },
        { title: 'Records kept by law', text: 'Invoices and other records the law requires to be kept may be retained, and remain confidential.' },
      ],
    },
  ],
};

const PRIVACY: LegalDocument = {
  slug: 'privacy',
  title: 'Security Monitoring, Audit & Privacy Policy',
  short: 'Privacy & Audit Policy',
  documentId: documentId('PRV'),
  control: control(documentId('PRV'), [['Prepared with reference to', 'Digital Personal Data Protection Act, 2023']]),
  preamble: [
    `This Policy explains what personal data ${ENTITY} (“INDFURN”), as the Data Fiduciary, processes through the partner portal, why it does so, and the rights available to you. It is prepared with reference to the Digital Personal Data Protection Act, 2023 (“DPDP Act”) and, to the extent in force, the Information Technology Act, 2000 and the rules made under it.`,
  ],
  sections: [
    {
      title: 'Categories of data collected',
      clauses: [
        { title: 'Firm details', text: 'Firm name, city, address, logo, assigned brands, assigned price view and INDFURN salesperson.' },
        { title: 'Authorised persons', text: 'Name, mobile number, assigned Partner ID, role, a team photo where one is added, and the version and time of your acceptance of these documents.' },
        { title: 'Security data', text: 'Your password, held only in hashed form by the authentication service; a device security key kept in a cookie on the Authorised Device, of which INDFURN stores only a cryptographic hash; a description of the browser and device; sign-in session records; and, for refused attempts, the time, reason, device description and a shortened IP address.' },
        { title: 'Content you submit', text: 'Enquiries (products, colours and quantities), lookbook requests (products and any customer name or note entered), complaints (product, description, photographs and voice notes) and, if you turn on alerts, your browser’s notification subscription.' },
        { title: 'Cookies and device storage', text: 'Only those needed for sign-in, security, your price-visibility choice and your cart. The Portal carries no advertising or analytics trackers.' },
      ],
    },
    {
      title: 'Security and activity audit logging',
      clauses: [
        { title: 'What is logged', text: 'INDFURN logs sign-ins, blocked device attempts, catalogue enquiries, lookbook exports and complaint records, strictly for anti-leak security, trade compliance and partner service.' },
        { title: 'Technical logs', text: 'The hosting infrastructure also keeps technical request logs, including the page requested, the time and the IP address, for security and fault diagnosis.' },
        { title: 'Traceability', text: 'Priced views carry the watermark and account reference code described in section 3 of Schedule A.' },
        { title: 'Purpose and consent', text: 'Data is processed to provide the Portal you ask for, to perform these documents, to keep the Portal secure and to meet legal duties. By accepting, you consent to this processing.' },
        { title: 'Use as evidence', text: 'Audit records may be used as evidence in contractual or legal proceedings.' },
      ],
    },
    {
      title: 'Data protection, retention and infrastructure',
      clauses: [
        { title: 'No sale or tracking', text: 'INDFURN does not sell partner data and does not allow third-party advertising tracking in the Portal.' },
        { title: 'Access isolation', text: 'A dealer firm can read only its own account data. INDFURN access is limited by role: your salesperson and authorised managers see your firm’s enquiries and complaints. The Partner Principal sees the names, mobile numbers, photos and device status of the firm’s team logins.' },
        { title: 'Service providers', text: 'Cloud hosting, database, file storage and browser notification services process data for INDFURN, and some may do so outside India, subject to the restrictions of the DPDP Act. Messages you choose to send through WhatsApp are handled by WhatsApp under its own terms. Data may be disclosed to authorities where the law requires.' },
        { title: 'Safeguards', text: 'INDFURN uses encrypted connections, role-based access controls and device restriction. No system is completely secure. A personal data breach will be notified as the law requires.' },
        { title: 'Retention', text: 'Data is retained during the active trade relationship, and afterwards for as long as Indian tax, accounting and other statutes require or as needed to establish or defend legal claims.' },
      ],
    },
    {
      title: 'Grievance redressal and partner rights',
      clauses: [
        { title: 'Your rights', text: 'You may ask for a summary of your personal data, its correction, completion, updating or erasure, and may nominate another person to exercise your rights, subject to legal retention duties.' },
        { title: 'Withdrawing consent', text: 'You may withdraw consent by written request. Portal access then ends, because it cannot be provided without this data. Earlier processing and your confidentiality obligations are not affected.' },
        { title: 'Team and firm changes', text: 'The Partner Principal can switch off a team login in the Portal. Ask your INDFURN salesperson to correct firm details or the logo.' },
        { title: 'Raising a grievance', text: `Send a privacy or grievance notice ${CONTACT}, stating your Partner ID and what you are asking for. INDFURN will acknowledge it and respond within a reasonable period, and within any time the law requires.` },
        { title: 'Further remedy', text: 'If the grievance is not resolved, you may approach the Data Protection Board of India once the relevant provisions of the DPDP Act are in force.' },
      ],
    },
  ],
};

export const LEGAL_DOCUMENTS: readonly LegalDocument[] = [TERMS, NDA, PRIVACY];
export const legalDocument = (slug: string): LegalDocument | undefined => LEGAL_DOCUMENTS.find((d) => d.slug === slug);
export const legalPath = (slug: LegalSlug, from?: string) => `/dealer/legal/${slug}${from ? `?from=${from}` : ''}`;

/** The four pillars summarised on the consent screen. The documents themselves are what binds. */
export const LEGAL_SUMMARY: readonly { numeral: string; title: string; text: string }[] = [
  { numeral: 'I', title: 'Strict trade confidentiality and anti-leak remedies', text: 'Unauthorised sharing of prices or catalogues leads to immediate revocation of access and can lead to civil and criminal legal action.' },
  { numeral: 'II', title: 'Forensic watermarking and account attribution', text: 'Priced screens carry traceable account identifiers attributable to your firm.' },
  { numeral: 'III', title: 'Single-device access and principal liability', text: 'One authorised device per login. The firm owner is liable for every team login.' },
  { numeral: 'IV', title: 'Electronic binding contract and jurisdiction', text: `Legally binding under Section 10A of the Information Technology Act, 2000. Exclusive jurisdiction of the courts at ${LEGAL_ENTITY.jurisdiction}.` },
];

/** Team logins are "DL1001-S1": they accept as users of the firm, not on its behalf. */
export const isTeamPartnerId = (partnerId: string) => /-S\d+$/.test(partnerId);

/** The tick-box sentence, around the three document names. A team login cannot bind the firm, so its ending differs. */
export const acceptanceWording = (team: boolean) => ({
  before: 'I confirm that I have read and understood the ',
  names: ['Master Partner Portal Terms of Access', 'Confidentiality & Non-Disclosure Schedule (NDA)', 'Privacy & Audit Policy'] as const,
  after: team
    ? ', and I electronically accept these legally enforceable terms for myself, as an authorised user of my firm.'
    : ', and I electronically accept and bind my firm to these legally enforceable terms.',
});

export const ACCEPTANCE_RECORD_NOTE = 'Your acceptance and its time are recorded against your Partner ID as an electronic agreement under Section 10A of the Information Technology Act, 2000.';
