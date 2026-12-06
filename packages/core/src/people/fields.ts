/**
 * Clients and contacts as the Kunstlijn vault stores them: plain notes with Dutch
 * frontmatter keys, so the vault's Bases and anyone editing a note by hand keep working.
 * The option values are data, written into notes, so they stay Dutch and are not translated.
 */

import type { MessageKey } from '../i18n'
import { LOG_HEADING } from './activity'

/** Marks a note as a client: a school or other organisation we sell to. Usually its project note. */
export const CLIENT_FLAG = 'pm-client'
/** Marks a note as a contact: anyone we keep a relationship with. */
export const CONTACT_FLAG = 'pm-contact'
/** Marks a note as an org: an organisation we know people at but do not sell to. Its project note. */
export const ORG_FLAG = 'pm-org'
/** The colour a new org's project gets, so orgs stand apart from clients and other projects. */
export const ORG_COLOR = '#4f9a8f'

/** The pipeline, one phase per meeting milestone of the vault's client pipeline. */
export const PHASES = [
  '0. Voorbereiding',
  '1. Kennismaking',
  '2. Pilot-akkoord',
  '3. Verdieping',
  '4. Pilot',
  '5. Evaluatie & beslissing',
  '6. Uitrol & ambassadeur'
] as const
export const PHASE_ON_HOLD = 'On hold'
export const PHASE_LOST = 'Verloren'
/** Every value `fase` can take: the pipeline, then the two ways out of it. */
export const ALL_PHASES: readonly string[] = [...PHASES, PHASE_ON_HOLD, PHASE_LOST]

export const CLIENT_TYPES = ['Kunstacademie', 'Muziekschool', 'Privé groot', 'Privé klein', 'Andere']
export const ORG_TYPES = ['Bedrijf', 'Overheid', 'Vzw', 'Onderwijs', 'Netwerk', 'Andere']
export const FUNCTIONS = ['Directie', 'Coördinator', 'Leerkracht', 'Secretariaat', 'IT', 'Andere']
export const DECISION_ROLES = ['Beslisser', 'Beïnvloeder', 'Gebruiker', 'Ambassadeur']
export const NETWORK_KINDS = ['Connector', 'Adviseur', 'Expert', 'Partner', 'Investeerder', 'Mentor', 'Andere']
export const RELATIONS = ['Vriend', 'Familie', 'Kennis', 'Ex-collega', 'Zakelijk']
export const NETWORK_STATUSES = ['Nieuw', 'Gecontacteerd', 'In gesprek', 'Actief', 'On hold']
export const HELPS_WITH = ['Pedagogiek', 'Techniek', 'Financiering', 'Juridisch', 'Marketing', 'Sales', 'Andere']
export const INTRO_STATUSES = ['Te vragen', 'Gevraagd', 'Beloofd', 'Gebeurd', 'Niet mogelijk']

export type FieldKind =
  /** One line of text. */
  | 'text'
  | 'number'
  | 'date'
  /** A time of day, `HH:MM`. */
  | 'time'
  | 'url'
  | 'email'
  | 'phone'
  /** One of `options`. */
  | 'select'
  /** Any of `options`, stored as a list. */
  | 'multi'
  /** The two of us: links to person notes in the people folder, stored as a list. */
  | 'team'
  /** A client, as a link, or free text for an organisation that is not one. */
  | 'organisation'
  /** Contacts, as links, or free text, stored as a list. */
  | 'contacts'
  /** One contact or team member, as a link, or free text. */
  | 'person'

export interface FieldSpec {
  key: string
  label: MessageKey
  kind: FieldKind
  options?: readonly string[]
  /** Shown beside the label where rows carry icons, as in the task editor. */
  icon?: string
}

export interface FieldGroup {
  heading: MessageKey
  fields: FieldSpec[]
}

export const CLIENT_FIELD_GROUPS: FieldGroup[] = [
  {
    heading: 'people.group.client',
    fields: [
      { key: 'klanttype', label: 'people.field.klanttype', kind: 'select', options: CLIENT_TYPES },
      { key: 'opvolging', label: 'people.field.opvolging', kind: 'team' },
      { key: 'aantal_leerlingen', label: 'people.field.aantal_leerlingen', kind: 'number' },
      { key: 'huidige_software', label: 'people.field.huidige_software', kind: 'text' },
      { key: 'gemeente', label: 'people.field.gemeente', kind: 'text' },
      { key: 'officiele_naam', label: 'people.field.officiele_naam', kind: 'text' },
      { key: 'adres', label: 'people.field.adres', kind: 'text' },
      { key: 'website', label: 'people.field.website', kind: 'url' },
      { key: 'via', label: 'people.field.via', kind: 'person' }
    ]
  },
  {
    heading: 'people.group.pipeline',
    fields: [
      { key: 'start', label: 'people.field.start', kind: 'date' },
      { key: 'pilot-akkoord', label: 'people.field.pilot-akkoord', kind: 'date' },
      { key: 'verloren_reden', label: 'people.field.verloren_reden', kind: 'text' }
    ]
  }
]

export const CONTACT_FIELD_GROUPS: FieldGroup[] = [
  {
    heading: 'people.group.reach',
    fields: [
      { key: 'gsm', label: 'people.field.gsm', kind: 'phone' },
      { key: 'email', label: 'people.field.email', kind: 'email' },
      { key: 'linkedin', label: 'people.field.linkedin', kind: 'url' }
    ]
  },
  {
    heading: 'people.group.work',
    fields: [
      { key: 'organisatie', label: 'people.field.organisatie', kind: 'organisation' },
      { key: 'functie', label: 'people.field.functie', kind: 'select', options: FUNCTIONS },
      { key: 'rol_beslissing', label: 'people.field.rol_beslissing', kind: 'select', options: DECISION_ROLES }
    ]
  },
  {
    heading: 'people.group.network',
    fields: [
      { key: 'soort', label: 'people.field.soort', kind: 'select', options: NETWORK_KINDS },
      { key: 'relatie', label: 'people.field.relatie', kind: 'select', options: RELATIONS },
      { key: 'status', label: 'people.field.status', kind: 'select', options: NETWORK_STATUSES },
      { key: 'helpt_met', label: 'people.field.helpt_met', kind: 'multi', options: HELPS_WITH },
      { key: 'kan_introduceren_bij', label: 'people.field.kan_introduceren_bij', kind: 'contacts' },
      { key: 'intro_status', label: 'people.field.intro_status', kind: 'select', options: INTRO_STATUSES }
    ]
  },
  {
    heading: 'people.group.followUp',
    fields: [
      { key: 'opvolging', label: 'people.field.opvolging', kind: 'team' },
      { key: 'via', label: 'people.field.via', kind: 'person' },
      { key: 'eerste_contact', label: 'people.field.eerste_contact', kind: 'date' }
    ]
  }
]

/**
 * What links a task to people. A task with attendees is a meeting. `contacten` names who a
 * task is about; `assignees` stays for the two of us, who do the work.
 */
export const TASK_LINK_FIELDS: FieldSpec[] = [
  { key: 'klant', label: 'people.field.klant', kind: 'organisation', icon: 'school' },
  { key: 'aanwezigen', label: 'people.field.aanwezigen', kind: 'contacts', icon: 'users-round' },
  { key: 'contacten', label: 'people.field.contacten', kind: 'contacts', icon: 'contact' }
]

/**
 * When a meeting starts and how long it takes, next to its date (`due`). A meeting pulled
 * from the calendar also keeps the event's id and a fingerprint of what it took from it.
 */
export const MEETING_FIELDS: FieldSpec[] = [
  { key: 'tijd', label: 'people.field.tijd', kind: 'time', icon: 'clock' },
  { key: 'duur', label: 'people.field.duur', kind: 'number', icon: 'timer' }
]
export const CALENDAR_ID_KEY = 'gcal_id'
export const CALENDAR_STAMP_KEY = 'gcal_stamp'

/** The keys a new contact note starts with, in order, so its properties read like the old templates. */
export const CONTACT_KEYS = CONTACT_FIELD_GROUPS.flatMap((group) => group.fields.map((field) => field.key)).filter(
  (key, i, all) => all.indexOf(key) === i
)

export const CLIENT_KEYS = ['fase', ...CLIENT_FIELD_GROUPS.flatMap((group) => group.fields.map((field) => field.key))]

export const ORG_FIELD_GROUPS: FieldGroup[] = [
  {
    heading: 'people.group.org',
    fields: [
      { key: 'orgtype', label: 'people.field.orgtype', kind: 'select', options: ORG_TYPES },
      { key: 'opvolging', label: 'people.field.opvolging', kind: 'team' },
      { key: 'gemeente', label: 'people.field.gemeente', kind: 'text' },
      { key: 'officiele_naam', label: 'people.field.officiele_naam', kind: 'text' },
      { key: 'adres', label: 'people.field.adres', kind: 'text' },
      { key: 'website', label: 'people.field.website', kind: 'url' },
      { key: 'via', label: 'people.field.via', kind: 'person' }
    ]
  }
]

export const ORG_KEYS = ORG_FIELD_GROUPS.flatMap((group) => group.fields.map((field) => field.key))

/** The sections a new contact note's body starts with: the CRM and PRM templates merged. */
export const CONTACT_BODY = [
  '## Wie is dit',
  '',
  '## Waarvoor belangrijk',
  '',
  '## Noden & pijnpunten',
  '',
  '## Zaken om op te letten',
  '',
  `## ${LOG_HEADING}`,
  '',
  '## Notities',
  ''
].join('\n')
