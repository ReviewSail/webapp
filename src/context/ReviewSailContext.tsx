import { createContext, useContext, useState, useMemo, useCallback, useRef, ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../integrations/supabase/client';
import { useAuth } from './AuthContext';
import { readFunctionError } from '../lib/functionError';
import { runGuestImport, emptyImportResult, type BulkImportRow, type BulkImportResult } from '../lib/guestImport';
export type { BulkImportRow, BulkImportResult } from '../lib/guestImport';
import { checkoutOutcome } from '../lib/checkoutOutcome';
import { saveInternalFeedbackNote } from '../lib/feedbackNote';
import { readSendOutcome, type SendOutcome } from '../lib/sendOutcome';
import { fetchAllPages } from '../lib/pagedFetch';
import { propertyToday } from '../lib/timezones';
import { deletePropertyPhoto, preparePropertyPhoto, propertyPhotoUrl, savePropertyPhoto } from '../lib/propertyPhoto';
import { maySwitchProperty } from '../lib/propertySwitchGuard';
import type { DigestSetting } from '../types/reviewSail';
import type { GuestFormValues } from '../lib/guestForm';
import { readBookingSites, type BookingSite } from '../lib/bookingSites';
import { readPlaceKind, type PlaceKind } from '../lib/mapListings';
import { standardText } from '../../supabase/functions/process-reviews/textRules';
import { hasPlan } from '../lib/plan';
import { saveProblem } from '../lib/hostWording';
import { readSendingLimits, type SendingLimits } from '../lib/sendingLimits';
import { EMAIL_WORDING } from '../../supabase/functions/process-reviews/inviteEmail';

export type { DigestSetting } from '../types/reviewSail';

export type Location = {
  id: string;
  name: string;
  googlePlaceUrl: string;
  publicHelpSlug?: string | null;
  /** The secret code in the guest details link (/stay/:code). */
  guestLinkCode?: string | null;
  templateText?: string;
  smsTemplateText?: string;
  smsReminderText?: string;
  /** The host's own check-in wording; empty for the standard one. */
  checkinText?: string;
  timezone: string;
  enableEmail: boolean;
  enableSms: boolean;
  /** The sender name the host asked for. Texts use it once ReviewSail approved it; until then "ReviewSail". */
  smsSenderName?: string | null;
  /** ReviewSail's answer, for the sender and property name it was asked about. */
  senderApproval?: { senderName: string; propertyName: string; state: 'waiting' | 'approved' | 'refused' } | null;
  midstayEnabled: boolean;
  /** Day of the stay the check-in goes out on; day 1 is the arrival day. */
  midstayDay: number;
  checkinSchedule?: 'both' | 'arrival' | 'day2' | null;
  usualArrival?: string;
  /** 'HH:MM'. The private note goes 3 hours after this, on checkout day. */
  usualCheckout?: string;
  onboardingComplete: boolean;
  preferredSendHour: number;
  recoveryEmail: string;
  whatsappPhone?: string;
  createdAt?: string;
  photoPath?: string | null;
  photoUrl?: string;
  /** The channel manager the host said they use at setup; nothing connects to it yet. */
  channelManager?: string | null;
  /** The host has approved ReviewSail in Booking.com, or doesn't use it. */
  bookingComReady?: boolean;
  /** Where the host says guests book (lib/bookingSites); null when they haven't said. */
  bookingSites?: BookingSite[] | null;
  /** A private home, or a guesthouse or hotel (lib/mapListings); null when they haven't said. */
  placeKind?: PlaceKind | null;
  /** The host has listed the property on the maps they want. */
  mapsDone?: boolean;
};

export type Customer = {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone?: string | null;
};

export type Order = {
  id: string;
  customerId: string;
  locationId: string;
  checkoutDate: string;
  checkinDate?: string;
  expectedArrival?: string;
  midstaySent?: boolean;
  midstaySentAt?: string;
  /** Booking origin. Null on stays recorded before the column existed. */
  source?: string | null;
  status: 'pending' | 'completed' | 'cancelled';
};

export type ReviewRequest = {
  id: string;
  orderId: string;
  status: 'pending' | 'sent' | 'clicked' | 'opted_out' | 'expired' | 'already_reviewed' | 'private_feedback';
  sentAt?: string;
  createdAt?: string;
  /**
   * How the guest reached the gate. 'qr' rows were never sent anything — the
   * guest scanned a poster and the stay was created on submit. Null on rows
   * predating the column.
   */
  origin?: 'email' | 'sms' | 'qr' | null;
};

/**
 * Can this request be sent again?
 *
 * Only where the guest has not yet answered. Every other status is either the
 * guest having acted — `clicked`, `private_feedback`, `already_reviewed` and
 * `opted_out` are all "stop contacting me about this stay", two of them
 * explicitly — or `expired`, which Phase 1 of process-reviews would simply
 * re-expire on the next sweep.
 *
 * This is a courtesy check, not the control: process-reviews enforces the same
 * rule server-side, since the dashboard is not the only thing that can call it.
 * Keep the two in step.
 */
export { RESENDABLE_STATUSES, canResendRequest } from '../lib/resend';

export type MessageEvent = {
  id: string;
  requestId: string;
  eventType: string;
  createdAt: string;
};

/**
 * One row of guest_feedback. This used to be two tables — `feedback` for happy
 * guests and `private_feedback` for complaints — behind a single type whose
 * optional fields were exactly "the columns the other table lacks". They are
 * now one table, so every field here is present on every row.
 */
export type GuestFeedback = {
  id: string;
  requestId: string | null;
  locationId: string;
  /**
   * rating    happy guest who tapped through to Google
   * complaint 1-3 stars, caught by the gate before it reached Google
   * recovery  follow-up message from the thank-you screen, no rating
   */
  kind: 'rating' | 'complaint' | 'recovery';
  /** Null only for recovery messages, which carry no rating at all. */
  starRating: number | null;
  feedbackText: string | null;
  guestName: string | null;
  guestEmail: string | null;
  /** Legacy column name; an internal note, never evidence of guest delivery. */
  managerResponse: string | null;
  isRead: boolean;
  createdAt: string;
};

/**
 * Feedback that belongs in the manager's action queue: unhappy guests (1-3
 * stars) and recovery messages, which carry no star rating at all.
 *
 * Happy guests are recorded too — the dashboard average would be stuck below 3
 * otherwise — but they need no follow-up, so the private-feedback surfaces
 * filter them out while Analytics counts them. That test used to be
 * `stars <= 3`, which needed a 0 sentinel to catch ratingless recovery
 * messages; `kind` says it directly.
 */
export const isActionableFeedback = (feedback: Pick<GuestFeedback, 'kind'>): boolean =>
  feedback.kind !== 'rating';

/** Written only by supabase/functions/stripe-webhook. */
export type SubscriptionStatus = 'active' | 'trialing' | 'inactive' | 'past_due' | 'canceled' | null;

type ReviewSailState = {
  locations: Location[];
  customers: Customer[];
  orders: Order[];
  reviewRequests: ReviewRequest[];
  messageEvents: MessageEvent[];
  feedbacks: GuestFeedback[];
  activeLocationId: string | null;
  subscriptionStatus: SubscriptionStatus;
  stripeCustomerId: string | null;
  planName: string | null;
  /** When the current paid period ends — the renewal date, or the end date once cancelled. */
  currentPeriodEnd: string | null;
  /** Cancelled, but still paid up until currentPeriodEnd. */
  cancelAtPeriodEnd: boolean;
  /**
   * Whether the plan is, or was, one at Stripe. The free trial that setup starts
   * isn't: until the host adds a card there is nothing to bill or carry it on.
   */
  hasStripePlan: boolean;
  /**
   * During a free trial, whether Stripe has a card to charge when it ends.
   * null when that's unknown: not on a trial, not an admin, or Stripe didn't say.
   */
  cardOnFile: boolean | null;
  /** What the account has sent and may send; null when unknown or without a plan. */
  sendingLimits: SendingLimits | null;
  loading: boolean;
  dashboardLoading: boolean;
  dashboardError: boolean;
  unreadPrivateFeedbackCount: number;
  digestSetting: DigestSetting | null;
};

type ReviewSailContextType = ReviewSailState & {
  setActiveLocationId: (id: string) => void;
  addLocation: (name: string, googleUrl?: string) => Promise<Location | null>;
  deleteLocation: (id: string) => Promise<void>;
  addCustomer: (customer: Omit<Customer, 'id'>) => Promise<Customer | null>;
  addOrder: (order: Omit<Order, 'id'>) => Promise<Order | null>;
  addReviewRequest: (orderId: string) => Promise<void>;
  /** Saves a guest's details and their stay's dates and source. */
  updateGuestStay: (customerId: string, orderId: string, values: GuestFormValues) => Promise<void>;
  /** Cancels a stay, so nothing more is sent to it, or restores it. */
  setStayCancelled: (orderId: string, cancelled: boolean) => Promise<void>;
  /**
   * Deletes a stay and its message history, and the guest too when they have
   * no other stay. Notes the guest wrote stay in the inbox.
   */
  deleteGuestStay: (customerId: string, orderId: string) => Promise<void>;
  updateLocationSettings: (id: string, settings: Partial<Location>) => Promise<void>;
  /** A new guest details link; the old one stops working. Admins only. */
  resetGuestLink: (locationId: string) => Promise<void>;
  setPropertyPhoto: (id: string, file: File) => Promise<void>;
  removePropertyPhoto: (id: string) => Promise<void>;
  saveFeedbackNote: (id: string, text: string) => Promise<void>;
  markPrivateFeedbackRead: (id: string) => Promise<void>;
  refreshData: () => Promise<void>;
  /** Re-reads only the plan, for the wait after checkout. */
  refreshPlan: () => Promise<void>;
  bulkImport: (rows: BulkImportRow[]) => Promise<BulkImportResult>;
  sendTestReviewRequest: () => Promise<SendOutcome>;
  subscribe: () => Promise<{ success: boolean; url?: string; error?: string }>;
  /** Starts the free trial on an account set up before finishing setup did it. */
  startTrial: () => Promise<{ success: boolean; error?: string }>;
  /**
   * Opens Stripe's hosted portal, which owns cancel, resume, payment method and
   * invoices. `addCard` opens it straight at the card form.
   */
  openBillingPortal: (options?: { addCard?: boolean }) => Promise<{ success: boolean; url?: string; error?: string }>;
  completeOnboarding: (locationId: string) => Promise<void>;
  triggerSingleResend: (requestId: string) => Promise<SendOutcome>;
  updateDigestSetting: (frequency: 'weekly' | 'monthly', enabled: boolean) => Promise<void>;
};

/**
 * Kept in step with the seeds in supabase/legacy-migrations/0021_sms_templates.sql and
 * the fallbacks in supabase/functions/process-reviews. The SMS copy is GSM-7
 * clean and single-segment on purpose: one emoji or curly apostrophe forces
 * UCS-2 and cuts each segment from 160 characters to 70.
 */
export const DEFAULT_TEMPLATES = {
  email: EMAIL_WORDING,
  // The English standard texts. Guests with Swedish numbers get the Swedish
  // ones unless the owner wrote their own (see process-reviews/textRules.ts).
  sms: standardText('initial', 'en'),
  sms_reminder: standardText('reminder', 'en'),
  // The second text where a property has a Google link: {reviewLink} opens Google Maps.
  sms_google: standardText('google', 'en'),
} as const;

const ReviewSailContext = createContext<ReviewSailContextType | undefined>(undefined);

/**
 * Every column this app actually reads, named explicitly.
 *
 * These reads used to be `select('*')`, which shipped whole rows — including
 * columns no screen renders — on every load and after every write. Anything
 * added here should be something a component genuinely consumes; if a mapper
 * below stops reading a field, drop it from the list too.
 */
const COLUMNS = {
  accounts: 'subscription_status, stripe_customer_id, stripe_subscription_id, plan_name, current_period_end, cancel_at_period_end',
  locations:
    'id, name, created_at, google_place_url, timezone, enable_email, enable_sms, midstay_enabled, midstay_day, checkin_schedule, usual_arrival, usual_checkout, onboarding_complete, preferred_send_hour, recovery_email, public_help_slug, whatsapp_phone, photo_path, sms_sender_name, channel_manager, booking_com_ready, guest_link_code, booking_sites, place_kind, maps_done, sender_approvals ( sender_name, property_name, state )',
  messageTemplates: 'location_id, type, template_text',
  customers: 'id, first_name, last_name, email, phone',
  orders: 'id, customer_id, location_id, checkout_date, checkin_date, expected_arrival, midstay_sent, midstay_sent_at, source, status',
  reviewRequests: 'id, order_id, status, sent_at, origin, created_at',
  messageEvents: 'id, request_id, event_type, created_at',
  digestSettings: 'id, user_id, account_id, frequency, enabled',
  guestFeedback:
    'id, request_id, location_id, kind, star_rating, feedback_text, guest_name, guest_email, manager_response, is_read, created_at',
} as const;

/**
 * Query keys, one per table.
 *
 * The point of the split is that a write touching one row invalidates one
 * table. This all used to be a single `refreshData()` that re-read eight
 * tables in full, and every mutation called it — marking a single piece of
 * feedback as read re-downloaded the entire account.
 */
const keys = {
  all: ['reviewsail'] as const,
  account: (userId?: string) => ['reviewsail', 'account', userId] as const,
  locations: (userId?: string) => ['reviewsail', 'locations', userId] as const,
  customers: (userId?: string) => ['reviewsail', 'customers', userId] as const,
  orders: (userId?: string) => ['reviewsail', 'orders', userId] as const,
  reviewRequests: (userId?: string) => ['reviewsail', 'review_requests', userId] as const,
  messageEvents: (userId?: string) => ['reviewsail', 'message_events', userId] as const,
  feedbacks: (userId?: string) => ['reviewsail', 'guest_feedback', userId] as const,
  digestSetting: (userId?: string) => ['reviewsail', 'digest_settings', userId] as const,
  cardOnFile: (userId?: string) => ['reviewsail', 'card_on_file', userId] as const,
  sendingLimits: (userId?: string) => ['reviewsail', 'sending_limits', userId] as const,
};

type AccountSummary = {
  accountId: string | null;
  subscriptionStatus: SubscriptionStatus;
  stripeCustomerId: string | null;
  planName: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  hasStripePlan: boolean;
};

export const ReviewSailProvider = ({ children }: { children: ReactNode }) => {
  const { session, role, loading: authLoading, error: authError, accountId: authAccountId, scopeVersion } = useAuth();
  const queryClient = useQueryClient();
  const userId = !authLoading && !authError ? session?.user?.id : undefined;
  const enabled = !!userId;

  // Local UI state. Not remote data, so it has no business in a query cache.
  const scope = `${userId ?? ''}:${authAccountId ?? ''}:${scopeVersion ?? 0}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const [selection, setSelection] = useState<{ scope: string; id: string | null }>({ scope, id: null });
  // Reset before children render, including A -> signed out -> A.
  if (selection.scope !== scope) setSelection({ scope, id: null });
  const selectedLocationId = selection.scope === scope ? selection.id : null;

  // Every read below is RLS-scoped to the caller's account, paged through
  // `.range()`, and cached for the durations set in src/lib/queryClient.ts.

  // EGRESS-COST: low — two single-row reads, once per session.
  const accountQuery = useQuery({
    queryKey: keys.account(userId),
    enabled,
    queryFn: async (): Promise<AccountSummary> => {
      const { data: userData } = await supabase
        .from('users')
        .select('account_id')
        .eq('id', userId)
        .single();

      const empty: AccountSummary = {
        accountId: userData?.account_id ?? null,
        subscriptionStatus: 'inactive',
        stripeCustomerId: null,
        planName: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        hasStripePlan: false,
      };
      if (!userData?.account_id) return empty;

      const { data: accData } = await supabase
        .from('accounts')
        .select(COLUMNS.accounts)
        .eq('id', userData.account_id)
        .single();
      if (!accData) return empty;

      return {
        accountId: userData.account_id,
        subscriptionStatus: (accData.subscription_status as SubscriptionStatus) || 'inactive',
        stripeCustomerId: accData.stripe_customer_id || null,
        planName: accData.plan_name || null,
        currentPeriodEnd: accData.current_period_end || null,
        cancelAtPeriodEnd: accData.cancel_at_period_end === true,
        hasStripePlan: !!accData.stripe_subscription_id,
      };
    },
  });

  // EGRESS-COST: low — one page in practice; an account has a handful of
  // properties and three templates apiece.
  const locationsQuery = useQuery({
    queryKey: keys.locations(userId),
    enabled,
    queryFn: async (): Promise<Location[]> => {
      const [locData, templatesData] = await Promise.all([
        fetchAllPages<any>('locations', () =>
          supabase.from('locations').select(COLUMNS.locations).order('id'),
        ),
        fetchAllPages<any>('message_templates', () =>
          supabase.from('message_templates').select(COLUMNS.messageTemplates).order('location_id'),
        ),
      ]);

      return locData.map(l => {
        const approval = Array.isArray(l.sender_approvals) ? l.sender_approvals[0] : l.sender_approvals;
        const templateFor = (type: string) =>
          templatesData.find(t => t.location_id === l.id && t.type === type)?.template_text;
        return {
          id: l.id,
          name: l.name,
          googlePlaceUrl: l.google_place_url || '',
          timezone: l.timezone || 'UTC',
          enableEmail: l.enable_email !== false,
          enableSms: l.enable_sms !== false,
          smsSenderName: l.sms_sender_name ?? null,
          senderApproval: approval
            ? { senderName: approval.sender_name, propertyName: approval.property_name, state: approval.state } : null,
          checkinSchedule: l.checkin_schedule,
          usualArrival: l.usual_arrival?.slice(0,5),
          usualCheckout: l.usual_checkout?.slice(0,5),
          midstayEnabled: l.midstay_enabled !== false,
          midstayDay: l.midstay_day != null ? l.midstay_day : 2,
          onboardingComplete: l.onboarding_complete === true,
          preferredSendHour: l.preferred_send_hour != null ? l.preferred_send_hour : 10,
          recoveryEmail: l.recovery_email || '',
          publicHelpSlug: l.public_help_slug,
          guestLinkCode: l.guest_link_code ?? null,
          whatsappPhone: l.whatsapp_phone || '',
          createdAt: l.created_at,
          photoPath: l.photo_path,
          photoUrl: propertyPhotoUrl(l.photo_path),
          channelManager: l.channel_manager ?? null,
          bookingComReady: l.booking_com_ready === true,
          bookingSites: readBookingSites(l.booking_sites),
          placeKind: readPlaceKind(l.place_kind),
          mapsDone: l.maps_done === true,
          templateText: templateFor('email') || DEFAULT_TEMPLATES.email,
          smsTemplateText: templateFor('sms') || DEFAULT_TEMPLATES.sms,
          smsReminderText: templateFor('sms_reminder') || DEFAULT_TEMPLATES.sms_reminder,
          checkinText: templateFor('checkin') || '',
        };
      });
    },
  });

  // EGRESS-COST: high — grows with the guest list. Guests searches this array
  // client-side, so it cannot stop at the first page.
  const customersQuery = useQuery({
    queryKey: keys.customers(userId),
    enabled,
    queryFn: async (): Promise<Customer[]> => {
      const rows = await fetchAllPages<any>('customers', () =>
        supabase.from('customers').select(COLUMNS.customers).order('created_at', { ascending: false }).order('id'),
      );
      return rows.map(c => ({
        id: c.id,
        firstName: c.first_name,
        lastName: c.last_name,
        email: c.email,
        phone: c.phone,
      }));
    },
  });

  // EGRESS-COST: high — one row per stay, joined to customers in the browser
  // by Analytics.
  const ordersQuery = useQuery({
    queryKey: keys.orders(userId),
    enabled,
    queryFn: async (): Promise<Order[]> => {
      const rows = await fetchAllPages<any>('orders', () =>
        supabase.from('orders').select(COLUMNS.orders).order('created_at', { ascending: false }).order('id'),
      );
      return rows.map(o => ({
        id: o.id,
        customerId: o.customer_id,
        locationId: o.location_id,
        checkoutDate: o.checkout_date,
        checkinDate: o.checkin_date || undefined,
        expectedArrival: o.expected_arrival?.slice(0, 5),
        midstaySent: o.midstay_sent === true,
        midstaySentAt: o.midstay_sent_at || undefined,
        source: o.source ?? null,
        status: o.status as 'pending' | 'completed' | 'cancelled',
      }));
    },
  });

  // EGRESS-COST: high — one row per stay.
  const reviewRequestsQuery = useQuery({
    queryKey: keys.reviewRequests(userId),
    enabled,
    queryFn: async (): Promise<ReviewRequest[]> => {
      // Newest first, so the dashboard's "Recent Requests" (which just takes the
      // first 20) actually shows the most recent ones. Unordered, Postgres
      // returned an arbitrary 20 rows under a "Recent" heading. `id` breaks ties
      // so the `.range()` windows below cannot overlap or skip a row.
      const rows = await fetchAllPages<any>('review_requests', () =>
        supabase
          .from('review_requests')
          .select(COLUMNS.reviewRequests)
          .order('created_at', { ascending: false })
          .order('id'),
      );
      return rows.map(r => ({
        id: r.id,
        orderId: r.order_id,
        status: r.status as ReviewRequest['status'],
        sentAt: r.sent_at,
        origin: r.origin as ReviewRequest['origin'],
        createdAt: r.created_at,
      }));
    },
  });

  // EGRESS-COST: high — several rows per request (sent, delivered, clicked).
  // The fastest-growing table in the schema.
  const messageEventsQuery = useQuery({
    queryKey: keys.messageEvents(userId),
    enabled,
    queryFn: async (): Promise<MessageEvent[]> => {
      const rows = await fetchAllPages<any>('message_events', () =>
        supabase.from('message_events').select(COLUMNS.messageEvents).order('created_at', { ascending: false }).order('id'),
      );
      return rows.map(e => ({
        id: e.id,
        requestId: e.request_id,
        eventType: e.event_type,
        createdAt: e.created_at,
      }));
    },
  });

  // EGRESS-COST: medium — carries free text, so rows are wide.
  const feedbacksQuery = useQuery({
    queryKey: keys.feedbacks(userId),
    enabled,
    queryFn: async (): Promise<GuestFeedback[]> => {
      const rows = await fetchAllPages<any>('guest_feedback', () =>
        supabase.from('guest_feedback').select(COLUMNS.guestFeedback).order('created_at', { ascending: false }).order('id'),
      );
      return rows.map((f: any) => ({
        id: f.id,
        requestId: f.request_id,
        locationId: f.location_id,
        kind: f.kind,
        starRating: f.star_rating,
        feedbackText: f.feedback_text,
        guestName: f.guest_name,
        guestEmail: f.guest_email,
        managerResponse: f.manager_response,
        isRead: f.is_read,
        createdAt: f.created_at,
      }));
    },
  });

  // EGRESS-COST: low — at most one row.
  const digestSettingQuery = useQuery({
    queryKey: keys.digestSetting(userId),
    enabled,
    queryFn: async (): Promise<DigestSetting | null> => {
      const { data } = await supabase
        .from('digest_settings')
        .select(COLUMNS.digestSettings)
        .eq('user_id', userId)
        .maybeSingle();
      if (!data) return null;
      return {
        id: data.id,
        userId: data.user_id,
        accountId: data.account_id,
        frequency: data.frequency as 'weekly' | 'monthly',
        enabled: data.enabled,
      };
    },
  });

  const locations = locationsQuery.data ?? [];
  // Only a trialing admin needs this: it decides whether Billing asks for a card.
  // Without a plan at Stripe there is no card that would carry the trial on.
  // Coming back from Stripe's card form reloads the page, so it is read afresh.
  // EGRESS-COST: low — one small function call per session, during a free trial only.
  const cardOnFileQuery = useQuery({
    queryKey: keys.cardOnFile(userId),
    enabled: enabled && role === 'admin' && accountQuery.data?.subscriptionStatus === 'trialing' && accountQuery.data.hasStripePlan,
    retry: false,
    queryFn: async (): Promise<boolean | null> => {
      const { data, error } = await supabase.functions.invoke('create-portal-session', { body: { check: 'card' } });
      if (error) return null;
      return typeof data?.hasCard === 'boolean' ? data.hasCard : null;
    },
  });

  // For the notice at a sending limit. Without an answer nothing is said; the
  // database holds the limit either way.
  // EGRESS-COST: low — six numbers, within the normal cache window.
  const sendingLimitsQuery = useQuery({
    queryKey: keys.sendingLimits(userId),
    enabled: enabled && hasPlan(accountQuery.data?.subscriptionStatus ?? 'inactive'),
    retry: false,
    queryFn: async (): Promise<SendingLimits | null> => {
      const { data, error } = await supabase.rpc('my_sending_limits');
      return error ? null : readSendingLimits(data);
    },
  });

  const customers = customersQuery.data ?? [];
  const orders = ordersQuery.data ?? [];
  const reviewRequests = reviewRequestsQuery.data ?? [];
  const messageEvents = messageEventsQuery.data ?? [];
  const feedbacks = feedbacksQuery.data ?? [];

  // Happy ratings are never "unread" — nothing about them needs action, and
  // counting them left a badge the manager could not clear.
  const unreadPrivateFeedbackCount = useMemo(
    () => feedbacks.filter(f => !f.isRead && isActionableFeedback(f)).length,
    [feedbacks],
  );

  // Falls back to the first location until the user picks one, matching the
  // behaviour of the old reducer.
  const activeLocationId = enabled
    ? (locations.some(location => location.id === selectedLocationId) ? selectedLocationId : locations[0]?.id ?? null)
    : null;

  const loading =
    enabled &&
    (accountQuery.isPending ||
      locationsQuery.isPending ||
      customersQuery.isPending ||
      ordersQuery.isPending ||
      reviewRequestsQuery.isPending);

  /** Invalidate one or more tables. Anything not named keeps its cached copy. */
  const invalidate = useCallback(
    async (...tables: Array<keyof typeof keys>) => {
      await Promise.all(
        tables.map(table => {
          const build = keys[table];
          if (typeof build !== 'function') return Promise.resolve();
          return queryClient.invalidateQueries({ queryKey: build(userId) });
        }),
      );
    },
    [queryClient, userId],
  );

  /**
   * Re-read everything. Still exported because a few callers legitimately want
   * a full resync, but prefer `invalidate('orders')` and friends: this drops
   * every cached table on the floor.
   */
  const refreshData = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: keys.all });
  }, [queryClient]);

  // EGRESS-COST: low — two single-row reads per call.
  const refreshPlan = useCallback(() => invalidate('account'), [invalidate]);

  const setActiveLocationId = (id: string) => {
    // A page with unsaved changes to the open property may keep it open.
    if (id !== activeLocationId && !maySwitchProperty()) return;
    if (currentScope.current === scope && locations.some(location => location.id === id)) setSelection({ scope, id });
  };

  const addLocation = async (name: string, googleUrl?: string) => {
    // EGRESS-COST: low — the account id is already cached; no second read.
    const accountId = accountQuery.data?.accountId;
    if (!accountId) return null;

    // EGRESS-COST: low — single row, and only the three columns read below.
    const { data, error } = await supabase.from('locations').insert({
      account_id: accountId,
      name,
      google_place_url: googleUrl || '',
      timezone: 'UTC',
      enable_email: true,
      enable_sms: true,
      midstay_enabled: true,
      midstay_day: 2,
      onboarding_complete: false,
      preferred_send_hour: 10,
      recovery_email: '',
    }).select('id, name, google_place_url, public_help_slug').single();

    if (error) {
      console.error(error);
      return null;
    }

    await supabase.from('message_templates').insert([
      { location_id: data.id, type: 'email', template_text: DEFAULT_TEMPLATES.email },
      { location_id: data.id, type: 'sms', template_text: DEFAULT_TEMPLATES.sms },
      { location_id: data.id, type: 'sms_reminder', template_text: DEFAULT_TEMPLATES.sms_reminder },
    ]);

    await invalidate('locations');
    return {
      id: data.id,
      name: data.name,
      googlePlaceUrl: data.google_place_url || '',
      publicHelpSlug: data.public_help_slug,
      timezone: 'UTC',
      enableEmail: true,
      enableSms: true,
      midstayEnabled: true,
      checkinSchedule: 'both' as const,
      usualArrival: '16:00',
      usualCheckout: '11:00',
      midstayDay: 2,
      onboardingComplete: false,
      preferredSendHour: 10,
      recoveryEmail: '',
    };
  };

  const setPropertyPhoto = async (id: string, file: File) => {
    const photo = await preparePropertyPhoto(file);
    await savePropertyPhoto(id, locations.find(l => l.id === id)?.photoPath, photo);
    await invalidate('locations');
  };

  const removePropertyPhoto = async (id: string) => {
    const path = locations.find(l => l.id === id)?.photoPath;
    if (!path) return;
    await deletePropertyPhoto(id, path);
    await invalidate('locations');
  };

  const deleteLocation = async (id: string) => {
    // The photo goes first: once the property is gone, nobody is allowed to
    // remove its file. A failure here must not block removing the property.
    await removePropertyPhoto(id).catch(error => console.error(error));
    const { error } = await supabase.from('locations').delete().eq('id', id);
    if (error) throw error;
    // Drop the selection if it pointed at the location that just went away;
    // activeLocationId then falls back to the first remaining one.
    if (currentScope.current === scope) setSelection(prev => prev.id === id ? { scope, id: null } : prev);
    await invalidate('locations');
  };

  const addCustomer = async (customer: Omit<Customer, 'id'>) => {
    const accountId = accountQuery.data?.accountId;
    if (!accountId) return null;

    // EGRESS-COST: low — single row back, named columns only.
    const { data, error } = await supabase.from('customers').insert({
      account_id: accountId,
      first_name: customer.firstName,
      last_name: customer.lastName,
      email: customer.email,
      phone: customer.phone,
    }).select(COLUMNS.customers).single();

    if (error) {
      console.error(error);
      return null;
    }

    await invalidate('customers');
    return { id: data.id, firstName: data.first_name, lastName: data.last_name, email: data.email, phone: data.phone };
  };

  const addOrder = async (order: Omit<Order, 'id'>) => {
    const { data, error } = await supabase.from('orders').insert({
      location_id: order.locationId,
      customer_id: order.customerId,
      checkout_date: order.checkoutDate,
      // Without this, mid-stay check-ins can never fire: process-reviews
      // Phase 3 only considers orders where checkin_date is not null.
      expected_arrival: order.checkinDate ? order.expectedArrival || null : null,
      checkin_date: order.checkinDate || null,
      source: order.source || null,
      status: order.status,
    }).select(COLUMNS.orders).single();

    if (error) {
      console.error(error);
      return null;
    }

    await invalidate('orders');
    return {
      id: data.id,
      customerId: data.customer_id,
      locationId: data.location_id,
      checkoutDate: data.checkout_date,
      checkinDate: data.checkin_date || undefined,
      expectedArrival: data.expected_arrival?.slice(0, 5),
      midstaySent: data.midstay_sent === true,
      midstaySentAt: data.midstay_sent_at || undefined,
      source: data.source ?? null,
      status: data.status as 'pending' | 'completed' | 'cancelled',
    };
  };

  const addReviewRequest = async (orderId: string) => {
    // EGRESS-COST: low — write only. The database applies suppression privately;
    // no global contact list is downloaded to decide the initial status.
    const { error } = await supabase.from('review_requests').insert({ order_id: orderId, status: 'pending' });
    if (error) throw error;
    await invalidate('reviewRequests');
  };

  // Each write below names its row and asks for it back. A row this account
  // can't reach changes nothing without an error, and that must not read as done.
  const updateGuestStay = async (customerId: string, orderId: string, values: GuestFormValues) => {
    // EGRESS-COST: low — one row, id only.
    const { data: guest, error: guestError } = await supabase.from('customers').update({
      first_name: values.firstName.trim(),
      last_name: values.lastName.trim(),
      email: values.email.trim() || null,
      phone: values.phone.trim() || null,
    }).eq('id', customerId).select('id');
    if (guestError || guest?.length !== 1) {
      await invalidate('customers');
      throw new Error('We couldn’t save the guest’s details. Please try again.');
    }
    // EGRESS-COST: low — one row, id only.
    const { data: stay, error: stayError } = await supabase.from('orders').update({
      checkout_date: values.checkoutDate,
      checkin_date: values.checkinDate || null,
      // Check-ins time from the arrival, which only means something with a check-in date.
      expected_arrival: values.checkinDate ? values.expectedArrival || null : null,
      source: values.source || null,
    }).eq('id', orderId).select('id');
    await invalidate('customers', 'orders');
    if (stayError || stay?.length !== 1) {
      throw new Error('The guest’s details were saved, but not the stay’s dates or source. Please try again.');
    }
  };

  // The sender only messages a 'completed' stay (message_send_is_due), so a
  // cancelled one gets nothing more, a manual send included.
  const setStayCancelled = async (orderId: string, cancelled: boolean) => {
    // EGRESS-COST: low — one row, id only.
    const { data, error } = await supabase.from('orders')
      .update({ status: cancelled ? 'cancelled' : 'completed' }).eq('id', orderId).select('id');
    await invalidate('orders');
    if (error || data?.length !== 1) {
      throw new Error(cancelled ? 'We couldn’t cancel this stay. Please try again.' : 'We couldn’t restore this stay. Please try again.');
    }
  };

  const deleteGuestStay = async (customerId: string, orderId: string) => {
    // EGRESS-COST: low — at most one other stay's id.
    const { data: others, error: lookupError } = await supabase.from('orders')
      .select('id').eq('customer_id', customerId).neq('id', orderId).limit(1);
    if (lookupError || !others) throw new Error('We couldn’t delete this guest. Please try again.');
    // A guest with no other stay goes too; the database takes the stay, its
    // invite and its message history with them. Notes the guest wrote stay in
    // the inbox, no longer linked to the stay.
    // EGRESS-COST: low — one row, id only.
    const { data, error } = others.length
      ? await supabase.from('orders').delete().eq('id', orderId).select('id')
      : await supabase.from('customers').delete().eq('id', customerId).select('id');
    await invalidate('customers', 'orders', 'reviewRequests', 'messageEvents', 'feedbacks');
    if (error || data?.length !== 1) throw new Error('We couldn’t delete this guest. Please try again.');
  };

  const completeOnboarding = async (locationId: string) => {
    const { error } = await supabase.from('locations').update({ onboarding_complete: true }).eq('id', locationId);
    if (error) throw error;
    // The database starts the free trial in that same update. The plan is read
    // first, so the screen that follows already knows.
    // EGRESS-COST: low — two single-row reads, once per property.
    await invalidate('account');
    await invalidate('locations');
  };

  const triggerSingleResend = async (requestId: string) => {
    try {
      // EGRESS-COST: low — one request, with per-channel acceptance results.
      const { data, error } = await supabase.functions.invoke('process-reviews', { body: { review_request_id: requestId } });
      // A non-2xx response arrives as a FunctionsHttpError whose real message
      // is in the response body, not err.message — which is how "this guest has
      // opted out" was surfacing as a bare "Edge Function returned a non-2xx
      // status code".
      if (error) throw new Error(await readFunctionError(error, 'Resend process failed'));
      return readSendOutcome(data, requestId);
    } catch (err: any) {
      return { success: false, error: err.message || 'Resend process failed' };
    } finally {
      // An expired/opted-out response can change state even when no send occurs.
      await invalidate('reviewRequests', 'messageEvents');
    }
  };

  /**
   * Runs one real request against the signed-in user's own address. Retain the
   * test stay once invocation starts: deleting it destroys links in accepted
   * messages, including when a network error hides the provider response.
   * The reserved source marks this stay as manual-only in the sender.
   *
   * This is the only way to find out whether sending actually works without
   * waiting for the hourly cron and burning a real guest.
   */
  const sendTestReviewRequest = async (): Promise<SendOutcome> => {
    if (!session?.user?.email) return { success: false, error: 'No signed-in email address' };
    if (!activeLocationId) return { success: false, error: 'No active location selected' };

    let customerId: string | null = null;
    let invocationStarted = false;
    try {
      const accountId = accountQuery.data?.accountId;
      if (!accountId) return { success: false, error: 'No user account linked' };

      // EGRESS-COST: low — three inserts, each returning only the id we chain on.
      const { data: customer, error: custError } = await supabase
        .from('customers')
        .insert({
          account_id: accountId,
          first_name: 'Test',
          last_name: 'Send',
          email: session.user.email,
          phone: null,
        })
        .select('id')
        .single();
      if (custError || !customer) throw custError || new Error('Could not create the test guest');
      customerId = customer.id;

      const { data: order, error: orderError } = await supabase
        .from('orders')
        .insert({
          location_id: activeLocationId,
          customer_id: customer.id,
          checkout_date: propertyToday(locations.find(l => l.id === activeLocationId)?.timezone || 'UTC'),
          source: 'reviewsail_test',
          status: 'completed',
        })
        .select('id')
        .single();
      if (orderError || !order) throw orderError || new Error('Could not create the test stay');

      const { data: request, error: rrError } = await supabase
        .from('review_requests')
        .insert({ order_id: order.id, status: 'pending' })
        .select('id')
        .single();
      if (rrError || !request) throw rrError || new Error('Could not create the test request');

      // The single-request path bypasses the send-hour window, so this fires now.
      invocationStarted = true;
      // EGRESS-COST: low — a single test request; never a full worker sweep.
      const { data: sendData, error: fnError } = await supabase.functions.invoke('process-reviews', {
        body: { review_request_id: request.id },
      });
      if (fnError) throw new Error(await readFunctionError(fnError, 'Test send could not be confirmed'));

      return readSendOutcome(sendData, request.id);
    } catch (e: any) {
      return { success: false, error: e.message || 'Test send failed' };
    } finally {
      if (customerId && !invocationStarted) {
        // EGRESS-COST: low — only incomplete setup, before any possible send.
        const { error } = await supabase.from('customers').delete().eq('id', customerId);
        if (error) console.error('Could not remove incomplete test setup:', error);
      }
      await invalidate('customers', 'orders', 'reviewRequests', 'messageEvents');
    }
  };

  const bulkImport = async (rows: BulkImportRow[]): Promise<BulkImportResult> => {
    // Capture once: a location change during a long import cannot retarget later batches.
    const locationId = activeLocationId;
    if (!locationId || !accountQuery.data?.accountId) {
      return { ...emptyImportResult(), notAttempted: rows.length,
        error: !locationId ? 'No active location selected' : 'No user account linked' };
    }
    // EGRESS-COST: low — <=200 row outcomes per call; duplicate lookup stays in SQL.
    const result = await runGuestImport(rows, batch =>
      supabase.rpc('import_guest_batch', { p_location_id: locationId, p_rows: batch }));
    try {
      // Partial commits and unknown acknowledgements also require fresh lists.
      await invalidate('customers', 'orders', 'reviewRequests');
    } catch {
      result.error = [result.error, 'Saved counts are unchanged, but the guest list could not refresh. Reload the page.'].filter(Boolean).join(' ');
    }
    return result;
  };

  const resetGuestLink = async (locationId: string) => {
    const { data, error } = await supabase.rpc('reset_guest_link', { p_location_id: locationId });
    if (error) throw error;
    if (!data) throw new Error('Only an admin can make a new link.');
    await invalidate('locations');
  };

  const updateLocationSettings = async (id: string, settings: Partial<Location>) => {
    const updateData: any = {};
    if (settings.name !== undefined) updateData.name = settings.name;
    if (settings.googlePlaceUrl !== undefined) updateData.google_place_url = settings.googlePlaceUrl;
    if (settings.timezone !== undefined) updateData.timezone = settings.timezone;
    if (settings.enableEmail !== undefined) updateData.enable_email = settings.enableEmail;
    if (settings.enableSms !== undefined) updateData.enable_sms = settings.enableSms;
    if (settings.smsSenderName !== undefined) updateData.sms_sender_name = settings.smsSenderName || null;
    if (settings.midstayEnabled !== undefined) updateData.midstay_enabled = settings.midstayEnabled;
    if (settings.checkinSchedule !== undefined) updateData.checkin_schedule = settings.checkinSchedule;
    if (settings.usualArrival !== undefined) updateData.usual_arrival = settings.usualArrival;
    if (settings.usualCheckout !== undefined) updateData.usual_checkout = settings.usualCheckout;
    if (settings.midstayDay !== undefined) updateData.midstay_day = settings.midstayDay;
    if (settings.preferredSendHour !== undefined) updateData.preferred_send_hour = settings.preferredSendHour;
    if (settings.recoveryEmail !== undefined) updateData.recovery_email = settings.recoveryEmail;
    if (settings.whatsappPhone !== undefined) updateData.whatsapp_phone = settings.whatsappPhone || null;
    if (settings.channelManager !== undefined) updateData.channel_manager = settings.channelManager?.trim() || null;
    if (settings.bookingComReady !== undefined) updateData.booking_com_ready = settings.bookingComReady;
    if (settings.bookingSites !== undefined) updateData.booking_sites = readBookingSites(settings.bookingSites);
    if (settings.placeKind !== undefined) updateData.place_kind = settings.placeKind;
    if (settings.mapsDone !== undefined) updateData.maps_done = settings.mapsDone;

    if (Object.keys(updateData).length > 0) {
      const { error } = await supabase.from('locations').update(updateData).eq('id', id);
      if (error) throw new Error(saveProblem(error));
    }

    // One row per wording. Errors used to be ignored, so a failed save said "saved".
    const saveTemplate = async (type: 'email' | 'sms' | 'sms_reminder' | 'checkin', text: string | undefined) => {
      if (text === undefined) return;
      const { data: existing, error: readError } = await supabase.from('message_templates').select('id').eq('location_id', id).eq('type', type).maybeSingle();
      if (readError) throw readError;
      const { error } = existing
        ? await supabase.from('message_templates').update({ template_text: text }).eq('id', existing.id)
        : await supabase.from('message_templates').insert({ location_id: id, template_text: text, type });
      if (error) throw new Error(saveProblem(error));
    };
    await saveTemplate('email', settings.templateText);
    await saveTemplate('sms', settings.smsTemplateText);
    await saveTemplate('sms_reminder', settings.smsReminderText);
    await saveTemplate('checkin', settings.checkinText);

    // Adding a booking site can start the free trial of a host who only had Airbnb.
    if (settings.bookingSites !== undefined && accountQuery.data?.subscriptionStatus === 'inactive') await invalidate('account');
    await invalidate('locations');
  };

  // Both of these used to target whichever of the two tables the name implied,
  // which was wrong in opposite directions: replies always went to `feedback`
  // even though the ids came from `private_feedback` (so they matched nothing),
  // and the read-flag write hit a table `authenticated` held no UPDATE grant on
  // (so it failed 42501 and the badge never cleared). One table, one target.
  /**
   * Patch one cached feedback row in place.
   *
   * Both writes below change a single column on a single row we already hold,
   * so there is nothing to re-read. These used to call `refreshData()`, which
   * meant ticking one message as read re-downloaded every guest, stay, request
   * and event in the account.
   */
  const patchCachedFeedback = (id: string, changes: Partial<GuestFeedback>) => {
    if (currentScope.current !== scope) return;
    queryClient.setQueryData<GuestFeedback[]>(keys.feedbacks(userId), prev =>
      prev?.map(f => (f.id === id ? { ...f, ...changes } : f)),
    );
  };

  const saveFeedbackNote = async (id: string, text: string) => {
    if (!userId) throw new Error('Sign in to save an internal note.');
    const note = await saveInternalFeedbackNote(id, text);
    patchCachedFeedback(id, { managerResponse: note });
  };

  const markPrivateFeedbackRead = async (id: string) => {
    const { error } = await supabase.from('guest_feedback').update({ is_read: true }).eq('id', id);
    if (error) throw error;
    patchCachedFeedback(id, { isRead: true });
  };

  const subscribe = async () => {
    try {
      // EGRESS-COST: low — one server-managed checkout attempt on explicit click.
      const { data, error } = await supabase.functions.invoke('create-checkout-session');
      return checkoutOutcome(data, error);
    } catch (err: any) {
      return checkoutOutcome(null, err);
    }
  };

  const startTrial = async () => {
    // EGRESS-COST: low — one yes or no, on an explicit click.
    const { data, error } = await supabase.rpc('start_free_trial');
    if (error) {
      return { success: false, error: error.message?.includes('setup_unfinished')
        ? 'Finish setting up your property first. That starts the trial.'
        : 'We couldn’t start your free trial. Try again in a moment.' };
    }
    await invalidate('account');
    return data === true ? { success: true } : { success: false, error: 'This account has already had its free trial.' };
  };

  const openBillingPortal = async ({ addCard = false }: { addCard?: boolean } = {}) => {
    try {
      const { data, error } = await supabase.functions.invoke(
        'create-portal-session',
        addCard ? { body: { flow: 'add_card' } } : undefined,
      );
      if (error) throw error;
      if (data?.error === 'no_customer') {
        return { success: false, error: 'no_customer' };
      }
      if (data?.url) {
        return { success: true, url: data.url as string };
      }
      return { success: false, error: 'No billing portal URL returned' };
    } catch (err: any) {
      return { success: false, error: err.message || 'Failed to open the billing portal' };
    }
  };

  const updateDigestSetting = async (frequency: 'weekly' | 'monthly', enabled: boolean) => {
    if (!session?.user) return;
    const accountId = accountQuery.data?.accountId;
    if (!accountId) return;

    // One row per user (digest_settings has UNIQUE(user_id)), so this is an
    // upsert rather than a branch on whether we happen to have seen the row.
    //
    // The insert branch this replaces never read the new row's id back and
    // stored '' instead. The next toggle in the same session then took the
    // update branch and issued `.eq('id', '')`, which Postgres rejects as an
    // invalid uuid — so the setting silently stopped saving after the first
    // change, and only a reload made it work again.
    const { data, error } = await supabase
      .from('digest_settings')
      .upsert(
        {
          user_id: session.user.id,
          account_id: accountId,
          frequency,
          enabled,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      )
      .select(COLUMNS.digestSettings)
      .single();

    if (error) throw error;

    // The upsert already returned the saved row, so seed the cache with it
    // rather than reading it straight back.
    if (currentScope.current !== scope) return;
    queryClient.setQueryData<DigestSetting>(keys.digestSetting(userId), {
      id: data.id,
      userId: data.user_id,
      accountId: data.account_id,
      frequency: data.frequency as 'weekly' | 'monthly',
      enabled: data.enabled,
    });
  };

  return (
    <ReviewSailContext.Provider
      value={{
        locations,
        customers,
        orders,
        reviewRequests,
        messageEvents,
        feedbacks,
        activeLocationId,
        subscriptionStatus: accountQuery.data?.subscriptionStatus ?? 'inactive',
        stripeCustomerId: accountQuery.data?.stripeCustomerId ?? null,
        planName: accountQuery.data?.planName ?? null,
        currentPeriodEnd: accountQuery.data?.currentPeriodEnd ?? null,
        cancelAtPeriodEnd: accountQuery.data?.cancelAtPeriodEnd ?? false,
        hasStripePlan: accountQuery.data?.hasStripePlan ?? false,
        cardOnFile: accountQuery.data?.subscriptionStatus === 'trialing' && !accountQuery.data.hasStripePlan ? false : cardOnFileQuery.data ?? null,
        sendingLimits: sendingLimitsQuery.data ?? null,
        loading,
        dashboardLoading: enabled && (messageEventsQuery.isPending || feedbacksQuery.isPending),
        dashboardError: [accountQuery, locationsQuery, customersQuery, ordersQuery, reviewRequestsQuery, messageEventsQuery, feedbacksQuery].some(query => query.isError),
        unreadPrivateFeedbackCount,
        digestSetting: digestSettingQuery.data ?? null,
        setActiveLocationId,
        addLocation,
        deleteLocation,
        addCustomer,
        addOrder,
        addReviewRequest,
        updateGuestStay,
        setStayCancelled,
        deleteGuestStay,
        updateLocationSettings,
        resetGuestLink,
        setPropertyPhoto,
        removePropertyPhoto,
        saveFeedbackNote,
        markPrivateFeedbackRead,
        refreshData,
        refreshPlan,
        bulkImport,
        sendTestReviewRequest,
        subscribe,
        startTrial,
        openBillingPortal,
        completeOnboarding,
        triggerSingleResend,
        updateDigestSetting,
      }}
    >
      {children}
    </ReviewSailContext.Provider>
  );
};

export const useReviewSail = () => {
  const context = useContext(ReviewSailContext);
  if (context === undefined) {
    throw new Error('useReviewSail must be used within a ReviewSailProvider');
  }
  return context;
};
