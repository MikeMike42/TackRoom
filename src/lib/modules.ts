/**
 * Module definitions. Each module maps 1:1 to a Supabase table; every field
 * key is a column name. The generic list/form UI is driven entirely from here,
 * so adding a column to a table and a line below is all it takes to extend
 * the app.
 */

export type FieldType =
  | 'text'
  | 'textarea'
  | 'markdown'
  | 'select'
  | 'date'
  | 'number'
  | 'money'
  | 'boolean'
  | 'tags'
  | 'ref'
  | 'multiref'
  | 'file'

export type Option = { value: string; label: string; tone?: Tone }
export type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info'

export type Field = {
  key: string
  label: string
  type: FieldType
  required?: boolean
  options?: Option[]
  /** For type 'ref': which module the value points at. */
  ref?: ModuleKey
  /** Show only when another field has one of these values. */
  showWhen?: { field: string; in: string[] }
  /** Read-only in the form (filled by the system). */
  readOnly?: boolean
  placeholder?: string
  help?: string
  /** Column in the list table. */
  list?: boolean
  /** Span the full form width. */
  wide?: boolean
}

export type ModuleKey =
  | 'waiver_templates'
  | 'contract_templates'
  | 'lessons'
  | 'lesson_completions'
  | 'calendar_events'
  | 'payments'
  | 'pasture_areas'
  | 'horse_placements'
  | 'horse_links'
  | 'care_providers'
  | 'horse_care'
  | 'condition_items'
  | 'booking_requests'
  | 'work_entries'
  | 'clients'
  | 'horses'
  | 'offerings'
  | 'waivers'
  | 'contracts'
  | 'scripts'
  | 'homework'

export type Module = {
  key: ModuleKey
  table: string
  label: string
  singular: string
  blurb: string
  icon: string
  /** Field used as the record's display name. */
  titleKey: string
  /** Field whose value is rendered as a status pill, if any. */
  statusKey?: string
  /** Field holding a date whose approach matters (dashboard "expiring soon"). */
  expiryKey?: string
  /** Fields used to filter the list. */
  filters?: string[]
  /** Default sort. */
  orderBy: { column: string; ascending: boolean }
  fields: Field[]
  /** Variant presentation of the list. */
  view: 'table' | 'cards'
  /** Hide from the main nav (reached from another module). */
  hidden?: boolean
  /** Fill dependent fields when others change (new records only unless the field is blank). */
  derive?: (values: Record<string, unknown>, ctx: { tables: Partial<Record<ModuleKey, Row[]>>; isNew: boolean }) => Record<string, unknown>
}

const WAIVER_TYPES: Option[] = [
  { value: 'liability', label: 'Liability' },
  { value: 'photo_release', label: 'Photo release' },
  { value: 'medical', label: 'Medical' },
  { value: 'minor_consent', label: 'Minor consent' },
  { value: 'other', label: 'Other' },
]

const LEVELS: Option[] = [
  { value: 'beginner', label: 'Beginner' },
  { value: 'advanced_beginner', label: 'Advanced beginner' },
  { value: 'intermediate', label: 'Intermediate' },
  { value: 'advanced', label: 'Advanced' },
]
const LEVELS_ALL: Option[] = [{ value: 'all', label: 'All levels' }, ...LEVELS]

const DOC_STATUS: Option[] = [
  { value: 'draft', label: 'Draft', tone: 'neutral' },
  { value: 'sent', label: 'Sent', tone: 'info' },
  { value: 'signed', label: 'Signed', tone: 'good' },
  { value: 'expired', label: 'Expired', tone: 'bad' },
]

export const MODULES: Module[] = [
  {
    key: 'waivers',
    table: 'waivers',
    label: 'Waivers',
    singular: 'Waiver',
    blurb: '',
    icon: 'shield',
    titleKey: 'title',
    statusKey: 'status',
    expiryKey: 'expires_on',
    filters: ['status', 'waiver_type'],
    orderBy: { column: 'updated_at', ascending: false },
    view: 'table',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true, list: true },
      { key: 'client_id', label: 'Rider', type: 'ref', ref: 'clients', list: true },
      { key: 'template_id', label: 'Template', type: 'ref', ref: 'waiver_templates' },
      { key: 'waiver_type', label: 'Type', type: 'select', required: true, list: true, options: WAIVER_TYPES },
      { key: 'status', label: 'Status', type: 'select', required: true, list: true, options: DOC_STATUS },
      { key: 'signer_email', label: 'Signer email', type: 'text' },
      { key: 'signed_on', label: 'Signed on', type: 'date', list: true },
      { key: 'expires_on', label: 'Expires on', type: 'date', list: true },
      { key: 'file_path', label: 'Signed PDF (paper copy)', type: 'file', wide: true },
      { key: 'notes', label: 'Notes', type: 'textarea', wide: true },
    ],
  },
  {
    key: 'waiver_templates',
    table: 'waiver_templates',
    label: 'Waiver templates',
    singular: 'Template',
    blurb: '',
    icon: 'shield',
    titleKey: 'name',
    statusKey: 'waiver_type',
    filters: ['waiver_type'],
    orderBy: { column: 'name', ascending: true },
    view: 'cards',
    hidden: true,
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, list: true },
      { key: 'waiver_type', label: 'Type', type: 'select', required: true, list: true, options: WAIVER_TYPES.map((o, i) => ({ ...o, tone: (['good', 'info', 'warn', 'bad', 'neutral'] as Tone[])[i] })) },
      { key: 'valid_days', label: 'Valid for (days)', type: 'number' },
      { key: 'requires_guardian_for_minors', label: 'Guardian must sign for riders under 18', type: 'boolean' },
      { key: 'active', label: 'In use', type: 'boolean' },
      { key: 'body', label: 'Waiver text', type: 'markdown', required: true, wide: true },
    ],
  },
  {
    key: 'contracts',
    table: 'contracts',
    label: 'Contracts',
    singular: 'Contract',
    blurb: '',
    icon: 'file-signature',
    titleKey: 'title',
    statusKey: 'status',
    expiryKey: 'end_date',
    filters: ['contract_type'],
    orderBy: { column: 'updated_at', ascending: false },
    view: 'table',
    derive: (v, { tables, isNew }) => {
      const out = { ...v }
      const client = tables.clients?.find((c) => c.id === v.client_id)
      const offering = tables.offerings?.find((o) => o.id === v.offering_id)
      const horse = tables.horses?.find((h) => h.id === v.horse_id)
      const start = typeof v.start_date === 'string' && v.start_date ? v.start_date : ''
      // Title: Year · Name · Type
      const year = (start || new Date().toISOString()).slice(0, 4)
      const typeLabel = v.contract_type === 'horse_lease' ? `Lease${horse ? ' · ' + String(horse.name) : ''}` : (offering ? String(offering.name) : 'Lesson package')
      const autoTitle = [year, client ? String(client.full_name) : null, typeLabel].filter(Boolean).join(' · ')
      if (isNew || !v.title || String(v.__auto_title ?? '') === String(v.title)) { out.title = autoTitle; out.__auto_title = autoTitle }
      // End = start + 365 days
      if (start && (isNew || !v.end_date || v.__auto_end === v.end_date)) { const d = new Date(start + 'T00:00:00'); d.setDate(d.getDate() + 365); const iso = d.toISOString().slice(0, 10); out.end_date = iso; out.__auto_end = iso }
      // Amount from the package price
      if (offering && offering.price !== null && offering.price !== undefined && (isNew || v.amount === '' || v.amount === null || v.amount === undefined || String(v.__auto_amount ?? '') === String(v.amount))) { out.amount = offering.price; out.__auto_amount = offering.price }
      if (!v.billing) out.billing = 'one_time'
      // Default template: the active one for this type
      if (!v.template_id) { const t = tables.contract_templates?.find((x) => x.contract_type === v.contract_type && x.active !== false); if (t) out.template_id = t.id }
      return out
    },
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true, list: true },
      {
        key: 'contract_type', label: 'Type', type: 'select', required: true, list: true,
        options: [
          { value: 'lesson_package', label: 'Lesson package' },
          { value: 'horse_lease', label: 'Horse lease' },
        ],
      },
      { key: 'client_id', label: 'Client', type: 'ref', ref: 'clients', list: true, required: true },
      { key: 'offering_id', label: 'Package', type: 'ref', ref: 'offerings', showWhen: { field: 'contract_type', in: ['lesson_package'] } },
      { key: 'horse_id', label: 'Horse', type: 'ref', ref: 'horses', list: true, showWhen: { field: 'contract_type', in: ['horse_lease'] } },
      { key: 'template_id', label: 'Template', type: 'ref', ref: 'contract_templates' },
      // Status is derived (draft → sent → signed → expired); kept for the list pill only.
      {
        key: 'status', label: 'Status', type: 'select', list: true, readOnly: true,
        options: [
          { value: 'draft', label: 'Draft', tone: 'neutral' },
          { value: 'sent', label: 'Sent', tone: 'info' },
          { value: 'signed', label: 'Signed', tone: 'good' },
          { value: 'active', label: 'Signed', tone: 'good' },
          { value: 'expired', label: 'Expired', tone: 'bad' },
          { value: 'cancelled', label: 'Cancelled', tone: 'warn' },
        ],
      },
      { key: 'start_date', label: 'Starts', type: 'date', list: true },
      { key: 'end_date', label: 'Ends', type: 'date', list: true },
      { key: 'amount', label: 'Amount', type: 'money' },
      {
        key: 'billing', label: 'Billing', type: 'select',
        options: [
          { value: 'one_time', label: 'One time' },
          { value: 'monthly', label: 'Monthly' },
          { value: 'per_lesson', label: 'Per lesson' },
        ],
      },
      { key: 'paid_override', label: 'Amount paid (override)', type: 'money' },
      { key: 'terms', label: 'Additional terms', type: 'textarea', wide: true },
      { key: 'file_path', label: 'Signed PDF (paper copy)', type: 'file', wide: true },
    ],
  },
  {
    key: 'contract_templates',
    table: 'contract_templates',
    label: 'Contract templates',
    singular: 'Template',
    blurb: '',
    icon: 'file-signature',
    titleKey: 'name',
    statusKey: 'contract_type',
    filters: ['contract_type'],
    orderBy: { column: 'name', ascending: true },
    view: 'cards',
    hidden: true,
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, list: true },
      {
        key: 'contract_type', label: 'Type', type: 'select', required: true, list: true,
        options: [
          { value: 'lesson_package', label: 'Lesson package', tone: 'good' },
          { value: 'horse_lease', label: 'Horse lease', tone: 'info' },
        ],
      },
      { key: 'active', label: 'In use', type: 'boolean' },
      { key: 'body', label: 'Contract text', type: 'markdown', required: true, wide: true, help: 'Fields: {{client}} {{client_email}} {{package}} {{horse}} {{lessons}} {{lesson_length}} {{amount}} {{start}} {{end}} {{billing}} {{terms}} {{business}} {{today}}' },
    ],
  },
  {
    key: 'offerings',
    table: 'offerings',
    label: 'Offerings',
    singular: 'Offering',
    blurb: '',
    icon: 'layers',
    titleKey: 'name',
    statusKey: 'category',
    filters: ['category', 'level'],
    orderBy: { column: 'sort_order', ascending: true },
    view: 'cards',
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, list: true },
      {
        key: 'category', label: 'Category', type: 'select', required: true, list: true,
        options: [
          { value: 'lesson_package', label: 'Lesson package', tone: 'good' },
          { value: 'private_lesson', label: 'Private lesson', tone: 'info' },
          { value: 'group_lesson', label: 'Group lesson', tone: 'info' },
          { value: 'workshop', label: 'Workshop', tone: 'warn' },
          { value: 'clinic', label: 'Clinic', tone: 'warn' },
          { value: 'camp', label: 'Camp', tone: 'warn' },
          { value: 'other', label: 'Other', tone: 'neutral' },
        ],
      },
      { key: 'level', label: 'Level', type: 'select', options: LEVELS_ALL, list: true },
      { key: 'lessons_included', label: 'Lessons included', type: 'number' },
      { key: 'duration_minutes', label: 'Lesson length (min)', type: 'number' },
      { key: 'price', label: 'Price', type: 'money', list: true },
      { key: 'validity_days', label: 'Valid for (days)', type: 'number' },
      { key: 'active', label: 'Currently offered', type: 'boolean' },
      { key: 'description', label: 'Description', type: 'markdown', wide: true },
    ],
  },
  {
    key: 'scripts',
    table: 'scripts',
    label: 'Scripts',
    singular: 'Script',
    blurb: '',
    icon: 'message',
    titleKey: 'title',
    statusKey: 'channel',
    filters: ['channel'],
    orderBy: { column: 'updated_at', ascending: false },
    view: 'cards',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true, list: true },
      {
        key: 'channel', label: 'Channel', type: 'select', required: true, list: true,
        options: [
          { value: 'email', label: 'Email', tone: 'info' },
          { value: 'text', label: 'Text', tone: 'good' },
          { value: 'youtube', label: 'YouTube', tone: 'warn' },
        ],
      },
      { key: 'purpose', label: 'When it goes out', type: 'text', list: true },
      { key: 'subject', label: 'Subject line', type: 'text', showWhen: { field: 'channel', in: ['email'] }, wide: true },
      { key: 'body', label: 'Script', type: 'textarea', required: true, wide: true },
      { key: 'tags', label: 'Tags', type: 'tags', wide: true },
    ],
  },
  {
    key: 'homework',
    table: 'homework',
    label: 'Homework',
    singular: 'Assignment',
    blurb: '',
    icon: 'book',
    titleKey: 'title',
    statusKey: 'kind',
    filters: ['kind', 'offering_id', 'level'],
    orderBy: { column: 'updated_at', ascending: false },
    view: 'cards',
    fields: [
      { key: 'title', label: 'Title', type: 'text', required: true, list: true },
      {
        key: 'kind', label: 'Kind', type: 'select', required: true, list: true,
        options: [
          { value: 'homework', label: 'Homework', tone: 'good' },
          { value: 'worksheet', label: 'Worksheet', tone: 'info' },
          { value: 'reading', label: 'Reading', tone: 'neutral' },
          { value: 'quiz', label: 'Quiz', tone: 'warn' },
        ],
      },
      { key: 'offering_id', label: 'Course', type: 'ref', ref: 'offerings', list: true },
      { key: 'level', label: 'Level', type: 'select', options: LEVELS_ALL },
      { key: 'estimated_minutes', label: 'Estimated time (min)', type: 'number' },
      { key: 'body', label: 'Content', type: 'markdown', wide: true },
      { key: 'file_path', label: 'Attached PDF', type: 'file', wide: true },
    ],
  },
  {
    key: 'clients',
    table: 'clients',
    label: 'Riders',
    singular: 'Rider',
    blurb: '',
    icon: 'user',
    titleKey: 'full_name',
    statusKey: 'rider_level',
    filters: ['rider_level'],
    orderBy: { column: 'full_name', ascending: true },
    view: 'table',
    fields: [
      { key: 'full_name', label: 'Name', type: 'text', required: true, list: true },
      { key: 'email', label: 'Email', type: 'text', list: true },
      { key: 'phone', label: 'Phone', type: 'text', list: true },
      { key: 'rider_level', label: 'Level', type: 'select', options: LEVELS, list: true },
      { key: 'date_of_birth', label: 'Date of birth', type: 'date' },
      { key: 'guardian_name', label: 'Parent / guardian', type: 'text' },
      { key: 'emergency_contact', label: 'Emergency contact', type: 'text' },
      { key: 'calendar_aliases', label: 'Also appears on the calendar as', type: 'tags', wide: true },
      { key: 'approved_horse_ids', label: 'Approved horses', type: 'multiref', ref: 'horses', wide: true },
      { key: 'notes', label: 'Notes', type: 'textarea', wide: true },
    ],
  },
  {
    key: 'horses',
    table: 'horses',
    label: 'Horses',
    singular: 'Horse',
    blurb: '',
    icon: 'horse',
    titleKey: 'name',
    statusKey: 'lease_status',
    filters: ['lease_status'],
    orderBy: { column: 'name', ascending: true },
    view: 'table',
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, list: true },
      { key: 'breed', label: 'Breed', type: 'text', list: true },
      { key: 'age', label: 'Age', type: 'number', list: true },
      { key: 'height_hands', label: 'Height (hh)', type: 'number', list: true },
      {
        key: 'lease_status', label: 'Status', type: 'select', required: true, list: true,
        options: [
          { value: 'available', label: 'Available', tone: 'good' },
          { value: 'leased', label: 'Leased', tone: 'info' },
          { value: 'lesson_only', label: 'Lesson only', tone: 'neutral' },
          { value: 'retired', label: 'Retired', tone: 'warn' },
        ],
      },
      { key: 'temperament', label: 'Temperament', type: 'text' },
      { key: 'notes', label: 'Notes', type: 'textarea', wide: true },
    ],
  },
]

/** Internal tables loaded into the store but without a generic page. */
export const INTERNAL_TABLES: { key: ModuleKey; table: string; titleKey: string; orderBy: { column: string; ascending: boolean } }[] = [
  { key: 'lessons', table: 'lessons', titleKey: 'name', orderBy: { column: 'sort_order', ascending: true } },
  { key: 'lesson_completions', table: 'lesson_completions', titleKey: 'id', orderBy: { column: 'completed_on', ascending: false } },
  { key: 'calendar_events', table: 'calendar_events', titleKey: 'title', orderBy: { column: 'starts_at', ascending: false } },
  { key: 'payments', table: 'payments', titleKey: 'id', orderBy: { column: 'paid_on', ascending: false } },
  { key: 'pasture_areas', table: 'pasture_areas', titleKey: 'name', orderBy: { column: 'created_at', ascending: true } },
  { key: 'horse_placements', table: 'horse_placements', titleKey: 'id', orderBy: { column: 'effective_from', ascending: true } },
  { key: 'horse_links', table: 'horse_links', titleKey: 'id', orderBy: { column: 'created_at', ascending: true } },
  { key: 'care_providers', table: 'care_providers', titleKey: 'name', orderBy: { column: 'sort_order', ascending: true } },
  { key: 'horse_care', table: 'horse_care', titleKey: 'id', orderBy: { column: 'done_on', ascending: false } },
  { key: 'condition_items', table: 'condition_items', titleKey: 'label', orderBy: { column: 'sort_order', ascending: true } },
  { key: 'booking_requests', table: 'booking_requests', titleKey: 'id', orderBy: { column: 'starts_at', ascending: true } },
  { key: 'work_entries', table: 'work_entries', titleKey: 'id', orderBy: { column: 'worked_on', ascending: false } },
]

export const moduleByKey = (key: string) => MODULES.find((m) => m.key === key)

export type Row = Record<string, unknown> & {
  id: string
  created_at?: string
  updated_at?: string
  created_by?: string | null
  updated_by?: string | null
}
