/**
 * The built-in product guide for the assistant (D142). Static text that goes into
 * the assistant's system prompt, so a how-to question is answered with no
 * tool call (one model call in total). Written from the real app: the web
 * routes, the sidebar (apps/web/components/app-shell.tsx), the permission
 * table (packages/shared/src/permissions.ts), docs/USER-GUIDE.md and the
 * decisions log. Nothing here may describe a feature the code does not have.
 *
 * tests/ai/product-guide.test.ts fails if a sidebar item is missing from
 * GUIDE_MODULES, if a module here has no page in the web app, or if the
 * guide grows past its size budget.
 */
import { AI_ASSISTANT_NAME } from '@growspark/shared';

export interface GuideModule {
  /** Exactly the sidebar label. */
  name: string;
  /** The web route (must have a page). */
  path: string;
  who: 'Everyone' | 'Admin only' | 'Everyone (Staff see only My profile)';
  what: string;
  /** Short how-tos: "Task: steps". */
  howTo: string[];
}

export const GUIDE_MODULES: readonly GuideModule[] = [
  {
    name: 'Home',
    path: '/',
    who: 'Everyone',
    what: 'Dashboard: 9 key numbers (leads created, qualified, active, open deals, open pipeline value, weighted value, won revenue, win rate, overdue tasks), 4 charts (leads by source, leads by status, pipeline by stage, monthly won revenue) and recent activity. Pick a date range (This month, Last 30 days, Custom) and All or Mine. Open deals and pipeline value are always "right now".',
    howTo: [],
  },
  {
    name: 'Today',
    path: '/today',
    who: 'Everyone',
    what: 'What needs attention today: Overdue, Tasks due today, Meetings this week, New leads, Deals closing soon (next 14 days), Deals with no next activity, Recently updated deals, and Hot leads needing attention. Mine (default) or All.',
    howTo: ['Finish a task: click Complete on its row. Plan the next step: Add follow-up.'],
  },
  {
    name: 'My Tasks',
    path: '/tasks',
    who: 'Everyone',
    what: 'Tasks, calls and meetings. Tabs Open, Overdue (due before today), Done. "Assigned to" shows yours by default, Everyone, or one colleague. Filters for type, priority and due dates. Complete or Cancel from the list.',
    howTo: [
      'Add a task: open the lead, company, contact or deal > Timeline tab > Add activity > pick Task, Call, Meeting or Note > subject, due date, assignee > Save activity.',
      `Or ask ${AI_ASSISTANT_NAME}, e.g. "add a follow-up task for tomorrow" on a lead or deal page: check the card, then Create task.`,
    ],
  },
  {
    name: 'Leads',
    path: '/leads',
    who: 'Everyone',
    what: `Possible customers before they are qualified. List with search, filters (status, source, priority, owner, created date, score band, quick filters Needs attention / Going cold / Stale score), sortable Score column, Archived view, Download CSV and Import CSV. A lead page has Overview, Timeline and History tabs, a Lead score card and Draft with ${AI_ASSISTANT_NAME}.`,
    howTo: [
      'Add a lead: Leads > Add lead > first name, company name, and an email or phone > Add lead. A yellow "This might already exist" box is only a warning.',
      'Change status: lead page > Overview > Change status > New, Contacted, Qualified or Unqualified.',
      'Convert a lead: set it to Qualified first > Convert > link or create the Company > link or create the Contact > keep "Create a deal" on (name, value, close date) > Convert lead. The lead stays, marked Converted.',
      'Import leads: Leads > Import CSV > choose the file (CSV, up to 1 MB and 1,000 rows) > match the columns (one must be Company) > Check rows > Import N leads. Skipped rows can be downloaded.',
      'Assign an owner: Edit > Owner > Save changes. The new owner gets a notification.',
    ],
  },
  {
    name: 'Companies',
    path: '/companies',
    who: 'Everyone',
    what: 'Organisations you sell to. Only the name is required. A company page has Overview, Contacts, Deals, Quotations and Timeline tabs, and you can add a contact, deal or quotation from them.',
    howTo: ['Add a company: Companies > Add company > Company name (More details for the rest) > Add company.'],
  },
  {
    name: 'Contacts',
    path: '/contacts',
    who: 'Everyone',
    what: 'People at a company. Needs a first name, a company and an email or phone. Import CSV creates missing companies.',
    howTo: ['Add a contact: Contacts > Add contact > first name, pick the Company, email or phone > Add contact.'],
  },
  {
    name: 'Deals',
    path: '/deals',
    who: 'Everyone',
    what: 'Sales opportunities with a value, shown as a List or a Board (one column per open stage). A deal page shows stage, value, probability, weighted value, expected close, owner, contacts and stage history.',
    howTo: [
      'Add a deal: Deals > Add deal > name, company, stage, value, owner, expected close date > Add deal.',
      'Move a deal stage: on the Board drag the card, or use its Move to... button; or on the deal page use Move stage. Every move is kept in Stage history.',
      'Close a deal: Close as Won, or Close as Lost with a lost reason. Closed deals are read-only; Reopen sends one back to the first stage.',
    ],
  },
  {
    name: 'Quotations',
    path: '/quotations',
    who: 'Everyone',
    what: 'Priced quotations (numbers like Q-2026-0001) with a GST rate per line, Tax inclusive or exclusive prices, a PDF, and statuses Draft > Sent > Accepted or Rejected (a Sent one past Valid until becomes Expired). Only drafts can be edited; Duplicate makes a new draft.',
    howTo: [
      'Create a quotation: Quotations > New quotation (or from a company or deal) > company, contact, optional deal > line items (description, qty, unit price, optional discount %, GST %) > choose Tax exclusive or inclusive > Create quotation.',
      'Send it: Mark as sent, then Download PDF and send it yourself. Accepting one linked to an open deal offers to mark the deal Won.',
    ],
  },
  {
    name: 'Form submissions',
    path: '/form-submissions',
    who: 'Everyone',
    what: 'Inbox of the website contact form. Each submission is stored as received and normally creates a lead with source Website (none if it has no email or phone: Rejected). Bots are marked Spam. Filter by status, form type and date; Mark as spam also archives its lead.',
    howTo: [],
  },
  {
    name: 'Reports',
    path: '/reports',
    who: 'Everyone',
    what: 'Ready-made reports with the same date range and All/Mine controls as Home: Pipeline by stage, Lead sources and conversion, Sales performance by owner, Quotations summary, Overdue tasks by assignee, each with a Total row and Download CSV; plus Lead quality (score bands by source). Numbers match Home.',
    howTo: [],
  },
  {
    name: 'Users',
    path: '/users',
    who: 'Admin only',
    what: 'Manage who can sign in. No public sign-up and no email invitations.',
    howTo: [
      'Add a user: Users > New user > name, email, role (Admin or Staff), initial password (10+ characters) > Create user, then give them the password yourself.',
      'Forgotten password: an Admin uses Reset password. Deactivate signs a person out at once; the last active Admin cannot be removed.',
    ],
  },
  {
    name: 'API Keys',
    path: '/settings/api-keys',
    who: 'Admin only',
    what: 'Keys the website uses to send form submissions in. The full key is shown once only. Rotate issues a new key and stops the old one; Revoke stops it for good.',
    howTo: [],
  },
  {
    name: 'Audit Log',
    path: '/settings/audit-log',
    who: 'Admin only',
    what: 'Who changed what and when (users, archives, conversions, deal outcomes, quotations, settings, imports, API keys, scores). One search box finds events in plain words (an action like "lead scored", a record type like "API keys", a person, a record id or a detail such as "task"); every word must match. The person and date filters narrow it further. Never shows passwords or keys. A second tab, AI usage, shows AI calls by feature (today and last 7 days), failed or blocked calls, assistant ratings and the limits.',
    howTo: [],
  },
  {
    name: 'Settings',
    path: '/settings',
    who: 'Everyone (Staff see only My profile)',
    what: 'My profile (your details, Change password) for everyone. Admins also get Organisation (name, GSTIN, address and contacts printed on quotation PDFs; INR and India time are fixed), Lead sources (add, rename, deactivate, reorder; Website, Manual and Import are fixed), Pipeline stages (add, rename, probability, reorder, delete only if never used; Won and Lost stay last).',
    howTo: ['Change your password: Settings > My profile > Change password. You are signed out on other devices.'],
  },
];

const OTHER_SECTIONS = `ABOUT THE APP
Grow Spark Sales & CRM is the sales team's web app: website form submission > lead > company and contact > deal > quotation > Won or Lost > reports. Amounts are in rupees (INR); dates use India time.

ROLES
Two roles. Admin can do everything. Staff (Staff Executive) can do all sales work and see every record, but not Users, API Keys, Audit Log or the admin parts of Settings. "Owner" shows who is responsible; it does not hide a record. If a person cannot see a module, their role does not include it: an Admin can help. Roles are fixed; there is no screen to edit permissions.

EVERYWHERE
- Search box in the top bar (Ctrl+K or /): leads, contacts, companies, deals, quotations.
- Bell (top right): your own in-app notifications (assignments, new form submissions, quotations accepted or rejected, tasks due or overdue). No emails are sent.
- Filters stay in the web address, so you can bookmark a filtered list. Download CSV exports exactly what the filters show.
- Archive vs delete: nothing is deleted. Archive hides a record; switch the list to Archived and click Restore to bring it back. Users are deactivated, not deleted.
- Your name (top right): Light, Dark or System theme, and Log out.

LEAD STATUSES
New (just arrived), Contacted (you reached out), Qualified (a real opportunity; only Qualified leads can be converted), Unqualified (not a fit; always Cold), Converted (turned into a company, contact and usually a deal).

DEAL STAGES (default; an Admin can change them)
Qualification 10%, Needs Analysis 25%, Proposal 50%, Negotiation 75%, then Won 100% or Lost 0%. Weighted value = value x probability.

LEAD SCORE
Score 0-100 on the lead page: Hot 70-100, Warm 40-69, Cold 0-39. It is a rules score from the lead's details (contact details, company details, enquiry detail, source, recent activity, status) plus a small AI adjustment of -15 to +15. Indicative, not a guarantee; reasons are shown. "Rules only" means AI did not contribute. Click Score with AI or Rescore; it never runs by itself. Override: Set priority > choose Hot, Warm or Cold > give a reason; Clear removes it. On the Leads list tick leads > Score with AI, or Score N unscored leads. Converted and archived leads are not scored.

AI FEATURES (only when AI is switched on)
- Draft with ${AI_ASSISTANT_NAME} (lead and deal pages): New follow-up, or Reply to customer (paste their message; contact details are removed first). Email or WhatsApp, a purpose, tone and language (English, Tamil or Hindi), three subject suggestions, quick edits (Shorter, More formal, Friendlier, Add urgency, or Change it to...), saved templates, Copy, Open in mail or WhatsApp, Log as activity, and a suggested next follow-up date that becomes a task only when you confirm. The CRM never sends anything.
- Lead scoring: see LEAD SCORE.
- ${AI_ASSISTANT_NAME} (this assistant): the Ask ${AI_ASSISTANT_NAME} button in the top bar, the floating button at the bottom right (on a lead or deal page it says "Ask about this lead/deal"), or Ctrl+J (Cmd+J on a Mac). Answers questions about your CRM data and how to use the app, with a table or a small chart when it helps (Show data lists the numbers) and suggested next questions. On a lead or deal page, "Catch me up" summarises its status, latest activities, open tasks, quotation and a next step. It can prepare a follow-up task: a card shows the title and date to edit, and nothing is saved until you click Create task. It never changes anything else; for other changes it tells you where to go. The microphone (Chrome or Edge) types what you say in English, Hindi or Tamil; you still press Send. Thumbs up or down rates an answer (only the rating is kept, never your question).

NOT IN THIS VERSION
No forgot-password email, no emails at all, no product catalogue, no Excel import (save as CSV), no custom fields or saved filters, no PDF reports, no calendar view, no bulk edit or bulk reassign (only bulk AI scoring), no notification settings.`;

function renderModule(module: GuideModule): string {
  const lines = [`${module.name} (${module.who}): ${module.what}`];
  for (const how of module.howTo) lines.push(`  - ${how}`);
  return lines.join('\n');
}

export const PRODUCT_GUIDE = `${OTHER_SECTIONS.split('\n\n')[0]}

MODULES (sidebar)
${GUIDE_MODULES.map(renderModule).join('\n')}

${OTHER_SECTIONS.split('\n\n').slice(1).join('\n\n')}`;
