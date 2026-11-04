// The demo library behind the README screenshots. Every company and person is fictional.

export type IconName =
  | 'invoice'
  | 'chart'
  | 'cloud'
  | 'network'
  | 'bolt'
  | 'shield'
  | 'headset'
  | 'layers'
  | 'leaf'
  | 'gears';

export interface Palette {
  from: string;
  to: string;
  /** Title and kicker colour. */
  ink: string;
  /** Icon and accent colour. */
  accent: string;
}

/** Mantu purple, bright purple, yellow and dark, plus two tints of them. */
export const PALETTES: Record<string, Palette> = {
  night: { from: '#1A0033', to: '#6600AE', ink: '#FFFFFF', accent: '#F8F060' },
  violet: { from: '#6600AE', to: '#7F00DA', ink: '#FFFFFF', accent: '#F8F060' },
  sun: { from: '#F8F060', to: '#FFF9B0', ink: '#1A0033', accent: '#6600AE' },
  deep: { from: '#2B0A6B', to: '#7F00DA', ink: '#FFFFFF', accent: '#F8F060' },
  dusk: { from: '#1A0033', to: '#7F00DA', ink: '#FFFFFF', accent: '#D9B8FF' },
  lilac: { from: '#EDE0FF', to: '#D9B8FF', ink: '#1A0033', accent: '#6600AE' },
};

export interface DemoVideo {
  key: string;
  title: string;
  section: 'customers' | 'anonymised';
  serviceLine: 'Data & AI' | 'Cloud & Infrastructure';
  language: 'en' | 'fr';
  customer?: string;
  offer: string;
  useCases: string[];
  durationSec: number;
  /** Days before now the video was published. */
  ageDays: number;
  summary: string;
  chapters: [startSec: number, title: string][];
  transcript: [startSec: number, text: string][];
  art: { palette: keyof typeof PALETTES; icon: IconName };
}

export const CUSTOMERS = [
  { name: 'Northwind Freight', aliases: ['Northwind'] },
  { name: 'Helios Energy', aliases: ['Helios'] },
  { name: 'Atlas Retail Bank', aliases: ['Atlas Bank'] },
  { name: 'Verdant Foods', aliases: ['Verdant'] },
];

export const SERVICE_LINES = ['Cloud & Infrastructure'];
export const OFFERS = [
  'Document intelligence',
  'Forecasting and planning',
  'Cloud migration factory',
  'Data platform',
  'Managed cloud operations',
];
export const USE_CASES = [
  'Invoice automation',
  'Demand forecasting',
  'Platform migration',
  'Supply chain visibility',
  'Fraud detection',
  'IT operations',
  'Landing zone',
];

export const VIDEOS: DemoVideo[] = [
  {
    key: 'nw-invoice',
    title: 'How Northwind Freight cut invoice matching from days to minutes',
    section: 'customers',
    serviceLine: 'Data & AI',
    language: 'en',
    customer: 'Northwind Freight',
    offer: 'Document intelligence',
    useCases: ['Invoice automation'],
    durationSec: 142,
    ageDays: 0,
    summary:
      'Northwind Freight received 40,000 supplier invoices a month and matched them by hand. An AI model now reads each invoice, compares it with the purchase order and sends only the exceptions to a person. Matching time fell from three days to eleven minutes.',
    chapters: [
      [0, 'The manual process'],
      [28, 'Reading invoices with AI'],
      [74, 'Matching and exceptions'],
      [111, 'Results after six months'],
    ],
    transcript: [
      [0, 'Every month, Northwind Freight received about forty thousand supplier invoices.'],
      [
        14,
        'Matching each one to a purchase order took a team of six people, and often three days.',
      ],
      [28, 'With Mantu, they trained a model to read every invoice and extract the lines.'],
      [52, 'Each line is compared with the order, the delivery note and the agreed price.'],
      [74, 'Only the exceptions go to a person, with the reason attached.'],
      [96, 'Finance now sees its cash position the same day instead of the following week.'],
      [111, 'After six months, nine invoices in ten are matched without any manual step.'],
    ],
    art: { palette: 'night', icon: 'invoice' },
  },
  {
    key: 'helios-forecast',
    title: 'Helios Energy: forecasting demand with machine learning',
    section: 'customers',
    serviceLine: 'Data & AI',
    language: 'en',
    customer: 'Helios Energy',
    offer: 'Forecasting and planning',
    useCases: ['Demand forecasting'],
    durationSec: 118,
    ageDays: 2,
    summary:
      'Helios Energy needed hourly demand forecasts for 400 sites. A gradient-boosted model fed by weather, calendar and meter data replaced a spreadsheet process and cut forecast error by a third.',
    chapters: [
      [0, 'The forecasting problem'],
      [31, 'Data and features'],
      [66, 'Model and validation'],
      [94, 'Impact on operations'],
    ],
    transcript: [
      [0, 'Helios Energy has to buy power a day ahead, for four hundred sites.'],
      [16, 'The old forecast lived in a spreadsheet and was updated once a week.'],
      [31, 'We combined meter readings, weather and the calendar into one hourly data set.'],
      [48, 'The first model beat the spreadsheet on every site within two weeks.'],
      [66, 'We validated it on a full winter the model had never seen.'],
      [94, 'Forecast error fell by a third, and planners now spend their time on exceptions.'],
    ],
    art: { palette: 'sun', icon: 'bolt' },
  },
  {
    key: 'atlas-cloud',
    title: 'Atlas Retail Bank moves its analytics platform to the cloud',
    section: 'customers',
    serviceLine: 'Cloud & Infrastructure',
    language: 'en',
    customer: 'Atlas Retail Bank',
    offer: 'Cloud migration factory',
    useCases: ['Platform migration'],
    durationSec: 131,
    ageDays: 5,
    summary:
      'Atlas Retail Bank moved 300 reports and a 40 TB warehouse to the cloud in nine months. A repeatable cloud migration plan, strict access controls and a cut-over weekend kept the regulator and the business comfortable.',
    chapters: [
      [0, 'Why the bank moved'],
      [27, 'The migration plan'],
      [64, 'Security and compliance'],
      [103, 'Cut-over and results'],
    ],
    transcript: [
      [0, 'Atlas Retail Bank ran its analytics on hardware that was nine years old.'],
      [27, 'We built a cloud migration plan with waves, owners and a rollback for each wave.'],
      [48, 'Every report was tested against the old platform before it moved.'],
      [64, 'Access is controlled by role, and every query is logged for the auditors.'],
      [90, 'The regulator reviewed the design before the first wave, not after the last.'],
      [103, 'The final cut-over took one weekend, and Monday morning reports ran on time.'],
    ],
    art: { palette: 'deep', icon: 'cloud' },
  },
  {
    key: 'verdant-fr',
    title: 'Verdant Foods : une plateforme de données pour toute la chaîne',
    section: 'customers',
    serviceLine: 'Data & AI',
    language: 'fr',
    customer: 'Verdant Foods',
    offer: 'Data platform',
    useCases: ['Supply chain visibility'],
    durationSec: 107,
    ageDays: 8,
    summary:
      'Verdant Foods voulait suivre ses produits frais de la ferme au rayon. Une plateforme de données commune relie désormais 120 fournisseurs, 9 entrepôts et 340 magasins, et a réduit le gaspillage de 18 %.',
    chapters: [
      [0, 'Le défi de la chaîne du frais'],
      [24, 'Une plateforme de données commune'],
      [61, 'Qualité et traçabilité'],
      [88, 'Résultats'],
    ],
    transcript: [
      [0, 'Chez Verdant Foods, un produit frais perd de la valeur chaque heure.'],
      [24, 'Nous avons relié les données des fournisseurs, des entrepôts et des magasins.'],
      [44, 'Chaque lot a maintenant un parcours visible, de la ferme au rayon.'],
      [61, 'Les alertes qualité arrivent en quelques minutes au lieu de quelques jours.'],
      [88, 'Le gaspillage a baissé de dix-huit pour cent en un an.'],
    ],
    art: { palette: 'lilac', icon: 'leaf' },
  },
  {
    key: 'nw-cloud',
    title: 'Northwind Freight: a zero-downtime move to the cloud',
    section: 'customers',
    serviceLine: 'Cloud & Infrastructure',
    language: 'en',
    customer: 'Northwind Freight',
    offer: 'Cloud migration factory',
    useCases: ['Platform migration'],
    durationSec: 96,
    ageDays: 11,
    summary:
      'Northwind Freight moved its dispatch system to the cloud without stopping a single truck. Traffic switched in 5% steps, with a cloud migration checklist and a rehearsed rollback at every step.',
    chapters: [
      [0, 'A system that cannot stop'],
      [22, 'Moving in small steps'],
      [58, 'The night of the switch'],
    ],
    transcript: [
      [0, 'Dispatch at Northwind Freight runs around the clock, so there is no quiet window.'],
      [22, 'We moved traffic to the new platform five percent at a time.'],
      [40, 'At each step the team compared both systems and could roll back in minutes.'],
      [58, 'On the final night, the last traffic moved and nobody on the road noticed.'],
      [80, 'The cloud migration took eleven weeks, with no unplanned downtime.'],
    ],
    art: { palette: 'violet', icon: 'cloud' },
  },
  {
    key: 'helios-fr',
    title: 'Helios Energy : superviser 400 sites depuis le cloud',
    section: 'customers',
    serviceLine: 'Cloud & Infrastructure',
    language: 'fr',
    customer: 'Helios Energy',
    offer: 'Managed cloud operations',
    useCases: ['IT operations'],
    durationSec: 88,
    ageDays: 14,
    summary:
      'Helios Energy exploite 400 sites de production. Sa supervision, autrefois répartie entre plusieurs centres, tourne sur une plateforme cloud unique, avec des alertes en temps réel et 99,95 % de disponibilité.',
    chapters: [
      [0, 'Quatre centres, quatre outils'],
      [29, 'Une supervision unique'],
      [63, 'Disponibilité et astreinte'],
    ],
    transcript: [
      [0, 'Helios Energy supervisait ses sites depuis quatre centres, avec quatre outils.'],
      [29, 'Tout est maintenant réuni dans une seule plateforme dans le cloud.'],
      [46, 'Les alertes sont classées par impact, pas par ordre d’arrivée.'],
      [63, 'L’équipe d’astreinte voit la cause probable avant même de se connecter.'],
      [78, 'La disponibilité atteint 99,95 pour cent.'],
    ],
    art: { palette: 'dusk', icon: 'bolt' },
  },
  {
    key: 'fraud',
    title: 'Fraud detection with machine learning, in 90 seconds',
    section: 'anonymised',
    serviceLine: 'Data & AI',
    language: 'en',
    offer: 'Forecasting and planning',
    useCases: ['Fraud detection'],
    durationSec: 90,
    ageDays: 18,
    summary:
      'A retail bank cut card-fraud losses by a quarter. A model scores every payment in under 100 milliseconds, and analysts review only the riskiest one percent with the reasons shown.',
    chapters: [
      [0, 'The cost of fraud'],
      [25, 'Scoring every payment'],
      [60, 'Keeping analysts in the loop'],
    ],
    transcript: [
      [0, 'Card fraud costs a bank money twice: the loss, and the customer who leaves.'],
      [25, 'A model now scores every payment in under one hundred milliseconds.'],
      [45, 'Safe payments pass untouched, so honest customers never notice.'],
      [60, 'Analysts review only the riskiest one percent, with the reasons on screen.'],
      [78, 'Losses fell by a quarter in the first six months.'],
    ],
    art: { palette: 'night', icon: 'shield' },
  },
  {
    key: 'rapprochement',
    title: 'Rapprochement des factures, de bout en bout',
    section: 'anonymised',
    serviceLine: 'Data & AI',
    language: 'fr',
    offer: 'Document intelligence',
    useCases: ['Invoice automation'],
    durationSec: 124,
    ageDays: 22,
    summary:
      'Comment une entreprise de transport a automatisé le rapprochement de ses factures : lecture par IA, comparaison avec les commandes, et exceptions traitées par une personne avec le motif joint.',
    chapters: [
      [0, 'Le rapprochement manuel'],
      [30, 'Lecture des factures par IA'],
      [72, 'Gestion des exceptions'],
      [101, 'Gains mesurés'],
    ],
    transcript: [
      [0, 'Chaque mois, des milliers de factures fournisseurs arrivent par courriel.'],
      [30, 'Un modèle lit chaque facture et en extrait les lignes.'],
      [52, 'Les lignes sont comparées à la commande et au bon de livraison.'],
      [72, 'Seules les exceptions sont envoyées à une personne, avec le motif.'],
      [101, 'Neuf factures sur dix passent sans intervention manuelle.'],
    ],
    art: { palette: 'sun', icon: 'invoice' },
  },
  {
    key: 'service-desk',
    title: 'A day with the 24/7 service desk',
    section: 'anonymised',
    serviceLine: 'Cloud & Infrastructure',
    language: 'en',
    offer: 'Managed cloud operations',
    useCases: ['IT operations'],
    durationSec: 76,
    ageDays: 26,
    summary:
      'A behind-the-scenes look at a managed cloud service desk: how tickets are triaged, how incidents are escalated, and how the team hands over between time zones without losing context.',
    chapters: [
      [0, 'Morning handover'],
      [24, 'Triage and escalation'],
      [52, 'Follow the sun'],
    ],
    transcript: [
      [0, 'The day starts with a handover from the team that worked through the night.'],
      [24, 'Every ticket is triaged by impact, then routed to the right specialist.'],
      [40, 'Major incidents open a shared channel within five minutes.'],
      [52, 'Three sites hand over to each other, so someone is always awake.'],
    ],
    art: { palette: 'deep', icon: 'headset' },
  },
  {
    key: 'landing-zone',
    title: 'A cloud landing zone in two weeks',
    section: 'anonymised',
    serviceLine: 'Cloud & Infrastructure',
    language: 'en',
    offer: 'Cloud migration factory',
    useCases: ['Landing zone', 'Platform migration'],
    durationSec: 112,
    ageDays: 30,
    summary:
      'What a ready-to-use cloud landing zone contains: accounts, networking, identity, logging and guardrails. Teams get a secure place to start in two weeks instead of two quarters, a good first step before any cloud migration.',
    chapters: [
      [0, 'What a landing zone is'],
      [26, 'Accounts, network and identity'],
      [63, 'Guardrails and logging'],
      [92, 'From day one to day ten'],
    ],
    transcript: [
      [0, 'A landing zone is the secure place where your first workloads arrive.'],
      [26, 'It sets up accounts, networks and identity before a single application moves.'],
      [48, 'Standard templates mean every team starts from the same safe baseline.'],
      [63, 'Guardrails block risky settings, and every change is logged.'],
      [92, 'Most teams run their first workload by day ten.'],
    ],
    art: { palette: 'lilac', icon: 'layers' },
  },
];

/** Videos that stay in the review queue, for the admin screens. They keep the stock fake-media frames. */
export const REVIEW_VIDEOS = [
  {
    title: 'Warehouse automation: lessons from the first year',
    summary:
      'What a logistics operator learned in the first year of warehouse automation: where robots helped, where people stayed in the loop, and which numbers to track.',
    art: { palette: 'violet' as const, icon: 'gears' as const },
    durationSec: 84,
  },
  {
    title: 'Predictive maintenance for wind farms',
    summary:
      'Sensor data from turbines is turned into a weekly maintenance plan. Crews visit the machines most likely to fail first.',
    art: { palette: 'dusk' as const, icon: 'chart' as const },
    durationSec: 97,
  },
];

/** The short line shown on the library card and the video page, apart from the longer summary. */
export const DESCRIPTIONS: Record<string, string> = {
  'nw-invoice':
    'From three days of manual matching to eleven minutes, with people only on the exceptions.',
  'helios-forecast':
    'Hourly demand forecasts for 400 sites, with a third less error than the spreadsheet.',
  'atlas-cloud':
    'A nine-month move for 300 reports, planned in waves and approved by the regulator.',
  'verdant-fr': 'Une vue unique du frais, de la ferme au rayon, pour 120 fournisseurs.',
  'nw-cloud': 'Dispatch moved to the cloud in 5% steps, without a minute of unplanned downtime.',
  'helios-fr':
    'Une plateforme de supervision unique pour 400 sites, avec 99,95 % de disponibilité.',
  fraud:
    'Every card payment scored in under 100 milliseconds, analysts on the riskiest one percent.',
  rapprochement: 'Lecture par IA, comparaison aux commandes, exceptions traitées par une personne.',
  'service-desk': 'Triage, escalation and handovers across three time zones.',
  'landing-zone': 'Accounts, network, identity and guardrails, ready in two weeks.',
};

export const REVIEW_TRANSCRIPTS: [startSec: number, text: string][][] = [
  [
    [
      0,
      'In the first year of warehouse automation, we automated picking before we automated packing.',
    ],
    [28, 'People stayed in the loop wherever the robots needed judgement.'],
    [56, 'The numbers we track are orders per hour, errors per thousand and idle time.'],
  ],
  [
    [0, 'Every turbine sends vibration and temperature readings every ten seconds.'],
    [34, 'A model turns them into a weekly maintenance plan.'],
    [70, 'Crews visit the machines most likely to fail first.'],
  ],
];
