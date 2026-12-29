import {uploadCentralArtwork} from "./central-artwork.js";
import {mediaFields} from "./central-media-settings.js";
import {
  applyThumbnail, createThumbnailAdmin,
} from "./livestream-thumbnail/settings.js";
import {thumbnailToken} from "./livestream-thumbnail/oauth.js";
import {buildCentralGmailRawMessage_} from "./helpers/gmail-message.js";
import {createApprovalsService} from "./approvals/service.js";
import {createApprovalsAccessService} from "./approvals/access.js";
import {createApprovalsMediaService} from "./approvals/media.js";
import {createApprovalsNotifications} from "./approvals/notifications.js";
import {createApprovalsHandler} from "./approvals/handler.js";
import {APPROVALS_SERVICE_ACCOUNT, readApprovalsConfig} from "./approvals/config.js";
import {buildCreativeApprovalSource, CREATIVE_REQUEST_FORM_ID} from "./approvals/pco.js";
import {
  createHomePromotionsService,
  resolveHomePromotionHighlights,
} from "./home-promotions/service.js";
import {createHomePromotionsHandler} from "./home-promotions/handler.js";
import {assertHomePromotionAccess} from "./home-promotions/access.js";
import {createPublicGroupsHandler} from "./groups/handler.js";
import {createPublicGroupsService} from "./groups/service.js";
import {createPresenceHandler} from "./livestream-presence/handler.js";
import {
  cleanupPresence,
  createFirestorePresenceStore,
  createPresenceService,
} from "./livestream-presence/service.js";
import {parseEventDescription} from "./planning-center/event-description.js";
import crypto from "node:crypto";

import {
  areCampaignsComparisonItemsEqual_,
  areNextStepsComparisonItemsEqual_,
  areQuickLinksComparisonItemsEqual_,
  areResourcesComparisonItemsEqual_,
  areRoomRulesComparisonItemsEqual_,
  areServeNeedsComparisonItemsEqual_,

  buildFirstAdminPageAccess_,

  canPublishPreviewWithPermission_,
  canSubmitChangeRequestWithPermission_,
  canReviewChangeRequestsWithPermission_,
  collectStringCandidates_,
  copyTrimmedStringFieldIfPresent_,
  createAdminUserManagementError_,
  createChangeRequestError_,
  createPreviewPublishError_,

  escapeCentralEmailAttribute_,
  escapeCentralEmailHtml_,

  formatDate_,
  formatServeNeedPreferredContactMethod_,
  formatSundayModeTimeValue_,
  formatTime_,
  formatTimeRange_,

  getAdminUserManagementErrorMessage_,
  getAdminUserManagementStatusCode_,
  getBearerToken_,
  getCampaignConflictLabel_,
  getCentralRequestHostname_,
  getChangeRequestErrorMessage_,
  getChangeRequestStatusCode_,
  getCountLabel_,
  getFirestoreTimestampMillis_,
  getFirstAdminBootstrapErrorMessage_,
  getOptionalBooleanConfigValue_,
  getPreviewPublishErrorMessage_,
  getPreviewPublishStatusCode_,
  getPreviewSectionLabel_,
  getResourceConflictLabel_,
  getServeNeedConflictLabel_,
  getServeNeedInterestNotificationErrorMessage_,
  getTimeZoneParts_,

  hasManagedAdminPageAccessKey_,
  hasQuickLinksDraftBeenInitialized_,
  htmlToPlainText_,

  isActive_,
  isLocalCentralHostname_,
  isTruthyValue_,
  isVerifiedGoogleInviteIdentity_,

  looksLikeEmailAddress_,
  looksLikeHtml_,
  looksLikePassageText_,

  mapCampaignsComparisonItemsById_,
  mapNextStepsComparisonItemsById_,
  mapQuickLinksComparisonItemsById_,
  mapResourcesComparisonItemsById_,
  mapRoomRulesComparisonItemsById_,
  mapServeNeedsComparisonItemsById_,

  normalizeAdminEmail_,
  normalizeCampaignDateValue_,
  normalizeCampaignPublishDocId_,
  normalizeChangeRequestDecision_,
  normalizeNextStepPublishDocId_,
  normalizeOptionalBooleanConfigValue_,
  normalizePassageText_,
  normalizePreviewPermissionValue_,
  normalizePreviewPublishOperation_,
  normalizePreviewPublishSection_,
  normalizeQuickLinkPublishDocId_,
  normalizeResourcePublishDocId_,
  normalizeRoomRulePublishDocId_,
  normalizeServeNeedPublishDocId_,
  normalizeSortValue_,
  normalizeSundayModeOverrideValue_,
  normalizeYouVersionBookAlias_,

  parsePlanningCenterServiceTypes_,
  parsePositiveInt_,

  rankStringCandidates_,

  safeReadJsonResponse_,
  sanitizePassageHtml_,
  sortCampaignsComparisonItems_,
  sortNextStepsComparisonItems_,
  sortQuickLinksComparisonItems_,
  sortResourcesComparisonItems_,
  sortServeNeedsComparisonItems_,

  trimEnvString_,
  trimFirestoreStringValue_
} from "./helpers/helpers.js";

import admin from "firebase-admin";
import {syncReportingWorkflows} from "./reporting/pco.js";
import {syncEngagement} from "./reporting/engagement-sync.js";
import {syncGroupsReporting} from "./reporting/groups-sync.js";
import {
  syncChildrenCheckIns,
  syncStudentCheckIns,
} from "./reporting/check-ins-sync.js";
import {syncCreativeReporting} from "./reporting/creative-sync.js";
import {createReportingStore} from "./reporting/store.js";
import {createReportingHandler} from "./reporting/handler.js";
import {
  createNextStepsRuntime, evaluationCollection,
} from "./next-steps/runtime.js";
import {createWorkflowAdmin} from "./next-steps/admin.js";
import {readWorkflowCatalog} from "./next-steps/catalog.js";
import {createDominoHandler} from "./domino/handler.js";
import {setGlobalOptions} from "firebase-functions/v2";
import {
  onDocumentCreated,
  onDocumentWritten,
} from "firebase-functions/v2/firestore";
import {onRequest} from "firebase-functions/v2/https";
import {onSchedule} from "firebase-functions/v2/scheduler";
import {info as logInfo} from "firebase-functions/logger";
import {defineSecret} from "firebase-functions/params";
import {createSocialOptIn} from "./social-optin/index.js";
import {createConsentExport} from "./social-optin/export.js";
import {createLatestRedirect,
  latestResolver} from "./conversations/sermon-latest.js";
import {createKeywordAnalytics,
  keywordAccess} from "./conversations/keyword-analytics.js";
import {createKeywordLink} from "./conversations/keyword-activity.js";
import {getKeywordManagerPageAccess_} from "./conversations/keyword-access.js";
import {
  accountTypeForWrite_, applyStaffPageAccess_, canReviewSection_,
  getAnnualPlannerPageAccess_, getPushNotificationsPageAccess_,
  getSmsKeywordsPageAccess_, reviewSectionsForWrite_,
} from "./team-permissions.js";
import {createAutomatedWorkflows} from
  "./conversations/automated-workflows.js";
import {createSmsReader} from "./conversations/keyword-sms.js";
import {createKeywordSetup} from "./conversations/keyword-create.js";
import {createPlanSync} from "./conversations/sermon-plans.js";
import {loadReels} from "./conversations/sermon-catalog.js";
import {uploadFilter} from "./conversations/youtube-uploads.js";
import {createSermonLinksApi} from "./conversations/sermon-links.js";
import {createSermonWebhook} from "./conversations/sermon-webhook.js";

import {mergePreviewSingletonPayload} from "./preview-publish.js";
import {buildCalendarSourceCacheId} from "./calendar-source-cache.js";
import {
  CAMPAIGN_ACTION_CONTACT,
  buildCampaignContactEmailText,
  normalizeCampaignActionType,
  normalizeCampaignContactSubmission,
} from "./campaigns/contact.js";
import {
  buildPlannerBriefEmailHtml,
  buildPlannerBriefEmailText,
  normalizePlannerBriefEmailPayload,
} from "./planner/brief-email.js";
import {
  CHANGE_REQUEST_REMINDER_INTERVAL_MS,
  CHANGE_REQUEST_SUBMITTED_EVENT,
  buildChangeRequestNotificationEventId,
  createChangeRequestNotificationRuntime,
  createPumbleChangeRequestTransport,
  createPumbleDirectApiClient,
  disconnectPumbleNotificationPreferences,
  isRetryableChangeRequestDeliveryError,
  normalizeChangeRequestNotificationPreferences,
  serializeChangeRequestNotificationPreferences,
} from "./change-requests/index.js";
import {
  PUMBLE_BOT_CREDENTIAL_PATH,
  createPumbleOAuthService,
} from "./change-requests/pumble-oauth.js";
import {createAdminNotificationPreferencesHandler} from
  "./notifications/admin-handler.js";
import {disconnectPlannerNotificationPreferences} from
  "./planner/notification-preferences.js";
import {createPlannerRequestNotificationRuntime} from
  "./planner/request-notifications.js";
import {createServeNeedPumbleNotificationRuntime} from
  "./notifications/serve-needs-runtime.js";
import {
  buildPlannerRequestDocument,
  buildPlanningCenterFormSubmissionUrl,
  extractPlanningCenterFormSubmissionRefs,
  verifyPlanningCenterWebhookSignature,
} from "./planner/pco-form-webhook.js";
import {
  applyEventOverrides,
  buildEventOverrideId,
  createEventOverridesHash,
  normalizeEventOverrideItem,
  normalizeEventOverrides,
  validateEventOverrideItem,
} from "./event-overrides.js";
import {resolveEffectiveRoomRulesBaseline} from
  "./room-rules-baseline.js";
import {
  buildThisSundayDateStorageFields,
  resolveThisSundayDate,
} from "./this-sunday.js";
import {createWayfinderAnswerHandler} from "./wayfinder/answer.js";
import {
  createWayfinderAlphaAccessHandler,
  createWayfinderAlphaSettingsHandler,
  getWayfinderAlphaConfig,
} from "./wayfinder/alpha-access.js";
import {
  buildWayfinderFeaturedEventEntries,
  createWayfinderFeaturedEventProvider,
} from "./wayfinder/featured-events.js";
import {createWayfinderFeaturedEventHealthHandler} from
  "./wayfinder/featured-event-health.js";
import {
  createDeveloperApiWayfinderGenerator,
  DEFAULT_WAYFINDER_MODEL,
} from "./wayfinder/gemini.js";
import {
  createWayfinderAdminFeedbackHandler,
  createWayfinderPublicFeedbackHandler,
} from "./wayfinder/feedback.js";
import {
  createFirestoreWayfinderBetaService,
  createWayfinderBetaAccessHandler,
  createWayfinderBetaAdminHandler,
  createWayfinderBetaAnswerHandler,
  createWayfinderBetaFeedbackHandler,
  createWayfinderBetaRedeemHandler,
} from "./wayfinder/beta-access.js";
import {createWayfinderEvaluationHandler} from
  "./wayfinder/evaluations.js";
import {
  createWayfinderKnowledgeChangeGenerator,
  createWayfinderKnowledgeChangeHandler,
  getActiveWayfinderKnowledgeOverrides,
} from "./wayfinder/knowledge-overrides.js";
import {createWayfinderPlanningCenterRetriever} from
  "./wayfinder/planning-center.js";
import {
  findDoorsOpenTimeInText,
  findPlanningCenterTagId,
  getCentralFeaturedEventCandidates,
  getPlanningCenterEventSchedule,
  planningCenterInstanceHasTag,
} from "./planning-center/featured-event.js";
import {
  filterExpiredCentralEvents,
  isPlanningCenterEventUpcoming,
} from "./planning-center/event-visibility.js";
import {
  CENTRAL_REGISTRATION_SIGNUP_FIELDS,
  getCentralRegistrationSignups,
} from
  "./planning-center/registrations.js";
import {
  createRequestStartGate,
  fetchJsonWithRetry,
} from "./planning-center/request-control.js";
import {getSharedCachedValue} from
  "./planning-center/shared-cache.js";
import {
  createCentralEmbedPublicFunction,
  createCentralEmbedsAdminFunction,
} from "./embeds/function.js";
import {createCentralEmbedsPlanningCenterService} from
  "./embeds/planning-center.js";
import {createPrintModeFunction} from "./print-mode/function.js";
import {createPrintModePlanningCenterService} from
  "./print-mode/planning-center.js";
import {createStudioPlanningCenterEventsFunction} from
  "./studio/planning-center-events.js";
import {
  createWayfinderNoticeCommandHandler,
  createWayfinderNoticeDraftGenerator,
  getActiveWayfinderNotices,
} from "./wayfinder/notices.js";
import {createWayfinderPrototypeHandler} from "./wayfinder/prototype.js";
import {
  createPushScheduleDispatcher,
  createPushScheduleHandler,
  createPushSendHandler,
  createPushSubscriptionHandler,
} from "./push-notifications.js";
import {
  createWayfinderWebsiteIndexHandler,
  getRelevantWayfinderWebsiteEntries,
} from "./wayfinder/website-index.js";

setGlobalOptions({maxInstances: 10});
admin.initializeApp();

const firestore = admin.firestore();
const pushSubscriptionHandler = createPushSubscriptionHandler({
  firestore,
  fieldValue: admin.firestore.FieldValue,
});
const pushSendHandler = createPushSendHandler({
  firestore,
  fieldValue: admin.firestore.FieldValue,
  messaging: admin.messaging(),
  verifySender: verifyPushNotificationSender_,
});
const pushScheduleHandler = createPushScheduleHandler({
  firestore,
  fieldValue: admin.firestore.FieldValue,
  verifySender: verifyPushNotificationSender_,
});
const pushScheduleDispatcher = createPushScheduleDispatcher({
  firestore,
  fieldValue: admin.firestore.FieldValue,
  messaging: admin.messaging(),
});
const getWayfinderFeaturedEvents = createWayfinderFeaturedEventProvider();
const getWayfinderFeaturedEventEntries = async (question) => {
  return buildWayfinderFeaturedEventEntries(
      await getWayfinderFeaturedEvents(), question,
  );
};

const CENTRAL_CACHE_TTL_MS = 2 * 60 * 1000;
const CENTRAL_ALLOWED_ADMIN_EMAIL_DOMAINS = ["crosspointe.tv"];
const CENTRAL_ALLOWED_ADMIN_EMAILS = ["tylerdickey17@gmail.com"];
const CENTRAL_ADMIN_ROOT_DOC_PATH = "centralAdmin/root";
const CENTRAL_ADMIN_USERS_COLLECTION_PATH =
  CENTRAL_ADMIN_ROOT_DOC_PATH + "/users";
const CENTRAL_ADMIN_INVITES_COLLECTION_PATH =
  CENTRAL_ADMIN_ROOT_DOC_PATH + "/invites";
const CENTRAL_ADMIN_CHANGE_REQUESTS_COLLECTION_PATH =
  CENTRAL_ADMIN_ROOT_DOC_PATH + "/changeRequests";
const CHANGE_REQUEST_NOTIFICATION_EVENTS_COLLECTION_PATH =
  CENTRAL_ADMIN_ROOT_DOC_PATH + "/changeRequestNotificationEvents";
const CHANGE_REQUEST_NOTIFICATION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const CHANGE_REQUEST_NOTIFICATION_CLEANUP_LIMIT = 100;
const CENTRAL_ADMIN_AUDIT_LOG_COLLECTION_PATH =
  CENTRAL_ADMIN_ROOT_DOC_PATH + "/auditLog";
const CHANGE_REQUEST_CLEANUP_LIMIT_PER_STATUS = 25;
const CENTRAL_PUBLIC_SETTINGS_DOC_PATH =
  "centralApp/root/public/settings";
const CENTRAL_PUBLIC_META_DOC_PATH =
  "centralApp/root/public/meta";
const CENTRAL_PUBLIC_SUNDAY_SETTINGS_DOC_PATH =
  "centralApp/root/public/sundaySettings";
const CENTRAL_PUBLIC_THIS_SUNDAY_DOC_PATH =
  "centralApp/root/public/thisSunday";
const CENTRAL_PUBLIC_WHATS_NEW_DOC_PATH =
  "centralApp/root/public/whatsNew";
const CENTRAL_CAMPAIGNS_COLLECTION_PATH =
  "centralContent/campaigns/items";
const CENTRAL_CAMPAIGNS_META_DOC_PATH =
  "centralContent/campaigns/meta/state";
const CENTRAL_CAMPAIGNS_ROOT_DOC_PATH = "centralCampaigns/root";
const CENTRAL_CAMPAIGN_INTERESTS_COLLECTION_PATH =
  CENTRAL_CAMPAIGNS_ROOT_DOC_PATH + "/interests";
const CENTRAL_NEXT_STEPS_COLLECTION_PATH =
  "centralContent/nextSteps/items";
const CENTRAL_NEXT_STEPS_META_DOC_PATH =
  "centralContent/nextSteps/meta/state";
const CENTRAL_SERVE_NEEDS_COLLECTION_PATH =
  "centralContent/serveNeeds/items";
const CENTRAL_SERVE_NEEDS_META_DOC_PATH =
  "centralContent/serveNeeds/meta/state";
const CENTRAL_RESOURCES_COLLECTION_PATH =
  "centralContent/resources/items";
const CENTRAL_RESOURCES_META_DOC_PATH =
  "centralContent/resources/meta/state";
const CENTRAL_QUICK_LINKS_COLLECTION_PATH =
  "centralContent/quickLinks/items";
const CENTRAL_QUICK_LINKS_META_DOC_PATH =
  "centralContent/quickLinks/meta/state";
const CENTRAL_ROOM_RULES_COLLECTION_PATH =
  "centralContent/roomRules/items";
const CENTRAL_ROOM_RULES_META_DOC_PATH =
  "centralContent/roomRules/meta/state";
const CENTRAL_EVENT_OVERRIDES_COLLECTION_PATH =
  "centralContent/events/items";
const CENTRAL_SERVE_NEEDS_ROOT_DOC_PATH =
  "centralServeNeeds/root";
const CENTRAL_SERVE_NEEDS_INTERESTS_COLLECTION_PATH =
  CENTRAL_SERVE_NEEDS_ROOT_DOC_PATH + "/interests";
const CENTRAL_STATUS_BANNER_DOC_PATH =
  "centralContent/statusBanner/items/live";
const CENTRAL_MAIL_COLLECTION_PATH =
  process.env.CENTRAL_MAIL_COLLECTION_PATH || "mail";
const CENTRAL_GOOGLE_WEB_CLIENT_ID =
  trimEnvString_(process.env.CENTRAL_GOOGLE_WEB_CLIENT_ID) || "";
const CENTRAL_GMAIL_CLIENT_ID =
  trimEnvString_(process.env.CENTRAL_GMAIL_CLIENT_ID) || "";
const CENTRAL_GMAIL_SENDER_EMAIL =
  trimEnvString_(process.env.CENTRAL_GMAIL_SENDER_EMAIL) || "";
const CENTRAL_ADMIN_URL =
  trimEnvString_(process.env.CENTRAL_ADMIN_URL) || "";
const CENTRAL_PUMBLE_CALLBACK_URL = trimEnvString_(
    process.env.CENTRAL_PUMBLE_CALLBACK_URL,
) || "";
const CENTRAL_ADMIN_INVITE_TTL_DAYS = parsePositiveInt_(
    process.env.CENTRAL_ADMIN_INVITE_TTL_DAYS,
    14,
);
const CENTRAL_EMAIL_BRAND_NAME = "CrossPointe Central";
const CENTRAL_EMAIL_SUPPORT_COPY =
  "If you were not expecting this email, you can safely ignore it.";
const HOMEPAGE_MODULE_DEFINITIONS = [
  {id: "statusBanner", defaultEnabled: true},
  {id: "today", defaultEnabled: true},
  {id: "sunday", defaultEnabled: true},
  {id: "events", defaultEnabled: true},
  {id: "registrations", defaultEnabled: true},
  {id: "campaigns", defaultEnabled: true},
  {id: "nextSteps", defaultEnabled: true},
  {id: "serveNeeds", defaultEnabled: true},
  {id: "resources", defaultEnabled: true},
  {id: "quickLinks", defaultEnabled: true},
];
const SUNDAY_MODE_MODULE_DEFINITIONS = [
  {id: "quickActions", defaultEnabled: true},
  {id: "sermonWorship", defaultEnabled: true},
  {id: "watchLive", defaultEnabled: true},
  {id: "scriptureNotes", defaultEnabled: true},
  {id: "today", defaultEnabled: true},
  {id: "events", defaultEnabled: true},
  {id: "registrations", defaultEnabled: false},
  {id: "campaigns", defaultEnabled: false},
  {id: "nextSteps", defaultEnabled: false},
  {id: "serveNeeds", defaultEnabled: false},
  {id: "resources", defaultEnabled: false},
];
const DEFAULT_CENTRAL_ROOM_RULES = [
  {
    active: "TRUE",
    match_type: "contains",
    match_text: "Kingdom Kid's",
    display_location: "Children's Center",
    behavior: "replace",
    priority: 10,
    source: "Legacy sheet fallback",
  },
  {
    active: "TRUE",
    match_type: "contains",
    match_text: "Kingdom Kids",
    display_location: "Children's Center",
    behavior: "replace",
    priority: 20,
    source: "Legacy sheet fallback",
  },
  {
    active: "TRUE",
    match_type: "contains",
    match_text: "Children",
    display_location: "Children's Center",
    behavior: "replace",
    priority: 30,
    source: "Legacy sheet fallback",
  },
  {
    active: "TRUE",
    match_type: "contains",
    match_text: "The Pointe",
    display_location: "The Pointe",
    behavior: "ignore_if_multiple",
    priority: 10,
    source: "Legacy sheet fallback",
  },
  {
    active: "TRUE",
    match_type: "contains",
    match_text: "Student Room",
    display_location: "The Pointe",
    behavior: "replace",
    priority: 20,
    source: "Legacy sheet fallback",
  },
  {
    active: "TRUE",
    match_type: "contains",
    match_text: "Student Center",
    display_location: "The Pointe",
    behavior: "replace",
    priority: 30,
    source: "Legacy sheet fallback",
  },
  {
    active: "TRUE",
    match_type: "contains",
    match_text: "CC Gym",
    display_location: "Community Center",
    behavior: "replace",
    priority: 10,
    source: "Legacy sheet fallback",
  },
  {
    active: "TRUE",
    match_type: "contains",
    match_text: "Community Center",
    display_location: "Community Center",
    behavior: "ignore_if_multiple",
    priority: 20,
    source: "Legacy sheet fallback",
  },
  {
    active: "TRUE",
    match_type: "exact",
    match_text: "Kitchen",
    display_location: "Kitchen",
    behavior: "ignore_if_multiple",
    priority: 90,
    source: "Legacy sheet fallback",
  },
  {
    active: "TRUE",
    match_type: "contains",
    match_text: "Cafe",
    display_location: "Cafe",
    behavior: "ignore_if_multiple",
    priority: 90,
    source: "Legacy sheet fallback",
  },
  {
    active: "TRUE",
    match_type: "exact",
    match_text: "Weight Room",
    display_location: "Weight Room",
    behavior: "ignore_if_multiple",
    priority: 90,
    source: "Legacy sheet fallback",
  },
  {
    active: "TRUE",
    match_type: "exact",
    match_text: "Volleyball Pit",
    display_location: "Volleyball Pit",
    behavior: "ignore_if_multiple",
    priority: 90,
    source: "Legacy sheet fallback",
  },
  {
    active: "TRUE",
    match_type: "exact",
    match_text: "Fitness Room",
    display_location: "Fitness Room",
    behavior: "ignore_if_multiple",
    priority: 90,
    source: "Legacy sheet fallback",
  },
];

// Sensitive server credentials live in Google Cloud Secret Manager. Each
// secret is bound only to the deployed functions that need it below.
const CENTRAL_GMAIL_CLIENT_SECRET =
  defineSecret("CENTRAL_GMAIL_CLIENT_SECRET");
const CENTRAL_GMAIL_REFRESH_TOKEN =
  defineSecret("CENTRAL_GMAIL_REFRESH_TOKEN");
const PCO_APP_ID = defineSecret("PCO_APP_ID");
const PCO_SECRET = defineSecret("PCO_SECRET");
const nextStepsClearstreamKey = defineSecret("REPORTING_CLEARSTREAM_API_KEY");
const nextStepsRuntime = createNextStepsRuntime({
  db: firestore, increment: (n) => admin.firestore.FieldValue.increment(n),
  apiKey: () => nextStepsClearstreamKey.value(),
});
const PCO_WEBHOOK_AUTHENTICITY_SECRET =
  defineSecret("PCO_WEBHOOK_AUTHENTICITY_SECRET");
const CENTRAL_CALENDAR_SIGNING_KEY =
  defineSecret("CENTRAL_CALENDAR_SIGNING_KEY");
const CENTRAL_PUMBLE_APP_KEY = defineSecret("CENTRAL_PUMBLE_APP_KEY");
const CENTRAL_PUMBLE_BOT_TOKEN = defineSecret("CENTRAL_PUMBLE_BOT_TOKEN");
const CENTRAL_PUMBLE_APP_ID = defineSecret("CENTRAL_PUMBLE_APP_ID");
const CENTRAL_PUMBLE_CLIENT_SECRET =
  defineSecret("CENTRAL_PUMBLE_CLIENT_SECRET");
const GMAIL_SECRETS = [
  CENTRAL_GMAIL_CLIENT_SECRET,
  CENTRAL_GMAIL_REFRESH_TOKEN,
];
const PUMBLE_SECRETS = [CENTRAL_PUMBLE_APP_KEY, CENTRAL_PUMBLE_BOT_TOKEN];
const PUMBLE_OAUTH_START_SECRETS = [CENTRAL_PUMBLE_APP_ID];
const PUMBLE_OAUTH_CALLBACK_SECRETS = [
  CENTRAL_PUMBLE_APP_KEY,
  CENTRAL_PUMBLE_APP_ID,
  CENTRAL_PUMBLE_CLIENT_SECRET,
];
const CHANGE_REQUEST_NOTIFICATION_SECRETS = [
  ...GMAIL_SECRETS,
  ...PUMBLE_SECRETS,
];
const SERVE_NEED_NOTIFICATION_SECRETS = [
  ...GMAIL_SECRETS,
  ...PUMBLE_SECRETS,
];
const changeRequestPumbleApiClient = createPumbleDirectApiClient({
  fetchImpl: (...args) => fetch(...args),
  getAppKey: () => CENTRAL_PUMBLE_APP_KEY.value(),
  getBotToken: getCurrentPumbleBotToken_,
});
const changeRequestPumbleTransport = createPumbleChangeRequestTransport({
  apiClient: changeRequestPumbleApiClient,
});
const changeRequestPumbleOAuthService = createPumbleOAuthService({
  firestore,
  timestampFromMillis: (milliseconds) =>
    admin.firestore.Timestamp.fromMillis(milliseconds),
  fetchImpl: (...args) => fetch(...args),
  getAppId: () => CENTRAL_PUMBLE_APP_ID.value(),
  getAppKey: () => CENTRAL_PUMBLE_APP_KEY.value(),
  getClientSecret: () => CENTRAL_PUMBLE_CLIENT_SECRET.value(),
  adminUrl: trimEnvString_(CENTRAL_ADMIN_URL) ||
    "https://crosspointe-central.web.app/admin",
  approvedReturnOrigins: [
    "https://crosspointe-central.web.app",
    "https://central.crosspointe.tv",
  ],
  callbackUrl: CENTRAL_PUMBLE_CALLBACK_URL ||
    "https://us-central1-crosspointe-central.cloudfunctions.net/" +
    "changeRequestPumbleOAuthCallback",
});
const adminNotificationPreferencesHandler =
  createAdminNotificationPreferencesHandler({
    firestore,
    fieldValue: {
      serverTimestamp: () =>
        admin.firestore.FieldValue.serverTimestamp(),
    },
    verifyAdmin: verifyCentralAdminRequest_,
    getUserDocPath: getCentralAdminUserDocPath_,
    serializePumbleConnection: serializePumbleConnectionStatus_,
  });
const changeRequestNotificationRuntime =
  createChangeRequestNotificationRuntime({
    firestore,
    timestampFromMillis: (milliseconds) =>
      admin.firestore.Timestamp.fromMillis(milliseconds),
    actionUrl: buildChangeRequestReviewUrl_(),
    sendEmail: sendChangeRequestEmailNotification_,
    sendPumble: sendChangeRequestPumbleNotification_,
  });
const plannerRequestNotificationRuntime = createPlannerRequestNotificationRuntime({
  firestore,
  fieldValue: {delete: () => admin.firestore.FieldValue.delete()},
  sendEmail: (message) => sendCentralEmail_(message),
  sendPumble: (message) => changeRequestPumbleTransport.send(message),
  degradeConnection: degradePumbleConnection_,
});
const PLANNING_CENTER_SECRETS = [PCO_APP_ID, PCO_SECRET];
const PLANNER_PCO_WEBHOOK_SECRETS = [
  PCO_APP_ID,
  PCO_SECRET,
  PCO_WEBHOOK_AUTHENTICITY_SECRET,
];
const PCO_TIMEZONE = process.env.PCO_TIMEZONE || "America/Chicago";
const serveNeedPumbleNotificationRuntime =
  createServeNeedPumbleNotificationRuntime({
    firestore,
    fieldValue: {
      serverTimestamp: () =>
        admin.firestore.FieldValue.serverTimestamp(),
      delete: () => admin.firestore.FieldValue.delete(),
    },
    transport: changeRequestPumbleTransport,
    degradeConnection: degradePumbleConnection_,
    usersCollectionPath: CENTRAL_ADMIN_USERS_COLLECTION_PATH,
    interestsCollectionPath: CENTRAL_SERVE_NEEDS_INTERESTS_COLLECTION_PATH,
    timeZone: PCO_TIMEZONE,
  });
const PCO_CENTRAL_TAG_NAME = process.env.PCO_CENTRAL_TAG_NAME || "Central";
const PCO_CENTRAL_FEATURED_TAG_NAME =
  process.env.PCO_CENTRAL_FEATURED_TAG_NAME || "Central Featured";
const PCO_CENTRAL_REGISTRATION_CATEGORY_NAME =
  process.env.PCO_CENTRAL_REGISTRATION_CATEGORY_NAME || "Central";
const PCO_WAYFINDER_PRIORITY_TAG_NAME =
  process.env.PCO_WAYFINDER_PRIORITY_TAG_NAME || "Wayfinder Priority";
const PCO_CALENDAR_LOOKAHEAD_DAYS = parsePositiveInt_(
    process.env.PCO_CALENDAR_LOOKAHEAD_DAYS,
    14,
);
const PCO_REQUEST_MIN_INTERVAL_MS = Math.max(
    100,
    parsePositiveInt_(process.env.PCO_REQUEST_MIN_INTERVAL_MS, 250),
);
const PCO_CALENDAR_CACHE_TTL_MS = 5 * 60 * 1000;
const PCO_ROOM_CACHE_TTL_MS = 30 * 60 * 1000;
const PCO_CACHE_REFRESH_LEASE_MS = 45 * 1000;
const PCO_CACHE_WAIT_MS = 50 * 1000;
const PCO_SERVICE_TYPES = parsePlanningCenterServiceTypes_(
    process.env.PCO_SERVICE_TYPES || "2346:9:00,2345:10:30",
);
const SUNDAY_MODE_START_HOUR = parsePositiveInt_(
    process.env.SUNDAY_MODE_START_HOUR,
    7,
);
const SUNDAY_MODE_END_HOUR = parsePositiveInt_(
    process.env.SUNDAY_MODE_END_HOUR,
    14,
);
const DEFAULT_SUNDAY_MODE_START_TIME =
  formatSundayModeTimeValue_(SUNDAY_MODE_START_HOUR, 0);
const DEFAULT_SUNDAY_MODE_END_TIME =
  formatSundayModeTimeValue_(SUNDAY_MODE_END_HOUR, 0);
const SUNDAY_SERVICE_DURATION_MINUTES = parsePositiveInt_(
    process.env.SUNDAY_SERVICE_DURATION_MINUTES,
    75,
);

// The YouVersion browser SDK requires this app identifier in the client. It is
// intentionally public and must not be treated as a server-only secret.
const YOUVERSION_APP_KEY = process.env.YOUVERSION_APP_KEY || "";
const YOUVERSION_DEFAULT_BIBLE_ID =
  process.env.YOUVERSION_DEFAULT_BIBLE_ID || "3034";
const YOUVERSION_API_BASE_URL = "https://api.youversion.com/v1";
const YOUVERSION_CACHE_TTL_MS = 15 * 60 * 1000;

const cachedCentralDataByMode = new Map();
const waitForPcoRequestStart = createRequestStartGate({
  minIntervalMs: PCO_REQUEST_MIN_INTERVAL_MS,
});
const CENTRAL_DATA_ENVIRONMENT_LIVE = "live";
const CENTRAL_DATA_ENVIRONMENT_DEV = "dev";
const CENTRAL_DATA_CACHE_KEY_PREFIX = "published:";

function clearCentralDataCache_() {
  cachedCentralDataByMode.clear();
}
const cachedYouVersionPassages = new Map();
const MANAGED_ADMIN_PAGE_CONFIGS = [
  {key: "hub", label: "Hub"},
  {key: "bulletin", label: "Print Mode"},
  {key: "embeds", label: "Central Embeds"},
  {key: "studio", label: "Studio"},
  {key: "planner", label: "Promotion Planner"},
  {key: "annualPlanner", label: "Annual Planner"},
  {key: "keywordManager", label: "Keyword Manager"},
  {key: "approvals", label: "Central Approvals"},
  {key: "scoreboard", label: "Central Scoreboard"},
  {key: "reporting", label: "Central Reporting"},
  {key: "reportingFinance", label: "Reporting stewardship"},
  {key: "settings", label: "Settings"},
  {key: "integrations", label: "Integrations"},
  {key: "pushNotifications", label: "Push notifications"},
  {key: "smsKeywords", label: "SMS keywords"},
  {key: "wayfinder", label: "Wayfinder"},
  {key: "thisSunday", label: "Sunday"},
  {key: "quickLinks", label: "Quick Links"},
  {key: "statusBanner", label: "Status Banner"},
  {key: "resources", label: "Resources"},
  {key: "campaigns", label: "Campaigns"},
  {key: "nextSteps", label: "Next Steps"},
  {key: "serveNeeds", label: "Serve Needs"},
  {key: "events", label: "Events"},
  {key: "roomRules", label: "Room Rules"},
  {key: "changeRequests", label: "Change Requests"},
  {key: "users", label: "Admin Users"},
  {key: "roles", label: "Roles"},
];
const MANAGED_ADMIN_PAGE_KEYS = MANAGED_ADMIN_PAGE_CONFIGS.map((config) => {
  return config.key;
});
const ADMIN_PERMISSION_LABELS = {
  none: "No Access",
  view: "View Only",
  propose: "Propose Changes",
  edit: "Edit & Publish",
  approve: "Approve Changes",
  admin: "Admin",
};

const YOUVERSION_BOOK_ALIASES = [
  {code: "GEN", names: ["genesis", "gen"]},
  {code: "EXO", names: ["exodus", "exo", "exod"]},
  {code: "LEV", names: ["leviticus", "lev"]},
  {code: "NUM", names: ["numbers", "num"]},
  {code: "DEU", names: ["deuteronomy", "deut", "deu"]},
  {code: "JOS", names: ["joshua", "josh", "jos"]},
  {code: "JDG", names: ["judges", "judg", "jdg"]},
  {code: "RUT", names: ["ruth", "rut"]},
  {code: "1SA", names: ["1 samuel", "1 sam", "1sa", "i samuel", "first samuel"]},
  {code: "2SA", names: ["2 samuel", "2 sam", "2sa", "ii samuel", "second samuel"]},
  {code: "1KI", names: ["1 kings", "1 kgs", "1ki", "1 kin", "i kings", "first kings"]},
  {code: "2KI", names: ["2 kings", "2 kgs", "2ki", "2 kin", "ii kings", "second kings"]},
  {code: "1CH", names: ["1 chronicles", "1 chron", "1 chr", "1ch", "i chronicles", "first chronicles"]},
  {code: "2CH", names: ["2 chronicles", "2 chron", "2 chr", "2ch", "ii chronicles", "second chronicles"]},
  {code: "EZR", names: ["ezra", "ezr"]},
  {code: "NEH", names: ["nehemiah", "neh"]},
  {code: "EST", names: ["esther", "est"]},
  {code: "JOB", names: ["job"]},
  {code: "PSA", names: ["psalm", "psalms", "ps", "psa"]},
  {code: "PRO", names: ["proverbs", "prov", "pro"]},
  {code: "ECC", names: ["ecclesiastes", "eccl", "ecc"]},
  {code: "SNG", names: ["song of solomon", "song of songs", "song", "songs", "sos"]},
  {code: "ISA", names: ["isaiah", "isa"]},
  {code: "JER", names: ["jeremiah", "jer"]},
  {code: "LAM", names: ["lamentations", "lam"]},
  {code: "EZK", names: ["ezekiel", "ezek", "ezk"]},
  {code: "DAN", names: ["daniel", "dan"]},
  {code: "HOS", names: ["hosea", "hos"]},
  {code: "JOL", names: ["joel", "jol"]},
  {code: "AMO", names: ["amos", "amo"]},
  {code: "OBA", names: ["obadiah", "obad", "oba"]},
  {code: "JON", names: ["jonah", "jon"]},
  {code: "MIC", names: ["micah", "mic"]},
  {code: "NAM", names: ["nahum", "nah", "nam"]},
  {code: "HAB", names: ["habakkuk", "hab"]},
  {code: "ZEP", names: ["zephaniah", "zeph", "zep"]},
  {code: "HAG", names: ["haggai", "hag"]},
  {code: "ZEC", names: ["zechariah", "zech", "zec"]},
  {code: "MAL", names: ["malachi", "mal"]},
  {code: "MAT", names: ["matthew", "matt", "mat", "mt"]},
  {code: "MRK", names: ["mark", "mrk", "mk"]},
  {code: "LUK", names: ["luke", "luk", "lk"]},
  {code: "JHN", names: ["john", "jhn", "jn"]},
  {code: "ACT", names: ["acts", "act"]},
  {code: "ROM", names: ["romans", "rom"]},
  {code: "1CO", names: ["1 corinthians", "1 cor", "1co", "i corinthians", "first corinthians"]},
  {code: "2CO", names: ["2 corinthians", "2 cor", "2co", "ii corinthians", "second corinthians"]},
  {code: "GAL", names: ["galatians", "gal"]},
  {code: "EPH", names: ["ephesians", "eph"]},
  {code: "PHP", names: ["philippians", "phil", "php"]},
  {code: "COL", names: ["colossians", "col"]},
  {code: "1TH", names: ["1 thessalonians", "1 thess", "1 thes", "1th", "i thessalonians", "first thessalonians"]},
  {code: "2TH", names: ["2 thessalonians", "2 thess", "2 thes", "2th", "ii thessalonians", "second thessalonians"]},
  {code: "1TI", names: ["1 timothy", "1 tim", "1ti", "i timothy", "first timothy"]},
  {code: "2TI", names: ["2 timothy", "2 tim", "2ti", "ii timothy", "second timothy"]},
  {code: "TIT", names: ["titus", "tit"]},
  {code: "PHM", names: ["philemon", "phlm", "phm"]},
  {code: "HEB", names: ["hebrews", "heb"]},
  {code: "JAS", names: ["james", "jas", "jm"]},
  {code: "1PE", names: ["1 peter", "1 pet", "1pe", "i peter", "first peter"]},
  {code: "2PE", names: ["2 peter", "2 pet", "2pe", "ii peter", "second peter"]},
  {code: "1JN", names: ["1 john", "1 jn", "1jn", "i john", "first john"]},
  {code: "2JN", names: ["2 john", "2 jn", "2jn", "ii john", "second john"]},
  {code: "3JN", names: ["3 john", "3 jn", "3jn", "iii john", "third john"]},
  {code: "JUD", names: ["jude", "jud"]},
  {code: "REV", names: ["revelation", "revelations", "rev"]},
];

const YOUVERSION_BOOK_LOOKUP = buildYouVersionBookLookup_();
const YOUVERSION_BOOK_KEYS = Object.keys(YOUVERSION_BOOK_LOOKUP).sort(
    (a, b) => b.length - a.length,
);

let livestreamPresenceSettingsCache = null;
let livestreamPresenceSettingsPending = null;
const livestreamPresenceService = createPresenceService({
  store: createFirestorePresenceStore(firestore),
  loadConfiguration: async (environment) => {
    if (!livestreamPresenceSettingsCache ||
        Date.now() - livestreamPresenceSettingsCache.loadedAt >= 15000) {
      if (!livestreamPresenceSettingsPending) {
        // Read published settings directly: unlike Central's general fallback,
        // a failed read must make this estimate unavailable, not produce zero.
        livestreamPresenceSettingsPending = Promise.all([
          firestore.doc(CENTRAL_PUBLIC_SETTINGS_DOC_PATH).get(),
          firestore.doc(CENTRAL_PUBLIC_SUNDAY_SETTINGS_DOC_PATH).get(),
        ]).then(([settings, sundaySettings]) => {
          livestreamPresenceSettingsCache = {
            loadedAt: Date.now(),
            settings: toCentralSettingsFromFirestoreDoc_(settings),
            sundaySettings: toCentralSundaySettingsFromFirestoreDoc_(
                sundaySettings,
            ),
          };
        }).finally(() => {
          livestreamPresenceSettingsPending = null;
        });
      }
      await livestreamPresenceSettingsPending;
    }
    const {settings, sundaySettings} = livestreamPresenceSettingsCache;
    const mode = getSundayModeData_(
        settings, {}, [], sundaySettings, environment,
    );
    return {
      enabled: mode.enabled,
      timezone: mode.timezone,
      url: sundaySettings.sunday_livestream_url,
    };
  },
});

export const centralLivestreamPresence = onRequest({
  region: "us-central1",
  cors: false,
  maxInstances: 6,
  concurrency: 40,
  timeoutSeconds: 15,
  memory: "256MiB",
}, createPresenceHandler({
  service: livestreamPresenceService,
  emulator: process.env.FUNCTIONS_EMULATOR === "true",
}));

export const centralLivestreamPresenceCleanup = onSchedule({
  region: "us-central1",
  schedule: "17 * * * *",
  timeZone: "America/Chicago",
  maxInstances: 1,
  timeoutSeconds: 300,
  memory: "256MiB",
}, async () => {
  await cleanupPresence(firestore);
});

export const centralDominoCalendar = onRequest({
  region: "us-central1",
  cors: false,
}, createDominoHandler({
  firestore,
  verifyToken: (token) => admin.auth().verifyIdToken(token),
  permissionFor: getAnnualPlannerPageAccess_,
  serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp(),
}));

const homePromotionsService = createHomePromotionsService({
  firestore,
  timestampFromMillis: (millis) => admin.firestore.Timestamp.fromMillis(millis),
  serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp(),
});

export const homePromotionsAdmin = onRequest({
  region: "us-central1",
  cors: false,
  secrets: [...PLANNING_CENTER_SECRETS, CENTRAL_CALENDAR_SIGNING_KEY],
}, createHomePromotionsHandler({
  service: homePromotionsService,
  verifyAccess: async (request, write) => {
    const actor = await verifyCentralAdminRequest_(request);
    if (!isAllowedCentralAdminEmail_(actor.email)) {
      const error = new Error("Use an authorized CrossPointe account.");
      error.status = 403;
      error.code = "admin-email-required";
      throw error;
    }
    return assertHomePromotionAccess(actor, write);
  },
  loadPublicData: async (request) => filterExpiredCentralEvents(
      await buildCentralDataPayload_(getCentralDataEnvironment_(request)),
  ),
}));

/**
 * Resolve saved placements at response time, including cached source responses.
 * @param {object} data Current public content.
 * @return {Promise<object>} Content plus eligible Home highlights.
 */
async function withHomeHighlights_(data) {
  const visibleData = filterExpiredCentralEvents(data);
  try {
    const homeHighlights = await homePromotionsService
        .publicProjection(visibleData);
    return {...visibleData, homeHighlights};
  } catch (error) {
    // A schedule read failure must not take down the rest of Central.
    console.error("Unable to resolve Home highlights", error);
    return {...visibleData,
      homeHighlights: resolveHomePromotionHighlights([], visibleData)};
  }
}

export const centralData = onRequest(
    {
      region: "us-central1",
      cors: true,
      secrets: [
        ...PLANNING_CENTER_SECRETS,
        CENTRAL_CALENDAR_SIGNING_KEY,
      ],
    },
    async (request, response) => {
      if (request.method !== "GET") {
        response.status(405).json({
          error: "Method not allowed.",
        });
        return;
      }

      try {
        const environment = getCentralDataEnvironment_(request);
        const cacheKey = CENTRAL_DATA_CACHE_KEY_PREFIX + environment;
        const cachedEntry = cachedCentralDataByMode.get(
            cacheKey,
        ) || null;

        if (
          cachedEntry &&
          cachedEntry.data &&
          (Date.now() - cachedEntry.fetchedAt) < CENTRAL_CACHE_TTL_MS
        ) {
          const refreshedData = await refreshCentralSundayModeData_(
              cachedEntry.data,
              environment,
          );
          cachedEntry.data = refreshedData;
          response.set("Cache-Control", "no-store");
          response.status(200).json(
              await withHomeHighlights_(refreshedData),
          );
          return;
        }

        if (cachedEntry && cachedEntry.promise) {
          const pendingPayload = await cachedEntry.promise;
          response.set("Cache-Control", "no-store");
          response.status(200).json(
              await withHomeHighlights_(pendingPayload),
          );
          return;
        }

        const payloadPromise = buildCentralDataPayload_(environment)
            .then((combinedData) => {
              const payload = {
                ...combinedData,
                youVersionAppKey: YOUVERSION_APP_KEY,
              };
              cachedCentralDataByMode.set(cacheKey, {
                data: payload,
                fetchedAt: Date.now(),
                promise: null,
              });
              return payload;
            })
            .catch((error) => {
              if (cachedEntry && cachedEntry.data) {
                cachedCentralDataByMode.set(cacheKey, cachedEntry);
              } else {
                cachedCentralDataByMode.delete(cacheKey);
              }
              throw error;
            });

        cachedCentralDataByMode.set(cacheKey, {
          data: cachedEntry && cachedEntry.data || null,
          fetchedAt: cachedEntry && cachedEntry.fetchedAt || 0,
          promise: payloadPromise,
        });
        const payload = await payloadPromise;

        response.set("Cache-Control", "no-store");
        response.status(200).json(await withHomeHighlights_(payload));
      } catch (error) {
        response.status(500).json({
          error: error && error.message ?
            error.message :
            "Unable to load CrossPointe Central.",
        });
      }
    },
);

export const eventEditorAccess = onRequest(
    {
      region: "us-central1",
      cors: true,
    },
    async (request, response) => {
      response.set("Cache-Control", "no-store");
      if (request.method !== "GET") {
        response.status(405).json({error: "Method not allowed."});
        return;
      }

      const idToken = getBearerToken_(request.get("Authorization"));
      if (!idToken) {
        response.status(401).json({error: "Sign in to Central Admin first."});
        return;
      }

      try {
        const decodedToken = await admin.auth().verifyIdToken(idToken);
        const email = normalizeAdminEmail_(decodedToken.email);
        if (!isAllowedCentralAdminEmail_(email)) {
          response.status(403).json({error: "Event access denied."});
          return;
        }
        const snapshot = await firestore
            .doc(getCentralAdminUserDocPath_(decodedToken.uid))
            .get();
        if (!snapshot.exists || snapshot.get("active") !== true) {
          response.status(403).json({error: "Event access denied."});
          return;
        }
        const permission = getManagedAdminSectionPermission_(
            snapshot.get("pageAccess") || {},
            "events",
        );
        response.status(200).json({
          ok: true,
          permission,
          canView: permission !== "none",
          canEdit: permission === "propose" ||
            canPublishPreviewWithPermission_(permission),
        });
      } catch (error) {
        response.status(401).json({error: "Your admin session expired."});
      }
    },
);

export const centralPushSubscription = onRequest(
    {
      region: "us-central1",
      cors: false,
    },
    pushSubscriptionHandler,
);

export const centralPushSend = onRequest(
    {
      region: "us-central1",
      cors: false,
    },
    pushSendHandler,
);

export const centralPushSchedule = onRequest(
    {
      region: "us-central1",
      cors: false,
    },
    pushScheduleHandler,
);

export const centralPushDispatchScheduled = onSchedule(
    {
      region: "us-central1",
      schedule: "every 1 minutes",
      timeZone: "America/Chicago",
      maxInstances: 1,
    },
    async () => {
      const summary = await pushScheduleDispatcher();
      if (summary.dueCount > 0) {
        console.info("Scheduled push notification dispatch complete.", summary);
      }
    },
);

export const wayfinderPrototypeQuery = onRequest(
    {
      region: "us-central1",
      cors: true,
    },
    createWayfinderPrototypeHandler({
      admin: admin,
      firestore: firestore,
      isAllowedAdminEmail: isAllowedCentralAdminEmail_,
      getAdminUserDocPath: getCentralAdminUserDocPath_,
      getActiveKnowledgeOverrides: () =>
        getActiveWayfinderKnowledgeOverrides(firestore),
    }),
);

// Stored in Secret Manager and exposed only to the Wayfinder answer function.
const WAYFINDER_GEMINI_API_KEY = defineSecret("WAYFINDER_GEMINI_API_KEY");
const wayfinderBetaService = createFirestoreWayfinderBetaService({
  firestore,
  timestampFromDate: (date) => admin.firestore.Timestamp.fromDate(date),
});
const wayfinderGeminiGenerator = createDeveloperApiWayfinderGenerator({
  getApiKey: () => WAYFINDER_GEMINI_API_KEY.value(),
  model: process.env.WAYFINDER_GEMINI_MODEL || DEFAULT_WAYFINDER_MODEL,
  onUsage: (metrics) => {
    console.info("Wayfinder Gemini usage.", metrics);
  },
});
const wayfinderNoticeDraftGenerator = createWayfinderNoticeDraftGenerator({
  getApiKey: () => WAYFINDER_GEMINI_API_KEY.value(),
  model: process.env.WAYFINDER_GEMINI_MODEL || DEFAULT_WAYFINDER_MODEL,
  timezone: PCO_TIMEZONE,
});
const wayfinderKnowledgeChangeGenerator =
  createWayfinderKnowledgeChangeGenerator({
    getApiKey: () => WAYFINDER_GEMINI_API_KEY.value(),
    model: process.env.WAYFINDER_GEMINI_MODEL || DEFAULT_WAYFINDER_MODEL,
  });
const wayfinderEvaluationAnswerHandler = createWayfinderAnswerHandler({
  admin: admin,
  firestore: firestore,
  generateAnswer: wayfinderGeminiGenerator,
  retrieveLiveContext: getWayfinderPlanningCenterContext_,
  getActiveNotices: () => getActiveWayfinderNotices(firestore),
  getActiveKnowledgeOverrides: () =>
    getActiveWayfinderKnowledgeOverrides(firestore),
  getWebsiteEntries: (question) =>
    getRelevantWayfinderWebsiteEntries(firestore, question),
  getFeaturedEventEntries: getWayfinderFeaturedEventEntries,
  requireAdminAuth: false,
  publicResponse: false,
  model: process.env.WAYFINDER_GEMINI_MODEL || DEFAULT_WAYFINDER_MODEL,
});
const wayfinderBetaAnswerCore = createWayfinderAnswerHandler({
  admin,
  firestore,
  generateAnswer: wayfinderGeminiGenerator,
  retrieveLiveContext: getWayfinderPlanningCenterContext_,
  getActiveNotices: () => getActiveWayfinderNotices(firestore),
  getActiveKnowledgeOverrides: () =>
    getActiveWayfinderKnowledgeOverrides(firestore),
  getWebsiteEntries: (question) =>
    getRelevantWayfinderWebsiteEntries(firestore, question),
  getFeaturedEventEntries: getWayfinderFeaturedEventEntries,
  requireAdminAuth: false,
  publicResponse: true,
  model: process.env.WAYFINDER_GEMINI_MODEL || DEFAULT_WAYFINDER_MODEL,
});
const wayfinderBetaFeedbackCore = createWayfinderPublicFeedbackHandler({
  firestore,
  serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp(),
  getAttribution: (request) => ({
    source: "beta_chat",
    betaAccessId: request.wayfinderBetaAccess &&
      request.wayfinderBetaAccess.accessId,
    betaInviteId: request.wayfinderBetaAccess &&
      request.wayfinderBetaAccess.inviteId,
  }),
});

export const wayfinderNoticeCommand = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 60,
      memory: "256MiB",
      secrets: [WAYFINDER_GEMINI_API_KEY],
    },
    createWayfinderNoticeCommandHandler({
      admin: admin,
      firestore: firestore,
      isAllowedAdminEmail: isAllowedCentralAdminEmail_,
      getAdminUserDocPath: getCentralAdminUserDocPath_,
      generateDraft: wayfinderNoticeDraftGenerator,
    }),
);

export const wayfinderKnowledgeChange = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 60,
      memory: "256MiB",
      secrets: [WAYFINDER_GEMINI_API_KEY],
    },
    createWayfinderKnowledgeChangeHandler({
      admin: admin,
      firestore: firestore,
      isAllowedAdminEmail: isAllowedCentralAdminEmail_,
      getAdminUserDocPath: getCentralAdminUserDocPath_,
      generateChange: wayfinderKnowledgeChangeGenerator,
    }),
);

export const wayfinderWebsiteIndex = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 180,
      memory: "512MiB",
    },
    createWayfinderWebsiteIndexHandler({
      admin: admin,
      firestore: firestore,
      isAllowedAdminEmail: isAllowedCentralAdminEmail_,
      getAdminUserDocPath: getCentralAdminUserDocPath_,
    }),
);

export const wayfinderFeaturedEventHealth = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 60,
      memory: "256MiB",
      secrets: PLANNING_CENTER_SECRETS,
    },
    createWayfinderFeaturedEventHealthHandler({
      admin,
      firestore,
      isAllowedAdminEmail: isAllowedCentralAdminEmail_,
      getAdminUserDocPath: getCentralAdminUserDocPath_,
      getFeaturedEvents: getWayfinderFeaturedEvents,
      fetchJson: fetchPcoJson_,
      timezone: PCO_TIMEZONE,
    }),
);

export const wayfinderPublicFeedback = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 30,
      memory: "256MiB",
    },
    createWayfinderPublicFeedbackHandler({
      admin,
      firestore: firestore,
      isAllowedAdminEmail: isAllowedCentralAdminEmail_,
      getAdminUserDocPath: getCentralAdminUserDocPath_,
      requireEnabled: async () => {
        const config = await getWayfinderAlphaConfig(firestore);
        return config.enabled;
      },
      serverTimestamp: () =>
        admin.firestore.FieldValue.serverTimestamp(),
    }),
);

export const wayfinderAdminFeedback = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 30,
      memory: "256MiB",
    },
    createWayfinderAdminFeedbackHandler({
      admin: admin,
      firestore: firestore,
      isAllowedAdminEmail: isAllowedCentralAdminEmail_,
      getAdminUserDocPath: getCentralAdminUserDocPath_,
      serverTimestamp: () =>
        admin.firestore.FieldValue.serverTimestamp(),
    }),
);

export const wayfinderEvaluations = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 300,
      memory: "512MiB",
      secrets: [WAYFINDER_GEMINI_API_KEY, ...PLANNING_CENTER_SECRETS],
    },
    createWayfinderEvaluationHandler({
      admin: admin,
      firestore: firestore,
      isAllowedAdminEmail: isAllowedCentralAdminEmail_,
      getAdminUserDocPath: getCentralAdminUserDocPath_,
      serverTimestamp: () =>
        admin.firestore.FieldValue.serverTimestamp(),
      executeCase: executeWayfinderEvaluationCase_,
    }),
);

export const wayfinderGenerateAnswer = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 60,
      memory: "256MiB",
      secrets: [WAYFINDER_GEMINI_API_KEY, ...PLANNING_CENTER_SECRETS],
    },
    createWayfinderAnswerHandler({
      admin: admin,
      firestore: firestore,
      isAllowedAdminEmail: isAllowedCentralAdminEmail_,
      getAdminUserDocPath: getCentralAdminUserDocPath_,
      generateAnswer: wayfinderGeminiGenerator,
      retrieveLiveContext: getWayfinderPlanningCenterContext_,
      getActiveNotices: () => getActiveWayfinderNotices(firestore),
      getActiveKnowledgeOverrides: () =>
        getActiveWayfinderKnowledgeOverrides(firestore),
      getWebsiteEntries: (question) =>
        getRelevantWayfinderWebsiteEntries(firestore, question),
      getFeaturedEventEntries: getWayfinderFeaturedEventEntries,
      model: process.env.WAYFINDER_GEMINI_MODEL || DEFAULT_WAYFINDER_MODEL,
    }),
);

export const wayfinderAlphaAccess = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 30,
      memory: "256MiB",
    },
    createWayfinderAlphaAccessHandler({
      admin,
      firestore,
      isAllowedAdminEmail: isAllowedCentralAdminEmail_,
      getAdminUserDocPath: getCentralAdminUserDocPath_,
    }),
);

export const wayfinderAlphaSettings = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 30,
      memory: "256MiB",
    },
    createWayfinderAlphaSettingsHandler({
      admin,
      firestore,
      isAllowedAdminEmail: isAllowedCentralAdminEmail_,
      getAdminUserDocPath: getCentralAdminUserDocPath_,
    }),
);

export const wayfinderBetaRedeem = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 30,
      memory: "256MiB",
    },
    createWayfinderBetaRedeemHandler({
      service: wayfinderBetaService,
    }),
);

export const wayfinderBetaAccess = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 30,
      memory: "256MiB",
    },
    createWayfinderBetaAccessHandler({
      service: wayfinderBetaService,
    }),
);

export const wayfinderBetaAnswer = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 60,
      memory: "256MiB",
      secrets: [WAYFINDER_GEMINI_API_KEY, ...PLANNING_CENTER_SECRETS],
    },
    createWayfinderBetaAnswerHandler({
      service: wayfinderBetaService,
      answerHandler: wayfinderBetaAnswerCore,
    }),
);

export const wayfinderBetaFeedback = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 30,
      memory: "256MiB",
    },
    createWayfinderBetaFeedbackHandler({
      service: wayfinderBetaService,
      feedbackHandler: wayfinderBetaFeedbackCore,
    }),
);

export const wayfinderBetaAdmin = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 60,
      memory: "256MiB",
    },
    createWayfinderBetaAdminHandler({
      admin,
      firestore,
      isAllowedAdminEmail: isAllowedCentralAdminEmail_,
      getAdminUserDocPath: getCentralAdminUserDocPath_,
      service: wayfinderBetaService,
    }),
);

export const wayfinderPublicAnswer = onRequest(
    {
      region: "us-central1",
      cors: true,
      timeoutSeconds: 60,
      memory: "256MiB",
      secrets: [WAYFINDER_GEMINI_API_KEY, ...PLANNING_CENTER_SECRETS],
    },
    createWayfinderAnswerHandler({
      admin: admin,
      firestore: firestore,
      isAllowedAdminEmail: isAllowedCentralAdminEmail_,
      getAdminUserDocPath: getCentralAdminUserDocPath_,
      generateAnswer: wayfinderGeminiGenerator,
      retrieveLiveContext: getWayfinderPlanningCenterContext_,
      getActiveNotices: () => getActiveWayfinderNotices(firestore),
      getActiveKnowledgeOverrides: () =>
        getActiveWayfinderKnowledgeOverrides(firestore),
      getWebsiteEntries: (question) =>
        getRelevantWayfinderWebsiteEntries(firestore, question),
      getFeaturedEventEntries: getWayfinderFeaturedEventEntries,
      requireEnabled: async () => {
        const config = await getWayfinderAlphaConfig(firestore);
        return config.enabled;
      },
      publicResponse: true,
      model: process.env.WAYFINDER_GEMINI_MODEL || DEFAULT_WAYFINDER_MODEL,
    }),
);

/**
 * Retrieves sanitized public Planning Center context for Wayfinder.
 *
 * @param {Object} request Live-source request from the Wayfinder handler.
 * @return {Promise<Object>} Sanitized live entries and source statuses.
 */
async function getWayfinderPlanningCenterContext_(request) {
  const roomRulesOverride = await getFirestoreRoomRulesOverride_();
  const roomRules = roomRulesOverride.shouldOverride ?
    roomRulesOverride.items : getDefaultCentralRoomRules_();
  const retriever = createWayfinderPlanningCenterRetriever({
    fetchJson: fetchPcoJson_,
    timezone: PCO_TIMEZONE,
    centralTagName: PCO_CENTRAL_TAG_NAME,
    priorityTagName: PCO_WAYFINDER_PRIORITY_TAG_NAME,
    getFeaturedEvents: getWayfinderFeaturedEvents,
    resolveEventRooms: (instanceId) => {
      return getEventInstanceRooms_(instanceId, roomRules);
    },
  });
  return retriever(request);
}

/**
 * Runs one curated evaluation case through the private diagnostic pipeline.
 *
 * @param {Object} testCase Curated evaluation case.
 * @return {Promise<Object>} Private Wayfinder answer payload.
 */
async function executeWayfinderEvaluationCase_(testCase) {
  const conversation = Array.isArray(testCase.conversation) ?
    testCase.conversation : [];
  const finalMessage = conversation[conversation.length - 1] || {};
  return new Promise((resolve, reject) => {
    const response = {
      set: () => response,
      status: (statusCode) => {
        response.statusCode = statusCode;
        return response;
      },
      json: (body) => {
        if (response.statusCode >= 400) {
          reject(new Error(String(body && body.error || "Evaluation failed.")));
          return;
        }
        resolve(body);
      },
      statusCode: 200,
    };
    wayfinderEvaluationAnswerHandler({
      method: "POST",
      headers: {
        "x-wayfinder-session": "evaluation-" + crypto.randomUUID(),
      },
      ip: "wayfinder-evaluation",
      body: {
        question: String(finalMessage.content || ""),
        history: conversation.slice(0, -1),
      },
    }, response).catch(reject);
  });
}

export const centralCalendarEvent = onRequest(
    {
      region: "us-central1",
      cors: true,
      secrets: [CENTRAL_CALENDAR_SIGNING_KEY],
    },
    (request, response) => {
      if (request.method !== "GET") {
        response.status(405).json({
          error: "Method not allowed.",
        });
        return;
      }

      try {
        const event = decodeCalendarEventToken_(
            request.query.event,
            request.query.signature,
        );
        const calendar = buildIcsCalendar_(event);
        const forceDownload = String(request.query.download || "") === "1";

        response.set("Cache-Control", "public, max-age=300");
        response.set("Content-Type", "text/calendar; charset=utf-8");
        response.set("X-Content-Type-Options", "nosniff");
        response.set(
            "Content-Disposition",
            (forceDownload ? "attachment" : "inline") +
              "; filename=\"" + calendar.filename + "\"",
        );
        response.status(200).send(calendar.content);
      } catch (error) {
        response.status(400).json({
          error: "This calendar event link is invalid or has expired.",
        });
      }
    },
);

export const sundayScripture = onRequest(
    {
      region: "us-central1",
      cors: true,
    },
    async (request, response) => {
      if (request.method !== "GET") {
        response.status(405).json({
          error: "Method not allowed.",
        });
        return;
      }

      if (!YOUVERSION_APP_KEY) {
        response.status(500).json({
          error: "YOUVERSION_APP_KEY is missing in functions/.env.",
        });
        return;
      }

      const reference = String(request.query.reference || "").trim();
      const bibleId = String(
          request.query.bible_id || YOUVERSION_DEFAULT_BIBLE_ID || "",
      ).trim();

      if (!reference) {
        response.status(400).json({
          error: "A scripture reference is required.",
        });
        return;
      }

      if (!bibleId) {
        response.status(400).json({
          error: "A YouVersion Bible ID is required.",
        });
        return;
      }

      const parsedReference = parseYouVersionReference_(reference);
      if (!parsedReference) {
        response.status(400).json({
          error: "Could not parse the scripture reference. Use a format like John 3:16 or 1 Kings 8.",
        });
        return;
      }

      const cacheKey = bibleId + ":" + parsedReference.usfm;
      const cachedPassage = cachedYouVersionPassages.get(cacheKey);

      if (
        cachedPassage &&
        (Date.now() - cachedPassage.savedAt) < YOUVERSION_CACHE_TTL_MS
      ) {
        response.set("Cache-Control", "no-store");
        response.status(200).json(cachedPassage.payload);
        return;
      }

      try {
        const upstreamUrl =
          YOUVERSION_API_BASE_URL +
          "/bibles/" + encodeURIComponent(bibleId) +
          "/passages/" + encodeURIComponent(parsedReference.usfm);

        const upstreamResponse = await fetch(upstreamUrl, {
          method: "GET",
          headers: {
            Accept: "application/json",
            "X-YVP-App-Key": YOUVERSION_APP_KEY,
          },
        });

        const upstreamText = await upstreamResponse.text();
        let upstreamPayload = null;

        try {
          upstreamPayload = JSON.parse(upstreamText);
        } catch (error) {
          response.status(502).json({
            error: "YouVersion returned a non-JSON response.",
            detail: upstreamText.slice(0, 300),
          });
          return;
        }

        if (!upstreamResponse.ok) {
          const statusCode =
            upstreamResponse.status >= 400 &&
            upstreamResponse.status < 500 ?
              upstreamResponse.status :
              502;

          response.status(statusCode).json({
            error:
              extractBestMessage_(upstreamPayload) ||
              "Could not load the YouVersion passage.",
          });
          return;
        }

        const extractedPassage = extractYouVersionPassageContent_(upstreamPayload);
        if (!extractedPassage || (!extractedPassage.html && !extractedPassage.text)) {
          response.status(502).json({
            error: "YouVersion returned data, but Central could not extract the passage text.",
          });
          return;
        }

        const payload = {
          reference: reference,
          normalizedReference: parsedReference.displayReference,
          usfm: parsedReference.usfm,
          bibleId: bibleId,
          html: extractedPassage.html,
          text: extractedPassage.text,
          sourceUrl: buildBibleDotComSearchUrl_(reference),
        };

        cachedYouVersionPassages.set(cacheKey, {
          savedAt: Date.now(),
          payload: payload,
        });

        response.set("Cache-Control", "no-store");
        response.status(200).json(payload);
      } catch (error) {
        response.status(500).json({
          error: error && error.message ?
            error.message :
            "Unable to reach YouVersion.",
        });
      }
    },
);

export const bootstrapFirstAdminUser = onRequest(
    {
      region: "us-central1",
      cors: true,
    },
    async (request, response) => {
      if (request.method !== "POST") {
        response.status(405).json({
          error: "Method not allowed.",
        });
        return;
      }

      const idToken = getBearerToken_(request.headers.authorization);
      if (!idToken) {
        response.status(401).json({
          error: "Missing Firebase ID token. Sign in again and retry.",
        });
        return;
      }

      let decodedToken = null;
      try {
        decodedToken = await admin.auth().verifyIdToken(idToken);
      } catch (error) {
        response.status(401).json({
          error: "Your Firebase sign-in expired. Sign in again and retry.",
        });
        return;
      }

      const email = normalizeAdminEmail_(decodedToken.email);
      if (!isAllowedCentralAdminEmail_(email)) {
        response.status(403).json({
          error:
            "Use a CrossPointe account or an explicitly allowed tester account to bootstrap the first admin user.",
        });
        return;
      }

      try {
        const bootstrapResult = await createFirstAdminUser_(decodedToken);

        response.set("Cache-Control", "no-store");
        response.status(200).json({
          ok: true,
          status: bootstrapResult.status,
          path: getCentralAdminUserDocPath_(decodedToken.uid),
          message: bootstrapResult.status === "exists" ?
            "Your admin user record already exists. Reloading it now is safe." :
            "Your first admin access record was created successfully.",
        });
      } catch (error) {
        const statusCode =
          error && error.code === "bootstrap-closed" ? 409 : 500;

        response.status(statusCode).json({
          error: getFirstAdminBootstrapErrorMessage_(error),
          code: error && error.code ? error.code : "",
          path: getCentralAdminUserDocPath_(decodedToken.uid),
        });
      }
    },
);

export const listAdminUsers = onRequest(
    {
      region: "us-central1",
      cors: true,
    },
    async (request, response) => {
      if (request.method !== "GET") {
        response.status(405).json({
          error: "Method not allowed.",
        });
        return;
      }

      const idToken = getBearerToken_(request.headers.authorization);
      if (!idToken) {
        response.status(401).json({
          error: "Missing Firebase ID token. Sign in again and retry.",
        });
        return;
      }

      let decodedToken = null;
      try {
        decodedToken = await admin.auth().verifyIdToken(idToken);
      } catch (error) {
        response.status(401).json({
          error: "Your Firebase sign-in expired. Sign in again and retry.",
        });
        return;
      }

      try {
        await verifyAdminUserManagerAccess_(decodedToken);
        const [userSnapshot, inviteSnapshot] = await Promise.all([
          firestore
              .collection(CENTRAL_ADMIN_USERS_COLLECTION_PATH)
              .get(),
          firestore
              .collection(CENTRAL_ADMIN_INVITES_COLLECTION_PATH)
              .where("status", "==", "pending")
              .get(),
        ]);

        response.set("Cache-Control", "no-store");
        response.status(200).json({
          ok: true,
          // Older list handlers cannot persist independent Planner grants.
          permissionsVersion: 2,
          items: userSnapshot.docs
              .map((docSnapshot) => normalizeManagedAdminUserResponse_(
                  docSnapshot,
              ))
              .concat(
                  inviteSnapshot.docs.map((docSnapshot) => {
                    return normalizeManagedAdminInviteResponse_(docSnapshot);
                  }),
              )
              .sort((leftItem, rightItem) => {
                const leftLabel = String(
                    leftItem.displayName ||
                    leftItem.email ||
                    leftItem.uid ||
                    "",
                ).toLowerCase();
                const rightLabel = String(
                    rightItem.displayName ||
                    rightItem.email ||
                    rightItem.uid ||
                    "",
                ).toLowerCase();

                return leftLabel.localeCompare(rightLabel);
              }),
        });
      } catch (error) {
        response.status(getAdminUserManagementStatusCode_(error)).json({
          error: getAdminUserManagementErrorMessage_(error),
          code: error && error.code ? error.code : "",
        });
      }
    },
);

export const upsertAdminUser = onRequest(
    {
      region: "us-central1",
      cors: true,
      secrets: GMAIL_SECRETS,
    },
    async (request, response) => {
      if (request.method !== "POST") {
        response.status(405).json({
          error: "Method not allowed.",
        });
        return;
      }

      const idToken = getBearerToken_(request.headers.authorization);
      if (!idToken) {
        response.status(401).json({
          error: "Missing Firebase ID token. Sign in again and retry.",
        });
        return;
      }

      let decodedToken = null;
      try {
        decodedToken = await admin.auth().verifyIdToken(idToken);
      } catch (error) {
        response.status(401).json({
          error: "Your Firebase sign-in expired. Sign in again and retry.",
        });
        return;
      }

      try {
        const manager = await verifyAdminUserManagerAccess_(decodedToken);
        const upsertResult = await upsertAdminUserRecord_(
            manager,
            request.body && typeof request.body === "object" ?
              request.body :
              {},
            request,
        );

        response.set("Cache-Control", "no-store");
        response.status(200).json({
          ok: true,
          uid: upsertResult.uid,
          inviteId: upsertResult.inviteId || "",
          recordType: upsertResult.recordType || "user",
          path: upsertResult.recordType === "invite" ?
            getCentralAdminInviteDocPath_(upsertResult.inviteId) :
            getCentralAdminUserDocPath_(upsertResult.uid),
          message: upsertResult.message,
        });
      } catch (error) {
        response.status(getAdminUserManagementStatusCode_(error)).json({
          error: getAdminUserManagementErrorMessage_(error),
          code: error && error.code ? error.code : "",
        });
      }
    },
);

export const sendPlannerBrief = onRequest(
    {
      region: "us-central1",
      cors: true,
      secrets: GMAIL_SECRETS,
    },
    async (request, response) => {
      if (request.method !== "POST") {
        response.status(405).json({error: "Method not allowed."});
        return;
      }

      const idToken = getBearerToken_(request.headers.authorization);
      if (!idToken) {
        response.status(401).json({
          error: "Sign in to Promotion Planner before sending a brief.",
        });
        return;
      }

      let decodedToken = null;
      try {
        decodedToken = await admin.auth().verifyIdToken(idToken);
      } catch (error) {
        response.status(401).json({
          error: "Your Planner session expired. Sign in again and retry.",
        });
        return;
      }

      try {
        const sender = await verifyPlannerBriefSenderAccess_(decodedToken);
        const payload = normalizePlannerBriefEmailPayload(
            request.body && typeof request.body === "object" ?
              request.body :
              {},
        );
        const emailText = buildPlannerBriefEmailText(payload);
        const emailHtml = buildPlannerBriefEmailHtml(payload);
        const deliveries = await Promise.all(payload.recipients.map((to) => {
          return sendCentralEmail_({
            to,
            replyTo: sender.email,
            subject: payload.subject,
            text: emailText,
            html: emailHtml,
            attachments: [payload.attachment],
          });
        }));

        response.set("Cache-Control", "no-store");
        response.status(200).json({
          ok: true,
          recipientCount: payload.recipients.length,
          messageIds: deliveries
              .map((delivery) => delivery.id)
              .filter(Boolean),
          message: payload.recipients.length === 1 ?
            "Promotion brief sent." :
            `Promotion brief sent to ${payload.recipients.length} recipients.`,
        });
      } catch (error) {
        response.status(Number(error && error.statusCode) || 500).json({
          error: error && error.message ?
            error.message :
            "Central could not send the promotion brief.",
        });
      }
    },
);

/**
 * Converts a normalized date-only value into a stable Firestore timestamp.
 * Noon UTC avoids a local-time rollover when Planner renders the date.
 *
 * @param {string|null} value ISO date-only value.
 * @return {FirebaseFirestore.Timestamp|null} Firestore timestamp or null.
 */
function plannerDateTimestamp_(value) {
  const normalized = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return null;
  const parsed = new Date(`${normalized}T12:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== normalized) {
    return null;
  }
  return admin.firestore.Timestamp.fromDate(parsed);
}

/**
 * Converts the pure webhook normalizer output to the private Firestore shape.
 * The mapping is explicit so new upstream fields cannot be persisted by
 * accident.
 *
 * @param {Object} source Normalized campaign request.
 * @return {Object} Firestore-safe request document.
 */
function plannerRequestForFirestore_(source) {
  const submittedAt = new Date(source.submittedAt);
  const receivedAt = new Date(source.receivedAt);
  const timestamp = admin.firestore.FieldValue.serverTimestamp();
  return {
    schemaVersion: 1,
    source: "planning-center-form",
    sourceFormId: String(source.sourceFormId || ""),
    sourceFormName: String(source.sourceFormName || "").slice(0, 120),
    sourceSubmissionId: String(source.sourceSubmissionId || ""),
    submittedAt: admin.firestore.Timestamp.fromDate(submittedAt),
    receivedAt: admin.firestore.Timestamp.fromDate(receivedAt),
    status: "pending-review",
    proposedName: String(source.proposedName || "Untitled promotion request")
        .trim().slice(0, 140) || "Untitled promotion request",
    ministry: String(source.ministry || "").slice(0, 140),
    description: String(source.description || "").slice(0, 3000),
    notes: String(source.notes || "").slice(0, 3000),
    requestedPlatforms: Array.isArray(source.requestedPlatforms) ?
      source.requestedPlatforms.map((value) => String(value).slice(0, 120))
          .filter(Boolean).slice(0, 12) : [],
    requestedPromotionStart:
      plannerDateTimestamp_(source.requestedPromotionStart),
    requestedPromotionEnd:
      plannerDateTimestamp_(source.requestedPromotionEnd),
    rawEventDateText: String(source.rawEventDateText || "").slice(0, 500),
    eventDate: plannerDateTimestamp_(source.eventDate),
    eventDates: Array.isArray(source.eventDates) ?
      source.eventDates.map(plannerDateTimestamp_).filter(Boolean).slice(0, 8) :
      [],
    eventDateEnd: plannerDateTimestamp_(source.eventDateEnd),
    dateParseStatus: source.dateParseStatus,
    dateParseKind: source.dateParseKind || null,
    dateSource: source.dateSource,
    eligibility: {qualified: true},
    campaignId: "",
    reviewedByUid: "",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

/**
 * Checks whether an Admin SDK create failed because the document exists.
 *
 * @param {Error|Object} error Firestore error.
 * @return {boolean} Whether this is an idempotent duplicate delivery.
 */
function isAlreadyExistsError_(error) {
  const code = String(error && error.code || "").toLowerCase();
  return code === "6" || code === "already-exists" ||
    code === "already_exists";
}

// Planner requests have their own recipient policy and outbox; Admin Change
// Request approval permissions never enroll a user in these alerts.
export const plannerRequestCreated = onDocumentCreated({
  region: "us-central1",
  document: "centralPromotionRequests/{requestId}",
  secrets: CHANGE_REQUEST_NOTIFICATION_SECRETS,
  retry: true,
}, async (event) => {
  if (event.data?.data()?.status !== "pending-review") return;
  const eventId = await plannerRequestNotificationRuntime.enqueue(
      "submitted", event.params.requestId,
  );
  await plannerRequestNotificationRuntime.dispatch(eventId);
});

export const plannerRequestReminderScheduled = onSchedule({
  region: "us-central1",
  schedule: "0 8 * * *",
  timeZone: "America/Chicago",
  maxInstances: 1,
  retryCount: 3,
  secrets: CHANGE_REQUEST_NOTIFICATION_SECRETS,
}, async (event) => {
  const eventId = await plannerRequestNotificationRuntime.enqueue(
      "reminder", "", event.scheduleTime || Date.now(),
  );
  await plannerRequestNotificationRuntime.dispatch(eventId);
});

export const plannerRequestNotificationDispatchScheduled = onSchedule({
  region: "us-central1",
  schedule: "every 1 minutes",
  timeZone: "America/Chicago",
  maxInstances: 1,
  secrets: CHANGE_REQUEST_NOTIFICATION_SECRETS,
}, async () => {
  await plannerRequestNotificationRuntime.drain();
});

let approvalsRuntime;
function getApprovalsRuntime_() {
  if (approvalsRuntime) return approvalsRuntime;
  const emulator = process.env.FUNCTIONS_EMULATOR === "true";
  const deliveryConfig = readApprovalsConfig();
  const baseUrl = deliveryConfig.baseUrl;
  const sendEmail = async (message) => {
    if (emulator) {
      // Captured locally for emulator integration tests. Never contact Gmail.
      const ref = await firestore.collection("centralApprovalTestMail")
          .add({...message, capturedAtMs: Date.now()});
      return {id: ref.id};
    }
    deliveryConfig.assertDeliveryAllowed(message.to);
    return sendCentralEmail_(message);
  };
  const sendPumble = async (message) => {
    if (emulator) {
      const ref = await firestore.collection("centralApprovalTestPumble")
          .add({...message, capturedAtMs: Date.now()});
      return {id: ref.id};
    }
    deliveryConfig.assertDeliveryAllowed(message.recipientEmail);
    return changeRequestPumbleTransport.send(message);
  };
  const projectId = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || admin.app().options.projectId || "crosspointe-central";
  let service;
  const media = createApprovalsMediaService({
    firestore, bucket: admin.storage().bucket(), projectId, local: emulator,
    location: "us-central1",
    getAccessToken: async () => {
      if (emulator) throw new Error("Cloud transcoding is disabled in the local emulator.");
      return (await admin.app().options.credential.getAccessToken()).access_token;
    },
    resumePending: (packageId) => service.resumePending(packageId),
  });
  service = createApprovalsService({firestore, resolveAssets: media.resolveAssets});
  const access = createApprovalsAccessService({firestore, auth: admin.auth(), sendEmail, baseUrl});
  const notifications = createApprovalsNotifications({firestore, sendEmail, sendPumble, baseUrl,
    createReviewLink: access.issueReviewLink});
  const handler = createApprovalsHandler({service, access, media, notifications, firestore,
    allowedOrigins: [new URL(baseUrl).origin], emulator});
  approvalsRuntime = {service, access, media, notifications, handler};
  return approvalsRuntime;
}

const fetchReportingWorkflowPage = (url) =>
  fetchPcoJson_(url, {redirect: "error", apiVersion: "2025-07-17"});

export const centralReportingApi = onRequest({
  region: "us-central1", timeoutSeconds: 60, secrets: PLANNING_CENTER_SECRETS,
}, createReportingHandler({firestore, auth: admin.auth(),
  fetchWorkflowPage: fetchReportingWorkflowPage}));

export const centralReportingWorkflowSync = onSchedule({
  schedule: "15 6 * * *", timeZone: "America/Chicago",
  region: "us-central1", timeoutSeconds: 300, maxInstances: 1,
  secrets: PLANNING_CENTER_SECRETS,
}, async (event) => {
  const result = await syncReportingWorkflows({
    firestore,
    fetchPage: fetchReportingWorkflowPage,
    workflowId: process.env.REPORTING_PCO_WORKFLOW_ID,
    metricId: process.env.REPORTING_PCO_METRIC_ID,
    lookbackWeeks: process.env.REPORTING_PCO_LOOKBACK_WEEKS,
    now: new Date(event.scheduleTime),
  });
  console.info("Central Reporting workflow sync", result);
});

export const centralReportingGroupsSync = onSchedule({
  schedule: "30 6 * * 1", timeZone: "America/Chicago",
  region: "us-central1", timeoutSeconds: 540, maxInstances: 1, concurrency: 1,
  retryCount: 2, minBackoffSeconds: 300, maxBackoffSeconds: 1800,
  secrets: PLANNING_CENTER_SECRETS,
}, async () => {
  const result = await syncGroupsReporting({
    firestore, trackJoins: true,
    fetchPage: (url) => fetchPcoJson_(url, {
      redirect: "error", apiVersion: "2026-11-10",
    }),
    groupIds: process.env.REPORTING_PCO_GROUP_IDS,
    groupTypeIds: process.env.REPORTING_PCO_GROUP_TYPE_IDS,
  });
  if (result.status === "synced") {
    console.info("Central Reporting Groups sync", result.date, result.observations);
  }
});

export const centralReportingChildrenCheckInsSync = onSchedule({
  schedule: "45 6 * * 1", timeZone: "America/Chicago",
  region: "us-central1", timeoutSeconds: 300, maxInstances: 1, concurrency: 1,
  retryCount: 2, minBackoffSeconds: 300, maxBackoffSeconds: 1800,
  secrets: PLANNING_CENTER_SECRETS,
}, async () => {
  const result = await syncChildrenCheckIns({
    firestore,
    fetchPage: (url) => fetchPcoJson_(url, {
      redirect: "error", apiVersion: "2025-05-28",
    }),
    eventId: process.env.REPORTING_PCO_CHILDREN_CHECK_INS_EVENT_ID,
    locationIds: process.env.REPORTING_PCO_CHILDREN_CHECK_INS_LOCATION_IDS,
    volunteerLocationIds:
      process.env.REPORTING_PCO_CHILDREN_CHECK_INS_VOLUNTEER_LOCATION_IDS,
    lookbackWeeks: process.env.REPORTING_PCO_CHILDREN_CHECK_INS_LOOKBACK_WEEKS,
  });
  console.info("Central Reporting children’s check-ins sync", result);
});

export const centralReportingStudentCheckInsSync = onSchedule({
  schedule: "0 7 * * 1,4", timeZone: "America/Chicago",
  region: "us-central1", timeoutSeconds: 300, maxInstances: 1, concurrency: 1,
  retryCount: 2, minBackoffSeconds: 300, maxBackoffSeconds: 1800,
  secrets: PLANNING_CENTER_SECRETS,
}, async () => {
  const days = ["sunday", "wednesday"];
  const results = await Promise.allSettled(days.map(async (day) => {
    const result = await syncStudentCheckIns({
      firestore, day,
      fetchPage: (url) => fetchPcoJson_(url, {
        redirect: "error", apiVersion: "2025-05-28",
      }),
      eventId: day === "sunday" ?
        process.env.REPORTING_PCO_STUDENTS_SUNDAY_CHECK_INS_EVENT_ID :
        process.env.REPORTING_PCO_STUDENTS_WEDNESDAY_CHECK_INS_EVENT_ID,
      lookbackWeeks:
        process.env.REPORTING_PCO_STUDENTS_CHECK_INS_LOOKBACK_WEEKS,
    });
    console.info("Central Reporting student check-ins sync", day, result);
  }));
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
});

export const centralReportingEngagementSync = onSchedule({
  schedule: "30 7 * * 1,4", timeZone: "America/Chicago",
  region: "us-central1", timeoutSeconds: 540, maxInstances: 1, concurrency: 1,
  retryCount: 1, minBackoffSeconds: 300,
  secrets: PLANNING_CENTER_SECRETS,
}, async () => {
  const result = await syncEngagement({
    firestore,
    fetchCheckIns: (url) => fetchPcoJson_(url, {
      redirect: "error", apiVersion: "2025-05-28",
    }),
    fetchPeople: (url) => fetchPcoJson_(url, {
      redirect: "error", apiVersion: "2026-10-05",
    }),
  });
  console.info("Central Reporting engagement sync", result);
});

export const centralReportingCreativeSync = onSchedule({
  schedule: "15 8 * * *", timeZone: "America/Chicago",
  region: "us-central1", timeoutSeconds: 300, maxInstances: 1, concurrency: 1,
}, async (event) => {
  const results = await syncCreativeReporting({
    firestore, store: createReportingStore(firestore), now: new Date(event.scheduleTime),
  });
  if (results.mode === "verification") {
    logInfo("Central Reporting Creative verification", results);
    if (results.readStatus === "failed") throw new Error("Creative verification source read failed.");
  } else if (Object.keys(results).length) {
    if (results.tiktok?.mode === "check") {
      logInfo("Central Reporting TikTok comparison", results.tiktok);
    }
    console.info("Central Reporting Creative sync", results);
  }
});

export const centralApprovalsApi = onRequest({
  serviceAccount: APPROVALS_SERVICE_ACCOUNT,
  region: "us-central1", timeoutSeconds: 120, memory: "512MiB",
  // Finalizing uploads fully decodes images; bound concurrent memory use.
  concurrency: 2, maxInstances: 10,
  secrets: GMAIL_SECRETS,
}, (request, response) => getApprovalsRuntime_().handler(request, response));

export const approvalNotificationCreated = onDocumentCreated({
  serviceAccount: APPROVALS_SERVICE_ACCOUNT,
  region: "us-central1", document: "centralApprovalEvents/{eventId}",
  secrets: CHANGE_REQUEST_NOTIFICATION_SECRETS, retry: true,
}, event => getApprovalsRuntime_().notifications.dispatch([event.params.eventId]));

export const approvalNotificationDispatchScheduled = onSchedule({
  serviceAccount: APPROVALS_SERVICE_ACCOUNT,
  region: "us-central1", schedule: "every 1 minutes", maxInstances: 1,
  secrets: CHANGE_REQUEST_NOTIFICATION_SECRETS,
}, () => getApprovalsRuntime_().notifications.drain());

export const approvalMediaProcessScheduled = onSchedule({
  serviceAccount: APPROVALS_SERVICE_ACCOUNT,
  region: "us-central1", schedule: "every 1 minutes", maxInstances: 1,
  timeoutSeconds: 300, memory: "512MiB",
}, () => getApprovalsRuntime_().media.processPending());

export const approvalCleanupScheduled = onSchedule({
  serviceAccount: APPROVALS_SERVICE_ACCOUNT,
  region: "us-central1", schedule: "every 1 hours", maxInstances: 1,
  timeoutSeconds: 300, memory: "512MiB",
}, async () => {
  const runtime = getApprovalsRuntime_();
  await runtime.media.cleanup();
  await runtime.access.cleanup();
});

export const livestreamThumbnailAdmin = onRequest({
  region: "us-central1", invoker: "public", memory: "512MiB",
}, createThumbnailAdmin({
  db: firestore,
  authorize: thumbnailToken,
  actorFor: async (request) => {
    const actor = await verifyCentralAdminRequest_(request);
    return {
      uid: actor.uid,
      live: !process.env.FUNCTIONS_EMULATOR &&
        getCentralDataEnvironment_(request) === CENTRAL_DATA_ENVIRONMENT_LIVE,
      permission: isAllowedCentralAdminEmail_(actor.email) ?
        getManagedAdminSectionPermission_(
            actor.userData.pageAccess || {}, "settings",
        ) : "none",
    };
  },
}));

export const livestreamThumbnailScheduled = onSchedule({
  region: "us-central1", schedule: "* 8-11 * * 0", timeZone: "America/Chicago",
  maxInstances: 1, timeoutSeconds: 55, retryCount: 0,
}, async () => {
  if (process.env.FUNCTIONS_EMULATOR) return;
  try {
    await applyThumbnail({db: firestore, authorize: thumbnailToken});
  } catch {
    throw new Error("YouTube thumbnail sync failed. Check upload access.");
  }
});

export const keywordWorkflowsAdmin = onRequest({
  region: "us-central1", secrets: [...PLANNING_CENTER_SECRETS, nextStepsClearstreamKey],
}, createWorkflowAdmin({db: firestore, permissionFor: async (request) => {
  const actor = await verifyCentralAdminRequest_(request);
  return getManagedAdminSectionPermission_(actor.userData.pageAccess || {}, "integrations", "settings");
}, catalog: (kind, formId) => readWorkflowCatalog(kind, {formId,
  getPcoCollection: fetchPcoCollectionJson_, accountId: process.env.REPORTING_CLEARSTREAM_ACCOUNT_ID,
  apiKey: kind === "keywords" ? nextStepsClearstreamKey.value() : undefined,
})}));

export const nextStepsEvaluateSubmission = onDocumentWritten({
  region: "us-central1", document: evaluationCollection + "/{submissionId}",
  secrets: [nextStepsClearstreamKey], retry: true,
}, async (event) => {
  if (event.data && event.data.after.exists) {
    await nextStepsRuntime.evaluate(event.params.submissionId);
  }
});

const sermonPageToken = defineSecret("SERMON_META_PAGE_TOKEN");
const sermonAppSecret = defineSecret("SERMON_META_APP_SECRET");
const sermonVerifyToken = defineSecret("SERMON_META_VERIFY_TOKEN");

const automatedWorkflows = createAutomatedWorkflows({
  apiKey: () => nextStepsClearstreamKey.value(),
  accountId: process.env.REPORTING_CLEARSTREAM_ACCOUNT_ID,
});

export const centralSocialOptIn = onRequest({
  region: "us-central1",
  invoker: "public",
  maxInstances: 2,
  secrets: [...GMAIL_SECRETS, nextStepsClearstreamKey],
}, createSocialOptIn({
  db: firestore, automations: automatedWorkflows,
  apiKey: () => nextStepsClearstreamKey.value(),
  emailReady: () => Boolean(getCentralGmailConfig_()),
  sendEmail: (message) => sendCentralEmail_(message),
}));

export const centralSocialEmails = onRequest({
  region: "us-central1", maxInstances: 2, invoker: "public",
}, createConsentExport({
  db: firestore,
  authorize: async (request) => {
    const actor = await verifyCentralAdminRequest_(request);
    return getManagedAdminSectionPermission_(
        actor.userData.pageAccess || {}, "integrations", "settings",
    ) === "admin";
  },
}));

const latestSermon = latestResolver();
const keywordSmsReader = createSmsReader({
  apiKey: () => nextStepsClearstreamKey.value(),
  accountId: process.env.REPORTING_CLEARSTREAM_ACCOUNT_ID,
});
export const centralKeywordAnalytics = onRequest({
  region: "us-central1", invoker: "public", maxInstances: 2,
  secrets: [nextStepsClearstreamKey],
}, createKeywordAnalytics({
  db: firestore, auth: admin.auth(), readSms: keywordSmsReader,
  listAutomations: automatedWorkflows.list,
}));
export const centralKeywordLink = onRequest({
  region: "us-central1", invoker: "public", maxInstances: 3,
}, createKeywordLink(firestore));
const youtubeClient = defineSecret("REPORTING_YOUTUBE_CLIENT_SECRET");
const youtubeRefresh = defineSecret("REPORTING_YOUTUBE_REFRESH_TOKEN");
const sermonUploads = uploadFilter({credentials: () => ({
  clientId: process.env.REPORTING_YOUTUBE_CLIENT_ID,
  clientSecret: youtubeClient.value(),
  refreshToken: youtubeRefresh.value(),
})});
export const centralKeywordSetup = onRequest({
  region: "us-central1", invoker: "public", maxInstances: 1,
  secrets: [nextStepsClearstreamKey, youtubeClient, youtubeRefresh],
}, createKeywordSetup({
  uploads: sermonUploads,
  db: firestore, latest: latestSermon,
  apiKey: () => nextStepsClearstreamKey.value(),
  authorize: async (req) => (await keywordAccess(req, firestore,
      admin.auth(), process.env)).canCreateSms,
}));

export const centralLatestSermon = onRequest({
  region: "us-central1", invoker: "public", maxInstances: 2,
}, createLatestRedirect(latestSermon));

export const centralSermonLinksApi = onRequest({
  region: "us-central1",
  invoker: "public",
  maxInstances: 2,
  secrets: [sermonPageToken, nextStepsClearstreamKey,
    youtubeClient, youtubeRefresh],
}, createSermonLinksApi({
  uploadArtwork: ({uid, dataUrl}) => uploadCentralArtwork({
    admin, actor: {uid}, section: "devotionals", dataUrl,
  }),
  uploads: sermonUploads,
  listAutomations: automatedWorkflows.list,
  latest: latestSermon,
  db: firestore,
  verifyToken: (id) => admin.auth().verifyIdToken(id),
  pageToken: () => sermonPageToken.value(),
}));

const syncSermonPlans = createPlanSync({
  db: firestore, uploads: sermonUploads,
  reels: () => loadReels({pageToken: sermonPageToken.value()}),
});
export const centralSermonPlanSync = onSchedule({
  region: "us-central1", schedule: "every 2 minutes", maxInstances: 1,
  secrets: [sermonPageToken, youtubeClient, youtubeRefresh],
}, async () => {
  if (!process.env.FUNCTIONS_EMULATOR) await syncSermonPlans();
});

export const centralSermonWebhook = onRequest({
  region: "us-central1",
  invoker: "public",
  maxInstances: 2,
  secrets: [sermonAppSecret, sermonVerifyToken, sermonPageToken,
    youtubeClient, youtubeRefresh],
}, createSermonWebhook({
  latest: latestSermon,
  useRoutes: true, syncPlans: syncSermonPlans,
  db: firestore,
  pageToken: () => sermonPageToken.value(),
  appSecret: () => sermonAppSecret.value(),
  verifyToken: () => sermonVerifyToken.value(),
}));

export const planningCenterPlannerWebhook = onRequest(
    {
      region: "us-central1",
      secrets: PLANNER_PCO_WEBHOOK_SECRETS,
    },
    async (request, response) => {
      response.set("Cache-Control", "no-store");
      if (request.method !== "POST") {
        response.set("Allow", "POST");
        response.status(405).json({error: "Method not allowed."});
        return;
      }

      const authenticitySecret = String(
          PCO_WEBHOOK_AUTHENTICITY_SECRET.value() || "",
      ).trim();
      if (!authenticitySecret) {
        response.set("Retry-After", "60");
        response.status(503).json({error: "Webhook is not configured."});
        return;
      }

      const rawBody = Buffer.isBuffer(request.rawBody) ?
        request.rawBody : null;
      const signature = request.get("X-PCO-Webhooks-Authenticity") || "";
      if (!rawBody || !verifyPlanningCenterWebhookSignature(
          rawBody,
          signature,
          authenticitySecret,
      )) {
        response.status(401).json({error: "Invalid webhook signature."});
        return;
      }

      let payload = null;
      try {
        payload = JSON.parse(rawBody.toString("utf8"));
      } catch (_error) {
        response.status(400).json({error: "Invalid webhook payload."});
        return;
      }

      const supportedFormIds = new Set(["930568", "1229879", CREATIVE_REQUEST_FORM_ID]);
      const refs = extractPlanningCenterFormSubmissionRefs(payload);
      const result = {
        ok: true,
        received: 0,
        created: 0,
        duplicates: 0,
        ignored: 0,
      };

      try {
        const workflows = new Map();
        for (const ref of refs) {
          if (nextStepsRuntime.trackingConfigured() && !workflows.has(ref.formId)) {
            workflows.set(ref.formId, await nextStepsRuntime.getWorkflow(ref.formId));
          }
          const workflow = workflows.get(ref.formId);
          const plannerForm = supportedFormIds.has(ref.formId);
          if (!workflow?.enabled && !plannerForm) continue;
          result.received++;
          const apiDocument = await fetchPcoJson_(
              buildPlanningCenterFormSubmissionUrl(
                  ref.formId,
                  ref.submissionId,
              ),
          );
          if (workflow?.enabled) {
            await nextStepsRuntime.acceptSubmission(apiDocument, ref.formId, workflow);
          }
          if (!plannerForm) continue;
          if (ref.formId === CREATIVE_REQUEST_FORM_ID) {
            const source = buildCreativeApprovalSource(apiDocument);
            if (source) {
              await getApprovalsRuntime_().service.importSource(source);
              result.created += 1;
            } else {
              result.ignored += 1;
            }
            continue;
          }
          const normalized = buildPlannerRequestDocument(apiDocument, {
            formId: ref.formId,
            receivedAt: new Date().toISOString(),
          });
          if (normalized.action !== "upsert") {
            result.ignored += 1;
            continue;
          }
          try {
            await firestore.collection("centralPromotionRequests")
                .doc(normalized.docId)
                .create(plannerRequestForFirestore_(normalized.request));
            result.created += 1;
          } catch (error) {
            if (!isAlreadyExistsError_(error)) throw error;
            result.duplicates += 1;
          }
        }
      } catch (error) {
        console.error("Planning Center Planner webhook failed.", {
          code: error && error.code ? String(error.code) : "",
          message: error && error.message ? String(error.message) :
            "Unknown error",
        });
        response.set("Retry-After", "60");
        response.status(503).json({error: "Webhook processing failed."});
        return;
      }

      response.status(200).json(result);
    },
);

export const deleteAdminUser = onRequest(
    {
      region: "us-central1",
      cors: true,
    },
    async (request, response) => {
      if (request.method !== "POST") {
        response.status(405).json({
          error: "Method not allowed.",
        });
        return;
      }

      const idToken = getBearerToken_(request.headers.authorization);
      if (!idToken) {
        response.status(401).json({
          error: "Missing Firebase ID token. Sign in again and retry.",
        });
        return;
      }

      let decodedToken = null;
      try {
        decodedToken = await admin.auth().verifyIdToken(idToken);
      } catch (error) {
        response.status(401).json({
          error: "Your Firebase sign-in expired. Sign in again and retry.",
        });
        return;
      }

      try {
        const manager = await verifyAdminUserManagerAccess_(decodedToken);
        const deleteResult = await deleteAdminUserRecord_(
            manager,
            request.body && typeof request.body === "object" ?
              request.body :
              {},
        );

        response.set("Cache-Control", "no-store");
        response.status(200).json({
          ok: true,
          uid: deleteResult.uid || "",
          inviteId: deleteResult.inviteId || "",
          recordType: deleteResult.recordType || "user",
          message: deleteResult.message,
        });
      } catch (error) {
        response.status(getAdminUserManagementStatusCode_(error)).json({
          error: getAdminUserManagementErrorMessage_(error),
          code: error && error.code ? error.code : "",
        });
      }
    },
);

export const claimAdminInvite = onRequest(
    {
      region: "us-central1",
      cors: true,
    },
    async (request, response) => {
      if (request.method !== "POST") {
        response.status(405).json({
          error: "Method not allowed.",
        });
        return;
      }

      const idToken = getBearerToken_(request.headers.authorization);
      if (!idToken) {
        response.status(401).json({
          error: "Missing Firebase ID token. Sign in again and retry.",
        });
        return;
      }

      let decodedToken = null;
      try {
        decodedToken = await admin.auth().verifyIdToken(idToken);
      } catch (error) {
        response.status(401).json({
          error: "Your Firebase sign-in expired. Sign in again and retry.",
        });
        return;
      }

      try {
        const claimResult = await claimAdminInvite_(
            decodedToken,
            request.body && typeof request.body === "object" ?
              request.body :
              {},
        );

        response.set("Cache-Control", "no-store");
        response.status(200).json({
          ok: true,
          uid: claimResult.uid,
          inviteId: claimResult.inviteId,
          message: claimResult.message,
          path: getCentralAdminUserDocPath_(claimResult.uid),
        });
      } catch (error) {
        response.status(getAdminUserManagementStatusCode_(error)).json({
          error: getAdminUserManagementErrorMessage_(error),
          code: error && error.code ? error.code : "",
        });
      }
    },
);

const printModePlanningCenter = createPrintModePlanningCenterService({
  firestore,
  getCentralCalendarEvents: getCentralCalendarEvents_,
  getCentralFeaturedEvent: getCentralFeaturedEvent_,
  createRoomRulesComparisonHash: createRoomRulesComparisonHash_,
  createEventOverridesHash: createEventOverridesHash,
  isValidCalendarEventsValue: isValidCalendarEventsValue_,
  applyCalendarPresentation: applyCachedCalendarPresentation_,
  dateKey: dateKey_,
  timezone: PCO_TIMEZONE,
  cacheRefreshLeaseMs: PCO_CACHE_REFRESH_LEASE_MS,
  cacheWaitMs: PCO_CACHE_WAIT_MS,
});

export const bulletinMode = createPrintModeFunction({
  admin,
  firestore,
  planningCenter: printModePlanningCenter,
  planningCenterSecrets: PLANNING_CENTER_SECRETS,
  calendarSigningKey: CENTRAL_CALENDAR_SIGNING_KEY,
  allowedAdminEmailDomains: CENTRAL_ALLOWED_ADMIN_EMAIL_DOMAINS,
  allowedAdminEmails: CENTRAL_ALLOWED_ADMIN_EMAILS,
  getFirestoreRoomRulesOverride: getFirestoreRoomRulesOverride_,
  getFirestoreEventOverrides: getFirestoreEventOverrides_,
  getFirestoreCampaignsOverride: getFirestoreCampaignsOverride_,
  getFirestoreServeNeedsOverride: getFirestoreServeNeedsOverride_,
  getDefaultRoomRules: getDefaultCentralRoomRules_,
});

const centralEmbedsOptions = {
  admin,
  firestore,
  planningCenter: createCentralEmbedsPlanningCenterService({
    firestore,
    baseService: printModePlanningCenter,
    getCentralCalendarEvents: getCentralCalendarEvents_,
    isValidCalendarEventsValue: isValidCalendarEventsValue_,
    applyCalendarPresentation: applyCachedCalendarPresentation_,
  }),
  planningCenterSecrets: PLANNING_CENTER_SECRETS,
  allowedAdminEmailDomains: CENTRAL_ALLOWED_ADMIN_EMAIL_DOMAINS,
  allowedAdminEmails: CENTRAL_ALLOWED_ADMIN_EMAILS,
  getFirestoreRoomRulesOverride: getFirestoreRoomRulesOverride_,
  getFirestoreEventOverrides: getFirestoreEventOverrides_,
  getDefaultRoomRules: getDefaultCentralRoomRules_,
};

export const centralEmbedsAdmin = createCentralEmbedsAdminFunction(
    centralEmbedsOptions,
);

export const centralEmbedPublic = createCentralEmbedPublicFunction(
    centralEmbedsOptions,
);

const publicGroupsService = createPublicGroupsService({
  fetchJson: fetchPcoJson_,
});

export const centralGroupsPublic = onRequest({
  region: "us-central1",
  cors: true,
  secrets: PLANNING_CENTER_SECRETS,
  timeoutSeconds: 60,
  maxInstances: 5,
}, createPublicGroupsHandler({loadGroups: publicGroupsService.loadGroups}));

export const studioPlanningCenterEvents =
  createStudioPlanningCenterEventsFunction({
    admin,
    firestore,
    planningCenterSecrets: PLANNING_CENTER_SECRETS,
    allowLocalPreview: true,
    getCentralCalendarEvents: getCentralCalendarEvents_,
    getFirestoreRoomRulesOverride: getFirestoreRoomRulesOverride_,
    getFirestoreEventOverrides: getFirestoreEventOverrides_,
    getDefaultRoomRules: getDefaultCentralRoomRules_,
  });

export const publishPreviewContent = onRequest(
    {
      region: "us-central1",
      cors: true,
      memory: "512MiB",
      concurrency: 4,
    },
    async (request, response) => {
      if (request.method !== "POST") {
        response.status(405).json({
          error: "Method not allowed.",
        });
        return;
      }

      const idToken = getBearerToken_(request.headers.authorization);
      if (!idToken) {
        response.status(401).json({
          error: "Missing Firebase ID token. Sign in again and retry.",
        });
        return;
      }

      let decodedToken = null;
      try {
        decodedToken = await admin.auth().verifyIdToken(idToken);
      } catch (error) {
        response.status(401).json({
          error: "Your Firebase sign-in expired. Sign in again and retry.",
        });
        return;
      }

      const requestBody = request.body && typeof request.body === "object" ?
        request.body :
        {};
      // Use a distinct, non-publishable section. An older server must reject
      // uploads instead of treating an unknown operation as a publish.
      if (requestBody.section === "centralArtwork") {
        const target = requestBody.targetSection;
        if (target !== "hubSettings" && target !== "thisSunday") {
          response.status(400).json({error: "Choose a valid artwork section."});
          return;
        }
        try {
          const actor = await verifyPreviewPublisherAccess_(
              decodedToken, target, {uploadOnly: true},
          );
          const artwork = await uploadCentralArtwork({
            admin, actor, section: target, dataUrl: requestBody.dataUrl,
          });
          response.set("Cache-Control", "no-store");
          response.status(200).json({ok: true, imageUrl: artwork.imageUrl});
        } catch (error) {
          const status = getPreviewPublishStatusCode_(error);
          response.status(status).json({
            error: status >= 500 ? "Unable to store the image. Please retry." :
              getPreviewPublishErrorMessage_(error),
          });
        }
        return;
      }
      const section = normalizePreviewPublishSection_(requestBody.section);
      const operation = normalizePreviewPublishOperation_(requestBody.operation);
      const payload = requestBody.payload;

      if (!section) {
        response.status(400).json({
          error: "Choose a section to publish.",
          code: "invalid-section",
        });
        return;
      }

      if (operation === "hide" && section !== "statusBanner") {
        response.status(400).json({
          error: "Only the status banner supports the hide action.",
          code: "invalid-operation",
        });
        return;
      }

      try {
        const publisher = await verifyPreviewPublisherAccess_(
            decodedToken,
            section,
        );
        const normalizedPayload = normalizePreviewSectionPayload_(
            section,
            operation,
            payload,
        );
        const resolvedPayload = await resolveDirectPreviewPublishPayload_(
            section,
            requestBody,
            normalizedPayload,
        );
        const publishResult = await publishPreviewSectionPayload_(
            section,
            operation,
            resolvedPayload,
            publisher,
        );

        clearCentralDataCache_();

        await writePreviewPublishAuditLog_(
            publisher,
            section,
            operation,
            publishResult,
        );

        response.set("Cache-Control", "no-store");
        response.status(200).json({
          ok: true,
          section: section,
          operation: operation,
          itemCount: publishResult.itemCount || 0,
          clearedToFallback: publishResult.clearedToFallback === true,
          message: publishResult.message,
        });
      } catch (error) {
        response.status(getPreviewPublishStatusCode_(error)).json({
          error: getPreviewPublishErrorMessage_(error),
          code: error && error.code ? error.code : "",
          section: section,
          operation: operation,
        });
      }
    },
);

export const changeRequestPumbleStatus = onRequest(
    {
      region: "us-central1",
      cors: true,
    },
    async (request, response) => {
      response.set("Cache-Control", "no-store");
      if (request.method !== "GET") {
        response.status(405).json({error: "Method not allowed."});
        return;
      }

      try {
        const adminUser = await verifyCentralAdminRequest_(request);
        const userSnapshot = await firestore
            .doc(getCentralAdminUserDocPath_(adminUser.uid))
            .get();
        response.status(200).json({
          ok: true,
          ...serializePumbleConnectionStatus_(userSnapshot.data()),
        });
      } catch (error) {
        respondWithPumbleConnectionError_(response, error);
      }
    },
);

export const changeRequestPumbleOAuthStart = onRequest(
    {
      region: "us-central1",
      cors: true,
      secrets: PUMBLE_OAUTH_START_SECRETS,
    },
    async (request, response) => {
      response.set("Cache-Control", "no-store");
      if (request.method !== "POST") {
        response.status(405).json({error: "Method not allowed."});
        return;
      }

      try {
        const adminUser = await verifyCentralAdminRequest_(request);
        const authorization = await changeRequestPumbleOAuthService
            .beginAuthorization(adminUser.uid, {
              returnUrl: request.body && request.body.returnUrl,
              requestOrigin: request.get("origin"),
            });
        response.status(200).json({
          ok: true,
          authorizationUrl: authorization.authorizationUrl,
        });
      } catch (error) {
        console.error("Pumble authorization start failed.", {
          code: String(error && error.code || ""),
          message: String(error && error.message || ""),
        });
        respondWithPumbleConnectionError_(response, error);
      }
    },
);

export const changeRequestPumbleOAuthCallback = onRequest(
    {
      region: "us-central1",
      cors: false,
      concurrency: 1,
      maxInstances: 1,
      secrets: PUMBLE_OAUTH_CALLBACK_SECRETS,
    },
    async (request, response) => {
      response.set("Cache-Control", "no-store");
      response.set("Referrer-Policy", "no-referrer");
      if (request.method !== "GET") {
        response.status(405).send("Method not allowed.");
        return;
      }

      let callbackStatus = "pending";
      let callbackCode = "";
      let completionToken = "";
      let returnUrl = changeRequestPumbleOAuthService.adminUrl;
      try {
        const result = await changeRequestPumbleOAuthService
            .completeAuthorization({
              code: request.query && request.query.code,
              state: request.query && request.query.state,
            });
        completionToken = result.completionToken;
        returnUrl = result.returnUrl;
      } catch (error) {
        callbackStatus = "error";
        callbackCode = normalizePumbleCallbackErrorCode_(error && error.code);
        if (error && error.returnUrl) {
          returnUrl = String(error.returnUrl);
        }
        console.warn("Pumble authorization callback failed.", {
          code: callbackCode,
          message: String(error && error.message || ""),
        });
      }

      const redirectUrl = new URL(returnUrl);
      if (completionToken) {
        redirectUrl.hash = new URLSearchParams({
          pumble: callbackStatus,
          pumble_token: completionToken,
        }).toString();
      } else {
        redirectUrl.searchParams.set("pumble", callbackStatus);
      }
      if (!completionToken && callbackCode) {
        redirectUrl.searchParams.set("pumble_code", callbackCode);
      }
      response.redirect(303, redirectUrl.toString());
    },
);

export const changeRequestPumbleOAuthComplete = onRequest(
    {
      region: "us-central1",
      cors: true,
    },
    async (request, response) => {
      response.set("Cache-Control", "no-store");
      if (request.method !== "POST") {
        response.status(405).json({error: "Method not allowed."});
        return;
      }

      try {
        const adminUser = await verifyCentralAdminRequest_(request);
        const userRef = firestore.doc(
            getCentralAdminUserDocPath_(adminUser.uid),
        );
        await changeRequestPumbleOAuthService
            .finalizeAuthorization({
              uid: adminUser.uid,
              completionToken: request.body && request.body.completionToken,
              applyConnection: async ({transaction, connection}) => {
                const userSnapshot = await transaction.get(userRef);
                if (!userSnapshot.exists ||
                  userSnapshot.get("active") !== true) {
                  throw createChangeRequestError_(
                      "admin-access-required",
                      "Your admin access record must remain active.",
                  );
                }
                const storedEmail = normalizeAdminEmail_(
                    userSnapshot.get("email"),
                );
                if (storedEmail && adminUser.email &&
                  storedEmail !== adminUser.email) {
                  throw createChangeRequestError_(
                      "admin-access-required",
                      "Your signed-in account no longer matches this Admin record.",
                  );
                }
                transaction.update(userRef, {
                  "notificationIntegrations.pumble": connection,
                  "updatedAt":
                    admin.firestore.FieldValue.serverTimestamp(),
                });
              },
            });
        response.status(200).json({
          ok: true,
          linked: true,
          message: "Pumble was linked successfully.",
        });
      } catch (error) {
        console.warn("Pumble authorization completion failed.", {
          code: normalizePumbleCallbackErrorCode_(error && error.code),
          message: String(error && error.message || ""),
        });
        respondWithPumbleConnectionError_(response, error);
      }
    },
);

export const changeRequestPumbleDisconnect = onRequest(
    {
      region: "us-central1",
      cors: true,
    },
    async (request, response) => {
      response.set("Cache-Control", "no-store");
      if (request.method !== "POST") {
        response.status(405).json({error: "Method not allowed."});
        return;
      }

      try {
        const adminUser = await verifyCentralAdminRequest_(request);
        const userRef = firestore.doc(
            getCentralAdminUserDocPath_(adminUser.uid),
        );
        const preferences = await firestore.runTransaction(
            async (transaction) => {
              const userSnapshot = await transaction.get(userRef);
              if (!userSnapshot.exists) {
                throw createChangeRequestError_(
                    "admin-access-required",
                    "Your admin access record is unavailable.",
                );
              }
              const disconnectedPreferences =
                disconnectPumbleNotificationPreferences(userSnapshot.get(
                    "notificationPreferences.changeRequests",
                ));
              transaction.update(userRef, {
                "notificationIntegrations.pumble":
                  admin.firestore.FieldValue.delete(),
                "notificationPreferences.changeRequests":
                  disconnectedPreferences,
                "notificationPreferences.serveNeeds.pumble": false,
                "notificationPreferences.plannerRequests":
                  disconnectPlannerNotificationPreferences(userSnapshot.data()),
                "notificationPreferences.updatedAt":
                  admin.firestore.FieldValue.serverTimestamp(),
                "updatedAt": admin.firestore.FieldValue.serverTimestamp(),
              });
              return serializeChangeRequestNotificationPreferences(
                  disconnectedPreferences,
              );
            },
        );
        response.status(200).json({
          ok: true,
          linked: false,
          preferences,
          message: "Pumble was disconnected from your Central account.",
        });
      } catch (error) {
        respondWithPumbleConnectionError_(response, error);
      }
    },
);

export const changeRequestNotificationPreferences = onRequest(
    {
      region: "us-central1",
      cors: true,
    },
    adminNotificationPreferencesHandler,
);

export const changeRequestNotificationEventCreated = onDocumentCreated(
    {
      region: "us-central1",
      document:
        CHANGE_REQUEST_NOTIFICATION_EVENTS_COLLECTION_PATH +
        "/{eventId}",
      secrets: CHANGE_REQUEST_NOTIFICATION_SECRETS,
    },
    async (event) => {
      const eventId = String(event.params && event.params.eventId || "").trim();
      const result = await changeRequestNotificationRuntime.dispatchEvent(
          eventId,
      );
      console.info("Change Request notification event processed.", result);
    },
);

export const changeRequestNotificationDispatchScheduled = onSchedule(
    {
      region: "us-central1",
      schedule: "every 1 minutes",
      timeZone: "America/Chicago",
      maxInstances: 1,
      secrets: CHANGE_REQUEST_NOTIFICATION_SECRETS,
    },
    async () => {
      const results = [];
      for (let index = 0; index < 10; index += 1) {
        const result = await changeRequestNotificationRuntime
            .dispatchNextEvent();
        results.push(result);
        if (!result.dispatched) break;
      }
      if (results.some((result) => result.dispatched)) {
        console.info("Change Request notification dispatch complete.", {
          processedCount: results.filter((result) => result.dispatched).length,
        });
      }
    },
);

export const changeRequestReminderScheduled = onSchedule(
    {
      region: "us-central1",
      schedule: "every 60 minutes",
      timeZone: "America/Chicago",
      maxInstances: 1,
    },
    async () => {
      const results = [];
      for (let index = 0; index < 10; index += 1) {
        const result = await changeRequestNotificationRuntime
            .queueDueReminderDigest();
        results.push(result);
        if (!result.queued) break;
      }
      const queued = results.filter((result) => result.queued);
      if (queued.length) {
        console.info("Change Request reminder digest queued.", {
          eventCount: queued.length,
          requestCount: queued.reduce((total, result) => {
            return total + result.requestCount;
          }, 0),
        });
      }
    },
);

export const changeRequestNotificationCleanupScheduled = onSchedule(
    {
      region: "us-central1",
      schedule: "every day 03:17",
      timeZone: "America/Chicago",
      maxInstances: 1,
    },
    async () => {
      const cutoff = admin.firestore.Timestamp.fromMillis(
          Date.now() - CHANGE_REQUEST_NOTIFICATION_RETENTION_MS,
      );
      const snapshot = await firestore
          .collection(CHANGE_REQUEST_NOTIFICATION_EVENTS_COLLECTION_PATH)
          .where("completedAt", "<=", cutoff)
          .orderBy("completedAt")
          .limit(CHANGE_REQUEST_NOTIFICATION_CLEANUP_LIMIT)
          .get();
      for (const eventDocument of snapshot.docs) {
        await firestore.recursiveDelete(eventDocument.ref);
      }
      if (!snapshot.empty) {
        console.info("Expired Change Request notification records removed.", {
          deletedEventCount: snapshot.size,
          retentionDays: 30,
        });
      }
    },
);

export const submitChangeRequest = onRequest(
    {
      region: "us-central1",
      cors: true,
    },
    async (request, response) => {
      if (request.method !== "POST") {
        response.status(405).json({
          error: "Method not allowed.",
        });
        return;
      }

      const idToken = getBearerToken_(request.headers.authorization);
      if (!idToken) {
        response.status(401).json({
          error: "Missing Firebase ID token. Sign in again and retry.",
        });
        return;
      }

      let decodedToken = null;
      try {
        decodedToken = await admin.auth().verifyIdToken(idToken);
      } catch (error) {
        response.status(401).json({
          error: "Your Firebase sign-in expired. Sign in again and retry.",
        });
        return;
      }

      const requestBody = request.body && typeof request.body === "object" ?
        request.body :
        {};
      const section = normalizePreviewPublishSection_(requestBody.section);
      const operation = normalizePreviewPublishOperation_(requestBody.operation);

      if (!section) {
        response.status(400).json({
          error: "Choose a section before submitting a change request.",
          code: "invalid-section",
        });
        return;
      }

      if (operation === "hide" && section !== "statusBanner") {
        response.status(400).json({
          error: "Only the status banner supports the hide action.",
          code: "invalid-operation",
        });
        return;
      }

      try {
        const submitter = await verifyChangeRequestSubmitterAccess_(
            decodedToken,
            section,
        );
        const normalizedPayload = normalizePreviewSectionPayload_(
            section,
            operation,
            requestBody.payload,
        );
        const changeRequestMetadata = await buildChangeRequestMetadata_(
            section,
            operation,
            normalizedPayload,
            requestBody,
        );
        const summary = changeRequestMetadata.summary;
        const notificationQueuedAt = admin.firestore.Timestamp.now();
        const requestDocPayload = {
          target: "preview",
          section: section,
          sectionLabel: getPreviewSectionLabel_(section),
          operation: operation,
          status: "pending",
          summary: summary,
          payload: normalizedPayload,
          submittedByUid: submitter.uid,
          submittedByEmail: submitter.email,
          submittedByName: submitter.displayName,
          reminderSequence: 0,
          nextReminderAt: admin.firestore.Timestamp.fromMillis(
              notificationQueuedAt.toMillis() +
              CHANGE_REQUEST_REMINDER_INTERVAL_MS,
          ),
          createdAt: notificationQueuedAt,
          updatedAt: notificationQueuedAt,
        };
        if (
          changeRequestMetadata &&
          changeRequestMetadata.requestFields &&
          typeof changeRequestMetadata.requestFields === "object"
        ) {
          Object.assign(requestDocPayload, changeRequestMetadata.requestFields);
        }
        const requestRef = firestore
            .collection(CENTRAL_ADMIN_CHANGE_REQUESTS_COLLECTION_PATH)
            .doc();
        const notificationEventId = buildChangeRequestNotificationEventId({
          eventType: CHANGE_REQUEST_SUBMITTED_EVENT,
          requestId: requestRef.id,
        });
        const notificationEventRef = firestore
            .collection(
                CHANGE_REQUEST_NOTIFICATION_EVENTS_COLLECTION_PATH,
            )
            .doc(notificationEventId);
        const batch = firestore.batch();
        batch.set(requestRef, requestDocPayload);
        batch.set(notificationEventRef, {
          eventType: CHANGE_REQUEST_SUBMITTED_EVENT,
          status: "pending",
          requestId: requestRef.id,
          requestIds: [requestRef.id],
          requestCount: 1,
          attemptCount: 0,
          dueAt: notificationQueuedAt,
          leaseId: "",
          leaseUntil: null,
          createdAt: notificationQueuedAt,
          updatedAt: notificationQueuedAt,
        });
        await batch.commit();

        await writeChangeRequestAuditLog_({
          action: "submitChangeRequest",
          actor: submitter,
          section: section,
          operation: operation,
          requestId: requestRef.id,
          summary: summary,
          status: "pending",
        });
        await cleanupReviewedChangeRequests_();

        response.set("Cache-Control", "no-store");
        response.status(200).json({
          ok: true,
          requestId: requestRef.id,
          message:
            "Your change request was submitted for approval.",
        });
      } catch (error) {
        response.status(getChangeRequestStatusCode_(error)).json({
          error: getChangeRequestErrorMessage_(error),
          code: error && error.code ? error.code : "",
          section: section,
          operation: operation,
        });
      }
    },
);

export const reviewChangeRequest = onRequest(
    {
      region: "us-central1",
      cors: true,
    },
    async (request, response) => {
      if (request.method !== "POST") {
        response.status(405).json({
          error: "Method not allowed.",
        });
        return;
      }

      const idToken = getBearerToken_(request.headers.authorization);
      if (!idToken) {
        response.status(401).json({
          error: "Missing Firebase ID token. Sign in again and retry.",
        });
        return;
      }

      let decodedToken = null;
      try {
        decodedToken = await admin.auth().verifyIdToken(idToken);
      } catch (error) {
        response.status(401).json({
          error: "Your Firebase sign-in expired. Sign in again and retry.",
        });
        return;
      }

      const requestBody = request.body && typeof request.body === "object" ?
        request.body :
        {};
      const requestId = String(requestBody.requestId || "").trim();
      const decision = normalizeChangeRequestDecision_(requestBody.decision);

      if (!requestId) {
        response.status(400).json({
          error: "Choose a change request before reviewing it.",
          code: "missing-request-id",
        });
        return;
      }

      if (!decision) {
        response.status(400).json({
          error: "Choose approve or reject before continuing.",
          code: "invalid-decision",
        });
        return;
      }

      try {
        const reviewer = await verifyChangeRequestReviewerAccess_(decodedToken);
        const requestRef = firestore
            .collection(CENTRAL_ADMIN_CHANGE_REQUESTS_COLLECTION_PATH)
            .doc(requestId);
        const requestSnapshot = await requestRef.get();

        if (!requestSnapshot.exists) {
          throw createChangeRequestError_(
              "change-request-missing",
              "That change request could not be found.",
          );
        }

        const requestData = requestSnapshot.data() || {};
        if (String(requestData.status || "") !== "pending") {
          throw createChangeRequestError_(
              "change-request-closed",
              "That change request has already been reviewed.",
          );
        }

        if (!canReviewSection_(reviewer.reviewSections, requestData.section)) {
          throw createChangeRequestError_(
              "change-request-review-forbidden",
              "Your review access does not include this content section.",
          );
        }

        let message = "";

        if (decision === "approve") {
          const approvedPayload = await resolveChangeRequestPayloadForApproval_(
              requestData,
          );
          const publishResult = await publishPreviewSectionPayload_(
              String(requestData.section || "").trim(),
              normalizePreviewPublishOperation_(requestData.operation),
              approvedPayload,
              reviewer,
          );

          clearCentralDataCache_();
          message = publishResult && publishResult.message ?
            publishResult.message :
            "Change request approved and published.";
        } else {
          message = "Change request rejected.";
        }

        await writeChangeRequestAuditLog_({
          action: "reviewChangeRequest",
          actor: reviewer,
          section: String(requestData.section || "").trim(),
          operation: normalizePreviewPublishOperation_(requestData.operation),
          requestId: requestId,
          summary: String(requestData.summary || "").trim(),
          status: decision === "approve" ? "approved" : "rejected",
        });
        await requestRef.delete();
        await cleanupReviewedChangeRequests_();

        response.set("Cache-Control", "no-store");
        response.status(200).json({
          ok: true,
          requestId: requestId,
          decision: decision,
          message: message,
        });
      } catch (error) {
        response.status(getChangeRequestStatusCode_(error)).json({
          error: getChangeRequestErrorMessage_(error),
          code: error && error.code ? error.code : "",
          requestId: requestId,
          decision: decision,
        });
      }
    },
);

export const shareCampaignInterest = onRequest(
    {
      region: "us-central1",
      cors: true,
      secrets: GMAIL_SECRETS,
    },
    async (request, response) => {
      if (request.method !== "POST") {
        response.status(405).json({error: "Method not allowed."});
        return;
      }

      const requestBody = request.body && typeof request.body === "object" ?
        request.body :
        {};
      const campaignId = String(requestBody.campaignId || "").trim();
      let submission;

      if (!campaignId || campaignId.length > 160) {
        response.status(400).json({
          error: "Choose a campaign before submitting your message.",
          code: "missing-campaign-id",
        });
        return;
      }

      try {
        submission = normalizeCampaignContactSubmission(requestBody);
      } catch (error) {
        response.status(400).json({
          error: String(
              error && error.message || "Check the form and try again.",
          ),
          code: String(error && error.code || "invalid-payload"),
        });
        return;
      }

      try {
        const campaignRef = firestore
            .collection(CENTRAL_CAMPAIGNS_COLLECTION_PATH)
            .doc(campaignId);
        const campaignSnapshot = await campaignRef.get();

        if (!campaignSnapshot.exists) {
          response.status(404).json({
            error:
              "That campaign could not be found. Refresh Central and try " +
              "again.",
            code: "campaign-missing",
          });
          return;
        }

        const campaignData = campaignSnapshot.data() || {};
        const actionType = normalizeCampaignActionType(campaignData);
        const contactEmail = String(
            campaignData.contact_email || "",
        ).trim().toLowerCase();

        if (!isTruthyValue_(campaignData.active)) {
          response.status(409).json({
            error:
              "That campaign is no longer active. Refresh Central and try " +
              "again.",
            code: "campaign-inactive",
          });
          return;
        }

        const todayKey = dateKey_(new Date(), PCO_TIMEZONE);
        if (!isCampaignVisible_(campaignData, todayKey)) {
          response.status(409).json({
            error:
              "That campaign is not currently available. Refresh Central " +
              "and try again.",
            code: "campaign-not-visible",
          });
          return;
        }

        if (actionType !== CAMPAIGN_ACTION_CONTACT ||
          !looksLikeEmailAddress_(contactEmail)) {
          response.status(409).json({
            error: "That campaign contact form is not available right now.",
            code: "campaign-contact-unavailable",
          });
          return;
        }

        const interestRef = firestore
            .collection(CENTRAL_CAMPAIGN_INTERESTS_COLLECTION_PATH)
            .doc();
        const interestRecord = {
          campaignId: campaignId,
          campaignTitle: String(campaignData.title || "Campaign").trim(),
          campaignDescription: String(
              campaignData.description || "",
          ).trim(),
          campaignButtonText: String(
              campaignData.button_text || "",
          ).trim(),
          contactEmail: contactEmail,
          name: submission.name,
          email: submission.email,
          phone: submission.phone,
          message: submission.message,
          status: "pending",
          notificationStatus: "pending",
          notificationAttempts: 0,
          sourceHost: getCentralRequestHostname_(request),
          userAgent: String(request.headers["user-agent"] || "").trim(),
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        };

        await interestRef.set(interestRecord);

        try {
          await queueCampaignInterestNotification_(
              interestRef.id,
              interestRecord,
          );
        } catch (notificationError) {
          console.error("Campaign contact email failed.", notificationError);
          await markCampaignInterestNotificationFailed_(
              interestRef.id,
              notificationError,
          );
          response.status(502).json({
            error:
              "Your message was saved, but we could not email the campaign " +
              "contact right now. Please try again in a minute.",
            code: "notification-failed",
            saved: true,
          });
          return;
        }

        response.set("Cache-Control", "no-store");
        response.status(200).json({
          ok: true,
          message: "Your message was sent successfully.",
          campaign: String(campaignData.title || "Campaign").trim(),
          notificationStatus: "sent",
        });
      } catch (error) {
        console.error("Campaign contact submit failed.", error);
        response.status(500).json({
          error: "We could not send your message right now. Please try again.",
          code: "submit-failed",
        });
      }
    },
);

export const shareServeNeedInterest = onRequest(
    {
      region: "us-central1",
      cors: true,
      secrets: SERVE_NEED_NOTIFICATION_SECRETS,
    },
    async (request, response) => {
      if (request.method !== "POST") {
        response.status(405).json({
          error: "Method not allowed.",
        });
        return;
      }

      const requestBody = request.body && typeof request.body === "object" ?
        request.body :
        {};
      const serveNeedId = String(requestBody.serveNeedId || "").trim();
      const fallbackServeNeed =
        requestBody.serveNeed && typeof requestBody.serveNeed === "object" ?
          requestBody.serveNeed :
          null;
      const name = String(requestBody.name || "").trim();
      const email = String(requestBody.email || "").trim();
      const phone = String(requestBody.phone || "").trim();
      const preferredContactMethod = String(
          requestBody.preferredContactMethod || "",
      ).trim().toLowerCase();
      const additionalNotes = String(
          requestBody.additionalNotes || "",
      ).trim();

      if (!serveNeedId && !fallbackServeNeed) {
        response.status(400).json({
          error: "Choose a serve need before submitting your interest.",
          code: "missing-serve-need-id",
        });
        return;
      }

      if (!name) {
        response.status(400).json({
          error: "Enter your name before submitting.",
          code: "invalid-payload",
        });
        return;
      }

      if (!looksLikeEmailAddress_(email)) {
        response.status(400).json({
          error: "Enter a valid email address before submitting.",
          code: "invalid-payload",
        });
        return;
      }

      if (
        preferredContactMethod !== "email" &&
        preferredContactMethod !== "text"
      ) {
        response.status(400).json({
          error: "Choose Email or Text as your preferred contact method.",
          code: "invalid-payload",
        });
        return;
      }

      if (preferredContactMethod === "text" && !phone) {
        response.status(400).json({
          error: "Add a phone number if you prefer to be contacted by text.",
          code: "invalid-payload",
        });
        return;
      }

      try {
        let serveNeedData = {};
        let serveNeedSource = "firestore";

        if (serveNeedId) {
          const serveNeedRef = firestore
              .collection(CENTRAL_SERVE_NEEDS_COLLECTION_PATH)
              .doc(serveNeedId);
          const serveNeedSnapshot = await serveNeedRef.get();

          if (!serveNeedSnapshot.exists) {
            response.status(404).json({
              error: "That serve need could not be found. Refresh Central and try again.",
              code: "serve-need-missing",
            });
            return;
          }

          serveNeedData = serveNeedSnapshot.data() || {};

          if (!isTruthyValue_(serveNeedData.active)) {
            response.status(409).json({
              error: "That serve need is no longer active. Refresh Central and try again.",
              code: "serve-need-inactive",
            });
            return;
          }
        } else {
          serveNeedSource = "fallback";
          serveNeedData = {
            need: String(fallbackServeNeed.need || "").trim(),
            ministry: String(fallbackServeNeed.ministry || "").trim(),
            priority: normalizeServeNeedPriorityValue_(
                fallbackServeNeed.priority || "",
            ),
            description: String(fallbackServeNeed.description || "").trim(),
            button_text: String(fallbackServeNeed.button_text || "").trim(),
            contact_email: String(
                fallbackServeNeed.contact_email || "",
            ).trim().toLowerCase(),
            active: true,
          };

          if (!serveNeedData.need) {
            response.status(400).json({
              error: "Choose a serve need before submitting your interest.",
              code: "invalid-payload",
            });
            return;
          }

          if (!looksLikeEmailAddress_(serveNeedData.contact_email)) {
            response.status(400).json({
              error: "That serve need is missing a valid contact email address.",
              code: "invalid-payload",
            });
            return;
          }
        }

        const interestRef = firestore
            .collection(CENTRAL_SERVE_NEEDS_INTERESTS_COLLECTION_PATH)
            .doc();
        const interestRecord = {
          serveNeedId: serveNeedId,
          serveNeedSource: serveNeedSource,
          serveNeedNeed: String(serveNeedData.need || "").trim(),
          serveNeedMinistry: String(serveNeedData.ministry || "").trim(),
          serveNeedPriority: String(serveNeedData.priority || "").trim(),
          serveNeedDescription: String(
              serveNeedData.description || "",
          ).trim(),
          serveNeedButtonText: String(
              serveNeedData.button_text || "",
          ).trim(),
          contactEmail: String(
              serveNeedData.contact_email || "",
          ).trim(),
          notifyMethod: "email",
          name: name,
          email: email,
          phone: phone,
          preferredContactMethod: preferredContactMethod,
          additionalNotes: additionalNotes,
          status: "pending",
          notificationStatus: "pending",
          notificationAttempts: 0,
          sourceHost: getCentralRequestHostname_(request),
          userAgent: String(
              request.headers["user-agent"] || "",
          ).trim(),
          createdAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        };

        await interestRef.set(interestRecord);
        let emailNotificationError = null;

        try {
          await queueServeNeedInterestNotification_(
              interestRef.id,
              interestRecord,
          );
        } catch (notificationError) {
          console.error(
              "Serve Need interest email failed.",
              notificationError,
          );

          await markServeNeedInterestNotificationFailed_(
              interestRef.id,
              notificationError,
          );
          emailNotificationError = notificationError;
        }

        try {
          await queueServeNeedInterestPumbleNotifications_(
              interestRef.id,
              interestRecord,
          );
        } catch (pumbleError) {
          console.error("Serve Need Pumble notifications failed.", {
            code: String(pumbleError && pumbleError.code || ""),
            message: String(pumbleError && pumbleError.message || ""),
          });
        }

        if (emailNotificationError) {
          response.status(502).json({
            error:
              getServeNeedInterestNotificationErrorMessage_(
                  emailNotificationError,
              ),
            code: "notification-failed",
            saved: true,
          });
          return;
        }

        response.set("Cache-Control", "no-store");
        response.status(200).json({
          ok: true,
          message: "Your interest was shared successfully.",
          need: String(serveNeedData.need || "").trim(),
          ministry: String(serveNeedData.ministry || "").trim(),
          notificationStatus: "sent",
        });
      } catch (error) {
        console.error("Serve Need interest submit failed.", error);
        response.status(500).json({
          error: "We could not submit your interest right now. Please try again.",
          code: "submit-failed",
        });
      }
    },
);

export const syncServeNeedInterestNotificationStatus = onDocumentWritten(
    {
      region: "us-central1",
      document: CENTRAL_MAIL_COLLECTION_PATH + "/{mailId}",
    },
    async (event) => {
      const afterSnapshot = event.data && event.data.after;

      if (!afterSnapshot || !afterSnapshot.exists) {
        return;
      }

      const mailData = afterSnapshot.data() || {};
      const delivery = mailData.delivery || {};
      const deliveryState = String(delivery.state || "").trim().toUpperCase();

      if (!deliveryState) {
        return;
      }

      const mailId = String(event.params.mailId || "").trim();

      if (!mailId) {
        return;
      }

      const interestSnapshot = await firestore
          .collection(CENTRAL_SERVE_NEEDS_INTERESTS_COLLECTION_PATH)
          .where("notificationMailDocId", "==", mailId)
          .limit(1)
          .get();

      if (interestSnapshot.empty) {
        return;
      }

      const interestRef = interestSnapshot.docs[0].ref;
      const update = {
        notificationLastDeliveryState: deliveryState,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      };

      if (typeof delivery.attempts === "number" && delivery.attempts > 0) {
        update.notificationAttempts = delivery.attempts;
      }

      if (delivery.info &&
        typeof delivery.info.messageId === "string" &&
        delivery.info.messageId.trim()) {
        update.notificationMessageId = delivery.info.messageId.trim();
      }

      if (deliveryState === "SUCCESS") {
        update.notificationStatus = "sent";
        update.notificationSentAt =
          admin.firestore.FieldValue.serverTimestamp();
      } else if (deliveryState === "ERROR") {
        update.notificationStatus = "failed";
        update.notificationError = String(
            delivery.error || "Unknown notification failure.",
        ).slice(0, 500);
      } else if (deliveryState === "RETRY") {
        update.notificationStatus = "retry";
        update.notificationError = String(
            delivery.error || "Notification delivery is being retried.",
        ).slice(0, 500);
      } else {
        update.notificationStatus = "queued";
      }

      await interestRef.set(update, {merge: true});
    },
);

async function queueServeNeedInterestNotification_(interestId, interestData) {
  const to = String(interestData && interestData.contactEmail || "").trim();

  if (!looksLikeEmailAddress_(to)) {
    const error = new Error(
        "Serve Needs email notifications need a valid recipient.",
    );
    error.code = "invalid-recipient";
    throw error;
  }

  const replyToAddresses = [
    looksLikeEmailAddress_(interestData && interestData.email) ?
      String(interestData.email || "").trim() :
      "",
  ].filter(Boolean);
  const subject = [
    "New Serve Interest",
    String(interestData && interestData.serveNeedNeed || "").trim() ||
      "Serve Opportunity",
  ].join(": ");
  const submittedAt = new Date().toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: PCO_TIMEZONE,
  });
  const sendResult = await sendCentralEmail_({
    to: to,
    replyTo: replyToAddresses.length ? replyToAddresses[0] : "",
    subject: subject,
    text: buildServeNeedInterestEmailText_(interestData, submittedAt),
    html: buildServeNeedInterestEmailHtml_(interestData, submittedAt),
  });

  await firestore
      .collection(CENTRAL_SERVE_NEEDS_INTERESTS_COLLECTION_PATH)
      .doc(interestId)
      .set({
        notificationStatus: "sent",
        notificationAttempts: 1,
        notificationProvider: "gmail-api",
        notificationMessageId: String(sendResult && sendResult.id || "").trim(),
        notificationSentAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
}

/**
 * Sends a Serve Needs response only to its eligible, opted-in contact.
 * Pumble is an additional Admin alert; its outcome never changes the existing
 * contact-email delivery result returned to the public form.
 *
 * @param {string} interestId Stored Serve Needs interest ID.
 * @param {Object} interestData Stored submission data.
 * @return {Promise<void>} Resolves after delivery outcomes are recorded.
 */
async function queueServeNeedInterestPumbleNotifications_(
    interestId,
    interestData,
) {
  return serveNeedPumbleNotificationRuntime.notify(interestId, interestData);
}
async function queueCampaignInterestNotification_(interestId, interestData) {
  const interest = interestData || {};
  const to = String(interest.contactEmail || "").trim();
  const replyTo = String(interest.email || "").trim();

  if (!looksLikeEmailAddress_(to)) {
    throw new Error("Campaign email notifications need a valid recipient.");
  }

  if (!looksLikeEmailAddress_(replyTo)) {
    throw new Error("Campaign email notifications need a valid reply address.");
  }

  const campaignTitle = String(
      interest.campaignTitle || "Campaign",
  ).trim();
  const submittedAt = new Date().toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: PCO_TIMEZONE,
  });
  const sendResult = await sendCentralEmail_({
    to: to,
    replyTo: replyTo,
    subject: "New Campaign Inquiry: " + campaignTitle,
    text: buildCampaignContactEmailText(interest, submittedAt),
    html: buildCampaignContactEmailHtml_(interest, submittedAt),
  });

  await firestore
      .collection(CENTRAL_CAMPAIGN_INTERESTS_COLLECTION_PATH)
      .doc(interestId)
      .set({
        notificationStatus: "sent",
        notificationAttempts: 1,
        notificationProvider: "gmail-api",
        notificationMessageId: String(sendResult && sendResult.id || "").trim(),
        notificationSentAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
}

/**
 * Builds the branded HTML Campaign contact notification.
 *
 * @param {Object} interestData Stored submission data.
 * @param {string} submittedAt Human-readable submission time.
 * @return {string} HTML email body.
 */
function buildCampaignContactEmailHtml_(interestData, submittedAt) {
  const interest = interestData || {};

  return buildCentralEmailHtml_({
    preheader: "A new Campaign contact form was submitted through Central.",
    title: "New Campaign Inquiry",
    lead: "Someone requested more information through CrossPointe Central.",
    sections: [
      {
        title: "Campaign",
        rows: [
          ["Title", String(interest.campaignTitle || "Campaign").trim()],
        ],
      },
      {
        title: "Person",
        rows: [
          ["Name", String(interest.name || "").trim()],
          ["Email", String(interest.email || "").trim()],
          ["Phone", String(interest.phone || "").trim() || "Not provided"],
        ],
      },
      {
        title: "Message",
        body: String(interest.message || "").trim() || "No message provided",
      },
      {
        title: "Submitted",
        rows: [["Time", submittedAt]],
      },
    ],
    footerText:
      "Reply directly to this email to contact the person who submitted " +
      "the form.",
  });
}

function buildServeNeedInterestEmailText_(interestData, submittedAt) {
  const interest = interestData || {};
  const lines = [
    "A new Serve Needs interest form was submitted through Central.",
    "",
    "Serve Opportunity",
    "Need: " + String(interest.serveNeedNeed || "").trim(),
    "Ministry: " + String(interest.serveNeedMinistry || "").trim(),
    "",
    "Person Interested",
    "Name: " + String(interest.name || "").trim(),
    "Email: " + String(interest.email || "").trim(),
    "Phone: " + (String(interest.phone || "").trim() || "Not provided"),
    "Preferred Contact Method: " +
      formatServeNeedPreferredContactMethod_(
          interest.preferredContactMethod,
      ),
    "",
    "Additional Notes",
    String(interest.additionalNotes || "").trim() || "None",
    "",
    "Submitted",
    submittedAt,
  ];

  return lines.join("\n");
}

function buildServeNeedInterestEmailHtml_(interestData, submittedAt) {
  const interest = interestData || {};

  return buildCentralEmailHtml_({
    preheader: "A new Serve Needs interest form was submitted through Central.",
    title: "New Serve Interest",
    lead:
      "A new person shared interest in serving through CrossPointe Central.",
    sections: [
      {
        title: "Serve Opportunity",
        rows: [
          ["Need", String(interest.serveNeedNeed || "").trim()],
          ["Ministry", String(interest.serveNeedMinistry || "").trim()],
        ],
      },
      {
        title: "Person Interested",
        rows: [
          ["Name", String(interest.name || "").trim()],
          ["Email", String(interest.email || "").trim()],
          ["Phone", String(interest.phone || "").trim() || "Not provided"],
          [
            "Preferred Contact Method",
            formatServeNeedPreferredContactMethod_(
                interest.preferredContactMethod,
            ),
          ],
        ],
      },
      {
        title: "Additional Notes",
        body: String(interest.additionalNotes || "").trim() || "None",
      },
      {
        title: "Submitted",
        rows: [
          ["Time", submittedAt],
        ],
      },
    ],
    footerText:
      "Reply directly to this email to contact the person who submitted the form.",
  });
}

async function queueCentralAdminInviteNotification_(inviteData) {
  const to = normalizeAdminEmail_(inviteData && inviteData.email);

  if (!looksLikeEmailAddress_(to)) {
    throw new Error("Admin invite emails need a valid recipient.");
  }

  const subject = "You're Invited: CrossPointe Central";
  const messageText = buildCentralAdminInviteEmailText_(inviteData);
  const messageHtml = buildCentralAdminInviteEmailHtml_(inviteData);
  const sendResult = await sendCentralEmail_({
    to: to,
    replyTo: looksLikeEmailAddress_(inviteData && inviteData.invitedByEmail) ?
      String(inviteData.invitedByEmail || "").trim() :
      "",
    subject: subject,
    text: messageText,
    html: messageHtml,
  });
  return String(sendResult && sendResult.id || "").trim();
}

/**
 * Builds the authenticated Change Request review destination.
 * @param {string} requestId Optional request to expand.
 * @return {string} HTTPS Admin URL.
 */
function buildChangeRequestReviewUrl_(requestId = "") {
  const fallback = "https://crosspointe-central.web.app/admin";
  const url = new URL(trimEnvString_(CENTRAL_ADMIN_URL) || fallback);
  const normalizedPath = url.pathname.replace(/\/+$/, "");
  if (!normalizedPath.endsWith("/change-requests")) {
    url.pathname = normalizedPath + "/change-requests";
  }
  url.search = "";
  const normalizedRequestId = String(requestId || "").trim();
  if (normalizedRequestId) {
    url.searchParams.set("request", normalizedRequestId);
  }
  return url.toString();
}

/**
 * Authenticates a request from any active Central Admin or invited workspace
 * account. This is the minimum boundary for managing one's own Pumble link.
 *
 * @param {Object} request HTTPS request.
 * @return {Promise<Object>} Active Admin identity and user data.
 */
async function verifyCentralAdminRequest_(request) {
  const idToken = getBearerToken_(request.headers.authorization);
  if (!idToken) {
    const error = new Error(
        "Missing Firebase ID token. Sign in again and retry.",
    );
    error.code = "firebase-auth-required";
    error.status = 401;
    throw error;
  }

  let decodedToken;
  try {
    decodedToken = await admin.auth().verifyIdToken(idToken);
  } catch (cause) {
    const error = new Error(
        "Your Firebase sign-in expired. Sign in again and retry.",
    );
    error.code = "firebase-auth-invalid";
    error.status = 401;
    error.cause = cause;
    throw error;
  }

  const userSnapshot = await firestore
      .doc(getCentralAdminUserDocPath_(decodedToken.uid))
      .get();
  const userData = userSnapshot.data() || {};
  const tokenEmail = normalizeAdminEmail_(decodedToken.email);
  const storedEmail = normalizeAdminEmail_(userData.email);
  if (!userSnapshot.exists || userData.active !== true ||
    (storedEmail && tokenEmail !== storedEmail)) {
    const error = createChangeRequestError_(
        "admin-access-required",
        "Your Central Admin access record must be active.",
    );
    error.status = 403;
    throw error;
  }

  return {
    uid: String(decodedToken.uid || "").trim(),
    email: tokenEmail || storedEmail,
    displayName: String(
        decodedToken.name || userData.displayName || "",
    ).trim(),
    userData,
  };
}

/**
 * Produces the token-free Pumble connection status returned to Admin.
 * @param {*} userData Central admin record.
 * @return {Object} Safe connection status.
 */
function serializePumbleConnectionStatus_(userData) {
  const source = userData && typeof userData === "object" ? userData : {};
  const integrations = source.notificationIntegrations &&
    typeof source.notificationIntegrations === "object" ?
    source.notificationIntegrations : {};
  const connection = integrations.pumble &&
    typeof integrations.pumble === "object" ? integrations.pumble : {};
  const linked = connection.status === "linked" &&
    Boolean(String(connection.userId || "").trim()) &&
    Boolean(String(connection.botId || "").trim()) &&
    Boolean(String(connection.workspaceId || "").trim());
  const linkedAtMs = connection.linkedAt &&
    typeof connection.linkedAt.toMillis === "function" ?
    connection.linkedAt.toMillis() : NaN;
  return {
    linked,
    displayName: linked ? String(connection.displayName || "").trim() : "",
    linkedAt: linked && Number.isFinite(linkedAtMs) ?
      new Date(linkedAtMs).toISOString() : "",
  };
}

/**
 * Sends a bounded Pumble connection error response.
 * @param {Object} response HTTPS response.
 * @param {*} error Request error.
 * @return {void}
 */
function respondWithPumbleConnectionError_(response, error) {
  const status = Number(error && error.status) ||
    getChangeRequestStatusCode_(error);
  response.status(status >= 400 && status <= 599 ? status : 500).json({
    error: getChangeRequestErrorMessage_(error),
    code: normalizePumbleCallbackErrorCode_(error && error.code),
  });
}

/**
 * Allows only stable, client-safe Pumble OAuth error codes.
 * @param {*} value Raw error code.
 * @return {string} Safe callback code.
 */
function normalizePumbleCallbackErrorCode_(value) {
  const code = String(value || "").trim();
  const allowed = new Set([
    "admin-access-required",
    "change-request-review-forbidden",
    "firebase-auth-invalid",
    "firebase-auth-required",
    "pumble-credentials-missing",
    "pumble-bot-verification-failed",
    "pumble-oauth-completion-expired",
    "pumble-oauth-completion-invalid",
    "pumble-oauth-code-invalid",
    "pumble-oauth-exchange-failed",
    "pumble-oauth-network-failed",
    "pumble-oauth-response-invalid",
    "pumble-oauth-rotation-busy",
    "pumble-oauth-rotation-lost",
    "pumble-oauth-return-invalid",
    "pumble-oauth-state-expired",
    "pumble-oauth-state-invalid",
    "pumble-oauth-timeout",
    "pumble-oauth-user-mismatch",
    "pumble-workspace-mismatch",
  ]);
  return allowed.has(code) ? code : "pumble-link-failed";
}

/**
 * Delivers a provider-neutral Change Request digest through Gmail.
 * @param {Object} notification Runtime notification model.
 * @return {Promise<Object>} Provider result.
 */
async function sendChangeRequestEmailNotification_(notification) {
  const source = notification && typeof notification === "object" ?
    notification : {};
  const recipient = source.recipient || {};
  const digest = source.digest || {};
  const rows = (Array.isArray(digest.items) ? digest.items : []).flatMap(
      (item, index) => {
        return [
          ["Request " + String(index + 1), String(item.summary || "")],
          ["Section", String(item.sectionLabel || "")],
          ["Submitted By", String(item.submitterLabel || "")],
        ];
      },
  );
  const result = await sendCentralEmail_({
    to: String(recipient.email || "").trim(),
    subject: String(digest.subject || "Change Request awaiting review").trim(),
    text: String(source.text || "").trim(),
    html: buildCentralEmailHtml_({
      preheader: digest.lead,
      title: digest.title,
      lead: digest.lead,
      sections: [{
        title: digest.items && digest.items.length > 1 ?
          "Pending Requests" : "Request Details",
        rows,
      }],
      actionLabel: digest.actionLabel,
      actionUrl: digest.actionUrl,
      footerText:
        "You received this because your Central account can review Change " +
        "Requests. Manage Pumble from Integrations and Email from the " +
        "Change Requests page.",
    }),
  });
  return {providerMessageId: String(result && result.id || "").trim()};
}

/**
 * Delivers a provider-neutral Change Request digest through the Pumble bot.
 * @param {Object} notification Runtime notification model.
 * @return {Promise<Object>} Provider result.
 */
async function sendChangeRequestPumbleNotification_(notification) {
  const source = notification && typeof notification === "object" ?
    notification : {};
  const recipient = source.recipient || {};
  try {
    const result = await changeRequestPumbleTransport.send({
      recipientUserId: recipient.pumbleUserId,
      botUserId: recipient.pumbleBotUserId,
      text: source.text,
    });
    return {
      providerMessageId: String(result && result.messageId || "").trim(),
    };
  } catch (error) {
    if (!isRetryableChangeRequestDeliveryError(error)) {
      let needsEmailFallback = false;
      try {
        needsEmailFallback = await degradePumbleConnection_(
            recipient.uid,
            error,
        );
      } catch (degradeError) {
        console.error("Unable to mark a failed Pumble connection.", {
          code: String(degradeError && degradeError.code || ""),
          message: String(degradeError && degradeError.message || ""),
        });
      }
      if (needsEmailFallback && looksLikeEmailAddress_(recipient.email)) {
        try {
          await sendChangeRequestEmailNotification_(notification);
          console.warn("Pumble notification fell back to email.", {
            recipientUid: String(recipient.uid || ""),
            code: String(error && error.code || "pumble-delivery-failed"),
          });
        } catch (fallbackError) {
          console.error("Pumble notification email fallback failed.", {
            recipientUid: String(recipient.uid || ""),
            code: String(fallbackError && fallbackError.code || ""),
          });
        }
      }
    }
    throw error;
  }
}

/**
 * Marks a terminal Pumble link failure, disables Pumble notification types,
 * and atomically restores Change Request Email delivery when needed.
 * @param {*} uid Central admin user ID.
 * @param {*} error Terminal Pumble delivery error.
 * @return {Promise<boolean>} Whether this notification needs email fallback.
 */
async function degradePumbleConnection_(uid, error) {
  const normalizedUid = String(uid || "").trim();
  if (!normalizedUid || normalizedUid.length > 500) return false;
  const userRef = firestore.doc(getCentralAdminUserDocPath_(normalizedUid));
  return firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(userRef);
    if (!snapshot.exists) return false;
    const preferences = normalizeChangeRequestNotificationPreferences(
        snapshot.get("notificationPreferences.changeRequests"),
    );
    const pumbleWasSelected = preferences.pumble;
    const needsEmailFallback = pumbleWasSelected && !preferences.email;
    const update = {
      "notificationIntegrations.pumble.status": "error",
      "notificationIntegrations.pumble.lastErrorCode":
        normalizePumbleDeliveryErrorCode_(error && error.code),
      "notificationIntegrations.pumble.degradedAt":
        admin.firestore.FieldValue.serverTimestamp(),
      "updatedAt": admin.firestore.FieldValue.serverTimestamp(),
    };
    if (pumbleWasSelected) {
      update["notificationPreferences.changeRequests"] = {
        email: true,
        pumble: false,
      };
    }
    update["notificationPreferences.serveNeeds.pumble"] = false;
    update["notificationPreferences.plannerRequests"] =
      disconnectPlannerNotificationPreferences(snapshot.data());
    update["notificationPreferences.updatedAt"] =
      admin.firestore.FieldValue.serverTimestamp();
    transaction.update(userRef, update);
    return needsEmailFallback;
  });
}

/**
 * Bounds provider error codes before persisting connection health metadata.
 * @param {*} value Raw provider error code.
 * @return {string} Safe Pumble delivery error code.
 */
function normalizePumbleDeliveryErrorCode_(value) {
  const code = String(value || "").trim().toLowerCase();
  return /^pumble-[a-z0-9-]{1,80}$/.test(code) ?
    code : "pumble-delivery-failed";
}

/**
 * Loads the latest OAuth-issued bot token from server-only Firestore state.
 * The Secret Manager token is retained only as a bootstrap fallback until the
 * first successful Central account link rotates the credential.
 * @return {Promise<string>} Current Pumble bot access token.
 */
async function getCurrentPumbleBotToken_() {
  const snapshot = await firestore.doc(PUMBLE_BOT_CREDENTIAL_PATH).get();
  if (!snapshot.exists) {
    return CENTRAL_PUMBLE_BOT_TOKEN.value();
  }
  const token = String(snapshot.get("token") || "").trim();
  if (!token || token.length > 10000) {
    const error = new Error("The rotating Pumble bot credential is invalid.");
    error.code = "pumble-credentials-invalid";
    error.retryable = false;
    throw error;
  }
  return token;
}

async function sendCentralEmail_(options) {
  const config = options && typeof options === "object" ? options : {};
  const to = String(config.to || "").trim();
  const subject = String(config.subject || "").trim();
  const text = String(config.text || "").trim();
  const html = String(config.html || "").trim();
  const replyTo = String(config.replyTo || "").trim();
  const attachments = Array.isArray(config.attachments) ?
    config.attachments :
    [];
  const gmailConfig = getCentralGmailConfig_();

  if (!looksLikeEmailAddress_(to)) {
    throw new Error("Central email delivery needs a valid recipient.");
  }

  if (!subject) {
    throw new Error("Central email delivery needs a subject.");
  }

  if (!text && !html) {
    throw new Error("Central email delivery needs text or HTML content.");
  }

  const accessToken = await fetchCentralGmailAccessToken_(gmailConfig);
  const rawMessage = buildCentralGmailRawMessage_({
    fromName: CENTRAL_EMAIL_BRAND_NAME,
    fromEmail: gmailConfig.senderEmail,
    to: to,
    replyTo: replyTo,
    subject: subject,
    text: text,
    html: html,
    attachments: attachments,
  });
  const gmailResponse = await fetch(
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
      {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + accessToken,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          raw: rawMessage,
        }),
      },
  );

  if (!gmailResponse.ok) {
    const errorBody = await safeReadJsonResponse_(gmailResponse);
    const gmailMessage = String(
        errorBody &&
        errorBody.error &&
        (errorBody.error.message || errorBody.error.status) ||
        gmailResponse.statusText ||
        "Unknown Gmail API failure.",
    ).trim();
    const error = new Error(
        "Gmail API send failed (" +
        String(gmailResponse.status) +
        "): " +
        gmailMessage,
    );
    error.code = "gmail-send-failed";
    error.status = gmailResponse.status;
    throw error;
  }

  const responseBody = await safeReadJsonResponse_(gmailResponse);
  return {
    id: String(responseBody && responseBody.id || "").trim(),
    threadId: String(responseBody && responseBody.threadId || "").trim(),
  };
}

function getCentralGmailConfig_() {
  const clientSecret = trimEnvString_(
      CENTRAL_GMAIL_CLIENT_SECRET.value(),
  );
  const refreshToken = trimEnvString_(
      CENTRAL_GMAIL_REFRESH_TOKEN.value(),
  );

  if (!CENTRAL_GMAIL_CLIENT_ID ||
    !clientSecret ||
    !refreshToken ||
    !CENTRAL_GMAIL_SENDER_EMAIL) {
    const error = new Error(
        "Central Gmail API is not configured yet. Add the client ID, " +
        "client secret, refresh token, and sender email to the local " +
        "Functions configuration.",
    );
    error.code = "gmail-config-missing";
    throw error;
  }

  if (!looksLikeEmailAddress_(CENTRAL_GMAIL_SENDER_EMAIL)) {
    const error = new Error("Central Gmail sender email is invalid.");
    error.code = "gmail-config-invalid";
    throw error;
  }

  return {
    clientId: CENTRAL_GMAIL_CLIENT_ID,
    clientSecret: clientSecret,
    refreshToken: refreshToken,
    senderEmail: CENTRAL_GMAIL_SENDER_EMAIL,
  };
}

async function fetchCentralGmailAccessToken_(gmailConfig) {
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      client_id: String(gmailConfig.clientId || "").trim(),
      client_secret: String(gmailConfig.clientSecret || "").trim(),
      refresh_token: String(gmailConfig.refreshToken || "").trim(),
      grant_type: "refresh_token",
    }),
  });

  const tokenBody = await safeReadJsonResponse_(tokenResponse);

  if (!tokenResponse.ok) {
    const tokenMessage = String(
        tokenBody &&
        (tokenBody.error_description || tokenBody.error) ||
        tokenResponse.statusText ||
        "Unknown token exchange failure.",
    ).trim();
    const error = new Error(
        "Gmail OAuth token exchange failed (" +
        String(tokenResponse.status) +
        "): " +
        tokenMessage,
    );
    error.code = "gmail-token-failed";
    error.status = tokenResponse.status;
    throw error;
  }

  const accessToken = String(tokenBody && tokenBody.access_token || "").trim();

  if (!accessToken) {
    const error = new Error(
        "Gmail OAuth token exchange completed without an access token.",
    );
    error.code = "gmail-token-missing";
    throw error;
  }

  return accessToken;
}

function buildCentralAdminInviteEmailText_(inviteData) {
  const invite = inviteData || {};
  const permissionLines = buildAdminInvitePermissionSummary_(invite.pageAccess, invite)
      .map((entry) => {
        return "- " + entry.label + ": " + entry.permissionLabel;
      });
  const expiresAt = formatCentralEmailDateTime_(invite.inviteExpiresAt);
  const lines = [
    "You've been invited to CrossPointe Central.",
    "",
    "Confirm your account",
    String(invite.inviteUrl || "").trim(),
    "",
    "Granted access",
    permissionLines.length ? permissionLines.join("\n") : "- No access assigned yet",
    "",
    "Invite expires",
    expiresAt || "Not set",
    "",
    "Invited by",
    String(invite.invitedByName || invite.invitedByEmail || "").trim() || "CrossPointe Team",
    "",
    CENTRAL_EMAIL_SUPPORT_COPY,
  ];

  return lines.join("\n");
}

function buildCentralAdminInviteEmailHtml_(inviteData) {
  const invite = inviteData || {};
  const permissionRows = buildAdminInvitePermissionSummary_(invite.pageAccess, invite)
      .map((entry) => {
        return [
          entry.label,
          entry.permissionLabel,
        ];
      });

  return buildCentralEmailHtml_({
    preheader: "You've been invited to CrossPointe Central.",
    title: "You're Invited To Central",
    lead:
      "Your team prepared workspace access for you in CrossPointe Central. Confirm your account to finish connecting it to your Google sign-in.",
    sections: [
      {
        title: "Granted Access",
        rows: permissionRows.length ? permissionRows : [
          ["Permissions", "No access assigned yet"],
        ],
      },
      {
        title: "Invite Details",
        rows: [
          [
            "Invited By",
            String(
                invite.invitedByName ||
                invite.invitedByEmail ||
                "CrossPointe Team",
            ).trim(),
          ],
          [
            "Expires",
            formatCentralEmailDateTime_(invite.inviteExpiresAt) || "Not set",
          ],
        ],
      },
    ],
    actionLabel: "Confirm Account",
    actionUrl: String(invite.inviteUrl || "").trim(),
    footerText:
      "Sign in with the same Google account that received this email. " +
      CENTRAL_EMAIL_SUPPORT_COPY,
  });
}

function buildAdminInvitePermissionSummary_(pageAccess, invite = {}) {
  const source = pageAccess && typeof pageAccess === "object" ?
    pageAccess : {};
  const labels = {
    hub: "Homepage", bulletin: "Print Mode", embeds: "Website Embeds",
    studio: "Studio", planner: "Promotion Planner",
    annualPlanner: "Annual Planner",
    approvals: "Creative Approvals", scoreboard: "Scoreboard",
    reporting: "Reporting",
    settings: "Site settings", integrations: "Integrations", roomRules: "Rooms",
    users: "Team administrator", pushNotifications: "Send push notifications",
    smsKeywords: "Manage SMS keywords",
  };
  const rows = MANAGED_ADMIN_PAGE_CONFIGS.filter((config) => {
    return !["roles", "reportingFinance"].includes(config.key);
  }).map((config) => {
    const key = config.key;
    let permission = normalizePreviewPermissionValue_(source[key]);
    if (key === "keywordManager") {
      permission = getKeywordManagerPageAccess_(source);
    }
    if (key === "annualPlanner") {
      permission = getAnnualPlannerPageAccess_(source);
    }
    if (key === "pushNotifications") {
      permission = getPushNotificationsPageAccess_(source);
    }
    if (key === "smsKeywords") {
      permission = getSmsKeywordsPageAccess_(source);
      if (!canPublishPreviewWithPermission_(
          getKeywordManagerPageAccess_(source),
      ) ||
        (hasManagedAdminPageAccessKey_(source, "integrations") ?
          source.integrations : source.settings) !== "admin") {
        permission = "none";
      }
    }
    const editor = canPublishPreviewWithPermission_(permission);
    let permissionLabel = editor ? "Publisher" :
      permission === "propose" ? "Contributor" :
      permission === "view" ? "Viewer" :
      (ADMIN_PERMISSION_LABELS[permission] || "Viewer");
    let label = labels[key] || config.label;
    if (["planner", "annualPlanner"].includes(key)) {
      permissionLabel = permission === "view" ? "Viewer" : "Editor";
    } else if (key === "studio") {
      permissionLabel = permission === "admin" ? "Library Manager" :
        permission === "view" ? "Viewer" : "Designer";
    } else if (["bulletin", "keywordManager"].includes(key)) {
      permissionLabel = editor ? "Editor" : "Viewer";
    } else if (key === "embeds") {
      permissionLabel = editor ? "Publisher" : "Viewer";
    } else if (key === "approvals") {
      permissionLabel = permission === "admin" ? "Manager" :
        editor ? "Sender" : "Reviewer";
    } else if (key === "reporting") {
      permissionLabel = permission === "admin" ? "Manager" :
        editor ? "Reporter" : "Viewer";
    } else if (key === "scoreboard") {
      permissionLabel = editor && Array.isArray(invite.scoreboardMinistries) &&
        invite.scoreboardMinistries.length ? "Ministry Editor" : "Viewer";
    } else if (key === "wayfinder") {
      permissionLabel = permission === "admin" ? "Manager" : "User";
    } else if (["settings", "integrations", "roomRules"].includes(key)) {
      if (permission === "admin") permissionLabel = "Manager";
    } else if (key === "changeRequests") {
      const reviewer = ["approve", "admin"].includes(permission) &&
        (invite.reviewSections == null || invite.reviewSections.length > 0);
      label = reviewer ? "Review content changes" : "Change Requests inbox";
      permissionLabel = reviewer ? "Reviewer" : "Viewer";
    } else if (["users", "pushNotifications", "smsKeywords"].includes(key)) {
      if (permission !== "admin") permission = "none";
      permissionLabel = "Admin";
    }
    return {key, label, permission, permissionLabel};
  }).filter((entry) => entry.permission !== "none");
  if (["approve", "admin"].includes(source.planner)) {
    rows.push({key: "externalBriefs", label: "Send external briefs",
      permission: source.planner, permissionLabel: "Enabled"});
  }
  return rows;
}

function buildCentralAdminInviteUrl_(request, inviteId, token) {
  const baseUrl = trimEnvString_(CENTRAL_ADMIN_URL) ||
    (getCentralRequestOrigin_(request) + "/admin");
  const url = new URL(baseUrl);
  url.searchParams.set("invite", String(inviteId || "").trim());
  url.searchParams.set("token", String(token || "").trim());
  return url.toString();
}

function buildCentralEmailHtml_(options) {
  const config = options && typeof options === "object" ? options : {};
  const sections = Array.isArray(config.sections) ? config.sections : [];
  const actionUrl = String(config.actionUrl || "").trim();
  const actionLabel = String(config.actionLabel || "").trim();

  return [
    "<!doctype html>",
    "<html>",
    "<body style=\"margin:0;padding:0;background:#f5f2ed;color:#27272a;font-family:Arial,Helvetica,sans-serif;\">",
    "<div style=\"display:none;max-height:0;overflow:hidden;opacity:0;\">",
    escapeCentralEmailHtml_(config.preheader || config.lead || config.title || ""),
    "</div>",
    "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" width=\"100%\" style=\"background:#f5f2ed;\">",
    "<tr><td align=\"center\" style=\"padding:32px 16px;\">",
    "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" width=\"100%\" style=\"max-width:640px;background:#ffffff;border:1px solid #e8ddd5;border-radius:24px;overflow:hidden;\">",
    "<tr><td style=\"padding:28px 32px;background:#ef3b2d;color:#ffffff;\">",
    "<div style=\"font-size:12px;line-height:1.4;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;opacity:0.86;\">",
    escapeCentralEmailHtml_(CENTRAL_EMAIL_BRAND_NAME),
    "</div>",
    "<h1 style=\"margin:12px 0 0;font-size:30px;line-height:1.08;font-weight:700;color:#ffffff;\">",
    escapeCentralEmailHtml_(config.title || CENTRAL_EMAIL_BRAND_NAME),
    "</h1>",
    config.lead ?
      "<p style=\"margin:14px 0 0;font-size:15px;line-height:1.6;color:rgba(255,255,255,0.92);\">" +
      escapeCentralEmailHtml_(config.lead) +
      "</p>" :
      "",
    "</td></tr>",
    "<tr><td style=\"padding:28px 32px 16px;\">",
    sections.map(function(section) {
      return buildCentralEmailSectionHtml_(section);
    }).join(""),
    actionUrl && actionLabel ?
      [
        "<div style=\"margin:8px 0 24px;\">",
        "<a href=\"", escapeCentralEmailAttribute_(actionUrl), "\" style=\"display:inline-block;padding:14px 22px;border-radius:999px;background:#ef3b2d;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;\">",
        escapeCentralEmailHtml_(actionLabel),
        "</a>",
        "</div>",
      ].join("") :
      "",
    "</td></tr>",
    "<tr><td style=\"padding:0 32px 28px;font-size:12px;line-height:1.6;color:#766c66;\">",
    escapeCentralEmailHtml_(config.footerText || CENTRAL_EMAIL_SUPPORT_COPY),
    "</td></tr>",
    "</table>",
    "</td></tr>",
    "</table>",
    "</body>",
    "</html>",
  ].join("");
}

function buildCentralEmailSectionHtml_(section) {
  const config = section && typeof section === "object" ? section : {};
  const rows = Array.isArray(config.rows) ? config.rows : [];
  const body = String(config.body || "").trim();

  return [
    "<div style=\"margin:0 0 20px;padding:20px 22px;border:1px solid #ece5df;border-radius:20px;background:#fcfcfd;\">",
    config.title ?
      "<div style=\"margin:0 0 12px;font-size:12px;line-height:1.4;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#ef3b2d;\">" +
      escapeCentralEmailHtml_(config.title) +
      "</div>" :
      "",
    rows.length ? buildCentralEmailRowsHtml_(rows) : "",
    body ?
      "<div style=\"font-size:15px;line-height:1.7;color:#27272a;white-space:pre-line;\">" +
      escapeCentralEmailHtml_(body) +
      "</div>" :
      "",
    "</div>",
  ].join("");
}

function buildCentralEmailRowsHtml_(rows) {
  return [
    "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" width=\"100%\">",
    rows.map(function(row) {
      var label = Array.isArray(row) ? row[0] : "";
      var value = Array.isArray(row) ? row[1] : "";
      return [
        "<tr>",
        "<td valign=\"top\" style=\"padding:0 0 10px;font-size:13px;line-height:1.5;font-weight:700;color:#27272a;white-space:nowrap;\">",
        escapeCentralEmailHtml_(label || ""),
        "</td>",
        "<td valign=\"top\" style=\"padding:0 0 10px 16px;font-size:14px;line-height:1.6;color:#4b5563;\">",
        escapeCentralEmailHtml_(value || "None"),
        "</td>",
        "</tr>",
      ].join("");
    }).join(""),
    "</table>",
  ].join("");
}

function formatCentralEmailDateTime_(value) {
  const timestamp = getFirestoreTimestampMillis_(value);

  if (!timestamp) {
    return "";
  }

  return new Date(timestamp).toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: PCO_TIMEZONE,
  });
}

async function markServeNeedInterestNotificationFailed_(interestId, error) {
  await firestore
      .collection(CENTRAL_SERVE_NEEDS_INTERESTS_COLLECTION_PATH)
      .doc(interestId)
      .set({
        notificationStatus: "failed",
        notificationAttempts: 1,
        notificationError: String(
            error && error.message || "Unknown notification failure.",
        ).slice(0, 500),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
}

/**
 * Records a failed Campaign contact notification attempt.
 *
 * @param {string} interestId Stored submission ID.
 * @param {Error} error Notification error.
 * @return {Promise<void>} Resolves after the failure is recorded.
 */
async function markCampaignInterestNotificationFailed_(interestId, error) {
  await firestore
      .collection(CENTRAL_CAMPAIGN_INTERESTS_COLLECTION_PATH)
      .doc(interestId)
      .set({
        notificationStatus: "failed",
        notificationAttempts: 1,
        notificationError: String(
            error && error.message || "Unknown notification failure.",
        ).slice(0, 500),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
}

async function buildCentralDataPayload_(environment) {
  const [
    settingsOverride,
    sundaySettingsOverride,
    thisSundayOverride,
    campaignsOverride,
    nextStepsOverride,
    serveNeedsOverride,
    resourcesOverride,
    quickLinksOverride,
    roomRulesOverride,
    eventOverrides,
    statusBannerOverride,
    whatsNewOverride,
  ] = await Promise.all([
    getFirestorePublicSettingsOverride_(),
    getFirestoreSundaySettingsOverride_(),
    getFirestoreThisSundayOverride_(),
    getFirestoreCampaignsOverride_(),
    getFirestoreNextStepsOverride_(),
    getFirestoreServeNeedsOverride_(),
    getFirestoreResourcesOverride_(),
    getFirestoreQuickLinksOverride_(),
    getFirestoreRoomRulesOverride_(),
    getFirestoreEventOverrides_(),
    getFirestoreStatusBannerOverride_(),
    getFirestoreWhatsNewOverride_(),
  ]);

  const settings = settingsOverride.shouldOverride ?
    settingsOverride.settings :
    {};
  const sundaySettings = sundaySettingsOverride.shouldOverride ?
    sundaySettingsOverride.settings :
    {};
  const sunday = thisSundayOverride.shouldOverride ?
    thisSundayOverride.sunday :
    {};
  const roomRules = roomRulesOverride.shouldOverride ?
    roomRulesOverride.items :
    getDefaultCentralRoomRules_();
  const planningCenterData = await getPlanningCenterDataSafely_(
      roomRules,
      eventOverrides,
  );
  const setlist = Array.isArray(planningCenterData.setlist) ?
    planningCenterData.setlist :
    [];

  const googleWebClientId = await getCentralGoogleWebClientId_(
      settings,
      sundaySettings,
  );
  const googleDocsEnabled = getCentralGoogleDocsEnabled_(
      settings,
      sundaySettings,
  );
  const calendarIntegrationsEnabled = getCentralCalendarIntegrationsEnabled_(
      settings,
      sundaySettings,
  );

  return {
    environment: environment,
    googleWebClientId: googleWebClientId,
    googleDocsEnabled: googleDocsEnabled,
    calendarIntegrationsEnabled: calendarIntegrationsEnabled,
    settings: settings,
    sundaySettings: sundaySettings,
    banner: statusBannerOverride.shouldOverride ?
      statusBannerOverride.banner :
      null,
    sunday: sunday,
    sundayMode: getSundayModeData_(
        settings,
        sunday,
        setlist,
        sundaySettings,
        environment,
    ),
    today: Array.isArray(planningCenterData.events && planningCenterData.events.today) ?
      planningCenterData.events.today :
      [],
    setlist: setlist,
    events: Array.isArray(
        planningCenterData.events && planningCenterData.events.upcoming,
    ) ?
      planningCenterData.events.upcoming :
      [],
    registrations: Array.isArray(planningCenterData.registrations) ?
      planningCenterData.registrations :
      [],
    featuredEvent: planningCenterData.featuredEvent || null,
    roomRules: roomRules,
    eventOverrides: eventOverrides,
    campaigns: campaignsOverride.shouldOverride ?
      campaignsOverride.items :
      [],
    nextSteps: nextStepsOverride.shouldOverride ?
      nextStepsOverride.items :
      [],
    serveNeeds: serveNeedsOverride.shouldOverride ?
      serveNeedsOverride.items :
      [],
    resources: resourcesOverride.shouldOverride ?
      resourcesOverride.items :
      [],
    quickLinks: quickLinksOverride.shouldOverride ?
      quickLinksOverride.items :
      [],
    whatsNew: whatsNewOverride.shouldOverride ?
      whatsNewOverride.whatsNew :
      {},
  };
}

/**
 * Refreshes environment-sensitive Sunday controls inside cached public data.
 *
 * @param {Object} cachedData Cached Central response payload.
 * @param {string} environment Resolved Hosting environment.
 * @return {Promise<Object>} Payload with current Sunday settings and mode.
 */
async function refreshCentralSundayModeData_(cachedData, environment) {
  const sundaySettingsOverride = await getFirestoreSundaySettingsOverride_();
  const sundaySettings = sundaySettingsOverride.shouldOverride ?
    sundaySettingsOverride.settings :
    (cachedData.sundaySettings || {});
  const sunday = resolveThisSundayDate(cachedData.sunday || {}, {
    timezone: (cachedData.settings || {}).timezone || PCO_TIMEZONE,
  });

  return {
    ...cachedData,
    environment: environment,
    sundaySettings: sundaySettings,
    sunday: sunday,
    sundayMode: getSundayModeData_(
        cachedData.settings || {},
        sunday,
        Array.isArray(cachedData.setlist) ? cachedData.setlist : [],
        sundaySettings,
        environment,
    ),
  };
}

async function getCentralGoogleWebClientId_(settings, sundaySettings) {
  const settingsClientId = trimFirestoreStringValue_(
      settings &&
      (
        settings.googleWebClientId ||
        settings.google_web_client_id
      ),
  );

  if (settingsClientId) {
    return settingsClientId;
  }

  const sundaySettingsClientId = trimFirestoreStringValue_(
      sundaySettings &&
      (
        sundaySettings.googleWebClientId ||
        sundaySettings.google_web_client_id
      ),
  );

  if (sundaySettingsClientId) {
    return sundaySettingsClientId;
  }

  const metaClientId = await getFirestorePublicMetaGoogleWebClientId_();

  if (metaClientId) {
    return metaClientId;
  }

  return CENTRAL_GOOGLE_WEB_CLIENT_ID;
}

function getCentralGoogleDocsEnabled_(settings, sundaySettings) {
  const settingsValue = getOptionalBooleanConfigValue_(
      settings,
      "googleDocsEnabled",
      "google_docs_enabled",
  );

  if (settingsValue !== null) {
    return settingsValue;
  }

  const sundaySettingsValue = getOptionalBooleanConfigValue_(
      sundaySettings,
      "googleDocsEnabled",
      "google_docs_enabled",
  );

  if (sundaySettingsValue !== null) {
    return sundaySettingsValue;
  }

  return true;
}

/**
 * Resolves whether public calendar controls should be shown.
 *
 * @param {Object} settings Published homepage settings.
 * @param {Object} sundaySettings Published Sunday settings.
 * @return {boolean} Whether calendar integrations are enabled.
 */
function getCentralCalendarIntegrationsEnabled_(settings, sundaySettings) {
  const settingsValue = getOptionalBooleanConfigValue_(
      settings,
      "calendarIntegrationsEnabled",
      "calendar_integrations_enabled",
  );

  if (settingsValue !== null) {
    return settingsValue;
  }

  const sundaySettingsValue = getOptionalBooleanConfigValue_(
      sundaySettings,
      "calendarIntegrationsEnabled",
      "calendar_integrations_enabled",
  );

  if (sundaySettingsValue !== null) {
    return sundaySettingsValue;
  }

  return true;
}

async function getFirestorePublicMetaGoogleWebClientId_() {
  try {
    const snapshot = await firestore.doc(CENTRAL_PUBLIC_META_DOC_PATH).get();

    if (!snapshot.exists) {
      return "";
    }

    const data = snapshot.data() || {};
    return trimFirestoreStringValue_(
        data.googleWebClientId || data.google_web_client_id,
    );
  } catch (error) {
    console.error("Firestore public meta lookup failed.", error);
    return "";
  }
}

/**
 * Resolves the public Central environment from the original request hostname.
 *
 * @param {Object} request Incoming HTTPS request.
 * @return {string} Either the live or dev environment identifier.
 */
function getCentralDataEnvironment_(request) {
  const hostname = getCentralRequestHostname_(request);

  if (isLocalCentralHostname_(hostname)) {
    return CENTRAL_DATA_ENVIRONMENT_DEV;
  }

  if (
    hostname.startsWith("crosspointe-central--dev-") &&
    (
      hostname.endsWith(".web.app") ||
      hostname.endsWith(".firebaseapp.com")
    )
  ) {
    return CENTRAL_DATA_ENVIRONMENT_DEV;
  }

  return CENTRAL_DATA_ENVIRONMENT_LIVE;
}

function getCentralRequestProtocol_(request) {
  const forwardedProto = String(
      request && request.headers && request.headers["x-forwarded-proto"] || "",
  ).trim().split(",")[0].trim().toLowerCase();
  const requestProtocol = String(request && request.protocol || "")
      .trim()
      .toLowerCase();

  if (forwardedProto === "http" || forwardedProto === "https") {
    return forwardedProto;
  }

  if (requestProtocol === "http" || requestProtocol === "https") {
    return requestProtocol;
  }

  return isLocalCentralHostname_(getCentralRequestHostname_(request)) ?
    "http" :
    "https";
}

function getCentralRequestOrigin_(request) {
  const host = String(
      request && request.headers && request.headers["x-forwarded-host"] ||
      request && request.headers && request.headers.host ||
      request && request.hostname ||
      "",
  ).trim();

  if (!host) {
    return "";
  }

  return getCentralRequestProtocol_(request) + "://" + host;
}

async function getFirestorePublicSettingsOverride_() {
  try {
    const snapshot = await firestore.doc(CENTRAL_PUBLIC_SETTINGS_DOC_PATH).get();

    if (!snapshot.exists) {
      return {
        shouldOverride: false,
        settings: {},
      };
    }

    return {
      shouldOverride: true,
      settings: toCentralSettingsFromFirestoreDoc_(snapshot),
    };
  } catch (error) {
    console.error("Firestore homepage override failed.", error);
    return {
      shouldOverride: false,
      settings: {},
    };
  }
}

/**
 * Keep an existing timing when an older editor omits it.
 * @param {Object} data Homepage settings.
 * @return {Object} A supported interval or no change.
 */
function heroRotationSetting_(data) {
  const seconds = data.hero_rotation_seconds;
  return [0, 5, 7, 10, 15, 20, 30].includes(seconds) ?
    {hero_rotation_seconds: seconds} : {};
}

function toCentralSettingsFromFirestoreDoc_(snapshot) {
  const data = snapshot && typeof snapshot.data === "function" ?
    snapshot.data() || {} :
    {};
  const nextSettings = {
    source: "Firestore",
  };

  copyTrimmedStringFieldIfPresent_(nextSettings, data, "site_title");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "hero_heading");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "hero_subheading");
  Object.assign(nextSettings, heroRotationSetting_(data),
      mediaFields("hubSettings", data, admin.app().options.storageBucket,
          {read: true}));
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "googleWebClientId");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "google_web_client_id");
  copyBooleanFieldIfPresent_(nextSettings, data, "googleDocsEnabled");
  copyBooleanFieldIfPresent_(nextSettings, data, "google_docs_enabled");
  copyBooleanFieldIfPresent_(
      nextSettings,
      data,
      "calendarIntegrationsEnabled",
  );
  copyBooleanFieldIfPresent_(
      nextSettings,
      data,
      "calendar_integrations_enabled",
  );
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "primary_button_text");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "primary_button_url");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "secondary_button_text");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "secondary_button_url");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "countdown_label");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "countdown_title");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "countdown_datetime");
  copyBooleanFieldIfPresent_(
      nextSettings,
      data,
      "featured_event_enabled",
  );
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "timezone");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_mode_override");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "force_sunday_mode");
  copyModuleConfigFieldIfPresent_(
      nextSettings,
      data,
      "homepage_modules",
      HOMEPAGE_MODULE_DEFINITIONS,
  );

  return nextSettings;
}

async function getFirestoreSundaySettingsOverride_() {
  try {
    const snapshot = await firestore
        .doc(CENTRAL_PUBLIC_SUNDAY_SETTINGS_DOC_PATH)
        .get();

    if (!snapshot.exists) {
      return {
        shouldOverride: false,
        settings: {},
      };
    }

    return {
      shouldOverride: true,
      settings: toCentralSundaySettingsFromFirestoreDoc_(snapshot),
    };
  } catch (error) {
    console.error("Firestore Sunday-mode override failed.", error);
    return {
      shouldOverride: false,
      settings: {},
    };
  }
}

function toCentralSundaySettingsFromFirestoreDoc_(snapshot) {
  const data = snapshot && typeof snapshot.data === "function" ?
    snapshot.data() || {} :
    {};
  const nextSettings = {
    source: "Firestore",
  };

  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_mode_override");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "force_sunday_mode");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_mode_start_time");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_mode_end_time");
  copyTrimmedStringFieldIfPresent_(
      nextSettings,
      data,
      "dev_sunday_mode_override",
  );
  copyTrimmedStringFieldIfPresent_(
      nextSettings,
      data,
      "dev_sunday_mode_start_time",
  );
  copyTrimmedStringFieldIfPresent_(
      nextSettings,
      data,
      "dev_sunday_mode_end_time",
  );
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_eyebrow");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_eyebrow_live");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_eyebrow_test");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_heading");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_heading_live");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_heading_test");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_subheading");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_primary_button_text");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_primary_button_url");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_secondary_button_text");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_secondary_button_url");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_status_label");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_speaker_label");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_scripture_label");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_livestream_url");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_livestream_title");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_livestream_note");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_scripture_reference");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_scripture_bible_id");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_scripture_title");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "sunday_scripture_helper_text");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "googleWebClientId");
  copyTrimmedStringFieldIfPresent_(nextSettings, data, "google_web_client_id");
  copyBooleanFieldIfPresent_(nextSettings, data, "googleDocsEnabled");
  copyBooleanFieldIfPresent_(nextSettings, data, "google_docs_enabled");
  copyBooleanFieldIfPresent_(
      nextSettings,
      data,
      "calendarIntegrationsEnabled",
  );
  copyBooleanFieldIfPresent_(
      nextSettings,
      data,
      "calendar_integrations_enabled",
  );
  copyModuleConfigFieldIfPresent_(
      nextSettings,
      data,
      "sunday_modules",
      SUNDAY_MODE_MODULE_DEFINITIONS,
  );

  return withResolvedSundayModeWindowSettings_(nextSettings);
}

async function getFirestoreThisSundayOverride_() {
  try {
    const snapshot = await firestore
        .doc(CENTRAL_PUBLIC_THIS_SUNDAY_DOC_PATH)
        .get();

    if (!snapshot.exists) {
      return {
        shouldOverride: false,
        sunday: {},
      };
    }

    return {
      shouldOverride: true,
      sunday: toCentralThisSundayFromFirestoreDoc_(snapshot),
    };
  } catch (error) {
    console.error("Firestore Sunday override failed.", error);
    return {
      shouldOverride: false,
      sunday: {},
    };
  }
}

function toCentralThisSundayFromFirestoreDoc_(snapshot) {
  const data = snapshot && typeof snapshot.data === "function" ?
    snapshot.data() || {} :
    {};

  return resolveThisSundayDate({
    source: "Firestore",
    date_override_enabled: data.date_override_enabled === true,
    date: data.date,
    date_iso: data.date_iso,
    series: trimFirestoreStringValue_(data.series),
    ...mediaFields("thisSunday", data, admin.app().options.storageBucket,
        {read: true}),
    sermon_title: trimFirestoreStringValue_(data.sermon_title),
    speaker: trimFirestoreStringValue_(data.speaker),
    scripture: trimFirestoreStringValue_(data.scripture),
    note: trimFirestoreStringValue_(data.note || data.notes),
  }, {timezone: PCO_TIMEZONE});
}

function copyBooleanFieldIfPresent_(target, source, key) {
  if (!source || !Object.prototype.hasOwnProperty.call(source, key)) {
    return;
  }

  const normalizedValue = normalizeOptionalBooleanConfigValue_(source[key]);

  if (normalizedValue === null) {
    return;
  }

  target[key] = normalizedValue;
}

function copyModuleConfigFieldIfPresent_(target, source, key, definitions) {
  if (!source || !Object.prototype.hasOwnProperty.call(source, key)) {
    return;
  }

  target[key] = normalizeModuleConfigPayload_(source[key], definitions);
}

function normalizeModuleConfigPayload_(sourceValue, definitions) {
  const rawItems = Array.isArray(sourceValue) ? sourceValue : [];
  const moduleDefinitions = Array.isArray(definitions) ? definitions : [];
  const seenIds = new Set();
  const normalizedItems = [];
  const defaultOrder = new Map();
  const defaultEnabled = new Map();

  moduleDefinitions.forEach((definition, index) => {
    const moduleId = String(definition && definition.id || "").trim();
    if (!moduleId) {
      return;
    }

    defaultOrder.set(moduleId, index);
    defaultEnabled.set(moduleId, !definition || definition.defaultEnabled !== false);
  });

  rawItems.forEach((item) => {
    const moduleId = String(item && item.id || "").trim();
    if (!moduleId ||
      !defaultOrder.has(moduleId) ||
      seenIds.has(moduleId)) {
      return;
    }

    seenIds.add(moduleId);
    normalizedItems.push({
      id: moduleId,
      enabled: item && item.enabled !== false && item.enabled !== "false",
      sort: normalizeSortValue_(
          item && item.sort,
          (defaultOrder.get(moduleId) + 1) * 10,
      ),
    });
  });

  moduleDefinitions.forEach((definition, index) => {
    const moduleId = String(definition && definition.id || "").trim();
    if (!moduleId || seenIds.has(moduleId)) {
      return;
    }

    seenIds.add(moduleId);
    normalizedItems.push({
      id: moduleId,
      enabled: defaultEnabled.get(moduleId) !== false,
      sort: (index + 1) * 10,
    });
  });

  return normalizedItems.sort((leftItem, rightItem) => {
    if (leftItem.enabled !== rightItem.enabled) {
      return leftItem.enabled ? -1 : 1;
    }

    if (leftItem.sort !== rightItem.sort) {
      return leftItem.sort - rightItem.sort;
    }

    return defaultOrder.get(leftItem.id) - defaultOrder.get(rightItem.id);
  }).map((item, index) => ({
    id: item.id,
    enabled: item.enabled !== false,
    sort: (index + 1) * 10,
  }));
}

async function getFirestoreCampaignsOverride_() {
  return getFirestoreListOverrideItems_({
    collectionPath: CENTRAL_CAMPAIGNS_COLLECTION_PATH,
    metaDocPath: CENTRAL_CAMPAIGNS_META_DOC_PATH,
    errorLabel: "Firestore campaigns override failed.",
    buildItems: (docs) => getVisibleCampaignItems_(
        docs.map(toCentralCampaignFromFirestoreDoc_),
    ),
  });
}

function toCentralCampaignFromFirestoreDoc_(snapshot) {
  const data = snapshot && typeof snapshot.data === "function" ?
    snapshot.data() || {} :
    {};
  const ongoing = getNormalizedCampaignOngoingValue_(data);
  const actionType = normalizeCampaignActionType(data);

  return {
    id: String(snapshot && snapshot.id || "").trim(),
    published_at: serializeAdminTimestampForJson_(
        data.createdAt || snapshot && snapshot.createTime || data.updatedAt,
    ),
    active: isTruthyValue_(data.active) ? "TRUE" : "FALSE",
    title: String(data.title || "").trim(),
    description: String(data.description || "").trim(),
    button_text: String(data.button_text || "").trim(),
    button_url: actionType === CAMPAIGN_ACTION_CONTACT ? "" :
      String(data.button_url || "").trim(),
    action_type: actionType,
    ongoing: ongoing ? "TRUE" : "FALSE",
    start_date: ongoing ? "" : normalizeCampaignDateValue_(data.start_date),
    end_date: ongoing ? "" : normalizeCampaignDateValue_(data.end_date),
    sort: normalizeSortValue_(data.sort, 50),
    source: "Firestore",
  };
}

async function getFirestoreNextStepsOverride_() {
  return getFirestoreListOverrideItems_({
    collectionPath: CENTRAL_NEXT_STEPS_COLLECTION_PATH,
    metaDocPath: CENTRAL_NEXT_STEPS_META_DOC_PATH,
    errorLabel: "Firestore Next Steps override failed.",
    buildItems: (docs) => docs
        .map(toCentralNextStepFromFirestoreDoc_)
        .filter((item) => item.title)
        .filter(isActive_)
        .sort(sortBySort_),
  });
}

function toCentralNextStepFromFirestoreDoc_(snapshot) {
  const data = snapshot && typeof snapshot.data === "function" ?
    snapshot.data() || {} :
    {};

  return {
    active: isTruthyValue_(data.active) ? "TRUE" : "FALSE",
    title: String(data.title || "").trim(),
    description: String(data.description || "").trim(),
    button_text: String(data.button_text || "").trim(),
    button_url: String(data.button_url || "").trim(),
    sort: normalizeSortValue_(data.sort, 50),
    source: "Firestore",
  };
}

async function getFirestoreServeNeedsOverride_() {
  return getFirestoreListOverrideItems_({
    collectionPath: CENTRAL_SERVE_NEEDS_COLLECTION_PATH,
    metaDocPath: CENTRAL_SERVE_NEEDS_META_DOC_PATH,
    errorLabel: "Firestore Serve Needs override failed.",
    buildItems: (docs) => docs
        .map(toCentralServeNeedFromFirestoreDoc_)
        .filter((item) => item.need)
        .filter(isActive_)
        .sort(sortBySort_),
  });
}

function toCentralServeNeedFromFirestoreDoc_(snapshot) {
  const data = snapshot && typeof snapshot.data === "function" ?
    snapshot.data() || {} :
    {};

  return {
    id: String(snapshot && snapshot.id || "").trim(),
    published_at: serializeAdminTimestampForJson_(
        data.createdAt || snapshot && snapshot.createTime || data.updatedAt,
    ),
    active: isTruthyValue_(data.active) ? "TRUE" : "FALSE",
    need: String(data.need || "").trim(),
    ministry: String(data.ministry || "").trim(),
    priority: String(data.priority || "normal").trim().toLowerCase(),
    description: String(data.description || "").trim(),
    button_text: String(data.button_text || "").trim(),
    sort: normalizeSortValue_(data.sort, 50),
    source: "Firestore",
  };
}

async function getFirestoreResourcesOverride_() {
  return getFirestoreListOverrideItems_({
    collectionPath: CENTRAL_RESOURCES_COLLECTION_PATH,
    metaDocPath: CENTRAL_RESOURCES_META_DOC_PATH,
    errorLabel: "Firestore resources override failed.",
    buildItems: (docs) => docs
        .map(toCentralResourceFromFirestoreDoc_)
        .filter((item) => item.title)
        .filter(isActive_)
        .sort(sortBySort_),
  });
}

function toCentralResourceFromFirestoreDoc_(snapshot) {
  const data = snapshot && typeof snapshot.data === "function" ?
    snapshot.data() || {} :
    {};

  return {
    active: isTruthyValue_(data.active) ? "TRUE" : "FALSE",
    title: String(data.title || "").trim(),
    type: String(data.type || "").trim(),
    description: String(data.description || "").trim(),
    button_text: String(data.button_text || "").trim(),
    button_url: String(data.button_url || "").trim(),
    sort: normalizeSortValue_(data.sort, 50),
    source: "Firestore",
  };
}

async function getFirestoreRoomRulesOverride_() {
  return getFirestoreListOverrideItems_({
    collectionPath: CENTRAL_ROOM_RULES_COLLECTION_PATH,
    metaDocPath: CENTRAL_ROOM_RULES_META_DOC_PATH,
    errorLabel: "Firestore room-rules override failed.",
    buildItems: (docs) => docs
        .map(toCentralRoomRuleFromFirestoreDoc_)
        .filter((item) => item.match_text)
        .sort((leftItem, rightItem) =>
          Number(leftItem.priority || 999) -
          Number(rightItem.priority || 999),
        ),
  });
}

/**
 * Loads active event presentation overrides from Firestore.
 * @return {Promise<Array<Object>>} Normalized event overrides.
 */
async function getFirestoreEventOverrides_() {
  try {
    const snapshot = await firestore
        .collection(CENTRAL_EVENT_OVERRIDES_COLLECTION_PATH)
        .get();
    return normalizeEventOverrides(snapshot.docs.map((docSnapshot) => ({
      id: docSnapshot.id,
      ...(docSnapshot.data() || {}),
    })));
  } catch (error) {
    console.error("Firestore event overrides failed.", error);
    return [];
  }
}

function toCentralRoomRuleFromFirestoreDoc_(snapshot) {
  const data = snapshot && typeof snapshot.data === "function" ?
    snapshot.data() || {} :
    {};

  return {
    id: String(snapshot && snapshot.id || "").trim(),
    active: isTruthyValue_(data.active) ? "TRUE" : "FALSE",
    match_type: normalizeRoomRuleMatchType_(data.match_type),
    match_text: String(data.match_text || "").trim(),
    display_location: String(data.display_location || "").trim(),
    behavior: normalizeRoomRuleBehavior_(data.behavior),
    priority: normalizeSortValue_(data.priority, 50),
    source: "Firestore",
  };
}

function getDefaultCentralRoomRules_() {
  return DEFAULT_CENTRAL_ROOM_RULES.map((item, index) => ({
    id: item.id || "legacy-room-rule-" + String(index + 1),
    active: item.active,
    match_type: item.match_type,
    match_text: item.match_text,
    display_location: item.display_location,
    behavior: item.behavior,
    priority: item.priority,
    source: item.source,
  }));
}

async function getFirestoreQuickLinksOverride_() {
  return getFirestoreListOverrideItems_({
    collectionPath: CENTRAL_QUICK_LINKS_COLLECTION_PATH,
    metaDocPath: CENTRAL_QUICK_LINKS_META_DOC_PATH,
    errorLabel: "Firestore quick-links override failed.",
    buildItems: (docs) => docs
        .map(toCentralQuickLinkFromFirestoreDoc_)
        .filter((item) => item.url)
        .filter(isActive_)
        .sort(sortBySort_),
  });
}

function toCentralQuickLinkFromFirestoreDoc_(snapshot) {
  const data = snapshot && typeof snapshot.data === "function" ?
    snapshot.data() || {} :
    {};

  return {
    active: isTruthyValue_(data.active) ? "TRUE" : "FALSE",
    sunday_only: isTruthyValue_(data.sunday_only) ? "TRUE" : "FALSE",
    title: String(data.title || "").trim(),
    url: String(data.url || "").trim(),
    sort: normalizeSortValue_(data.sort, 50),
    source: "Firestore",
  };
}

async function getFirestoreListOverrideItems_(config) {
  try {
    const [snapshot, metaSnapshot] = await Promise.all([
      firestore.collection(config.collectionPath).get(),
      firestore.doc(config.metaDocPath).get(),
    ]);

    if (snapshot.empty) {
      return {
        shouldOverride: hasFirestoreListOverrideState_(metaSnapshot),
        items: [],
      };
    }

    return {
      shouldOverride: true,
      items: typeof config.buildItems === "function" ?
        config.buildItems(snapshot.docs) :
        [],
    };
  } catch (error) {
    console.error(String(config.errorLabel || "Firestore list override failed."), error);
    return {
      shouldOverride: false,
      items: [],
    };
  }
}

function hasFirestoreListOverrideState_(metaSnapshot) {
  const data = metaSnapshot && typeof metaSnapshot.data === "function" ?
    metaSnapshot.data() || {} :
    {};

  if (!metaSnapshot || !metaSnapshot.exists) {
    return false;
  }

  if (Object.prototype.hasOwnProperty.call(data, "overrideActive")) {
    return isTruthyValue_(data.overrideActive);
  }

  return isTruthyValue_(data.initialized);
}

async function getFirestoreStatusBannerOverride_() {
  try {
    const snapshot = await firestore.doc(CENTRAL_STATUS_BANNER_DOC_PATH).get();

    if (!snapshot.exists) {
      return {
        shouldOverride: false,
        banner: null,
      };
    }

    return {
      shouldOverride: true,
      banner: toCentralStatusBannerFromFirestoreDoc_(snapshot),
    };
  } catch (error) {
    console.error("Firestore status-banner override failed.", error);
    return {
      shouldOverride: false,
      banner: null,
    };
  }
}

async function getFirestoreWhatsNewOverride_() {
  try {
    const snapshot = await firestore.doc(CENTRAL_PUBLIC_WHATS_NEW_DOC_PATH).get();

    if (!snapshot.exists) {
      return {
        shouldOverride: false,
        whatsNew: {},
      };
    }

    return {
      shouldOverride: true,
      whatsNew: toCentralWhatsNewFromFirestoreDoc_(snapshot),
    };
  } catch (error) {
    console.error("Firestore what's-new override failed.", error);
    return {
      shouldOverride: false,
      whatsNew: {},
    };
  }
}

function toCentralWhatsNewFromFirestoreDoc_(snapshot) {
  const data = snapshot && typeof snapshot.data === "function" ?
    snapshot.data() || {} :
    {};

  return {
    active: isTruthyValue_(data.active) ? "TRUE" : "FALSE",
    version: trimFirestoreStringValue_(data.version),
    title: trimFirestoreStringValue_(data.title),
    message: trimFirestoreStringValue_(data.message),
    button_text: trimFirestoreStringValue_(
        data.button_text || data.testing_button_text,
    ),
    force_show: isTruthyValue_(
        Object.prototype.hasOwnProperty.call(data, "force_show") ?
          data.force_show :
          data.force_every_time,
    ) ? "TRUE" : "FALSE",
    source: "Firestore",
  };
}

function toCentralStatusBannerFromFirestoreDoc_(snapshot) {
  const data = snapshot && typeof snapshot.data === "function" ?
    snapshot.data() || {} :
    {};

  if (!isTruthyValue_(data.active)) {
    return null;
  }

  return {
    title: String(data.title || "").trim(),
    message: String(data.message || "").trim(),
    button_text: String(data.button_text || "").trim(),
    button_url: String(data.button_url || "").trim(),
    source: "Firestore",
  };
}

function getVisibleCampaignItems_(items) {
  const todayKey = dateKey_(new Date(), PCO_TIMEZONE);

  return (Array.isArray(items) ? items : [])
      .map((item) => normalizeCampaignPublicItem_(item))
      .filter((item) => item.title)
      .filter((item) => isCampaignVisible_(item, todayKey))
      .sort(sortBySort_);
}

function normalizeCampaignPublicItem_(item) {
  const source = item || {};
  const ongoing = getNormalizedCampaignOngoingValue_(source);

  return {
    ...source,
    active: isTruthyValue_(source.active) ? "TRUE" : "FALSE",
    title: String(source.title || "").trim(),
    description: String(source.description || "").trim(),
    button_text: String(source.button_text || "").trim(),
    button_url: String(source.button_url || "").trim(),
    ongoing: ongoing ? "TRUE" : "FALSE",
    start_date: ongoing ? "" : normalizeCampaignDateValue_(source.start_date),
    end_date: ongoing ? "" : normalizeCampaignDateValue_(source.end_date),
    sort: normalizeSortValue_(source.sort, 50),
  };
}

function getNormalizedCampaignOngoingValue_(item) {
  const source = item || {};
  const hasOngoingValue = Object.prototype.hasOwnProperty.call(source, "ongoing");
  const startDate = normalizeCampaignDateValue_(source.start_date);
  const endDate = normalizeCampaignDateValue_(source.end_date);

  if (hasOngoingValue) {
    return isTruthyValue_(source.ongoing);
  }

  return !startDate && !endDate;
}

function isCampaignVisible_(item, todayKey) {
  if (!isActive_(item)) {
    return false;
  }

  if (getNormalizedCampaignOngoingValue_(item)) {
    return true;
  }

  const startDate = normalizeCampaignDateValue_(item && item.start_date);
  const endDate = normalizeCampaignDateValue_(item && item.end_date);

  if (!startDate && !endDate) {
    return true;
  }

  if (startDate && todayKey < startDate) {
    return false;
  }

  if (endDate && todayKey > endDate) {
    return false;
  }

  return true;
}

/**
 * Loads the Planning Center-backed sections without failing the whole payload.
 * @param {Array<Object>} roomRules Published room-name rules.
 * @param {Array<Object>} eventOverrides Published event presentation overrides.
 * @return {Promise<Object>} Safe Planning Center data.
 */
async function getPlanningCenterDataSafely_(roomRules, eventOverrides = []) {
  if (!hasPlanningCenterCredentials_()) {
    return {
      events: {
        today: [],
        upcoming: [],
      },
      registrations: [],
      featuredEvent: null,
      setlist: [],
    };
  }

  const [
    eventsResult,
    registrationsResult,
    featuredEventResult,
    setlistResult,
  ] =
    await Promise.allSettled([
      getCentralCalendarEvents_(roomRules, undefined, {}, eventOverrides),
      getCentralRegistrationSignups_(),
      getCentralFeaturedEvent_(roomRules, eventOverrides),
      getPlanningCenterSetlist_(),
    ]);

  if (eventsResult.status === "rejected") {
    console.error("Planning Center calendar sync failed.", eventsResult.reason);
  }

  if (setlistResult.status === "rejected") {
    console.error("Planning Center setlist sync failed.", setlistResult.reason);
  }

  if (registrationsResult.status === "rejected") {
    console.error(
        "Planning Center registrations sync failed.",
        registrationsResult.reason,
    );
  }

  if (featuredEventResult.status === "rejected") {
    console.error(
        "Planning Center featured-event sync failed.",
        featuredEventResult.reason,
    );
  }

  return {
    events: eventsResult.status === "fulfilled" ? eventsResult.value : {
      today: [],
      upcoming: [],
    },
    registrations: registrationsResult.status === "fulfilled" ?
      registrationsResult.value : [],
    featuredEvent: featuredEventResult.status === "fulfilled" ?
      featuredEventResult.value : null,
    setlist: setlistResult.status === "fulfilled" ? setlistResult.value : [],
  };
}

function hasPlanningCenterCredentials_() {
  const credentials = getPlanningCenterCredentials_();
  return !!(credentials.appId && credentials.secret);
}

/**
 * Reads the Planning Center credentials bound to the current function.
 *
 * @return {{appId: string, secret: string}} Planning Center credentials.
 */
function getPlanningCenterCredentials_() {
  return {
    appId: trimEnvString_(PCO_APP_ID.value()),
    secret: trimEnvString_(PCO_SECRET.value()),
  };
}

async function fetchPcoJson_(url, {apiVersion, ...options} = {}) {
  const credentials = getPlanningCenterCredentials_();
  if (!credentials.appId || !credentials.secret) {
    throw new Error(
        "Missing PCO_APP_ID or PCO_SECRET in Functions secrets.",
    );
  }

  const token = Buffer.from(
      credentials.appId + ":" + credentials.secret,
  ).toString("base64");

  return fetchJsonWithRetry(url, {
    waitForRequestStart: waitForPcoRequestStart,
    maxAttempts: 3,
    maxRetryAfterMs: 20000,
    requestOptions: {
      ...options,
      method: "GET",
      headers: {
        Authorization: "Basic " + token,
        Accept: "application/json",
        ...(apiVersion ? {"X-PCO-API-Version": apiVersion} : {}),
      },
    },
  });
}

async function fetchPcoCollectionJson_(url) {
  const combined = {
    data: [],
    included: [],
  };
  const seenUrls = new Set();
  let nextUrl = String(url || "").trim();
  let pageCount = 0;

  while (nextUrl && !seenUrls.has(nextUrl) && pageCount < 25) {
    seenUrls.add(nextUrl);
    const page = await fetchPcoJson_(nextUrl);
    combined.data.push(...(Array.isArray(page.data) ? page.data : []));
    combined.included.push(
        ...(Array.isArray(page.included) ? page.included : []),
    );
    nextUrl = String(page.links && page.links.next || "").trim();
    if (nextUrl && !/^https?:\/\//i.test(nextUrl)) {
      nextUrl = new URL(
          nextUrl,
          "https://api.planningcenteronline.com",
      ).toString();
    }
    pageCount += 1;
  }

  return combined;
}

/**
 * Loads Central calendar events through the shared cache.
 * @param {Array<Object>} roomRules Published room-name rules.
 * @param {number=} lookaheadDays Calendar lookahead in days.
 * @param {Object=} options Cache options.
 * @param {Array<Object>=} eventOverrides Event presentation overrides.
 * @return {Promise<Object>} Today and upcoming events.
 */
async function getCentralCalendarEvents_(
    roomRules,
    lookaheadDays,
    options = {},
    eventOverrides = [],
) {
  const normalizedLookaheadDays = normalizeCalendarLookaheadDays_(
      lookaheadDays,
  );
  const normalizedRoomRules = Array.isArray(roomRules) ? roomRules : [];
  const normalizedEventOverrides = normalizeEventOverrides(eventOverrides);
  const todayKey = dateKey_(new Date(), PCO_TIMEZONE);
  const cacheId = buildCalendarSourceCacheId(normalizedLookaheadDays);
  const docRef = firestore.doc(
      "centralCache/planningCenter/calendar/" + cacheId,
  );
  const cachedResult = await getSharedCachedValue({
    firestore,
    docRef,
    ttlMs: PCO_CALENDAR_CACHE_TTL_MS,
    leaseMs: PCO_CACHE_REFRESH_LEASE_MS,
    waitForRefreshMs: PCO_CACHE_WAIT_MS,
    validateValue: isValidCalendarEventsValue_,
    isEntryCurrent: (entry) => {
      return entry.dateKey === todayKey &&
        Number(entry.lookaheadDays) === normalizedLookaheadDays;
    },
    metadata: {
      cacheType: "planning-center-calendar-source",
      dateKey: todayKey,
      lookaheadDays: normalizedLookaheadDays,
    },
    forceRefresh: options.forceRefresh === true,
    loadFresh: () => fetchCentralCalendarEvents_(
        [],
        normalizedLookaheadDays,
        [],
    ),
    onError: (phase, error) => {
      console.warn(
          "Planning Center calendar cache " + phase + " failed.",
          error,
      );
    },
  });

  return applyCachedCalendarPresentation_(
      cachedResult.value,
      normalizedRoomRules,
      normalizedEventOverrides,
  );
}

function normalizeCalendarLookaheadDays_(lookaheadDays) {
  const parsed = Number(lookaheadDays);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return PCO_CALENDAR_LOOKAHEAD_DAYS;
  }
  return Math.min(90, Math.max(1, Math.floor(parsed)));
}

function isValidCalendarEventsValue_(value) {
  return !!value &&
    Array.isArray(value.today) &&
    Array.isArray(value.upcoming);
}

/**
 * Fetches and transforms Central calendar events from Planning Center.
 * @param {Array<Object>} roomRules Published room-name rules.
 * @param {number} lookaheadDays Calendar lookahead in days.
 * @param {Array<Object>=} eventOverrides Event presentation overrides.
 * @return {Promise<Object>} Today and upcoming events.
 */
async function fetchCentralCalendarEvents_(
    roomRules,
    lookaheadDays,
    eventOverrides = [],
) {
  const todayKey = dateKey_(new Date(), PCO_TIMEZONE);
  const twoWeeksFromNow = new Date();
  twoWeeksFromNow.setDate(
      twoWeeksFromNow.getDate() + lookaheadDays,
  );
  const endKey = dateKey_(twoWeeksFromNow, PCO_TIMEZONE);
  const queryStartDate = new Date(todayKey + "T00:00:00Z");
  const queryEndDate = new Date(endKey + "T23:59:59Z");
  queryStartDate.setUTCDate(queryStartDate.getUTCDate() - 1);
  queryEndDate.setUTCDate(queryEndDate.getUTCDate() + 1);

  const url =
    "https://api.planningcenteronline.com/calendar/v2/event_instances" +
    "?include=tags,event" +
    "&order=starts_at" +
    "&where[starts_at][gte]=" +
    encodeURIComponent(queryStartDate.toISOString()) +
    "&where[starts_at][lte]=" +
    encodeURIComponent(queryEndDate.toISOString()) +
    "&per_page=100";

  const data = await fetchPcoCollectionJson_(url);
  const tagMap = {};
  const eventMap = {};

  (data.included || []).forEach((item) => {
    if (item.type === "Tag") {
      tagMap[item.id] = item.attributes && item.attributes.name ?
        item.attributes.name :
        "";
    }

    if (item.type === "Event") {
      eventMap[item.id] = item.attributes || {};
    }
  });

  const items = await Promise.all(
      (data.data || []).map(async (instance) => {
        const attrs = instance.attributes || {};

        if (!planningCenterInstanceHasTag(
            instance,
            tagMap,
            PCO_CENTRAL_TAG_NAME,
        )) {
          return null;
        }

        const featured = planningCenterInstanceHasTag(
            instance,
            tagMap,
            PCO_CENTRAL_FEATURED_TAG_NAME,
        );

        const startsAt = attrs.published_starts_at || attrs.starts_at || "";
        if (!startsAt) return null;

        const startsDate = new Date(startsAt);
        if (Number.isNaN(startsDate.getTime())) return null;
        const startsDateKey = dateKey_(startsDate, PCO_TIMEZONE);
        if (startsDateKey < todayKey || startsDateKey > endKey) return null;

        const eventRef = instance.relationships &&
          instance.relationships.event &&
          instance.relationships.event.data;

        return buildCentralCalendarItem_(
            instance,
            eventRef && eventMap[eventRef.id] ? eventMap[eventRef.id] : {},
            roomRules,
            featured,
            eventOverrides,
        );
      }),
  );

  const today = [];
  const upcoming = [];

  items.filter(Boolean).forEach((item) => {
    if (dateKey_(item._dateObj, PCO_TIMEZONE) === todayKey) {
      today.push(toTodayItem_(item));
      return;
    }

    upcoming.push(toUpcomingItem_(item));
  });

  today.sort(sortByDate_);
  upcoming.sort(sortByDate_);

  return {
    today: today.map(removePrivateDate_),
    upcoming: upcoming.map(removePrivateDate_),
  };
}

/**
 * Applies current presentation settings to cached Planning Center source data.
 * @param {Object} events Cached source events.
 * @param {Array<Object>} roomRules Current room-name rules.
 * @param {Array<Object>} eventOverrides Current event overrides.
 * @return {Object} Public today and upcoming events.
 */
function applyCachedCalendarPresentation_(
    events,
    roomRules,
    eventOverrides,
) {
  return {
    today: (Array.isArray(events && events.today) ? events.today : [])
        .map((item) => applyCachedCalendarItemPresentation_(
            item,
            roomRules,
            eventOverrides,
        )),
    upcoming: (Array.isArray(events && events.upcoming) ?
      events.upcoming :
      [])
        .map((item) => applyCachedCalendarItemPresentation_(
            item,
            roomRules,
            eventOverrides,
        )),
  };
}

/**
 * Applies current room and event presentation values to one cached item.
 * @param {Object} item Cached source event.
 * @param {Array<Object>} roomRules Current room-name rules.
 * @param {Array<Object>} eventOverrides Current event overrides.
 * @return {Object} Public event item.
 */
function applyCachedCalendarItemPresentation_(
    item,
    roomRules,
    eventOverrides,
) {
  const source = item && typeof item === "object" ? item : {};
  const rawRooms = Array.isArray(source._planningCenterRooms) ?
    source._planningCenterRooms.filter(Boolean) :
    [];
  const rawLocation = String(
      source._planningCenterRawLocation || "",
  ).trim();
  const planningCenterLocation = rawRooms.length ?
    rawRooms.join(", ") :
    cleanLocation_(rawLocation);
  const resolvedRooms = applyRoomRules_(rawRooms, roomRules);
  const resolvedLocation = resolvedRooms.length ?
    resolvedRooms.join(", ") :
    cleanLocation_(rawLocation);
  const effectiveDetails = applyEventOverrides({
    title: source.planning_center_title || source.title,
    location: resolvedLocation,
    description:
      source.planning_center_description || source.description,
  }, eventOverrides, {
    planning_center_event_id: source.planning_center_event_id,
    planning_center_instance_id:
      source.planning_center_instance_id || source.id,
  });
  const startsAt = new Date(source._planningCenterStartsAt || "");
  const endsAt = new Date(source._planningCenterEndsAt || "");
  const calendarDescription = [
    effectiveDetails.description,
    source.recurrence_details,
  ].filter(Boolean).join("\n\n");
  const namedDoorsOpenTime = String(
      source._planningCenterNamedDoorsOpenTime || "",
  ).trim();
  const nextItem = {
    ...source,
    planning_center_location: planningCenterLocation,
    overridden_fields: effectiveDetails.overridden_fields,
    override_scope: effectiveDetails.override_scope,
    override_id: effectiveDetails.override_id,
    title: effectiveDetails.title,
    location: effectiveDetails.location,
    description: effectiveDetails.description,
    description_html: effectiveDetails.overridden_fields.includes("description") ?
      "" : String(source.description_html || ""),
    starts_at: !Number.isNaN(startsAt.getTime()) ?
      startsAt.toISOString() :
      String(source.starts_at || ""),
    ends_at: !Number.isNaN(endsAt.getTime()) ?
      endsAt.toISOString() :
      String(source.ends_at || ""),
  };

  if (!Number.isNaN(startsAt.getTime())) {
    nextItem.calendar_url = buildGoogleCalendarUrl_({
      title: effectiveDetails.title,
      startsAt,
      endsAt,
      location: effectiveDetails.location,
      description: calendarDescription,
      url: source.church_center_url,
    });
    nextItem.calendar_file_url = buildCalendarFileUrl_({
      title: effectiveDetails.title,
      startsAt,
      endsAt,
      location: effectiveDetails.location,
      description: calendarDescription,
      url: source.church_center_url,
    });
  }

  if (Object.prototype.hasOwnProperty.call(source, "doors_open_time")) {
    nextItem.doors_open_time = namedDoorsOpenTime ||
      findDoorsOpenTimeInText(effectiveDetails.description);
  }

  return stripCalendarSourceFields_(nextItem);
}

/**
 * Removes source-cache-only fields before returning an event publicly.
 * @param {Object} item Event item.
 * @return {Object} Public event item.
 */
function stripCalendarSourceFields_(item) {
  const publicItem = {...item};
  delete publicItem._planningCenterRooms;
  delete publicItem._planningCenterRawLocation;
  delete publicItem._planningCenterStartsAt;
  delete publicItem._planningCenterEndsAt;
  delete publicItem._planningCenterNamedDoorsOpenTime;
  delete publicItem._dateObj;
  return publicItem;
}

/**
 * Retrieves public, Central-approved Planning Center Registrations signups.
 *
 * The request is intentionally limited to signup configuration resources. It
 * never requests attendees, registrations, people, emergency contacts, or
 * form answers.
 *
 * @return {Promise<Array<Object>>} Sanitized public signup cards.
 */
async function getCentralRegistrationSignups_() {
  const url =
    "https://api.planningcenteronline.com/registrations/v2/signups" +
    "?include=categories,next_signup_time,selection_types,signup_location" +
    "&fields[Signup]=" + CENTRAL_REGISTRATION_SIGNUP_FIELDS.join(",") +
    "&fields[Category]=name" +
    "&fields[SelectionType]=at_maximum_capacity,available_capacity," +
    "maximum_capacity,name,price_cents,price_currency," +
    "price_currency_symbol,price_formatted,publicly_available,waitlist" +
    "&fields[SignupTime]=all_day,ends_at,starts_at" +
    "&fields[SignupLocation]=formatted_address,full_formatted_address," +
    "location_type,name,subpremise,url" +
    "&per_page=100";
  const data = await fetchPcoJson_(url);

  return getCentralRegistrationSignups(data, {
    categoryName: PCO_CENTRAL_REGISTRATION_CATEGORY_NAME,
  }).map((signup) => {
    const startsDate = new Date(signup.starts_at || "");
    const endsDate = new Date(signup.ends_at || "");
    const closeDate = new Date(signup.close_at || "");
    const hasStartDate = !Number.isNaN(startsDate.getTime());
    const hasEndDate = !Number.isNaN(endsDate.getTime());
    const hasCloseDate = !Number.isNaN(closeDate.getTime());
    const status = String(signup.status || "open");
    const closeLabel = hasCloseDate ?
      formatDate_(closeDate, PCO_TIMEZONE) + " at " +
        formatTime_(closeDate, PCO_TIMEZONE) : "";
    const calendarLocation = [
      signup.location,
      signup.venue,
      signup.address,
    ].filter((value, index, values) => {
      return value && values.indexOf(value) === index;
    }).join(", ");
    const calendarDescription = [
      signup.description,
      closeLabel ? "Registration closes " + closeLabel + "." : "",
    ].filter(Boolean).join("\n\n");

    return {
      id: signup.id,
      active: "TRUE",
      title: signup.title,
      description: signup.description,
      date: hasStartDate ? formatDate_(startsDate, PCO_TIMEZONE) : "",
      time: hasStartDate && !signup.all_day ?
        formatTimeRange_(startsDate, signup.ends_at, PCO_TIMEZONE) : "",
      location: signup.location,
      venue: signup.venue,
      address: signup.address,
      image_url: signup.image_url,
      registration_url: signup.registration_url,
      price_label: signup.price_label,
      status: status,
      status_label: signup.status_label,
      close_date: hasCloseDate ? formatDate_(closeDate, PCO_TIMEZONE) : "",
      close_label: closeLabel,
      button_text: "Learn More",
      registration_button_text: status === "waitlist" ?
        "Join Waitlist in Church Center" :
        status === "full" || status === "closed" ?
          "View in Church Center" :
          "Register in Church Center",
      calendar_url: hasStartDate ? buildGoogleCalendarUrl_({
        title: signup.title,
        startsAt: startsDate,
        endsAt: hasEndDate ? endsDate : signup.ends_at,
        location: calendarLocation,
        description: calendarDescription,
        url: signup.registration_url,
      }) : "",
      calendar_file_url: hasStartDate ? buildCalendarFileUrl_({
        title: signup.title,
        startsAt: startsDate,
        endsAt: hasEndDate ? endsDate : signup.ends_at,
        location: calendarLocation,
        description: calendarDescription,
        url: signup.registration_url,
      }) : "",
      source: signup.source,
    };
  });
}

/**
 * Retrieves the next Planning Center event carrying both Central tags.
 *
 * @param {Array<Object>} roomRules Published room-name transformation rules.
 * @param {Array<Object>=} eventOverrides Event presentation overrides.
 * @return {Promise<Object|null>} Sanitized featured event or null.
 */
async function getCentralFeaturedEvent_(roomRules, eventOverrides = []) {
  const tags = await fetchPcoJson_(
      "https://api.planningcenteronline.com/calendar/v2/tags?per_page=100",
  );
  const featuredTagId = findPlanningCenterTagId(
      tags,
      PCO_CENTRAL_FEATURED_TAG_NAME,
  );

  if (!featuredTagId) return null;

  const url =
    "https://api.planningcenteronline.com/calendar/v2/tags/" +
    encodeURIComponent(featuredTagId) +
    "/event_instances?filter=future&include=event,tags" +
    "&order=starts_at&per_page=100";
  const data = await fetchPcoJson_(url);
  const candidates = getCentralFeaturedEventCandidates(data, {
    centralTagName: PCO_CENTRAL_TAG_NAME,
    featuredTagName: PCO_CENTRAL_FEATURED_TAG_NAME,
  });

  for (const candidate of candidates) {
    const item = await buildCentralCalendarItem_(
        candidate.instance,
        candidate.eventAttributes,
        roomRules,
        true,
        eventOverrides,
    );

    if (item && isPlanningCenterEventUpcoming(item)) {
      return stripCalendarSourceFields_(
          removePrivateDate_(toUpcomingItem_(item)),
      );
    }
  }

  return null;
}

/**
 * Converts a Planning Center event instance into Central's public event shape.
 *
 * @param {Object} instance Planning Center event instance.
 * @param {Object} eventAttrs Parent event attributes.
 * @param {Array<Object>} roomRules Published room-name transformation rules.
 * @param {boolean} featured Whether this is Central's featured event.
 * @param {Array<Object>=} eventOverrides Event presentation overrides.
 * @return {Promise<Object|null>} Sanitized public event.
 */
async function buildCentralCalendarItem_(
    instance,
    eventAttrs,
    roomRules,
    featured,
    eventOverrides = [],
) {
  const attrs = instance && instance.attributes || {};
  const fallbackStartsAt = attrs.published_starts_at || attrs.starts_at || "";
  const fallbackEndsAt = attrs.published_ends_at || attrs.ends_at || "";
  const fallbackStartsDate = new Date(fallbackStartsAt);

  if (
    !instance ||
    !instance.id ||
    Number.isNaN(fallbackStartsDate.getTime())
  ) {
    return null;
  }

  const planningCenterContent = parseEventDescription(
      eventAttrs.description ||
      eventAttrs.summary ||
      attrs.description ||
      "",
  );
  const planningCenterDescription = planningCenterContent.description;
  const planningCenterTitle = String(
      attrs.name || "Untitled Event",
  ).trim();
  const [rawRooms, eventSchedule] = await Promise.all([
    getEventInstanceRawRooms_(instance.id),
    featured ?
      getEventInstanceSchedule_(instance.id, planningCenterTitle) :
      {},
  ]);
  const startsAt = String(eventSchedule.eventStartsAt || fallbackStartsAt);
  const endsAt = String(eventSchedule.eventEndsAt || fallbackEndsAt);
  const startsDate = new Date(startsAt);
  const endsDate = new Date(endsAt);
  const hasValidEndDate = !Number.isNaN(endsDate.getTime());
  const rawLocation = String(attrs.location || "").trim();
  const locationDetails = splitPlanningCenterLocation_(rawLocation);
  const planningCenterLocation = rawRooms.length ?
    rawRooms.join(", ") : cleanLocation_(rawLocation);
  const resolvedRooms = applyRoomRules_(
      rawRooms,
      Array.isArray(roomRules) ? roomRules : [],
  );
  const resolvedLocation = resolvedRooms.length ?
    resolvedRooms.join(", ") : cleanLocation_(rawLocation);
  const eventReference = instance.relationships &&
    instance.relationships.event &&
    instance.relationships.event.data;
  const planningCenterEventId = String(
      eventReference && eventReference.id || "",
  ).trim();
  const effectiveDetails = applyEventOverrides({
    title: planningCenterTitle,
    location: resolvedLocation,
    description: planningCenterDescription,
  }, eventOverrides, {
    planning_center_event_id: planningCenterEventId,
    planning_center_instance_id: String(instance.id || "").trim(),
  });
  const title = effectiveDetails.title;
  const location = effectiveDetails.location;
  const hasDescriptionOverride = effectiveDetails.overridden_fields
      .includes("description");
  const description = effectiveDetails.description;
  const doorsOpenStartsAt = new Date(eventSchedule.doorsOpenStartsAt || "");
  const namedDoorsOpenTime = !Number.isNaN(doorsOpenStartsAt.getTime()) ?
    formatTime_(doorsOpenStartsAt, PCO_TIMEZONE) : "";
  const doorsOpenTime = namedDoorsOpenTime ||
    findDoorsOpenTimeInText(description);
  const recurrence = String(
      attrs.compact_recurrence_description ||
      attrs.recurrence_description ||
      "",
  ).trim();
  const recurrenceDetails = String(
      attrs.recurrence_description || recurrence,
  ).trim();
  const calendarDescription = [description, recurrenceDetails]
      .filter(Boolean)
      .join("\n\n");
  const churchCenterUrl = attrs.church_center_url || "";
  const registrationUrl = /^https?:\/\//i.test(
      String(eventAttrs.registration_url || "").trim(),
  ) ? String(eventAttrs.registration_url).trim() : "";

  return {
    id: String(instance.id || "").trim(),
    planning_center_instance_id: String(instance.id || "").trim(),
    planning_center_event_id: planningCenterEventId,
    planning_center_title: planningCenterTitle,
    planning_center_location: planningCenterLocation,
    planning_center_description: planningCenterDescription,
    overridden_fields: effectiveDetails.overridden_fields,
    override_scope: effectiveDetails.override_scope,
    override_id: effectiveDetails.override_id,
    active: "TRUE",
    featured: featured ? "TRUE" : "FALSE",
    title: title,
    date: formatDate_(startsDate, PCO_TIMEZONE),
    time: formatTimeRange_(startsDate, endsAt, PCO_TIMEZONE),
    starts_at: startsDate.toISOString(),
    ends_at: hasValidEndDate ? endsDate.toISOString() : "",
    doors_open_time: doorsOpenTime,
    location: location,
    description: description,
    recurrence: recurrence,
    recurrence_details: recurrenceDetails,
    venue: locationDetails.venue,
    address: locationDetails.address,
    description_html: hasDescriptionOverride ? "" :
      planningCenterContent.description_html,
    cta_warning: planningCenterContent.cta_warning,
    registration_button_text: planningCenterContent.registration_button_text,
    registration_url: planningCenterContent.registration_url || registrationUrl,
    church_center_url: churchCenterUrl,
    button_text: churchCenterUrl ? "Learn More" : "",
    button_url: churchCenterUrl,
    calendar_url: buildGoogleCalendarUrl_({
      title: title,
      startsAt: startsDate,
      endsAt: endsAt,
      location: location,
      description: calendarDescription,
      url: churchCenterUrl,
    }),
    calendar_file_url: buildCalendarFileUrl_({
      title: title,
      startsAt: startsDate,
      endsAt: endsAt,
      location: location,
      description: calendarDescription,
      url: churchCenterUrl,
    }),
    image_url: String(
        eventAttrs.image_url || attrs.image_url || "",
    ).trim(),
    end_date: hasValidEndDate ? formatDate_(endsDate, PCO_TIMEZONE) : "",
    sort: 50,
    source: "Planning Center",
    _planningCenterRooms: rawRooms,
    _planningCenterRawLocation: rawLocation,
    _planningCenterStartsAt: startsDate.toISOString(),
    _planningCenterEndsAt: hasValidEndDate ? endsDate.toISOString() : "",
    _planningCenterNamedDoorsOpenTime: namedDoorsOpenTime,
    _dateObj: startsDate,
  };
}

function cleanLocation_(location) {
  return String(location || "")
      .replace(
          "CrossPointe Church - 2601 24th Ave SE, Norman, OK 73071",
          "CrossPointe Church",
      )
      .trim();
}

/**
 * Splits Planning Center's combined venue and address label.
 *
 * @param {string} location Raw Planning Center location.
 * @return {{venue: string, address: string}} Public location parts.
 */
function splitPlanningCenterLocation_(location) {
  const value = String(location || "").trim();
  const separator = " - ";
  const separatorIndex = value.indexOf(separator);

  if (separatorIndex === -1) {
    return {
      venue: cleanLocation_(value),
      address: "",
    };
  }

  return {
    venue: value.slice(0, separatorIndex).trim(),
    address: value.slice(separatorIndex + separator.length).trim(),
  };
}

/**
 * Builds a Google Calendar event-template URL without requiring OAuth.
 *
 * @param {Object} event Event details.
 * @return {string} A Google Calendar URL, or an empty string without a start.
 */
function buildGoogleCalendarUrl_(event) {
  const startsAt = event && event.startsAt instanceof Date ?
    event.startsAt :
    new Date(event && event.startsAt);

  if (Number.isNaN(startsAt.getTime())) return "";

  const requestedEnd = new Date(event && event.endsAt);
  const endsAt = !Number.isNaN(requestedEnd.getTime()) &&
    requestedEnd.getTime() > startsAt.getTime() ?
      requestedEnd :
      new Date(startsAt.getTime() + 60 * 60 * 1000);
  const details = [
    String((event && event.description) || "").trim(),
    event && event.url ? "More information: " + event.url : "",
  ].filter(Boolean).join("\n\n");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: String((event && event.title) || "CrossPointe Event").trim(),
    dates: formatGoogleCalendarDate_(startsAt) +
      "/" + formatGoogleCalendarDate_(endsAt),
  });

  if (event && event.location) {
    params.set("location", String(event.location).trim());
  }

  if (details) {
    params.set("details", details);
  }

  return "https://calendar.google.com/calendar/render?" + params.toString();
}

/**
 * Formats a date for the Google Calendar event-template dates parameter.
 *
 * @param {Date} date Date to format.
 * @return {string} A compact UTC timestamp.
 */
function formatGoogleCalendarDate_(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/**
 * Builds a URL for downloading or opening a standards-based calendar event.
 *
 * @param {Object} event Event details.
 * @return {string} A local calendar event URL.
 */
function buildCalendarFileUrl_(event) {
  const startsAt = event && event.startsAt instanceof Date ?
    event.startsAt :
    new Date(event && event.startsAt);

  if (Number.isNaN(startsAt.getTime())) return "";

  const requestedEnd = new Date(event && event.endsAt);
  const endsAt = !Number.isNaN(requestedEnd.getTime()) &&
    requestedEnd.getTime() > startsAt.getTime() ?
      requestedEnd :
      new Date(startsAt.getTime() + 60 * 60 * 1000);
  const payload = {
    t: String((event && event.title) || "CrossPointe Event").trim(),
    s: startsAt.toISOString(),
    e: endsAt.toISOString(),
    l: String((event && event.location) || "").trim(),
    d: String((event && event.description) || "").trim(),
    u: String((event && event.url) || "").trim(),
  };
  const token = Buffer.from(JSON.stringify(payload), "utf8").toString(
      "base64url",
  );
  const signature = signCalendarEventToken_(token);

  if (!signature) return "";

  return "/api/calendar-event.ics?event=" + encodeURIComponent(token) +
    "&signature=" + encodeURIComponent(signature);
}

/**
 * Decodes and validates a public calendar event token.
 *
 * @param {unknown} rawToken Encoded event token.
 * @param {unknown} rawSignature Event token signature.
 * @return {Object} Validated event details.
 */
function decodeCalendarEventToken_(rawToken, rawSignature) {
  const token = Array.isArray(rawToken) ? rawToken[0] : rawToken;
  const signature = Array.isArray(rawSignature) ?
    rawSignature[0] :
    rawSignature;
  const cleanToken = String(token || "").trim();
  const cleanSignature = String(signature || "").trim();

  if (
    !cleanToken ||
    cleanToken.length > 12000 ||
    !isValidCalendarEventSignature_(cleanToken, cleanSignature)
  ) {
    throw new Error("Invalid calendar event token.");
  }

  const parsed = JSON.parse(
      Buffer.from(cleanToken, "base64url").toString("utf8"),
  );
  const startsAt = new Date(parsed && parsed.s);
  const requestedEnd = new Date(parsed && parsed.e);

  if (Number.isNaN(startsAt.getTime())) {
    throw new Error("Invalid calendar event start.");
  }

  const endsAt = !Number.isNaN(requestedEnd.getTime()) &&
    requestedEnd.getTime() > startsAt.getTime() ?
      requestedEnd :
      new Date(startsAt.getTime() + 60 * 60 * 1000);

  return {
    title: String((parsed && parsed.t) || "CrossPointe Event")
        .trim().slice(0, 240),
    startsAt: startsAt,
    endsAt: endsAt,
    location: String((parsed && parsed.l) || "").trim().slice(0, 500),
    description: String((parsed && parsed.d) || "").trim().slice(0, 4000),
    url: String((parsed && parsed.u) || "").trim().slice(0, 2000),
  };
}

/**
 * Signs a public calendar event token with a domain-separated key.
 *
 * @param {string} token Encoded event token.
 * @return {string} URL-safe token signature.
 */
function signCalendarEventToken_(token) {
  const signingSecret = trimEnvString_(
      CENTRAL_CALENDAR_SIGNING_KEY.value(),
  );
  if (!signingSecret) return "";

  const signingKey = crypto.createHash("sha256")
      .update("crosspointe-central-calendar-event\0")
      .update(signingSecret)
      .digest();

  return crypto.createHmac("sha256", signingKey)
      .update(String(token || ""))
      .digest("base64url");
}

/**
 * Verifies a calendar token signature without leaking timing information.
 *
 * @param {string} token Encoded event token.
 * @param {string} signature Provided token signature.
 * @return {boolean} Whether the signature is valid.
 */
function isValidCalendarEventSignature_(token, signature) {
  const expectedSignature = signCalendarEventToken_(token);

  if (!expectedSignature || !signature) return false;

  const expectedBytes = Buffer.from(expectedSignature, "base64url");
  const providedBytes = Buffer.from(signature, "base64url");

  return expectedBytes.length === providedBytes.length &&
    crypto.timingSafeEqual(expectedBytes, providedBytes);
}

/**
 * Creates an RFC 5545 calendar payload for a single event.
 *
 * @param {Object} event Validated event details.
 * @return {{content: string, filename: string}} Calendar response details.
 */
function buildIcsCalendar_(event) {
  const details = [
    event.description,
    event.url ? "More information: " + event.url : "",
  ].filter(Boolean).join("\n\n");
  const uid = crypto.createHash("sha256")
      .update([
        event.title,
        event.startsAt.toISOString(),
        event.endsAt.toISOString(),
        event.url,
      ].join("|"))
      .digest("hex")
      .slice(0, 32) + "@central.crosspointe.tv";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//CrossPointe Central//Events//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    "UID:" + uid,
    "DTSTAMP:" + formatGoogleCalendarDate_(new Date()),
    "DTSTART:" + formatGoogleCalendarDate_(event.startsAt),
    "DTEND:" + formatGoogleCalendarDate_(event.endsAt),
    "SUMMARY:" + escapeIcsText_(event.title),
  ];

  if (event.location) {
    lines.push("LOCATION:" + escapeIcsText_(event.location));
  }

  if (details) {
    lines.push("DESCRIPTION:" + escapeIcsText_(details));
  }

  if (event.url) {
    lines.push("URL:" + escapeIcsText_(event.url));
  }

  lines.push("STATUS:CONFIRMED", "END:VEVENT", "END:VCALENDAR");

  return {
    content: lines.map(foldIcsLine_).join("\r\n") + "\r\n",
    filename: buildCalendarFilename_(event.title),
  };
}

/**
 * Escapes text values used in an iCalendar payload.
 *
 * @param {unknown} value Value to escape.
 * @return {string} Escaped iCalendar text.
 */
function escapeIcsText_(value) {
  return String(value || "")
      .replace(/\\/g, "\\\\")
      .replace(/\r?\n/g, "\\n")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,");
}

/**
 * Folds an iCalendar content line to the RFC 5545 byte limit.
 *
 * @param {string} line Calendar content line.
 * @return {string} Folded content line.
 */
function foldIcsLine_(line) {
  const chunks = [];
  let chunk = "";
  let chunkBytes = 0;
  let limit = 75;

  for (const character of String(line || "")) {
    const characterBytes = Buffer.byteLength(character, "utf8");

    if (chunk && chunkBytes + characterBytes > limit) {
      chunks.push(chunk);
      chunk = "";
      chunkBytes = 0;
      limit = 74;
    }

    chunk += character;
    chunkBytes += characterBytes;
  }

  chunks.push(chunk);
  return chunks.map((value, index) => index ? " " + value : value)
      .join("\r\n");
}

/**
 * Creates a safe calendar filename from an event title.
 *
 * @param {string} title Event title.
 * @return {string} Safe .ics filename.
 */
function buildCalendarFilename_(title) {
  const basename = String(title || "crosspointe-event")
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase()
      .slice(0, 80) || "crosspointe-event";

  return basename + ".ics";
}

/**
 * Resolves one event instance's rooms through the current display rules.
 * @param {string} instanceId Planning Center event-instance ID.
 * @param {Array<Object>} roomRules Current room-name rules.
 * @return {Promise<Array<string>>} Display room names.
 */
async function getEventInstanceRooms_(instanceId, roomRules) {
  return applyRoomRules_(
      await getEventInstanceRawRooms_(instanceId),
      Array.isArray(roomRules) ? roomRules : [],
  );
}

/**
 * Loads one event instance's raw Planning Center room names.
 * @param {string} instanceId Planning Center event-instance ID.
 * @return {Promise<Array<string>>} Raw room names.
 */
async function getEventInstanceRawRooms_(instanceId) {
  const normalizedInstanceId = String(instanceId || "").trim();
  if (!normalizedInstanceId) return [];

  const cacheId = "v1-" + crypto.createHash("sha256")
      .update(normalizedInstanceId)
      .digest("hex")
      .slice(0, 40);
  const docRef = firestore.doc(
      "centralCache/planningCenter/rooms/" + cacheId,
  );
  const cachedResult = await getSharedCachedValue({
    firestore,
    docRef,
    ttlMs: PCO_ROOM_CACHE_TTL_MS,
    leaseMs: PCO_CACHE_REFRESH_LEASE_MS,
    waitForRefreshMs: PCO_CACHE_WAIT_MS,
    validateValue: (value) => {
      return Array.isArray(value) && value.every((room) => {
        return typeof room === "string";
      });
    },
    metadata: {
      cacheType: "planning-center-event-rooms",
      instanceId: normalizedInstanceId,
    },
    loadFresh: () => fetchEventInstanceRooms_(normalizedInstanceId),
    onError: (phase, error) => {
      console.warn(
          "Planning Center room cache " + phase + " failed.",
          error,
      );
    },
  });

  return cachedResult.value;
}

async function fetchEventInstanceRooms_(instanceId) {
  const url =
    "https://api.planningcenteronline.com/calendar/v2/event_instances/" +
    encodeURIComponent(instanceId) +
    "/resource_bookings?include=resource";

  const data = await fetchPcoJson_(url);
  const resourceMap = {};

  (data.included || []).forEach((item) => {
    if (item.type !== "Resource") return;

    const attrs = item.attributes || {};
    if (attrs.kind !== "Room") return;

    resourceMap[item.id] = attrs.name || "";
  });

  const rawRooms = (data.data || [])
      .map((booking) => {
        const resource =
          booking.relationships &&
          booking.relationships.resource &&
          booking.relationships.resource.data ?
            booking.relationships.resource.data :
            null;

        if (!resource) return "";

        return resourceMap[resource.id] || "";
      })
      .filter(Boolean);

  return rawRooms;
}

/**
 * Retrieves the public Doors Open and main times for an event instance.
 *
 * @param {string} instanceId Planning Center event-instance ID.
 * @param {string} eventTitle Planning Center event title.
 * @return {Promise<Object>} Structured event schedule timestamps.
 */
async function getEventInstanceSchedule_(instanceId, eventTitle) {
  const url =
    "https://api.planningcenteronline.com/calendar/v2/event_instances/" +
    encodeURIComponent(instanceId) +
    "/event_times?order=starts_at&per_page=100";

  try {
    const data = await fetchPcoJson_(url);
    return getPlanningCenterEventSchedule(data, {
      eventTitle,
      mainTimeName: "Event Time",
    });
  } catch (error) {
    console.warn(
        "Planning Center event schedule could not be loaded for instance " +
        String(instanceId || "") + ".",
        error,
    );
    return {};
  }
}

function applyRoomRules_(rawRooms, roomRules) {
  const rooms = [...new Set((rawRooms || []).filter(Boolean))];
  if (!rooms.length) return [];

  const rules = (Array.isArray(roomRules) ? roomRules : [])
      .filter(isActive_)
      .sort((a, b) => Number(a.priority || 999) - Number(b.priority || 999));

  const resolved = [];

  rooms.forEach((room) => {
    const rule = findRoomRule_(room, rules);

    if (!rule) {
      resolved.push({
        location: room,
        behavior: "replace",
      });
      return;
    }

    const behavior = String(rule.behavior || "replace").toLowerCase();
    const displayLocation = rule.display_location || room;

    if (behavior === "ignore") return;
    if (behavior === "ignore_if_multiple" && rooms.length > 1) return;

    resolved.push({
      location: displayLocation,
      behavior: behavior,
    });
  });

  return [...new Set(
      resolved.map((item) => item.location).filter(Boolean),
  )];
}

function findRoomRule_(roomName, rules) {
  const room = String(roomName || "").trim().toLowerCase();

  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];
    const matchType = String(rule.match_type || "").trim().toLowerCase();
    const matchText = String(rule.match_text || "").trim().toLowerCase();

    if (!matchText) continue;

    if (matchType === "exact" && room === matchText) return rule;
    if (matchType === "contains" && room.indexOf(matchText) !== -1) return rule;
    if (matchType === "starts_with" && room.startsWith(matchText)) return rule;
    if (matchType === "ends_with" && room.endsWith(matchText)) return rule;
  }

  return null;
}

async function getPlanningCenterSetlist_() {
  if (!PCO_SERVICE_TYPES.length) return [];

  const serviceSongs = await Promise.allSettled(
      PCO_SERVICE_TYPES.map((serviceConfig) => {
        return getNextPlanSongsForServiceType_(
            serviceConfig.serviceTypeId,
            serviceConfig.serviceLabel,
        );
      }),
  );

  return serviceSongs.reduce((allSongs, result) => {
    if (result.status === "fulfilled") {
      return allSongs.concat(result.value);
    }

    console.error("Planning Center service setlist sync failed.", result.reason);
    return allSongs;
  }, []);
}

async function getNextPlanSongsForServiceType_(serviceTypeId, serviceLabel) {
  const plan = await getNextPlanForServiceType_(serviceTypeId);
  if (!plan) return [];

  const url =
    "https://api.planningcenteronline.com/services/v2/service_types/" +
    encodeURIComponent(serviceTypeId) +
    "/plans/" +
    encodeURIComponent(plan.id) +
    "/items?include=song&per_page=100";

  const data = await fetchPcoJson_(url);
  const songMap = {};

  (data.included || []).forEach((item) => {
    if (item.type !== "Song") return;

    const attrs = item.attributes || {};
    songMap[item.id] = {
      title: attrs.title || attrs.name || "",
      author: attrs.author || "",
    };
  });

  let sort = 1;
  let hasReachedSermon = false;

  return (data.data || [])
      .map((item) => {
        const attrs = item.attributes || {};
        const itemTitle = String(attrs.title || "").trim().toLowerCase();

        if (itemTitle === "sermon") {
          hasReachedSermon = true;
        }

        if (hasReachedSermon) return null;

        const songRef =
          item.relationships &&
          item.relationships.song &&
          item.relationships.song.data ?
            item.relationships.song.data :
            null;

        if (!songRef) return null;

        const song = songMap[songRef.id] || {};
        const title =
          song.title ||
          attrs.title ||
          attrs.description ||
          attrs.item_type ||
          "";

        if (!title) return null;

        return {
          active: "TRUE",
          service: serviceLabel,
          song_title: title,
          artist: song.author || "",
          spotify_url: "",
          apple_music_url: "",
          youtube_url: "",
          sort: sort++,
        };
      })
      .filter(Boolean);
}

async function getNextPlanForServiceType_(serviceTypeId) {
  const url =
    "https://api.planningcenteronline.com/services/v2/service_types/" +
    encodeURIComponent(serviceTypeId) +
    "/plans?filter=future&order=sort_date&per_page=1";

  const data = await fetchPcoJson_(url);
  return data.data && data.data.length ? data.data[0] : null;
}

function getSundayModeData_(
    settings,
    sunday,
    setlist,
    sundaySettings,
    environment,
) {
  const timezone = settings.timezone || PCO_TIMEZONE || "America/Chicago";
  const environmentSundaySettings = getSundayModeEnvironmentSettings_(
      sundaySettings,
      environment,
  );
  const resolvedSundaySettings = withResolvedSundayModeWindowSettings_(
      environmentSundaySettings,
  );
  const now = new Date();
  const override = getSundayModeOverrideValue_(
      settings,
      environmentSundaySettings,
  );
  const enabled = override === "enabled" ?
    true :
    (
      override === "disabled" ?
        false :
        isSundayModeWindow_(now, timezone, resolvedSundaySettings)
    );

  return {
    enabled: enabled,
    forced: override === "enabled",
    override: override,
    environment: environment,
    timezone: timezone,
    prompts: [
      "What stood out to me?",
      "What is God teaching me?",
      "What will I do this week?",
    ],
    status: buildSundayStatus_(sunday, setlist, timezone, now),
  };
}

/**
 * Selects the Sunday controls belonging to the resolved environment.
 *
 * @param {Object} sundaySettings Published Sunday settings document.
 * @param {string} environment Resolved Hosting environment.
 * @return {Object} Sunday settings with the correct operational controls.
 */
function getSundayModeEnvironmentSettings_(sundaySettings, environment) {
  const source = sundaySettings && typeof sundaySettings === "object" ?
    sundaySettings :
    {};

  if (environment !== CENTRAL_DATA_ENVIRONMENT_DEV) {
    return source;
  }

  return {
    ...source,
    sunday_mode_override: Object.prototype.hasOwnProperty.call(
        source,
        "dev_sunday_mode_override",
    ) ? source.dev_sunday_mode_override : "auto",
    force_sunday_mode: false,
    sunday_mode_start_time: normalizeSundayModeTimeInputValue_(
        source.dev_sunday_mode_start_time,
    ) || DEFAULT_SUNDAY_MODE_START_TIME,
    sunday_mode_end_time: normalizeSundayModeTimeInputValue_(
        source.dev_sunday_mode_end_time,
    ) || DEFAULT_SUNDAY_MODE_END_TIME,
  };
}

function getSundayModeOverrideValue_(settings, sundaySettings) {
  const sundaySettingsOverride = getExplicitSundayModeOverrideValue_(
      sundaySettings,
  );
  if (sundaySettingsOverride) {
    return sundaySettingsOverride;
  }

  const settingsOverride = getExplicitSundayModeOverrideValue_(settings);
  if (settingsOverride) {
    return settingsOverride;
  }

  return "auto";
}

function getExplicitSundayModeOverrideValue_(source) {
  if (!source || typeof source !== "object") {
    return "";
  }

  if (Object.prototype.hasOwnProperty.call(source, "sunday_mode_override")) {
    return normalizeSundayModeOverrideValue_(source.sunday_mode_override);
  }

  if (Object.prototype.hasOwnProperty.call(source, "force_sunday_mode")) {
    return isTruthyValue_(source.force_sunday_mode) ?
      "enabled" :
      "auto";
  }

  return "";
}

function isSundayModeWindow_(date, timezone, sundaySettings) {
  const dayName = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
  }).format(date);

  if (dayName !== "Sun") return false;

  const minutes = getLocalMinutes_(date, timezone);
  const sundayWindow = getSundayModeWindowConfig_(sundaySettings);

  return minutes >= sundayWindow.startMinutes &&
    minutes < sundayWindow.endMinutes;
}

function buildSundayStatus_(sunday, setlist, timezone, now) {
  const services = getSundayServices_(setlist);
  const currentMinutes = getLocalMinutes_(now, timezone);

  const activeService = services.find((service) => {
    return currentMinutes >= service.minutes &&
      currentMinutes < service.minutes + SUNDAY_SERVICE_DURATION_MINUTES;
  });

  if (activeService) {
    const nextService = services.find((service) => service.minutes > activeService.minutes);

    return {
      badge: "Service Live",
      tone: "live",
      title: activeService.label + " service is happening now",
      detail: nextService ?
        "Next live service begins at " + nextService.label + "." :
        "Take notes, watch live, and follow along below.",
      activeService: activeService.label,
      nextService: nextService ? nextService.label : "",
    };
  }

  const firstService = services[0] || null;
  const nextService = services.find((service) => currentMinutes < service.minutes);

  if (firstService && currentMinutes < firstService.minutes) {
    return {
      badge: "Starting Soon",
      tone: "soon",
      title: "Service starts at " + firstService.label,
      detail: "Everything you need for Sunday morning is ready below.",
      activeService: "",
      nextService: firstService.label,
    };
  }

  if (nextService) {
    return {
      badge: "See You Next Week!",
      tone: "closed",
      title: nextService.label + " service starts soon",
      detail: "The next live service begins at " + nextService.label + ".",
      activeService: "",
      nextService: nextService.label,
    };
  }

  return {
    badge: "See You Next Week!",
    tone: "closed",
    title: "Thanks for worshiping with us today",
    detail: sunday.note || "We will see you next Sunday.",
    activeService: "",
    nextService: "",
  };
}

function getSundayServices_(setlist) {
  const seen = {};

  return (Array.isArray(setlist) ? setlist : [])
      .map((item) => String(item.service || "").trim())
      .filter(Boolean)
      .filter((label) => {
        if (seen[label]) return false;
        seen[label] = true;
        return true;
      })
      .map((label) => {
        return {
          label: label,
          minutes: sundayServiceMinutes_(label),
        };
      })
      .sort((a, b) => a.minutes - b.minutes);
}

function sundayServiceMinutes_(label) {
  const match = String(label || "")
      .trim()
      .match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);

  if (!match) return 9999;

  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  const meridiem = String(match[3] || "am").toLowerCase();

  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;

  return hour * 60 + minute;
}

function getLocalMinutes_(date, timezone) {
  const parts = getTimeZoneParts_(date, timezone);
  return Number(parts.hour) * 60 + Number(parts.minute);
}

function toTodayItem_(item) {
  return {
    id: item.id,
    planning_center_instance_id: item.planning_center_instance_id,
    planning_center_event_id: item.planning_center_event_id,
    planning_center_title: item.planning_center_title,
    planning_center_location: item.planning_center_location,
    planning_center_description: item.planning_center_description,
    overridden_fields: item.overridden_fields,
    override_scope: item.override_scope,
    override_id: item.override_id,
    active: "TRUE",
    title: item.title,
    date: item.date,
    time: item.time,
    starts_at: item.starts_at,
    ends_at: item.ends_at,
    location: item.location,
    description: item.description,
    recurrence: item.recurrence,
    recurrence_details: item.recurrence_details,
    venue: item.venue,
    address: item.address,
    description_html: item.description_html,
    cta_warning: item.cta_warning,
    registration_button_text: item.registration_button_text,
    registration_url: item.registration_url,
    church_center_url: item.church_center_url,
    button_text: item.button_text,
    button_url: item.button_url,
    calendar_url: item.calendar_url,
    calendar_file_url: item.calendar_file_url,
    image_url: item.image_url,
    sort: item.sort,
    source: item.source,
    _planningCenterRooms: item._planningCenterRooms,
    _planningCenterRawLocation: item._planningCenterRawLocation,
    _planningCenterStartsAt: item._planningCenterStartsAt,
    _planningCenterEndsAt: item._planningCenterEndsAt,
    _planningCenterNamedDoorsOpenTime:
      item._planningCenterNamedDoorsOpenTime,
    _dateObj: item._dateObj,
  };
}

function toUpcomingItem_(item) {
  return {
    id: item.id,
    planning_center_instance_id: item.planning_center_instance_id,
    planning_center_event_id: item.planning_center_event_id,
    planning_center_title: item.planning_center_title,
    planning_center_location: item.planning_center_location,
    planning_center_description: item.planning_center_description,
    overridden_fields: item.overridden_fields,
    override_scope: item.override_scope,
    override_id: item.override_id,
    active: "TRUE",
    featured: item.featured,
    title: item.title,
    date: item.date,
    time: item.time,
    starts_at: item.starts_at,
    ends_at: item.ends_at,
    doors_open_time: item.doors_open_time,
    location: item.location,
    description: item.description,
    recurrence: item.recurrence,
    recurrence_details: item.recurrence_details,
    venue: item.venue,
    address: item.address,
    description_html: item.description_html,
    cta_warning: item.cta_warning,
    registration_button_text: item.registration_button_text,
    registration_url: item.registration_url,
    church_center_url: item.church_center_url,
    button_text: item.button_text,
    button_url: item.button_url,
    calendar_url: item.calendar_url,
    calendar_file_url: item.calendar_file_url,
    image_url: item.image_url,
    end_date: item.end_date,
    sort: item.sort,
    source: item.source,
    _planningCenterRooms: item._planningCenterRooms,
    _planningCenterRawLocation: item._planningCenterRawLocation,
    _planningCenterStartsAt: item._planningCenterStartsAt,
    _planningCenterEndsAt: item._planningCenterEndsAt,
    _planningCenterNamedDoorsOpenTime:
      item._planningCenterNamedDoorsOpenTime,
    _dateObj: item._dateObj,
  };
}

function removePrivateDate_(item) {
  delete item._dateObj;
  return item;
}

function sortByDate_(a, b) {
  return a._dateObj.getTime() - b._dateObj.getTime();
}

function sortBySort_(a, b) {
  return Number(a.sort || 999) - Number(b.sort || 999);
}

function dateKey_(date, timezone) {
  const parts = getTimeZoneParts_(date, timezone);
  return parts.year + "-" + parts.month + "-" + parts.day;
}

function buildYouVersionBookLookup_() {
  const lookup = {};

  YOUVERSION_BOOK_ALIASES.forEach((book) => {
    (book.names || []).forEach((name) => {
      lookup[normalizeYouVersionBookAlias_(name)] = book.code;
    });
  });

  return lookup;
}

function parseYouVersionReference_(reference) {
  const cleanedReference = String(reference || "")
      .replace(/[–—]/g, "-")
      .replace(/\(([^)]*)\)\s*$/g, "")
      .replace(/\s+/g, " ")
      .trim();

  if (!cleanedReference) return null;

  const normalizedReference = normalizeYouVersionBookAlias_(cleanedReference);

  for (const bookKey of YOUVERSION_BOOK_KEYS) {
    if (normalizedReference !== bookKey &&
      !normalizedReference.startsWith(bookKey + " ")) {
      continue;
    }

    const remainder = normalizedReference.slice(bookKey.length).trim();
    const chapterVerseMatch = remainder.match(/^(\d+)(?::(\d+)(?:-(\d+))?)?/);

    if (!chapterVerseMatch) return null;

    let usfm = YOUVERSION_BOOK_LOOKUP[bookKey] + "." + chapterVerseMatch[1];

    if (chapterVerseMatch[2]) {
      usfm += "." + chapterVerseMatch[2];
    }

    if (chapterVerseMatch[3]) {
      usfm += "-" + chapterVerseMatch[3];
    }

    return {
      usfm: usfm,
      displayReference: cleanedReference,
    };
  }

  return null;
}

function buildBibleDotComSearchUrl_(reference) {
  return "https://www.bible.com/search/bible?q=" +
    encodeURIComponent(String(reference || "").trim());
}

function extractYouVersionPassageContent_(payload) {
  const stringCandidates = [];
  collectStringCandidates_(payload, "", stringCandidates, 0);

  const htmlCandidate = rankStringCandidates_(
      stringCandidates.filter((candidate) => looksLikeHtml_(candidate.value)),
      [
        /content\.html/i,
        /html/i,
        /passage/i,
        /content/i,
        /body/i,
      ],
  );

  if (htmlCandidate) {
    const safeHtml = sanitizePassageHtml_(htmlCandidate.value);
    return {
      html: safeHtml,
      text: htmlToPlainText_(safeHtml),
    };
  }

  const textCandidate = rankStringCandidates_(
      stringCandidates.filter((candidate) => looksLikePassageText_(candidate.value)),
      [
        /passage/i,
        /content/i,
        /text/i,
        /body/i,
      ],
  );

  if (!textCandidate) return null;

  return {
    html: "",
    text: normalizePassageText_(textCandidate.value),
  };
}

function extractBestMessage_(payload) {
  const candidates = [];
  collectStringCandidates_(payload, "", candidates, 0);

  const preferredMessage = rankStringCandidates_(
      candidates.filter((candidate) => {
        return /(error|message|detail|title)/i.test(candidate.path || "") &&
          String(candidate.value || "").trim();
      }),
      [
        /error\.message/i,
        /message/i,
        /detail/i,
        /title/i,
      ],
  );

  return preferredMessage ? String(preferredMessage.value).trim() : "";
}

async function verifyPreviewPublisherAccess_(
    decodedToken, section, options = {},
) {
  const email = normalizeAdminEmail_(decodedToken && decodedToken.email);
  if (!isAllowedCentralAdminEmail_(email)) {
    throw createPreviewPublishError_(
        "admin-email-required",
        "Use a CrossPointe account or an explicitly allowed tester account to publish Central content.",
    );
  }

  const userSnapshot = await firestore
      .doc(getCentralAdminUserDocPath_(decodedToken.uid))
      .get();

  if (!userSnapshot.exists || userSnapshot.get("active") !== true) {
    throw createPreviewPublishError_(
        "admin-access-required",
        "Your admin access record must be active before you can publish changes.",
    );
  }

  const permission = getPreviewPublishPermission_(
      userSnapshot.get("pageAccess") || {},
      section,
  );

  const canUploadForReview = options.uploadOnly === true &&
    canSubmitChangeRequestWithPermission_(permission);
  if (!canPublishPreviewWithPermission_(permission) && !canUploadForReview) {
    throw createPreviewPublishError_(
        "preview-publish-forbidden",
        "Your current admin access level does not allow publishing this section.",
    );
  }

  return {
    uid: String(decodedToken.uid || "").trim(),
    email: email,
    displayName: String(
        decodedToken.name ||
        userSnapshot.get("displayName") ||
        "",
    ).trim(),
  };
}

async function verifyChangeRequestSubmitterAccess_(decodedToken, section) {
  const email = normalizeAdminEmail_(decodedToken && decodedToken.email);
  if (!isAllowedCentralAdminEmail_(email)) {
    throw createChangeRequestError_(
        "admin-email-required",
        "Use a CrossPointe account or an explicitly allowed tester account to submit change requests.",
    );
  }

  const userSnapshot = await firestore
      .doc(getCentralAdminUserDocPath_(decodedToken.uid))
      .get();

  if (!userSnapshot.exists || userSnapshot.get("active") !== true) {
    throw createChangeRequestError_(
        "admin-access-required",
        "Your admin access record must be active before you can submit change requests.",
    );
  }

  const permission = getPreviewPublishPermission_(
      userSnapshot.get("pageAccess") || {},
      section,
  );

  if (!canSubmitChangeRequestWithPermission_(permission)) {
    throw createChangeRequestError_(
        "change-request-forbidden",
        "Your current admin access level does not allow submitting this section for approval.",
    );
  }

  return {
    uid: String(decodedToken.uid || "").trim(),
    email: email,
    displayName: String(
        decodedToken.name ||
        userSnapshot.get("displayName") ||
        "",
    ).trim(),
  };
}

async function verifyChangeRequestReviewerAccess_(decodedToken) {
  const email = normalizeAdminEmail_(decodedToken && decodedToken.email);
  if (!isAllowedCentralAdminEmail_(email)) {
    throw createChangeRequestError_(
        "admin-email-required",
        "Use a CrossPointe account or an explicitly allowed tester account to review change requests.",
    );
  }

  const userSnapshot = await firestore
      .doc(getCentralAdminUserDocPath_(decodedToken.uid))
      .get();

  if (!userSnapshot.exists || userSnapshot.get("active") !== true) {
    throw createChangeRequestError_(
        "admin-access-required",
        "Your admin access record must be active before you can review change requests.",
    );
  }

  const permission = getChangeRequestsPermission_(
      userSnapshot.get("pageAccess") || {},
  );

  if (!canReviewChangeRequestsWithPermission_(permission)) {
    throw createChangeRequestError_(
        "change-request-review-forbidden",
        "Your current admin access level does not allow reviewing change requests.",
    );
  }

  return {
    reviewSections: userSnapshot.get("reviewSections"),
    uid: String(decodedToken.uid || "").trim(),
    email: email,
    displayName: String(
        decodedToken.name ||
        userSnapshot.get("displayName") ||
        "",
    ).trim(),
  };
}

function getPreviewPublishPermission_(pageAccess, section) {
  const source = pageAccess && typeof pageAccess === "object" ?
    pageAccess :
    {};

  if (section === "hubSettings") {
    return getManagedAdminSectionPermission_(source, "hub", "settings");
  }

  if (section === "hubSunday") {
    const sundayPermission = normalizePreviewPermissionValue_(
        source.sundaySettings,
    );
    if (
      !hasManagedAdminPageAccessKey_(source, "hub") &&
      hasManagedAdminPageAccessKey_(source, "sundaySettings")
    ) {
      return sundayPermission;
    }

    return getManagedAdminSectionPermission_(source, "hub", "settings");
  }

  if (section === "settingsSunday") {
    return getManagedAdminSectionPermission_(source, "settings");
  }

  if (section === "integrations") {
    return getManagedAdminSectionPermission_(
        source,
        "integrations",
        "settings",
    );
  }

  if (section === "thisSunday") {
    return getManagedAdminSectionPermission_(source, "thisSunday", "settings");
  }

  if (section === "quickLinks") {
    return getManagedAdminSectionPermission_(source, "quickLinks");
  }

  if (section === "campaigns") {
    return getManagedAdminSectionPermission_(source, "campaigns", "settings");
  }

  if (section === "nextSteps") {
    return getManagedAdminSectionPermission_(source, "nextSteps", "settings");
  }

  if (section === "serveNeeds") {
    return getManagedAdminSectionPermission_(source, "serveNeeds", "settings");
  }

  if (section === "resources") {
    return getManagedAdminSectionPermission_(source, "resources", "settings");
  }

  if (section === "events") {
    return getManagedAdminSectionPermission_(source, "events");
  }

  if (section === "roomRules") {
    return getManagedAdminSectionPermission_(source, "roomRules", "settings");
  }

  if (section === "statusBanner") {
    return getManagedAdminSectionPermission_(source, "statusBanner");
  }

  return "none";
}

function getManagedAdminSectionPermission_(pageAccess, key, fallbackKey) {
  if (hasManagedAdminPageAccessKey_(pageAccess, key)) {
    return normalizePreviewPermissionValue_(pageAccess[key]);
  }

  if (fallbackKey) {
    return normalizePreviewPermissionValue_(pageAccess[fallbackKey]);
  }

  return "none";
}

function getChangeRequestsPermission_(pageAccess) {
  return normalizePreviewPermissionValue_(
      pageAccess && pageAccess.changeRequests,
  );
}

/**
 * Verifies that an active Planner approver can send an external brief.
 * @param {object} decodedToken Verified Firebase authentication token.
 * @return {Promise<{uid: string, email: string, permission: string}>} Sender.
 */
async function verifyPlannerBriefSenderAccess_(decodedToken) {
  const email = normalizeAdminEmail_(decodedToken && decodedToken.email);
  if (!isAllowedCentralAdminEmail_(email)) {
    const error = new Error(
        "Use an approved Central admin account to email promotion briefs.",
    );
    error.statusCode = 403;
    throw error;
  }

  const userSnapshot = await firestore
      .doc(getCentralAdminUserDocPath_(decodedToken.uid))
      .get();
  if (!userSnapshot.exists || userSnapshot.get("active") !== true) {
    const error = new Error(
        "Your Central admin access must be active to email promotion briefs.",
    );
    error.statusCode = 403;
    throw error;
  }

  const pageAccess = userSnapshot.get("pageAccess") || {};
  let permission = "none";
  if (hasManagedAdminPageAccessKey_(pageAccess, "planner")) {
    permission = normalizePreviewPermissionValue_(pageAccess.planner);
  } else if (hasManagedAdminPageAccessKey_(pageAccess, "studio")) {
    permission = normalizePreviewPermissionValue_(pageAccess.studio);
  } else {
    permission = normalizePreviewPermissionValue_(pageAccess.settings);
  }
  if (!["approve", "admin"].includes(permission)) {
    const error = new Error(
        "Planner Approve or Admin permission is required to email a brief.",
    );
    error.statusCode = 403;
    throw error;
  }

  return {
    uid: String(decodedToken.uid || "").trim(),
    email,
    permission,
  };
}

/**
 * Verifies that an active account can send push notifications.
 * @param {object} request HTTP request.
 * @return {Promise<{uid: string, email: string}>} Sender identity.
 */
async function verifyPushNotificationSender_(request) {
  const idToken = getBearerToken_(request.headers.authorization);
  if (!idToken) {
    const error = new Error("Sign in before sending a push notification.");
    error.statusCode = 401;
    throw error;
  }

  let decodedToken = null;
  try {
    decodedToken = await admin.auth().verifyIdToken(idToken);
  } catch (cause) {
    const error = new Error("Your admin session expired. Sign in again.");
    error.statusCode = 401;
    throw error;
  }

  const email = normalizeAdminEmail_(decodedToken.email);
  const userSnapshot = await firestore
      .doc(getCentralAdminUserDocPath_(decodedToken.uid))
      .get();
  const permission = userSnapshot.exists ? getPushNotificationsPageAccess_(
      userSnapshot.get("pageAccess") || {},
  ) : "none";

  if (!isAllowedCentralAdminEmail_(email) ||
    !userSnapshot.exists ||
    userSnapshot.get("active") !== true ||
    permission !== "admin") {
    const error = new Error(
        "Push notifications access is required to send push notifications.",
    );
    error.statusCode = 403;
    throw error;
  }

  return {
    uid: String(decodedToken.uid || "").trim(),
    email,
  };
}

async function verifyAdminUserManagerAccess_(decodedToken) {
  const email = normalizeAdminEmail_(decodedToken && decodedToken.email);
  if (!isAllowedCentralAdminEmail_(email)) {
    throw createAdminUserManagementError_(
        "admin-email-required",
        "Use a CrossPointe account or an explicitly allowed tester account to manage admin users.",
    );
  }

  const userSnapshot = await firestore
      .doc(getCentralAdminUserDocPath_(decodedToken.uid))
      .get();

  if (!userSnapshot.exists || userSnapshot.get("active") !== true) {
    throw createAdminUserManagementError_(
        "admin-access-required",
        "Your admin access record must be active before you can manage admin users.",
    );
  }

  const permission = getManagedAdminSectionPermission_(
      userSnapshot.get("pageAccess") || {},
      "users",
      "settings",
  );

  if (permission !== "admin") {
    throw createAdminUserManagementError_(
        "admin-user-management-forbidden",
        "Your current admin access level does not allow managing admin users.",
    );
  }

  return {
    uid: String(decodedToken.uid || "").trim(),
    email: email,
    displayName: String(
        decodedToken.name ||
        userSnapshot.get("displayName") ||
        "",
    ).trim(),
  };
}

function scoreboardMinistriesForWrite_(payload, previous = []) {
  if (payload.scoreboardMinistries === undefined) return previous;
  const names = payload.scoreboardMinistries;
  if (!Array.isArray(names) || names.length > 80 || names.some((name) =>
    typeof name !== "string" || !name.trim() || name.trim().length > 60)) {
    throw createAdminUserManagementError_("invalid-admin-permissions",
        "Enter ministry names of up to 60 characters each.");
  }
  return [...new Set(names.map((name) => name.trim()))];
}

async function upsertAdminUserRecord_(manager, requestBody, request) {
  const payload = requestBody && typeof requestBody === "object" ?
    requestBody :
    {};
  const requestedInviteId = String(payload.inviteId || "").trim();
  const requestedUid = String(payload.uid || "").trim();
  const requestedEmail = normalizeAdminEmail_(payload.email);
  const requestedDisplayName = String(payload.displayName || "").trim();

  assertActiveManagedAdminPageAccess_(payload);
  if (!requestedUid && !requestedEmail) {
    throw createAdminUserManagementError_(
        "missing-admin-user-target",
        "Enter a UID or an email address before saving the admin user.",
    );
  }

  const resolvedAuthUser = await resolveAdminUserAuthRecord_(
      requestedUid,
      requestedEmail,
      {
        allowMissingEmail: true,
      },
  );
  const existingUserSnapshotByEmail = requestedEmail ?
    await findAdminUserSnapshotByEmail_(requestedEmail) :
    null;
  const shouldUseInviteFlow = !!requestedEmail &&
    !requestedUid &&
    !existingUserSnapshotByEmail;

  if (requestedInviteId || shouldUseInviteFlow) {
    return await upsertPendingAdminInvite_(
        manager,
        request,
        payload,
        resolvedAuthUser,
    );
  }

  const uid = String(
      requestedUid ||
      resolvedAuthUser && resolvedAuthUser.uid ||
      existingUserSnapshotByEmail &&
        String(existingUserSnapshotByEmail.id || "").trim() ||
      "",
  ).trim();

  if (!uid) {
    throw createAdminUserManagementError_(
        "missing-admin-user-target",
        "We could not determine which Firebase user to update.",
    );
  }

  if (manager && manager.uid && manager.uid === uid && payload.active === false) {
    throw createAdminUserManagementError_(
        "self-disable-forbidden",
        "Do not disable your current admin account from this screen.",
    );
  }

  const userRef = existingUserSnapshotByEmail &&
    String(existingUserSnapshotByEmail.id || "").trim() === uid ?
      existingUserSnapshotByEmail.ref :
      firestore.doc(getCentralAdminUserDocPath_(uid));
  const userSnapshot = existingUserSnapshotByEmail &&
    String(existingUserSnapshotByEmail.id || "").trim() === uid ?
      existingUserSnapshotByEmail :
      await userRef.get();
  const existingData = userSnapshot.exists ? userSnapshot.data() || {} : {};
  const nextEmail = normalizeAdminEmail_(
      requestedEmail ||
      resolvedAuthUser && resolvedAuthUser.email ||
      existingData.email,
  );

  if (nextEmail && !looksLikeEmailAddress_(nextEmail)) {
    throw createAdminUserManagementError_(
        "invalid-admin-email",
        "Enter a valid email address for this Central user.",
    );
  }

  if (nextEmail && !isAllowedCentralAdminEmail_(nextEmail) &&
    !userSnapshot.exists) {
    throw createAdminUserManagementError_(
        "external-admin-invite-required",
        [
          "Outside accounts must be added by email invitation before",
          "their access can be managed.",
        ].join(" "),
    );
  }

  const nextDisplayName = String(
      requestedDisplayName ||
      resolvedAuthUser && resolvedAuthUser.displayName ||
      existingData.displayName ||
      "",
  ).trim();
  const nextPhotoUrl = String(
      resolvedAuthUser && resolvedAuthUser.photoURL ||
      existingData.photoUrl ||
      "",
  ).trim();
  const nextAccountType = accountTypeForWrite_(payload, existingData.accountType);
  const nextReviewSections = reviewSectionsForWrite_(
      payload, existingData.reviewSections,
  );
  const nextPageAccess = applyStaffPageAccess_(
      normalizeManagedAdminPageAccessForWrite_(
          payload.pageAccess,
          existingData.pageAccess,
      ),
      nextAccountType,
  );
  const nextRoleIds = Array.isArray(existingData.roleIds) ?
    existingData.roleIds :
    [];

  if (manager && manager.uid && manager.uid === uid &&
    nextPageAccess.users !== "admin") {
    throw createAdminUserManagementError_(
        "self-demote-forbidden",
        "Keep your own Users permission at Admin so you do not lock yourself out of admin-user management.",
    );
  }

  await userRef.set({
    uid: uid,
    email: nextEmail,
    displayName: nextDisplayName,
    photoUrl: nextPhotoUrl,
    active: payload.active !== false,
    roleIds: nextRoleIds,
    scoreboardMinistries: scoreboardMinistriesForWrite_(
        payload, existingData.scoreboardMinistries,
    ),
    accountType: nextAccountType,
    reviewSections: nextReviewSections,
    pageAccess: nextPageAccess,
    createdAt: existingData.createdAt ||
      admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, {merge: true});

  if (nextEmail) {
    await retirePendingAdminInviteByEmail_(
        nextEmail,
        uid,
        manager,
    );
  }

  return {
    uid: uid,
    recordType: "user",
    message: userSnapshot.exists ?
      "Admin user updated." :
      "Admin user created.",
  };
}

async function upsertPendingAdminInvite_(
    manager,
    request,
    payload,
    resolvedAuthUser,
) {
  const requestedInviteId = String(payload.inviteId || "").trim();
  const requestedEmail = normalizeAdminEmail_(payload.email);
  const requestedDisplayName = String(payload.displayName || "").trim();

  if (!requestedEmail) {
    throw createAdminUserManagementError_(
        "missing-admin-user-target",
        "Enter an email address before sending an admin invite.",
    );
  }

  if (!looksLikeEmailAddress_(requestedEmail)) {
    throw createAdminUserManagementError_(
        "invalid-admin-email",
        "Enter a valid email address before sending this Central invitation.",
    );
  }

  let inviteSnapshot = null;

  if (requestedInviteId) {
    inviteSnapshot = await firestore
        .doc(getCentralAdminInviteDocPath_(requestedInviteId))
        .get();

    if (!inviteSnapshot.exists) {
      throw createAdminUserManagementError_(
          "admin-invite-missing",
          "That admin invite could not be found.",
      );
    }
  } else {
    inviteSnapshot = await findPendingAdminInviteByEmail_(requestedEmail);
  }

  const inviteRef = inviteSnapshot && inviteSnapshot.exists ?
    inviteSnapshot.ref :
    firestore.collection(CENTRAL_ADMIN_INVITES_COLLECTION_PATH).doc();
  const existingData = inviteSnapshot && inviteSnapshot.exists ?
    inviteSnapshot.data() || {} :
    {};
  const nextAccountType = accountTypeForWrite_(payload, existingData.accountType);
  const nextReviewSections = reviewSectionsForWrite_(
      payload, existingData.reviewSections,
  );
  const nextPageAccess = applyStaffPageAccess_(
      normalizeManagedAdminPageAccessForWrite_(
          payload.pageAccess,
          existingData.pageAccess,
      ),
      nextAccountType,
  );
  const nextDisplayName = String(
      requestedDisplayName ||
      resolvedAuthUser && resolvedAuthUser.displayName ||
      existingData.displayName ||
      "",
  ).trim();
  const rawToken = createCentralOpaqueToken_();
  const inviteUrl = buildCentralAdminInviteUrl_(
      request,
      inviteRef.id,
      rawToken,
  );
  const inviteExpiresAt = admin.firestore.Timestamp.fromMillis(
      Date.now() + (CENTRAL_ADMIN_INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
  );

  await inviteRef.set({
    invitedEmail: requestedEmail,
    scoreboardMinistries: scoreboardMinistriesForWrite_(
        payload, existingData.scoreboardMinistries,
    ),
    displayName: nextDisplayName,
    active: payload.active !== false,
    accountType: nextAccountType,
    reviewSections: nextReviewSections,
    pageAccess: nextPageAccess,
    status: "pending",
    inviteTokenHash: hashCentralOpaqueToken_(rawToken),
    inviteExpiresAt: inviteExpiresAt,
    inviteUrl: inviteUrl,
    invitedByUid: String(manager && manager.uid || "").trim(),
    invitedByEmail: String(manager && manager.email || "").trim(),
    invitedByName: String(manager && manager.displayName || "").trim(),
    inviteSentCount: Number(existingData.inviteSentCount || 0) + 1,
    lastMailStatus: "queued",
    createdAt: existingData.createdAt ||
      admin.firestore.FieldValue.serverTimestamp(),
    lastSentAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    acceptedAt: admin.firestore.FieldValue.delete(),
    acceptedByUid: admin.firestore.FieldValue.delete(),
    acceptedByEmail: admin.firestore.FieldValue.delete(),
  }, {merge: true});

  try {
    const mailDocId = await queueCentralAdminInviteNotification_({
      email: requestedEmail,
      displayName: nextDisplayName,
      inviteUrl: inviteUrl,
      inviteExpiresAt: inviteExpiresAt,
      invitedByName: String(manager && manager.displayName || "").trim(),
      invitedByEmail: String(manager && manager.email || "").trim(),
      scoreboardMinistries: scoreboardMinistriesForWrite_(
          payload, existingData.scoreboardMinistries,
      ),
      reviewSections: nextReviewSections,
      pageAccess: nextPageAccess,
    });

    await inviteRef.set({
      lastMailMessageId: mailDocId,
      lastMailStatus: "sent",
      lastMailDocId: admin.firestore.FieldValue.delete(),
      lastMailError: admin.firestore.FieldValue.delete(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});
  } catch (error) {
    await inviteRef.set({
      lastMailStatus: "failed",
      lastMailError: String(
          error && error.message || "Unknown email delivery failure.",
      ).slice(0, 500),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});

    throw createAdminUserManagementError_(
        "admin-invite-email-failed",
        "The admin invite was saved, but we could not send the email right now.",
    );
  }

  return {
    uid: "",
    inviteId: inviteRef.id,
    recordType: "invite",
    message: inviteSnapshot && inviteSnapshot.exists ?
      "Admin invite updated and emailed." :
      "Admin invite sent.",
  };
}

async function deleteAdminUserRecord_(manager, requestBody) {
  const payload = requestBody && typeof requestBody === "object" ?
    requestBody :
    {};
  const requestedRecordType = String(payload.recordType || "user")
      .trim()
      .toLowerCase();
  const requestedInviteId = String(payload.inviteId || "").trim();
  const requestedUid = String(payload.uid || "").trim();
  const requestedEmail = normalizeAdminEmail_(payload.email);

  if (requestedRecordType === "invite" || requestedInviteId) {
    if (!requestedInviteId) {
      throw createAdminUserManagementError_(
          "missing-admin-user-target",
          "Choose an admin invite before deleting it.",
      );
    }

    const inviteRef = firestore.doc(getCentralAdminInviteDocPath_(requestedInviteId));
    const inviteSnapshot = await inviteRef.get();

    if (!inviteSnapshot.exists) {
      throw createAdminUserManagementError_(
          "admin-invite-missing",
          "That admin invite could not be found.",
      );
    }

    await inviteRef.delete();

    return {
      uid: "",
      inviteId: requestedInviteId,
      recordType: "invite",
      message: "Admin invite deleted.",
    };
  }

  let userSnapshot = null;

  if (requestedUid) {
    userSnapshot = await firestore
        .doc(getCentralAdminUserDocPath_(requestedUid))
        .get();
  } else if (requestedEmail) {
    userSnapshot = await findAdminUserSnapshotByEmail_(requestedEmail);
  }

  if (!userSnapshot || !userSnapshot.exists) {
    throw createAdminUserManagementError_(
        "admin-user-missing",
        "That admin user could not be found.",
    );
  }

  const targetUid = String(
      userSnapshot.get("uid") ||
      userSnapshot.id ||
      "",
  ).trim();

  if (manager && manager.uid && manager.uid === targetUid) {
    throw createAdminUserManagementError_(
        "self-delete-forbidden",
        "Do not delete your current admin account from this screen.",
    );
  }

  await userSnapshot.ref.delete();

  return {
    uid: targetUid,
    inviteId: "",
    recordType: "user",
    message: "Admin user deleted.",
  };
}

async function claimAdminInvite_(decodedToken, requestBody) {
  const payload = requestBody && typeof requestBody === "object" ?
    requestBody :
    {};
  const inviteId = String(payload.inviteId || "").trim();
  const token = String(payload.token || "").trim();
  const email = normalizeAdminEmail_(decodedToken && decodedToken.email);

  if (!inviteId || !token) {
    throw createAdminUserManagementError_(
        "admin-invite-required",
        "Open the invite link again before trying to confirm this admin account.",
    );
  }

  const inviteRef = firestore.doc(getCentralAdminInviteDocPath_(inviteId));
  const tokenHash = hashCentralOpaqueToken_(token);

  return await firestore.runTransaction(async (transaction) => {
    const inviteSnapshot = await transaction.get(inviteRef);

    if (!inviteSnapshot.exists) {
      throw createAdminUserManagementError_(
          "admin-invite-missing",
          "That admin invite could not be found.",
      );
    }

    const inviteData = inviteSnapshot.data() || {};
    const inviteStatus = String(inviteData.status || "").trim().toLowerCase();

    if (inviteStatus && inviteStatus !== "pending") {
      throw createAdminUserManagementError_(
          "admin-invite-claimed",
          "That admin invite has already been used or is no longer pending.",
      );
    }

    if (normalizeAdminEmail_(inviteData.invitedEmail) !== email) {
      throw createAdminUserManagementError_(
          "admin-invite-email-mismatch",
          "Sign in with the Google account that received this invite before confirming access.",
      );
    }

    if (!isVerifiedGoogleInviteIdentity_(
        decodedToken,
        inviteData.invitedEmail,
    )) {
      throw createAdminUserManagementError_(
          "admin-invite-google-account-required",
          [
            "Confirm this invite with a verified Google account using the",
            "exact invited email address.",
          ].join(" "),
      );
    }

    if (String(inviteData.inviteTokenHash || "").trim() !== tokenHash) {
      throw createAdminUserManagementError_(
          "admin-invite-token-invalid",
          "That admin invite link is no longer valid. Ask for a fresh invite.",
      );
    }

    const inviteExpiresAtMillis = getFirestoreTimestampMillis_(
        inviteData.inviteExpiresAt,
    );
    if (inviteExpiresAtMillis && inviteExpiresAtMillis < Date.now()) {
      transaction.set(inviteRef, {
        status: "expired",
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, {merge: true});
      throw createAdminUserManagementError_(
          "admin-invite-expired",
          "That admin invite has expired. Ask for a fresh invite.",
      );
    }

    const userRef = firestore.doc(
        getCentralAdminUserDocPath_(decodedToken.uid),
    );
    const userSnapshot = await transaction.get(userRef);
    const existingUserData = userSnapshot.exists ?
      userSnapshot.data() || {} :
      {};

    const accountType = accountTypeForWrite_(
        inviteData, existingUserData.accountType,
    );
    const reviewSections = reviewSectionsForWrite_(
        inviteData, existingUserData.reviewSections,
    );

    transaction.set(userRef, {
      accountType,
      reviewSections,
      uid: String(decodedToken.uid || "").trim(),
      email: email,
      displayName: String(
          decodedToken.name ||
          existingUserData.displayName ||
          inviteData.displayName ||
          "",
      ).trim(),
      photoUrl: String(
          decodedToken.picture ||
          existingUserData.photoUrl ||
          "",
      ).trim(),
      active: inviteData.active !== false,
      scoreboardMinistries: scoreboardMinistriesForWrite_(
          inviteData, existingUserData.scoreboardMinistries,
      ),
      roleIds: Array.isArray(existingUserData.roleIds) ?
        existingUserData.roleIds :
        [],
      pageAccess: applyStaffPageAccess_(normalizeManagedAdminPageAccessForWrite_(
          inviteData.pageAccess,
          existingUserData.pageAccess,
          inviteData.pageAccess || {},
      ), accountType),
      createdAt: existingUserData.createdAt ||
        admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});

    transaction.set(inviteRef, {
      status: "accepted",
      inviteTokenHash: admin.firestore.FieldValue.delete(),
      inviteUrl: admin.firestore.FieldValue.delete(),
      acceptedAt: admin.firestore.FieldValue.serverTimestamp(),
      acceptedByUid: String(decodedToken.uid || "").trim(),
      acceptedByEmail: email,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, {merge: true});

    return {
      uid: String(decodedToken.uid || "").trim(),
      inviteId: inviteId,
      message: "Your CrossPointe Central workspace invite was confirmed.",
    };
  });
}

async function resolveAdminUserAuthRecord_(requestedUid, requestedEmail, options) {
  const allowMissingEmail = !!(
    options &&
    options.allowMissingEmail === true
  );

  if (requestedUid) {
    try {
      return await admin.auth().getUser(requestedUid);
    } catch (error) {
      if (!requestedEmail) {
        return null;
      }
    }
  }

  if (!requestedEmail) {
    return null;
  }

  try {
    return await admin.auth().getUserByEmail(requestedEmail);
  } catch (error) {
    if (allowMissingEmail) {
      return null;
    }
    throw createAdminUserManagementError_(
        "admin-user-resolve-failed",
        "We could not resolve that email to a Firebase user yet. Ask them to sign in once first or paste their UID instead.",
    );
  }
}

async function findAdminUserSnapshotByEmail_(email) {
  if (!email) {
    return null;
  }

  const snapshot = await firestore
      .collection(CENTRAL_ADMIN_USERS_COLLECTION_PATH)
      .where("email", "==", normalizeAdminEmail_(email))
      .limit(1)
      .get();

  return snapshot.empty ? null : snapshot.docs[0];
}

async function findPendingAdminInviteByEmail_(email) {
  if (!email) {
    return null;
  }

  const snapshot = await firestore
      .collection(CENTRAL_ADMIN_INVITES_COLLECTION_PATH)
      .where("invitedEmail", "==", normalizeAdminEmail_(email))
      .where("status", "==", "pending")
      .limit(1)
      .get();

  return snapshot.empty ? null : snapshot.docs[0];
}

async function retirePendingAdminInviteByEmail_(email, uid, manager) {
  const pendingInviteSnapshot = await findPendingAdminInviteByEmail_(email);

  if (!pendingInviteSnapshot || !pendingInviteSnapshot.exists) {
    return;
  }

  await pendingInviteSnapshot.ref.set({
    status: "superseded",
    inviteTokenHash: admin.firestore.FieldValue.delete(),
    inviteUrl: admin.firestore.FieldValue.delete(),
    supersededAt: admin.firestore.FieldValue.serverTimestamp(),
    supersededByUid: String(uid || "").trim(),
    supersededByManagerUid: String(manager && manager.uid || "").trim(),
    supersededByManagerEmail: String(manager && manager.email || "").trim(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }, {merge: true});
}

function normalizeManagedAdminPageAccessForWrite_(
    pageAccess,
    existingPageAccess,
    legacyPageAccess = existingPageAccess,
) {
  const source = pageAccess && typeof pageAccess === "object" ?
    pageAccess :
    {};
  const nextPageAccess = existingPageAccess &&
    typeof existingPageAccess === "object" ?
      {...existingPageAccess} :
      {};

  const legacySource = legacyPageAccess &&
    typeof legacyPageAccess === "object" ? legacyPageAccess : null;
  const settingsFallbackKeys = [
    "hub", "resources", "nextSteps", "campaigns", "serveNeeds", "thisSunday",
    "roomRules", "users", "integrations", "bulletin", "embeds", "studio",
  ];

  MANAGED_ADMIN_PAGE_KEYS.forEach((key) => {
    if (["keywordManager", "annualPlanner", "pushNotifications", "smsKeywords"]
        .includes(key)) {
      // Missing access from an older form keeps the record's previous access.
      // A legacy claim uses the invitation's fallback for a new recipient.
      const accessSource = hasManagedAdminPageAccessKey_(source, key) ? source :
        (hasManagedAdminPageAccessKey_(existingPageAccess, key) ?
          existingPageAccess : legacyPageAccess);
      const resolver = {
        keywordManager: getKeywordManagerPageAccess_,
        annualPlanner: getAnnualPlannerPageAccess_,
        pushNotifications: getPushNotificationsPageAccess_,
        smsKeywords: getSmsKeywordsPageAccess_,
      }[key];
      nextPageAccess[key] = resolver(accessSource);
      return;
    }
    let value = source[key];
    if (!hasManagedAdminPageAccessKey_(source, key)) {
      if (hasManagedAdminPageAccessKey_(existingPageAccess, key)) {
        // Partial older forms must not remove an unrelated explicit grant.
        value = existingPageAccess[key];
      } else if (legacySource) {
        const sunday = normalizePreviewPermissionValue_(
            legacySource.sundaySettings,
        );
        if (key === "hub" &&
          !hasManagedAdminPageAccessKey_(legacySource, "hub") &&
          hasManagedAdminPageAccessKey_(legacySource, "sundaySettings") &&
          sunday !==
            normalizePreviewPermissionValue_(legacySource.settings)) {
          // This legacy profile has different Homepage and Sunday grants.
          // Materializing hub would override its separate Sunday permission.
          delete nextPageAccess.hub;
          nextPageAccess.sundaySettings = legacySource.sundaySettings;
          return;
        }
        if (hasManagedAdminPageAccessKey_(legacySource, key)) {
          value = legacySource[key];
        } else if (key === "planner") {
          value = hasManagedAdminPageAccessKey_(legacySource, "studio") ?
            legacySource.studio : legacySource.settings;
        } else if (settingsFallbackKeys.includes(key)) {
          value = legacySource.settings;
        }
      } else if (key === "planner") {
        value = hasManagedAdminPageAccessKey_(source, "studio") ?
          source.studio : source.settings;
      } else if (["integrations", "bulletin", "embeds", "studio"]
          .includes(key)) {
        value = source.settings;
      }
    }
    nextPageAccess[key] = normalizePreviewPermissionValue_(value);
  });

  return nextPageAccess;
}

function assertActiveManagedAdminPageAccess_(payload) {
  if (payload.active === false) return;
  // Require an actual grant in the submitted form. An omitted permission
  // preserved from an existing record must not validate an empty submission.
  const pageAccess = applyStaffPageAccess_(
      normalizeManagedAdminPageAccessForWrite_(payload.pageAccess),
      accountTypeForWrite_(payload),
  );
  if (!MANAGED_ADMIN_PAGE_KEYS.some((key) => pageAccess[key] !== "none")) {
    throw createAdminUserManagementError_(
        "invalid-admin-permissions",
        "Choose at least one permission before creating an active admin account.",
    );
  }
}

function normalizeManagedAdminUserResponse_(docSnapshot) {
  const data = docSnapshot && typeof docSnapshot.data === "function" ?
    docSnapshot.data() || {} :
    {};

  return {
    recordType: "user",
    inviteId: "",
    uid: String(data.uid || docSnapshot.id || "").trim(),
    email: normalizeAdminEmail_(data.email),
    displayName: String(data.displayName || "").trim(),
    photoUrl: String(data.photoUrl || "").trim(),
    active: data.active === true,
    roleIds: Array.isArray(data.roleIds) ? data.roleIds : [],
    scoreboardMinistries: data.scoreboardMinistries || [],
    accountType: accountTypeForWrite_(data),
    reviewSections: reviewSectionsForWrite_(data),
    pageAccess: applyStaffPageAccess_(normalizeManagedAdminPageAccessForWrite_(
        data.pageAccess,
        data.pageAccess,
        data.pageAccess,
    ), data.accountType),
  };
}

function normalizeManagedAdminInviteResponse_(docSnapshot) {
  const data = docSnapshot && typeof docSnapshot.data === "function" ?
    docSnapshot.data() || {} :
    {};

  return {
    recordType: "invite",
    inviteId: String(docSnapshot && docSnapshot.id || "").trim(),
    uid: "",
    email: normalizeAdminEmail_(data.invitedEmail),
    displayName: String(data.displayName || "").trim(),
    photoUrl: "",
    active: data.active !== false,
    roleIds: [],
    scoreboardMinistries: data.scoreboardMinistries || [],
    accountType: accountTypeForWrite_(data),
    reviewSections: reviewSectionsForWrite_(data),
    pageAccess: applyStaffPageAccess_(normalizeManagedAdminPageAccessForWrite_(
        data.pageAccess,
        data.pageAccess,
        data.pageAccess,
    ), data.accountType),
    inviteStatus: String(data.status || "pending").trim().toLowerCase(),
    inviteExpiresAt: serializeAdminTimestampForJson_(data.inviteExpiresAt),
    inviteSentAt: serializeAdminTimestampForJson_(
        data.lastSentAt || data.updatedAt || data.createdAt,
    ),
  };
}

function getSubmittedBaselineItems_(section, requestBody) {
  const rawBaselineItems = Array.isArray(requestBody && requestBody.baselineItems) ?
    requestBody.baselineItems :
    null;

  if (!rawBaselineItems) {
    return null;
  }

  if (section === "campaigns") {
    return normalizeCampaignsComparisonItems_(rawBaselineItems);
  }

  if (section === "nextSteps") {
    return normalizeNextStepsComparisonItems_(rawBaselineItems);
  }

  if (section === "serveNeeds") {
    return normalizeServeNeedsComparisonItems_(rawBaselineItems);
  }

  if (section === "resources") {
    return normalizeResourcesComparisonItems_(rawBaselineItems);
  }

  if (section === "roomRules") {
    return normalizeRoomRulesComparisonItems_(rawBaselineItems);
  }

  if (section === "quickLinks") {
    return normalizeQuickLinksComparisonItems_(rawBaselineItems);
  }

  return null;
}

function getSubmittedCampaignsChangeSet_(requestBody, baselineItems, payload) {
  if (!requestBody || typeof requestBody.changeSet !== "object") {
    return null;
  }

  return normalizeCampaignsChangeSet_(
      requestBody.changeSet,
      baselineItems || [],
      payload && payload.items,
  );
}

function getSubmittedNextStepsChangeSet_(requestBody, baselineItems, payload) {
  if (!requestBody || typeof requestBody.changeSet !== "object") {
    return null;
  }

  return normalizeNextStepsChangeSet_(
      requestBody.changeSet,
      baselineItems || [],
      payload && payload.items,
  );
}

function getSubmittedServeNeedsChangeSet_(requestBody, baselineItems, payload) {
  if (!requestBody || typeof requestBody.changeSet !== "object") {
    return null;
  }

  return normalizeServeNeedsChangeSet_(
      requestBody.changeSet,
      baselineItems || [],
      payload && payload.items,
  );
}

function getSubmittedResourcesChangeSet_(requestBody, baselineItems, payload) {
  if (!requestBody || typeof requestBody.changeSet !== "object") {
    return null;
  }

  return normalizeResourcesChangeSet_(
      requestBody.changeSet,
      baselineItems || [],
      payload && payload.items,
  );
}

function getSubmittedRoomRulesChangeSet_(requestBody, baselineItems, payload) {
  if (!requestBody || typeof requestBody.changeSet !== "object") {
    return null;
  }

  return normalizeRoomRulesChangeSet_(
      requestBody.changeSet,
      baselineItems || [],
      payload && payload.items,
  );
}

function getSubmittedQuickLinksChangeSet_(requestBody, baselineItems, payload) {
  if (!requestBody || typeof requestBody.changeSet !== "object") {
    return null;
  }

  return normalizeQuickLinksChangeSet_(
      requestBody.changeSet,
      baselineItems || [],
      payload && payload.items,
  );
}

function normalizePreviewSectionPayload_(section, operation, rawPayload) {
  if (section === "hubSettings") {
    const payload = buildPublishedHubSettingsPayload_(rawPayload || {});
    validatePreviewButtonPair_(
        payload.primary_button_text,
        payload.primary_button_url,
        "Enter both a text label and a URL for the primary button.",
    );
    validatePreviewButtonPair_(
        payload.secondary_button_text,
        payload.secondary_button_url,
        "Enter both a text label and a URL for the secondary button.",
    );
    return payload;
  }

  if (section === "hubSunday") {
    const payload = buildPublishedHubSundayPayload_(rawPayload || {});
    validatePreviewButtonPair_(
        payload.sunday_primary_button_text,
        payload.sunday_primary_button_url,
        "Enter both a text label and a URL for the Sunday primary button.",
    );
    validatePreviewButtonPair_(
        payload.sunday_secondary_button_text,
        payload.sunday_secondary_button_url,
        "Enter both a text label and a URL for the Sunday secondary button.",
    );
    return payload;
  }

  if (section === "settingsSunday") {
    return buildPublishedSettingsSundayPayload_(rawPayload || {});
  }

  if (section === "integrations") {
    return buildPublishedIntegrationsPayload_(rawPayload || {});
  }

  if (section === "thisSunday") {
    const payload = buildPublishedThisSundayPayload_(rawPayload || {});

    if (payload.date_override_enabled && !payload.date_iso) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "Choose the Sunday override date before publishing.",
      );
    }

    return payload;
  }

  if (section === "statusBanner") {
    if (operation === "hide") {
      return {};
    }

    const payload = buildPublishedStatusBannerPayload_(rawPayload || {});
    if (!payload.title) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "The banner needs a headline.",
      );
    }

    if (!payload.message) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "The banner needs a message.",
      );
    }

    validatePreviewButtonPair_(
        payload.button_text,
        payload.button_url,
        "If you use a button, enter both button text and button URL.",
    );
    return payload;
  }

  if (section === "campaigns") {
    return {
      items: normalizeCampaignsPayloadItems_(rawPayload),
    };
  }

  if (section === "nextSteps") {
    return {
      items: normalizeNextStepsPayloadItems_(rawPayload),
    };
  }

  if (section === "serveNeeds") {
    return {
      items: normalizeServeNeedsPayloadItems_(rawPayload),
    };
  }

  if (section === "resources") {
    return {
      items: normalizeResourcesPayloadItems_(rawPayload),
    };
  }

  if (section === "events") {
    const action = String(rawPayload && rawPayload.action || "upsert")
        .trim().toLowerCase();
    if (action === "delete") {
      const item = normalizeEventOverrideItem(
          rawPayload && rawPayload.item || {},
      );
      if (!item.id) {
        throw createPreviewPublishError_(
            "invalid-payload",
            "Choose an event override to reset.",
        );
      }
      return {action: "delete", item};
    }

    try {
      return {
        action: "upsert",
        item: validateEventOverrideItem(
            rawPayload && rawPayload.item || {},
        ),
      };
    } catch (error) {
      throw createPreviewPublishError_(
          "invalid-payload",
          String(error && error.message || "Choose valid event details."),
      );
    }
  }

  if (section === "roomRules") {
    return {
      items: normalizeRoomRulesPayloadItems_(rawPayload),
    };
  }

  if (section === "quickLinks") {
    return {
      items: normalizeQuickLinksPayloadItems_(rawPayload),
    };
  }

  throw createPreviewPublishError_(
      "invalid-section",
      "Choose a section to publish.",
  );
}

function validatePreviewButtonPair_(label, url, errorMessage) {
  if ((label && !url) || (!label && url)) {
    throw createPreviewPublishError_(
        "invalid-payload",
        errorMessage,
    );
  }
}

function normalizeResourcesPayloadItems_(rawPayload) {
  const rawItems = Array.isArray(rawPayload) ?
    rawPayload :
    Array.isArray(rawPayload && rawPayload.items) ?
      rawPayload.items :
      null;

  if (!rawItems) {
    throw createPreviewPublishError_(
        "invalid-payload",
        "Resources need a valid list of items.",
    );
  }

  return rawItems.map((item, index) => {
    const payload = buildPublishedResourcePayload_(item || {});
    const docId = normalizeResourcePublishDocId_(
        item && item.id,
        index,
    );

    if (!payload.title) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "Every resource needs a title.",
      );
    }

    validatePreviewButtonPair_(
        payload.button_text,
        payload.button_url,
        "If you use a button, enter both button text and button URL.",
    );

    return {
      id: docId,
      ...payload,
    };
  });
}

function normalizeRoomRulesPayloadItems_(rawPayload) {
  const rawItems = Array.isArray(rawPayload) ?
    rawPayload :
    Array.isArray(rawPayload && rawPayload.items) ?
      rawPayload.items :
      null;

  if (!rawItems) {
    throw createPreviewPublishError_(
        "invalid-payload",
        "Room Rules need a valid list of items.",
    );
  }

  return rawItems.map((item, index) => {
    const payload = buildPublishedRoomRulePayload_(item || {});
    const docId = normalizeRoomRulePublishDocId_(
        item && item.id,
        index,
    );

    if (!payload.match_text) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "Every Room Rule needs match text.",
      );
    }

    return {
      id: docId,
      ...payload,
    };
  });
}

function normalizeCampaignsPayloadItems_(rawPayload) {
  const rawItems = Array.isArray(rawPayload) ?
    rawPayload :
    Array.isArray(rawPayload && rawPayload.items) ?
      rawPayload.items :
      null;

  if (!rawItems) {
    throw createPreviewPublishError_(
        "invalid-payload",
        "Campaigns need a valid list of items.",
    );
  }

  return rawItems.map((item, index) => {
    const payload = buildPublishedCampaignPayload_(item || {});
    const docId = normalizeCampaignPublishDocId_(
        item && item.id,
        index,
    );

    if (!payload.title) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "Every campaign needs a title.",
      );
    }

    if (payload.action_type === CAMPAIGN_ACTION_CONTACT) {
      if (!payload.button_text ||
        !looksLikeEmailAddress_(payload.contact_email)) {
        throw createPreviewPublishError_(
            "invalid-payload",
            "Contact campaigns need button text and a valid contact email " +
            "address.",
        );
      }
    } else {
      validatePreviewButtonPair_(
          payload.button_text,
          payload.button_url,
          "If you use a button, enter both button text and button URL.",
      );
    }

    if (!payload.ongoing && (!payload.start_date || !payload.end_date)) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "Scheduled campaigns need both a start date and an end date.",
      );
    }

    if (!payload.ongoing && payload.end_date < payload.start_date) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "Campaign end dates must be on or after the start date.",
      );
    }

    return {
      id: docId,
      ...payload,
    };
  });
}

function normalizeNextStepsPayloadItems_(rawPayload) {
  const rawItems = Array.isArray(rawPayload) ?
    rawPayload :
    Array.isArray(rawPayload && rawPayload.items) ?
      rawPayload.items :
      null;

  if (!rawItems) {
    throw createPreviewPublishError_(
        "invalid-payload",
        "Next Steps need a valid list of items.",
    );
  }

  return rawItems.map((item, index) => {
    const payload = buildPublishedNextStepPayload_(item || {});
    const docId = normalizeNextStepPublishDocId_(
        item && item.id,
        index,
    );

    if (!payload.title) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "Every Next Step needs a title.",
      );
    }

    validatePreviewButtonPair_(
        payload.button_text,
        payload.button_url,
        "If you use a button, enter both button text and button URL.",
    );

    return {
      id: docId,
      ...payload,
    };
  });
}

function normalizeServeNeedsPayloadItems_(rawPayload) {
  const rawItems = Array.isArray(rawPayload) ?
    rawPayload :
    Array.isArray(rawPayload && rawPayload.items) ?
      rawPayload.items :
      null;

  if (!rawItems) {
    throw createPreviewPublishError_(
        "invalid-payload",
        "Serve Needs need a valid list of items.",
    );
  }

  return rawItems.map((item, index) => {
    const payload = buildPublishedServeNeedPayload_(item || {});
    const docId = normalizeServeNeedPublishDocId_(
        item && item.id,
        index,
    );

    if (!payload.need) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "Every Serve Need needs a need title.",
      );
    }

    if (!payload.ministry) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "Every Serve Need needs a ministry.",
      );
    }

    if (!payload.button_text) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "Every Serve Need needs button text.",
      );
    }

    if (!looksLikeEmailAddress_(payload.contact_email)) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "Every Serve Need needs a valid contact email address.",
      );
    }

    return {
      id: docId,
      ...payload,
    };
  });
}

function normalizeQuickLinksPayloadItems_(rawPayload) {
  const rawItems = Array.isArray(rawPayload) ?
    rawPayload :
    Array.isArray(rawPayload && rawPayload.items) ?
      rawPayload.items :
      null;

  if (!rawItems) {
    throw createPreviewPublishError_(
        "invalid-payload",
        "Quick links need a valid list of items.",
    );
  }

  return rawItems.map((item, index) => {
    const payload = buildPublishedQuickLinkPayload_(item || {});
    const docId = normalizeQuickLinkPublishDocId_(
        item && item.id,
        index,
    );

    if (!payload.title) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "Every quick link needs a title.",
      );
    }

    if (!payload.url) {
      throw createPreviewPublishError_(
          "invalid-payload",
          "Every quick link needs a destination URL.",
      );
    }

    return {
      id: docId,
      ...payload,
    };
  });
}

async function publishPreviewSectionPayload_(
    section,
    operation,
    payload,
    publisher,
) {
  if (section === "hubSettings") {
    return publishPreviewMergedSingletonPayload_({
      publishedDocPath: CENTRAL_PUBLIC_SETTINGS_DOC_PATH,
      payload: payload,
      message: "Homepage published.",
      publisher: publisher,
    });
  }

  if (section === "hubSunday") {
    return publishPreviewMergedSingletonPayload_({
      publishedDocPath: CENTRAL_PUBLIC_SUNDAY_SETTINGS_DOC_PATH,
      payload: payload,
      message: "Sunday Mode published.",
      publisher: publisher,
    });
  }

  if (section === "settingsSunday") {
    return publishPreviewMergedSingletonPayload_({
      publishedDocPath: CENTRAL_PUBLIC_SUNDAY_SETTINGS_DOC_PATH,
      payload: payload,
      message: "Sunday controls published.",
      publisher: publisher,
    });
  }

  if (section === "integrations") {
    return publishPreviewMergedSingletonPayload_({
      publishedDocPath: CENTRAL_PUBLIC_SUNDAY_SETTINGS_DOC_PATH,
      payload: payload,
      message: "Integrations published.",
      publisher: publisher,
    });
  }

  if (section === "thisSunday") {
    return publishPreviewSingletonPayload_({
      publishedDocPath: CENTRAL_PUBLIC_THIS_SUNDAY_DOC_PATH,
      preserveIfOmitted: ["series_image_url"],
      payload: payload,
      message: "Sunday published.",
      publisher: publisher,
    });
  }

  if (section === "statusBanner") {
    return operation === "hide" ?
      hidePreviewStatusBanner_(publisher) :
      publishPreviewSingletonPayload_({
        publishedDocPath: CENTRAL_STATUS_BANNER_DOC_PATH,
        payload: payload,
        message: "Status banner published.",
        publisher: publisher,
      });
  }

  if (section === "campaigns") {
    return publishPreviewCampaignsPayload_(payload, publisher);
  }

  if (section === "nextSteps") {
    return publishPreviewNextStepsPayload_(payload, publisher);
  }

  if (section === "serveNeeds") {
    return publishPreviewServeNeedsPayload_(payload, publisher);
  }

  if (section === "resources") {
    return publishPreviewResourcesPayload_(payload, publisher);
  }

  if (section === "events") {
    return publishPreviewEventOverridePayload_(payload, publisher);
  }

  if (section === "roomRules") {
    return publishPreviewRoomRulesPayload_(payload, publisher);
  }

  if (section === "quickLinks") {
    return publishPreviewQuickLinksPayload_(payload, publisher);
  }

  throw createPreviewPublishError_(
      "invalid-section",
      "Choose a section to publish.",
  );
}

async function hidePreviewStatusBanner_(publisher) {
  const docPayload = withPreviewPublishMetadata_(
      {
        active: false,
      },
      {},
      publisher,
  );

  await firestore.doc(CENTRAL_STATUS_BANNER_DOC_PATH).set(docPayload);

  return {
    itemCount: 1,
    message: "Status banner hidden.",
  };
}

async function publishPreviewSingletonPayload_(config) {
  const publishedRef = firestore.doc(config.publishedDocPath);
  // Read and preserve omitted settings in the same commit as the write.
  await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(publishedRef);
    const previous = snapshot.exists ? snapshot.data() || {} : {};
    const payload = config.merge ?
      mergePreviewSingletonPayload(previous, config.payload) :
      {...config.payload};
    // Sunday only keeps its graphic. Merging the full document could
    // resurrect a cleared legacy "notes" value.
    for (const key of config.preserveIfOmitted || []) {
      if (!(key in payload) && key in previous) payload[key] = previous[key];
    }
    transaction.set(publishedRef, withPreviewPublishMetadata_(
        payload, previous, config.publisher,
    ));
  });

  return {
    itemCount: 1,
    message: config.message,
  };
}

async function publishPreviewMergedSingletonPayload_(config) {
  return publishPreviewSingletonPayload_({...config, merge: true});
}

async function publishPreviewResourcesPayload_(payload, publisher) {
  const items = Array.isArray(payload && payload.items) ?
    payload.items :
    [];
  const metaRef = firestore.doc(CENTRAL_RESOURCES_META_DOC_PATH);
  const publishedSnapshot = await firestore
      .collection(CENTRAL_RESOURCES_COLLECTION_PATH)
      .get();
  const existingById = new Map();

  publishedSnapshot.docs.forEach((docSnapshot) => {
    existingById.set(docSnapshot.id, docSnapshot.data() || {});
  });

  const batch = firestore.batch();
  const nextIds = new Set();

  items.forEach((item) => {
    const docId = item.id;
    const publishedRef = firestore
        .collection(CENTRAL_RESOURCES_COLLECTION_PATH)
        .doc(docId);
    const nextPayload = {
      title: item.title,
      type: item.type,
      description: item.description,
      button_text: item.button_text,
      button_url: item.button_url,
      sort: item.sort,
      active: item.active,
    };

    batch.set(
        publishedRef,
        withPreviewPublishMetadata_(
            nextPayload,
            existingById.get(docId) || {},
            publisher,
        ),
    );
    nextIds.add(docId);
  });

  publishedSnapshot.docs.forEach((docSnapshot) => {
    if (!nextIds.has(docSnapshot.id)) {
      batch.delete(docSnapshot.ref);
    }
  });
  batch.set(
      metaRef,
      buildPreviewListOverrideStatePayload_(items.length, publisher),
      {merge: true},
  );

  await batch.commit();

  return items.length ? {
    itemCount: items.length,
    message: "Resources published.",
  } : {
    itemCount: 0,
    message:
      "Resources were cleared. The Resources section will stay hidden until you add items again.",
  };
}

async function publishPreviewRoomRulesPayload_(payload, publisher) {
  const items = Array.isArray(payload && payload.items) ?
    payload.items :
    [];
  const metaRef = firestore.doc(CENTRAL_ROOM_RULES_META_DOC_PATH);
  const publishedSnapshot = await firestore
      .collection(CENTRAL_ROOM_RULES_COLLECTION_PATH)
      .get();
  const existingById = new Map();

  publishedSnapshot.docs.forEach((docSnapshot) => {
    existingById.set(docSnapshot.id, docSnapshot.data() || {});
  });

  const batch = firestore.batch();
  const nextIds = new Set();

  items.forEach((item) => {
    const docId = item.id;
    const publishedRef = firestore
        .collection(CENTRAL_ROOM_RULES_COLLECTION_PATH)
        .doc(docId);
    const nextPayload = {
      match_type: normalizeRoomRuleMatchType_(item.match_type),
      match_text: trimFirestoreStringValue_(item.match_text),
      display_location: trimFirestoreStringValue_(item.display_location),
      behavior: normalizeRoomRuleBehavior_(item.behavior),
      priority: normalizeSortValue_(item.priority, 50),
      active: isTruthyValue_(item.active),
    };

    batch.set(
        publishedRef,
        withPreviewPublishMetadata_(
            nextPayload,
            existingById.get(docId) || {},
            publisher,
        ),
    );
    nextIds.add(docId);
  });

  publishedSnapshot.docs.forEach((docSnapshot) => {
    if (!nextIds.has(docSnapshot.id)) {
      batch.delete(docSnapshot.ref);
    }
  });
  batch.set(
      metaRef,
      buildPreviewListOverrideStatePayload_(items.length, publisher),
      {merge: true},
  );

  await batch.commit();

  return items.length ? {
    itemCount: items.length,
    message: "Room Rules published.",
  } : {
    itemCount: 0,
    message: "Room Rules were cleared.",
  };
}

/**
 * Publishes or deletes a single event override without replacing its siblings.
 * @param {Object} payload Normalized event override action.
 * @param {Object} publisher Verified publishing admin.
 * @return {Promise<Object>} Publish result.
 */
async function publishPreviewEventOverridePayload_(payload, publisher) {
  const action = String(payload && payload.action || "upsert").trim();
  const item = normalizeEventOverrideItem(payload && payload.item || {});
  const docId = item.id || buildEventOverrideId(item);
  if (!docId) {
    throw createPreviewPublishError_(
        "invalid-payload",
        "Choose a valid Planning Center event.",
    );
  }

  const docRef = firestore
      .collection(CENTRAL_EVENT_OVERRIDES_COLLECTION_PATH)
      .doc(docId);
  if (action === "delete") {
    await docRef.delete();
    return {
      itemCount: 0,
      message: "Event details reset to Planning Center.",
    };
  }

  const snapshot = await docRef.get();
  await docRef.set(withPreviewPublishMetadata_({
    active: item.active,
    scope: item.scope,
    planning_center_event_id: item.planning_center_event_id,
    planning_center_instance_id: item.planning_center_instance_id,
    overridden_fields: item.overridden_fields,
    title: item.title,
    location: item.location,
    description: item.description,
  }, snapshot.exists ? snapshot.data() || {} : {}, publisher));

  return {
    itemCount: 1,
    message: "Event details published.",
  };
}

async function publishPreviewServeNeedsPayload_(payload, publisher) {
  const items = Array.isArray(payload && payload.items) ?
    payload.items :
    [];
  const metaRef = firestore.doc(CENTRAL_SERVE_NEEDS_META_DOC_PATH);
  const publishedSnapshot = await firestore
      .collection(CENTRAL_SERVE_NEEDS_COLLECTION_PATH)
      .get();
  const existingById = new Map();

  publishedSnapshot.docs.forEach((docSnapshot) => {
    existingById.set(docSnapshot.id, docSnapshot.data() || {});
  });

  const batch = firestore.batch();
  const nextIds = new Set();

  items.forEach((item) => {
    const docId = item.id;
    const publishedRef = firestore
        .collection(CENTRAL_SERVE_NEEDS_COLLECTION_PATH)
        .doc(docId);
    const nextPayload = {
      need: item.need,
      ministry: item.ministry,
      priority: item.priority,
      description: item.description,
      button_text: item.button_text,
      contact_email: item.contact_email,
      sort: item.sort,
      active: item.active,
    };

    batch.set(
        publishedRef,
        withPreviewPublishMetadata_(
            nextPayload,
            existingById.get(docId) || {},
            publisher,
        ),
    );
    nextIds.add(docId);
  });

  publishedSnapshot.docs.forEach((docSnapshot) => {
    if (!nextIds.has(docSnapshot.id)) {
      batch.delete(docSnapshot.ref);
    }
  });
  batch.set(
      metaRef,
      buildPreviewListOverrideStatePayload_(items.length, publisher),
      {merge: true},
  );

  await batch.commit();

  return items.length ? {
    itemCount: items.length,
    message: "Serve Needs published.",
  } : {
    itemCount: 0,
    message:
      "Serve Needs were cleared. The Serve Needs section will stay hidden until you add items again.",
  };
}

async function publishPreviewCampaignsPayload_(payload, publisher) {
  const items = Array.isArray(payload && payload.items) ?
    payload.items :
    [];
  const metaRef = firestore.doc(CENTRAL_CAMPAIGNS_META_DOC_PATH);
  const publishedSnapshot = await firestore
      .collection(CENTRAL_CAMPAIGNS_COLLECTION_PATH)
      .get();
  const existingById = new Map();

  publishedSnapshot.docs.forEach((docSnapshot) => {
    existingById.set(docSnapshot.id, docSnapshot.data() || {});
  });

  const batch = firestore.batch();
  const nextIds = new Set();

  items.forEach((item) => {
    const docId = item.id;
    const publishedRef = firestore
        .collection(CENTRAL_CAMPAIGNS_COLLECTION_PATH)
        .doc(docId);
    const nextPayload = {
      title: item.title,
      description: item.description,
      button_text: item.button_text,
      button_url: item.button_url,
      action_type: item.action_type,
      contact_email: item.contact_email,
      ongoing: item.ongoing,
      start_date: item.start_date,
      end_date: item.end_date,
      sort: item.sort,
      active: item.active,
    };

    batch.set(
        publishedRef,
        withPreviewPublishMetadata_(
            nextPayload,
            existingById.get(docId) || {},
            publisher,
        ),
    );
    nextIds.add(docId);
  });

  publishedSnapshot.docs.forEach((docSnapshot) => {
    if (!nextIds.has(docSnapshot.id)) {
      batch.delete(docSnapshot.ref);
    }
  });
  batch.set(
      metaRef,
      buildPreviewListOverrideStatePayload_(items.length, publisher),
      {merge: true},
  );

  await batch.commit();

  return items.length ? {
    itemCount: items.length,
    message: "Campaigns published.",
  } : {
    itemCount: 0,
    message:
      "Campaigns were cleared. The Campaigns section will stay hidden until you add items again.",
  };
}

async function publishPreviewNextStepsPayload_(payload, publisher) {
  const items = Array.isArray(payload && payload.items) ?
    payload.items :
    [];
  const metaRef = firestore.doc(CENTRAL_NEXT_STEPS_META_DOC_PATH);
  const publishedSnapshot = await firestore
      .collection(CENTRAL_NEXT_STEPS_COLLECTION_PATH)
      .get();
  const existingById = new Map();

  publishedSnapshot.docs.forEach((docSnapshot) => {
    existingById.set(docSnapshot.id, docSnapshot.data() || {});
  });

  const batch = firestore.batch();
  const nextIds = new Set();

  items.forEach((item) => {
    const docId = item.id;
    const publishedRef = firestore
        .collection(CENTRAL_NEXT_STEPS_COLLECTION_PATH)
        .doc(docId);
    const nextPayload = {
      title: item.title,
      description: item.description,
      button_text: item.button_text,
      button_url: item.button_url,
      sort: item.sort,
      active: item.active,
    };

    batch.set(
        publishedRef,
        withPreviewPublishMetadata_(
            nextPayload,
            existingById.get(docId) || {},
            publisher,
        ),
    );
    nextIds.add(docId);
  });

  publishedSnapshot.docs.forEach((docSnapshot) => {
    if (!nextIds.has(docSnapshot.id)) {
      batch.delete(docSnapshot.ref);
    }
  });
  batch.set(
      metaRef,
      buildPreviewListOverrideStatePayload_(items.length, publisher),
      {merge: true},
  );

  await batch.commit();

  return items.length ? {
    itemCount: items.length,
    message: "Next Steps published.",
  } : {
    itemCount: 0,
    message:
      "Next Steps were cleared. The Next Steps section will stay hidden until you add items again.",
  };
}

async function publishPreviewQuickLinksPayload_(payload, publisher) {
  const items = Array.isArray(payload && payload.items) ?
    payload.items :
    [];
  const metaRef = firestore.doc(CENTRAL_QUICK_LINKS_META_DOC_PATH);
  const publishedSnapshot = await firestore
      .collection(CENTRAL_QUICK_LINKS_COLLECTION_PATH)
      .get();
  const existingById = new Map();

  publishedSnapshot.docs.forEach((docSnapshot) => {
    existingById.set(docSnapshot.id, docSnapshot.data() || {});
  });

  const batch = firestore.batch();
  const nextIds = new Set();

  items.forEach((item) => {
    const docId = item.id;
    const publishedRef = firestore
        .collection(CENTRAL_QUICK_LINKS_COLLECTION_PATH)
        .doc(docId);
    const nextPayload = {
      title: item.title,
      url: item.url,
      sort: item.sort,
      active: item.active,
      sunday_only: !!item.sunday_only,
    };

    batch.set(
        publishedRef,
        withPreviewPublishMetadata_(
            nextPayload,
            existingById.get(docId) || {},
            publisher,
        ),
    );
    nextIds.add(docId);
  });

  publishedSnapshot.docs.forEach((docSnapshot) => {
    if (!nextIds.has(docSnapshot.id)) {
      batch.delete(docSnapshot.ref);
    }
  });
  batch.set(
      metaRef,
      buildPreviewListOverrideStatePayload_(items.length, publisher),
      {merge: true},
  );

  await batch.commit();

  return items.length ? {
    itemCount: items.length,
    message: "Quick links published.",
  } : {
    itemCount: 0,
    message:
      "Quick Links were cleared. The Quick Links section will stay hidden until you add items again.",
  };
}

function buildChangeRequestSummary_(section, operation, payload) {
  if (section === "hubSettings") {
    return [
      "Homepage",
      String(
          payload.hero_heading ||
          payload.site_title ||
          ((
            Array.isArray(payload.homepage_modules) &&
            payload.homepage_modules.length
          ) ?
            "module layout update" :
            "content update"),
      ).trim(),
    ].join(": ");
  }

  if (section === "hubSunday") {
    return [
      "Sunday Mode",
      String(
          payload.sunday_heading ||
          payload.sunday_eyebrow ||
          ((
            Array.isArray(payload.sunday_modules) &&
            payload.sunday_modules.length
          ) ?
            "module layout update" :
            "content update"),
      ).trim(),
      ].join(": ");
  }

  if (section === "settingsSunday") {
    return "Settings: operational Sunday controls update";
  }

  if (section === "integrations") {
    return "Integrations: connected service settings update";
  }

  if (section === "thisSunday") {
    return [
      "Sunday",
      String(
          payload.sermon_title ||
          payload.series ||
          payload.date ||
          "content update",
      ).trim(),
    ].join(": ");
  }

  if (section === "statusBanner") {
    return operation === "hide" ?
      "Status Banner: hide the current banner" :
      [
        "Status Banner",
        String(payload.title || "content update").trim(),
      ].join(": ");
  }

  if (section === "campaigns") {
    const count = Array.isArray(payload && payload.items) ?
      payload.items.length :
      0;
    return "Campaigns: replace list with " +
      String(count) +
      " " +
      getCountLabel_(count, "campaign", "campaigns");
  }

  if (section === "nextSteps") {
    const count = Array.isArray(payload && payload.items) ?
      payload.items.length :
      0;
    return "Next Steps: replace list with " +
      String(count) +
      " " +
      getCountLabel_(count, "next step", "next steps");
  }

  if (section === "serveNeeds") {
    const count = Array.isArray(payload && payload.items) ?
      payload.items.length :
      0;
    return "Serve Needs: replace list with " +
      String(count) +
      " " +
      getCountLabel_(count, "need", "needs");
  }

  if (section === "resources") {
    const count = Array.isArray(payload && payload.items) ?
      payload.items.length :
      0;
    return "Resources: replace list with " +
      String(count) +
      " " +
      getCountLabel_(count, "resource", "resources");
  }

  if (section === "events") {
    const action = String(payload && payload.action || "upsert");
    const item = payload && payload.item || {};
    const title = String(
        item.title ||
        item.planning_center_instance_id ||
        "event details",
    ).trim();
    return action === "delete" ?
      "Events: reset " + title + " to Planning Center" :
      "Events: update " + title;
  }

  if (section === "roomRules") {
    const count = Array.isArray(payload && payload.items) ?
      payload.items.length :
      0;
    return "Room Rules: replace list with " +
      String(count) +
      " " +
      getCountLabel_(count, "rule", "rules");
  }

  if (section === "quickLinks") {
    const count = Array.isArray(payload && payload.items) ?
      payload.items.length :
      0;
    return "Quick Links: replace list with " +
      String(count) +
      " " +
      getCountLabel_(count, "link", "links");
  }

  return getPreviewSectionLabel_(section) + ": content update";
}

async function buildChangeRequestMetadata_(section, operation, payload, requestBody) {
  if (section === "campaigns") {
    try {
      const submittedBaselineItems =
        getSubmittedBaselineItems_(section, requestBody);
      const submittedChangeSet = getSubmittedCampaignsChangeSet_(
          requestBody,
          submittedBaselineItems || [],
          payload,
      );

      if (submittedChangeSet) {
        const baselineItems = submittedBaselineItems || [];
        const breakdown = summarizeCampaignsSubmittedChangeSet_(
            baselineItems,
            submittedChangeSet,
        );

        return {
          summary: buildCampaignsChangeRequestSummary_(breakdown),
          requestFields: {
            campaignsBaselineHash: createCampaignsComparisonHash_(
                baselineItems,
            ),
            campaignsBaselineItems: baselineItems,
            campaignsChangeBreakdown: breakdown,
            campaignsChangeSet: submittedChangeSet,
          },
        };
      }

      const currentItems = submittedBaselineItems ||
        await getCurrentCampaignsBaselineItems_();
      const proposedItems = normalizeCampaignsComparisonItems_(
          payload && payload.items,
      );
      const breakdown = summarizeCampaignsChangeSet_(
          currentItems,
          proposedItems,
      );

      return {
        summary: buildCampaignsChangeRequestSummary_(breakdown),
        requestFields: {
          campaignsBaselineHash: createCampaignsComparisonHash_(currentItems),
          campaignsBaselineItems: currentItems,
          campaignsChangeBreakdown: breakdown,
          campaignsChangeSet: computeCampaignsChangeSet_(
              currentItems,
              proposedItems,
          ),
        },
      };
    } catch (error) {
      console.error("Campaigns change request metadata failed.", error);
      throw createChangeRequestError_(
          "invalid-payload",
          "Campaigns could not be prepared for approval. Reload Campaigns and submit the request again.",
      );
    }
  }

  if (section === "nextSteps") {
    try {
      const submittedBaselineItems =
        getSubmittedBaselineItems_(section, requestBody);
      const submittedChangeSet = getSubmittedNextStepsChangeSet_(
          requestBody,
          submittedBaselineItems || [],
          payload,
      );

      if (submittedChangeSet) {
        const baselineItems = submittedBaselineItems || [];
        const breakdown = summarizeNextStepsSubmittedChangeSet_(
            baselineItems,
            submittedChangeSet,
        );

        return {
          summary: buildNextStepsChangeRequestSummary_(breakdown),
          requestFields: {
            nextStepsBaselineHash: createNextStepsComparisonHash_(
                baselineItems,
            ),
            nextStepsBaselineItems: baselineItems,
            nextStepsChangeBreakdown: breakdown,
            nextStepsChangeSet: submittedChangeSet,
          },
        };
      }

      const currentItems = submittedBaselineItems ||
        await getCurrentNextStepsBaselineItems_();
      const proposedItems = normalizeNextStepsComparisonItems_(
          payload && payload.items,
      );
      const breakdown = summarizeNextStepsChangeSet_(
          currentItems,
          proposedItems,
      );

      return {
        summary: buildNextStepsChangeRequestSummary_(breakdown),
        requestFields: {
          nextStepsBaselineHash: createNextStepsComparisonHash_(currentItems),
          nextStepsBaselineItems: currentItems,
          nextStepsChangeBreakdown: breakdown,
          nextStepsChangeSet: computeNextStepsChangeSet_(
              currentItems,
              proposedItems,
          ),
        },
      };
    } catch (error) {
      console.error("Next Steps change request metadata failed.", error);
      throw createChangeRequestError_(
          "invalid-payload",
          "Next Steps could not be prepared for approval. Reload Next Steps and submit the request again.",
      );
    }
  }

  if (section === "serveNeeds") {
    try {
      const submittedBaselineItems =
        getSubmittedBaselineItems_(section, requestBody);
      const submittedChangeSet = getSubmittedServeNeedsChangeSet_(
          requestBody,
          submittedBaselineItems || [],
          payload,
      );

      if (submittedChangeSet) {
        const baselineItems = submittedBaselineItems || [];
        const breakdown = summarizeServeNeedsSubmittedChangeSet_(
            baselineItems,
            submittedChangeSet,
        );

        return {
          summary: buildServeNeedsChangeRequestSummary_(breakdown),
          requestFields: {
            serveNeedsBaselineHash: createServeNeedsComparisonHash_(
                baselineItems,
            ),
            serveNeedsBaselineItems: baselineItems,
            serveNeedsChangeBreakdown: breakdown,
            serveNeedsChangeSet: submittedChangeSet,
          },
        };
      }

      const currentItems = submittedBaselineItems ||
        await getCurrentServeNeedsBaselineItems_();
      const proposedItems = normalizeServeNeedsComparisonItems_(
          payload && payload.items,
      );
      const breakdown = summarizeServeNeedsChangeSet_(
          currentItems,
          proposedItems,
      );

      return {
        summary: buildServeNeedsChangeRequestSummary_(breakdown),
        requestFields: {
          serveNeedsBaselineHash: createServeNeedsComparisonHash_(currentItems),
          serveNeedsBaselineItems: currentItems,
          serveNeedsChangeBreakdown: breakdown,
          serveNeedsChangeSet: computeServeNeedsChangeSet_(
              currentItems,
              proposedItems,
          ),
        },
      };
    } catch (error) {
      console.error("Serve Needs change request metadata failed.", error);
      throw createChangeRequestError_(
          "invalid-payload",
          "Serve Needs could not be prepared for approval. Reload Serve Needs and submit the request again.",
      );
    }
  }

  if (section === "resources") {
    try {
      const submittedBaselineItems =
        getSubmittedBaselineItems_(section, requestBody);
      const submittedChangeSet = getSubmittedResourcesChangeSet_(
          requestBody,
          submittedBaselineItems || [],
          payload,
      );

      if (submittedChangeSet) {
        const baselineItems = submittedBaselineItems || [];
        const breakdown = summarizeResourcesSubmittedChangeSet_(
            baselineItems,
            submittedChangeSet,
        );

        return {
          summary: buildResourcesChangeRequestSummary_(breakdown),
          requestFields: {
            resourcesBaselineHash: createResourcesComparisonHash_(
                baselineItems,
            ),
            resourcesBaselineItems: baselineItems,
            resourcesChangeBreakdown: breakdown,
            resourcesChangeSet: submittedChangeSet,
          },
        };
      }

      const currentItems = submittedBaselineItems ||
        await getCurrentResourcesBaselineItems_();
      const proposedItems = normalizeResourcesComparisonItems_(
          payload && payload.items,
      );
      const breakdown = summarizeResourcesChangeSet_(
          currentItems,
          proposedItems,
      );

      return {
        summary: buildResourcesChangeRequestSummary_(breakdown),
        requestFields: {
          resourcesBaselineHash: createResourcesComparisonHash_(currentItems),
          resourcesBaselineItems: currentItems,
          resourcesChangeBreakdown: breakdown,
          resourcesChangeSet: computeResourcesChangeSet_(
              currentItems,
              proposedItems,
          ),
        },
      };
    } catch (error) {
      console.error("Resources change request metadata failed.", error);
      return {
        summary: buildChangeRequestSummary_(section, operation, payload),
        requestFields: {},
      };
    }
  }

  if (section === "roomRules") {
    try {
      const submittedBaselineItems =
        getSubmittedBaselineItems_(section, requestBody);
      const submittedChangeSet = getSubmittedRoomRulesChangeSet_(
          requestBody,
          submittedBaselineItems || [],
          payload,
      );

      if (submittedChangeSet) {
        const baselineItems = submittedBaselineItems || [];
        const breakdown = summarizeRoomRulesSubmittedChangeSet_(
            baselineItems,
            submittedChangeSet,
        );

        return {
          summary: buildRoomRulesChangeRequestSummary_(breakdown),
          requestFields: {
            roomRulesBaselineHash: createRoomRulesComparisonHash_(
                baselineItems,
            ),
            roomRulesBaselineItems: baselineItems,
            roomRulesChangeBreakdown: breakdown,
            roomRulesChangeSet: submittedChangeSet,
          },
        };
      }

      const currentItems = submittedBaselineItems ||
        await getCurrentRoomRulesBaselineItems_();
      const proposedItems = normalizeRoomRulesComparisonItems_(
          payload && payload.items,
      );
      const breakdown = summarizeRoomRulesChangeSet_(
          currentItems,
          proposedItems,
      );

      return {
        summary: buildRoomRulesChangeRequestSummary_(breakdown),
        requestFields: {
          roomRulesBaselineHash: createRoomRulesComparisonHash_(currentItems),
          roomRulesBaselineItems: currentItems,
          roomRulesChangeBreakdown: breakdown,
          roomRulesChangeSet: computeRoomRulesChangeSet_(
              currentItems,
              proposedItems,
          ),
        },
      };
    } catch (error) {
      console.error("Room Rules change request metadata failed.", error);
      throw createChangeRequestError_(
          "invalid-payload",
          "Room Rules could not be prepared for approval. Reload Settings and submit the request again.",
      );
    }
  }

  if (section !== "quickLinks") {
    return {
      summary: buildChangeRequestSummary_(section, operation, payload),
      requestFields: {},
    };
  }

  try {
    const submittedBaselineItems =
      getSubmittedBaselineItems_(section, requestBody);
    const submittedChangeSet = getSubmittedQuickLinksChangeSet_(
        requestBody,
        submittedBaselineItems || [],
        payload,
    );

    if (submittedChangeSet) {
      const baselineItems = submittedBaselineItems || [];
      const breakdown = summarizeQuickLinksSubmittedChangeSet_(
          baselineItems,
          submittedChangeSet,
      );

      return {
        summary: buildQuickLinksChangeRequestSummary_(breakdown),
        requestFields: {
          quickLinksBaselineHash: createQuickLinksComparisonHash_(
              baselineItems,
          ),
          quickLinksBaselineItems: baselineItems,
          quickLinksChangeBreakdown: breakdown,
          quickLinksChangeSet: submittedChangeSet,
        },
      };
    }

    const currentItems = submittedBaselineItems ||
      await getCurrentQuickLinksBaselineItems_();
    const proposedItems = normalizeQuickLinksComparisonItems_(
        payload && payload.items,
    );
    const breakdown = summarizeQuickLinksChangeSet_(
        currentItems,
        proposedItems,
    );

    return {
      summary: buildQuickLinksChangeRequestSummary_(breakdown),
      requestFields: {
        quickLinksBaselineHash: createQuickLinksComparisonHash_(currentItems),
        quickLinksBaselineItems: currentItems,
        quickLinksChangeBreakdown: breakdown,
        quickLinksChangeSet: computeQuickLinksChangeSet_(
            currentItems,
            proposedItems,
        ),
      },
    };
  } catch (error) {
    console.error("Quick-links change request metadata failed.", error);
    return {
      summary: buildChangeRequestSummary_(section, operation, payload),
      requestFields: {},
    };
  }
}

async function assertChangeRequestStillApprovable_(requestData) {
  const section = String(requestData && requestData.section || "").trim();

  if (section === "campaigns") {
    const baselineHash = String(
        requestData && requestData.campaignsBaselineHash || "",
    ).trim();

    if (!baselineHash) {
      return;
    }

    const currentItems = await getCurrentCampaignsBaselineItems_();
    const currentHash = createCampaignsComparisonHash_(currentItems);

    if (currentHash !== baselineHash) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Campaigns changed after this request was submitted. Reload Campaigns and submit a fresh request so you do not overwrite newer edits.",
      );
    }
    return;
  }

  if (section === "nextSteps") {
    const baselineHash = String(
        requestData && requestData.nextStepsBaselineHash || "",
    ).trim();

    if (!baselineHash) {
      return;
    }

    const currentItems = await getCurrentNextStepsBaselineItems_();
    const currentHash = createNextStepsComparisonHash_(currentItems);

    if (currentHash !== baselineHash) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Next Steps changed after this request was submitted. Reload Next Steps and submit a fresh request so you do not overwrite newer edits.",
      );
    }
    return;
  }

  if (section === "serveNeeds") {
    const baselineHash = String(
        requestData && requestData.serveNeedsBaselineHash || "",
    ).trim();

    if (!baselineHash) {
      return;
    }

    const currentItems = await getCurrentServeNeedsBaselineItems_();
    const currentHash = createServeNeedsComparisonHash_(currentItems);

    if (currentHash !== baselineHash) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Serve Needs changed after this request was submitted. Reload Serve Needs and submit a fresh request so you do not overwrite newer edits.",
      );
    }
    return;
  }

  if (section === "resources") {
    const baselineHash = String(
        requestData && requestData.resourcesBaselineHash || "",
    ).trim();

    if (!baselineHash) {
      return;
    }

    const currentItems = await getCurrentResourcesBaselineItems_();
    const currentHash = createResourcesComparisonHash_(currentItems);

    if (currentHash !== baselineHash) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Resources changed after this request was submitted. Reload Resources and submit a fresh request so you do not overwrite newer edits.",
      );
    }
    return;
  }

  if (section === "roomRules") {
    const baselineHash = String(
        requestData && requestData.roomRulesBaselineHash || "",
    ).trim();

    if (!baselineHash) {
      return;
    }

    const currentItems = await getCurrentRoomRulesBaselineItems_();
    const currentHash = createRoomRulesComparisonHash_(currentItems);

    if (currentHash !== baselineHash) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Room Rules changed after this request was submitted. Reload Settings and submit a fresh request so you do not overwrite newer edits.",
      );
    }
    return;
  }

  if (section !== "quickLinks") {
    return;
  }

  const baselineHash = String(
      requestData && requestData.quickLinksBaselineHash || "",
  ).trim();

  if (!baselineHash) {
    return;
  }

  const currentItems = await getCurrentQuickLinksBaselineItems_();
  const currentHash = createQuickLinksComparisonHash_(currentItems);

  if (currentHash !== baselineHash) {
    throw createChangeRequestError_(
        "change-request-conflict",
        "Quick Links changed after this request was submitted. Reload Quick Links and submit a fresh request so you do not overwrite newer edits.",
    );
  }
}

async function resolveChangeRequestPayloadForApproval_(requestData) {
  const section = String(requestData && requestData.section || "").trim();
  const operation = normalizePreviewPublishOperation_(
      requestData && requestData.operation,
  );
  const payload = requestData && requestData.payload || {};

  if (section === "campaigns" && operation === "publish") {
    return resolveCampaignsApprovalPayload_(requestData);
  }

  if (section === "nextSteps" && operation === "publish") {
    return resolveNextStepsApprovalPayload_(requestData);
  }

  if (section === "serveNeeds" && operation === "publish") {
    return resolveServeNeedsApprovalPayload_(requestData);
  }

  if (section === "resources" && operation === "publish") {
    return resolveResourcesApprovalPayload_(requestData);
  }

  if (section === "roomRules" && operation === "publish") {
    return resolveRoomRulesApprovalPayload_(requestData);
  }

  if (section !== "quickLinks" || operation !== "publish") {
    return payload;
  }

  return resolveQuickLinksApprovalPayload_(requestData);
}

async function resolveDirectPreviewPublishPayload_(section, requestBody, payload) {
  const baselineItems = getSubmittedBaselineItems_(section, requestBody);
  if (!baselineItems) {
    return payload;
  }

  if (section === "campaigns") {
    const changeSet = getSubmittedCampaignsChangeSet_(
        requestBody,
        baselineItems,
        payload,
    );
    if (!changeSet) {
      return payload;
    }

    return {
      items: applyCampaignsChangeSet_(
          baselineItems,
          changeSet,
          await getCurrentCampaignsBaselineItems_(),
      ),
    };
  }

  if (section === "nextSteps") {
    const changeSet = getSubmittedNextStepsChangeSet_(
        requestBody,
        baselineItems,
        payload,
    );
    if (!changeSet) {
      return payload;
    }

    return {
      items: applyNextStepsChangeSet_(
          baselineItems,
          changeSet,
          await getCurrentNextStepsBaselineItems_(),
      ),
    };
  }

  if (section === "serveNeeds") {
    const changeSet = getSubmittedServeNeedsChangeSet_(
        requestBody,
        baselineItems,
        payload,
    );
    if (!changeSet) {
      return payload;
    }

    return {
      items: applyServeNeedsChangeSet_(
          baselineItems,
          changeSet,
          await getCurrentServeNeedsBaselineItems_(),
      ),
    };
  }

  if (section === "resources") {
    const changeSet = getSubmittedResourcesChangeSet_(
        requestBody,
        baselineItems,
        payload,
    );
    if (!changeSet) {
      return payload;
    }

    return {
      items: applyResourcesChangeSet_(
          baselineItems,
          changeSet,
          await getCurrentResourcesBaselineItems_(),
      ),
    };
  }

  if (section === "roomRules") {
    const changeSet = getSubmittedRoomRulesChangeSet_(
        requestBody,
        baselineItems,
        payload,
    );
    if (!changeSet) {
      return payload;
    }

    return {
      items: applyRoomRulesChangeSet_(
          baselineItems,
          changeSet,
          await getCurrentRoomRulesBaselineItems_(),
      ),
    };
  }

  if (section === "quickLinks") {
    const changeSet = getSubmittedQuickLinksChangeSet_(
        requestBody,
        baselineItems,
        payload,
    );
    if (!changeSet) {
      return payload;
    }

    return {
      items: applyQuickLinksChangeSet_(
          baselineItems,
          changeSet,
          await getCurrentQuickLinksBaselineItems_(),
      ),
    };
  }

  return payload;
}

async function resolveCampaignsApprovalPayload_(requestData) {
  const rawBaselineItems = requestData && requestData.campaignsBaselineItems;
  const baselineHash = String(
      requestData && requestData.campaignsBaselineHash || "",
  ).trim();
  const hasBaselineItems = Array.isArray(rawBaselineItems);
  const baselineItems = normalizeCampaignsComparisonItems_(rawBaselineItems);

  if (!baselineHash || !hasBaselineItems) {
    throw createChangeRequestError_(
        "change-request-conflict",
      "This Campaigns request is missing the merge-safe approval metadata. Please reload Campaigns and submit a fresh request so nothing gets overwritten.",
    );
  }

  const proposedItems = normalizeCampaignsComparisonItems_(
      requestData &&
      requestData.payload &&
      requestData.payload.items,
  );
  const changeSet = normalizeCampaignsChangeSet_(
      requestData && requestData.campaignsChangeSet,
      baselineItems,
      proposedItems,
  );
  const currentItems = await getCurrentCampaignsBaselineItems_();
  const mergedItems = applyCampaignsChangeSet_(
      baselineItems,
      changeSet,
      currentItems,
  );

  return {
    items: mergedItems,
  };
}

async function resolveNextStepsApprovalPayload_(requestData) {
  const rawBaselineItems = requestData && requestData.nextStepsBaselineItems;
  const baselineHash = String(
      requestData && requestData.nextStepsBaselineHash || "",
  ).trim();
  const hasBaselineItems = Array.isArray(rawBaselineItems);
  const baselineItems = normalizeNextStepsComparisonItems_(rawBaselineItems);

  if (!baselineHash || !hasBaselineItems) {
    throw createChangeRequestError_(
        "change-request-conflict",
      "This Next Steps request is missing the merge-safe approval metadata. Please reload Next Steps and submit a fresh request so nothing gets overwritten.",
    );
  }

  const proposedItems = normalizeNextStepsComparisonItems_(
      requestData &&
      requestData.payload &&
      requestData.payload.items,
  );
  const changeSet = normalizeNextStepsChangeSet_(
      requestData && requestData.nextStepsChangeSet,
      baselineItems,
      proposedItems,
  );
  const currentItems = await getCurrentNextStepsBaselineItems_();
  const mergedItems = applyNextStepsChangeSet_(
      baselineItems,
      changeSet,
      currentItems,
  );

  return {
    items: mergedItems,
  };
}

async function resolveServeNeedsApprovalPayload_(requestData) {
  const rawBaselineItems = requestData && requestData.serveNeedsBaselineItems;
  const baselineHash = String(
      requestData && requestData.serveNeedsBaselineHash || "",
  ).trim();
  const hasBaselineItems = Array.isArray(rawBaselineItems);
  const baselineItems = normalizeServeNeedsComparisonItems_(rawBaselineItems);

  if (!baselineHash || !hasBaselineItems) {
    throw createChangeRequestError_(
        "change-request-conflict",
        "This Serve Needs request is missing the merge-safe approval metadata. Please reload Serve Needs and submit a fresh request so nothing gets overwritten.",
    );
  }

  const proposedItems = normalizeServeNeedsComparisonItems_(
      requestData &&
      requestData.payload &&
      requestData.payload.items,
  );
  const changeSet = normalizeServeNeedsChangeSet_(
      requestData && requestData.serveNeedsChangeSet,
      baselineItems,
      proposedItems,
  );
  const currentItems = await getCurrentServeNeedsBaselineItems_();
  const mergedItems = applyServeNeedsChangeSet_(
      baselineItems,
      changeSet,
      currentItems,
  );

  return {
    items: mergedItems,
  };
}

async function resolveRoomRulesApprovalPayload_(requestData) {
  const rawBaselineItems = requestData && requestData.roomRulesBaselineItems;
  const baselineHash = String(
      requestData && requestData.roomRulesBaselineHash || "",
  ).trim();
  const hasBaselineItems = Array.isArray(rawBaselineItems);
  const baselineItems = normalizeRoomRulesComparisonItems_(rawBaselineItems);

  if (!baselineHash || !hasBaselineItems) {
    throw createChangeRequestError_(
        "change-request-conflict",
        "This Room Rules request is missing the merge-safe approval metadata. Please reload Settings and submit a fresh request so nothing gets overwritten.",
    );
  }

  const proposedItems = normalizeRoomRulesComparisonItems_(
      requestData &&
      requestData.payload &&
      requestData.payload.items,
  );
  const changeSet = normalizeRoomRulesChangeSet_(
      requestData && requestData.roomRulesChangeSet,
      baselineItems,
      proposedItems,
  );
  const currentItems = await getCurrentRoomRulesBaselineItems_();
  const mergedItems = applyRoomRulesChangeSet_(
      baselineItems,
      changeSet,
      currentItems,
  );

  return {
    items: mergedItems,
  };
}

async function resolveResourcesApprovalPayload_(requestData) {
  const rawBaselineItems = requestData && requestData.resourcesBaselineItems;
  const baselineHash = String(
      requestData && requestData.resourcesBaselineHash || "",
  ).trim();
  const hasBaselineItems = Array.isArray(rawBaselineItems);
  const baselineItems = normalizeResourcesComparisonItems_(rawBaselineItems);

  if (!baselineHash || !hasBaselineItems) {
    throw createChangeRequestError_(
        "change-request-conflict",
        "This Resources request is missing the merge-safe approval metadata. Please reload Resources and submit a fresh request so nothing gets overwritten.",
    );
  }

  const proposedItems = normalizeResourcesComparisonItems_(
      requestData &&
      requestData.payload &&
      requestData.payload.items,
  );
  const changeSet = normalizeResourcesChangeSet_(
      requestData && requestData.resourcesChangeSet,
      baselineItems,
      proposedItems,
  );
  const currentItems = await getCurrentResourcesBaselineItems_();
  const mergedItems = applyResourcesChangeSet_(
      baselineItems,
      changeSet,
      currentItems,
  );

  return {
    items: mergedItems,
  };
}

async function getCurrentListBaselineItems_(config) {
  const publishedSnapshot = await firestore.collection(config.collectionPath).get();

  if (publishedSnapshot.empty) {
    return config.normalizeItems([]);
  }

  return config.normalizeItems(
      publishedSnapshot.docs.map((docSnapshot) => {
        return {
          id: docSnapshot.id,
          ...(docSnapshot.data() || {}),
        };
      }),
  );
}

async function getCurrentCampaignsBaselineItems_() {
  return getCurrentListBaselineItems_({
    collectionPath: CENTRAL_CAMPAIGNS_COLLECTION_PATH,
    normalizeItems: normalizeCampaignsComparisonItems_,
  });
}

function normalizeCampaignsComparisonItems_(items) {
  return (Array.isArray(items) ? items : [])
      .map((item, index) => normalizeCampaignComparisonItem_(item, index))
      .sort(sortCampaignsComparisonItems_);
}

function normalizeCampaignsChangeSet_(changeSet, baselineItems, proposedItems) {
  const source = changeSet && typeof changeSet === "object" ?
    changeSet :
    computeCampaignsChangeSet_(
        baselineItems || [],
        proposedItems || [],
    );

  return {
    upsertItems: normalizeCampaignsComparisonItems_(
        source && source.upsertItems,
    ),
    removeIds: (Array.isArray(source && source.removeIds) ?
      source.removeIds :
      [])
        .map((value) => String(value || "").trim())
        .filter(Boolean)
        .sort(),
  };
}

function normalizeCampaignComparisonItem_(item, index) {
  const source = item || {};
  const hasActiveValue = Object.prototype.hasOwnProperty.call(source, "active");
  const ongoing = getNormalizedCampaignOngoingValue_(source);
  const actionType = normalizeCampaignActionType(source);

  return {
    id: normalizeCampaignPublishDocId_(source.id, index),
    title: trimFirestoreStringValue_(source.title),
    description: trimFirestoreStringValue_(source.description),
    button_text: trimFirestoreStringValue_(source.button_text),
    button_url: actionType === CAMPAIGN_ACTION_CONTACT ? "" :
      trimFirestoreStringValue_(source.button_url),
    action_type: actionType,
    contact_email: actionType === CAMPAIGN_ACTION_CONTACT ?
      trimFirestoreStringValue_(source.contact_email).toLowerCase() :
      "",
    ongoing: ongoing,
    start_date: ongoing ? "" : normalizeCampaignDateValue_(source.start_date),
    end_date: ongoing ? "" : normalizeCampaignDateValue_(source.end_date),
    sort: normalizeSortValue_(source.sort, 50),
    active: hasActiveValue ? isTruthyValue_(source.active) : true,
  };
}

function summarizeCampaignsChangeSet_(currentItems, proposedItems) {
  const currentById = new Map();
  const proposedById = new Map();
  let added = 0;
  let updated = 0;
  let removed = 0;
  let unchanged = 0;

  currentItems.forEach((item) => {
    currentById.set(item.id, item);
  });
  proposedItems.forEach((item) => {
    proposedById.set(item.id, item);
  });

  proposedById.forEach((item, id) => {
    if (!currentById.has(id)) {
      added += 1;
      return;
    }

    if (areCampaignsComparisonItemsEqual_(currentById.get(id), item)) {
      unchanged += 1;
      return;
    }

    updated += 1;
  });

  currentById.forEach((item, id) => {
    if (!proposedById.has(id)) {
      removed += 1;
    }
  });

  return {
    added: added,
    updated: updated,
    removed: removed,
    unchanged: unchanged,
    currentItemCount: currentItems.length,
    proposedItemCount: proposedItems.length,
  };
}

function computeCampaignsChangeSet_(baselineItems, proposedItems) {
  const baselineById = mapCampaignsComparisonItemsById_(baselineItems);
  const proposedById = mapCampaignsComparisonItemsById_(proposedItems);
  const upsertItems = [];
  const removeIds = [];

  proposedById.forEach((item, id) => {
    const baselineItem = baselineById.get(id) || null;

    if (!baselineItem || !areCampaignsComparisonItemsEqual_(baselineItem, item)) {
      upsertItems.push(item);
    }
  });

  baselineById.forEach((item, id) => {
    if (!proposedById.has(id)) {
      removeIds.push(id);
    }
  });

  return {
    upsertItems: upsertItems.sort(sortCampaignsComparisonItems_),
    removeIds: removeIds.sort(),
  };
}

function applyCampaignsChangeSet_(baselineItems, changeSet, currentItems) {
  const baselineById = mapCampaignsComparisonItemsById_(baselineItems);
  const currentById = mapCampaignsComparisonItemsById_(currentItems);
  const mergedById = new Map(currentById);
  const normalizedChangeSet = normalizeCampaignsChangeSet_(
      changeSet,
      baselineItems,
      [],
  );

  normalizedChangeSet.removeIds.forEach((id) => {
    const baselineItem = baselineById.get(id) || null;
    const currentItem = currentById.get(id) || null;

    if (!baselineItem) {
      if (currentItem) {
        throw createChangeRequestError_(
            "change-request-conflict",
            "Campaigns conflict on \"" +
            getCampaignConflictLabel_(null, currentItem, id) +
            "\". Submit a fresh request so you do not overwrite newer edits.",
        );
      }
      return;
    }

    if (!currentItem) {
      mergedById.delete(id);
      return;
    }

    if (!areCampaignsComparisonItemsEqual_(baselineItem, currentItem)) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Campaigns conflict on \"" +
          getCampaignConflictLabel_(baselineItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    mergedById.delete(id);
  });

  normalizedChangeSet.upsertItems.forEach((proposedItem) => {
    const id = String(proposedItem && proposedItem.id || "").trim();
    const baselineItem = baselineById.get(id) || null;
    const currentItem = currentById.get(id) || null;

    if (!baselineItem) {
      if (currentItem &&
        !areCampaignsComparisonItemsEqual_(proposedItem, currentItem)) {
        throw createChangeRequestError_(
            "change-request-conflict",
            "Campaigns conflict on \"" +
            getCampaignConflictLabel_(proposedItem, currentItem, id) +
            "\". Submit a fresh request so you do not overwrite newer edits.",
        );
      }

      mergedById.set(id, proposedItem);
      return;
    }

    if (!currentItem) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Campaigns conflict on \"" +
          getCampaignConflictLabel_(proposedItem, baselineItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    if (!areCampaignsComparisonItemsEqual_(baselineItem, currentItem) &&
      !areCampaignsComparisonItemsEqual_(proposedItem, currentItem)) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Campaigns conflict on \"" +
          getCampaignConflictLabel_(proposedItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    mergedById.set(id, proposedItem);
  });

  return Array.from(mergedById.values()).sort(sortCampaignsComparisonItems_);
}

function buildCampaignsChangeRequestSummary_(breakdown) {
  const summary = breakdown || {};
  const parts = [];

  if (summary.added > 0) {
    parts.push(
        "add " + String(summary.added) + " " +
        getCountLabel_(summary.added, "campaign", "campaigns"),
    );
  }

  if (summary.updated > 0) {
    parts.push(
        "update " + String(summary.updated) + " " +
        getCountLabel_(summary.updated, "campaign", "campaigns"),
    );
  }

  if (summary.removed > 0) {
    parts.push(
        "remove " + String(summary.removed) + " " +
        getCountLabel_(summary.removed, "campaign", "campaigns"),
    );
  }

  if (!parts.length) {
    return "Campaigns: no changes detected";
  }

  return "Campaigns: " + parts.join(", ");
}

function summarizeCampaignsSubmittedChangeSet_(baselineItems, changeSet) {
  const normalizedBaselineItems = normalizeCampaignsComparisonItems_(
      baselineItems,
  );
  const normalizedChangeSet = normalizeCampaignsChangeSet_(
      changeSet,
      normalizedBaselineItems,
      [],
  );
  const baselineById = mapCampaignsComparisonItemsById_(
      normalizedBaselineItems,
  );
  let added = 0;
  let updated = 0;
  let removed = 0;

  normalizedChangeSet.upsertItems.forEach((item) => {
    const baselineItem = baselineById.get(item.id) || null;

    if (!baselineItem) {
      added += 1;
      return;
    }

    if (!areCampaignsComparisonItemsEqual_(baselineItem, item)) {
      updated += 1;
    }
  });

  normalizedChangeSet.removeIds.forEach((id) => {
    if (baselineById.has(id)) {
      removed += 1;
    }
  });

  return {
    added: added,
    updated: updated,
    removed: removed,
    unchanged: 0,
    currentItemCount: normalizedBaselineItems.length,
    proposedItemCount:
      normalizedBaselineItems.length + added - removed,
  };
}

function createCampaignsComparisonHash_(items) {
  return crypto.createHash("sha256")
      .update(JSON.stringify(normalizeCampaignsComparisonItems_(items)))
      .digest("hex");
}

async function getCurrentNextStepsBaselineItems_() {
  return getCurrentListBaselineItems_({
    collectionPath: CENTRAL_NEXT_STEPS_COLLECTION_PATH,
    normalizeItems: normalizeNextStepsComparisonItems_,
  });
}

function normalizeNextStepsComparisonItems_(items) {
  return (Array.isArray(items) ? items : [])
      .map((item, index) => normalizeNextStepComparisonItem_(item, index))
      .sort(sortNextStepsComparisonItems_);
}

function normalizeNextStepsChangeSet_(changeSet, baselineItems, proposedItems) {
  const source = changeSet && typeof changeSet === "object" ?
    changeSet :
    computeNextStepsChangeSet_(
        baselineItems || [],
        proposedItems || [],
    );

  return {
    upsertItems: normalizeNextStepsComparisonItems_(
        source && source.upsertItems,
    ),
    removeIds: (Array.isArray(source && source.removeIds) ?
      source.removeIds :
      [])
        .map((value) => String(value || "").trim())
        .filter(Boolean)
        .sort(),
  };
}

function normalizeNextStepComparisonItem_(item, index) {
  const source = item || {};
  const hasActiveValue = Object.prototype.hasOwnProperty.call(source, "active");

  return {
    id: normalizeNextStepPublishDocId_(source.id, index),
    title: trimFirestoreStringValue_(source.title),
    description: trimFirestoreStringValue_(source.description),
    button_text: trimFirestoreStringValue_(source.button_text),
    button_url: trimFirestoreStringValue_(source.button_url),
    sort: normalizeSortValue_(source.sort, 50),
    active: hasActiveValue ? isTruthyValue_(source.active) : true,
  };
}

function summarizeNextStepsChangeSet_(currentItems, proposedItems) {
  const currentById = new Map();
  const proposedById = new Map();
  let added = 0;
  let updated = 0;
  let removed = 0;
  let unchanged = 0;

  currentItems.forEach((item) => {
    currentById.set(item.id, item);
  });
  proposedItems.forEach((item) => {
    proposedById.set(item.id, item);
  });

  proposedById.forEach((item, id) => {
    if (!currentById.has(id)) {
      added += 1;
      return;
    }

    if (areNextStepsComparisonItemsEqual_(currentById.get(id), item)) {
      unchanged += 1;
      return;
    }

    updated += 1;
  });

  currentById.forEach((item, id) => {
    if (!proposedById.has(id)) {
      removed += 1;
    }
  });

  return {
    added: added,
    updated: updated,
    removed: removed,
    unchanged: unchanged,
    currentItemCount: currentItems.length,
    proposedItemCount: proposedItems.length,
  };
}

function computeNextStepsChangeSet_(baselineItems, proposedItems) {
  const baselineById = mapNextStepsComparisonItemsById_(baselineItems);
  const proposedById = mapNextStepsComparisonItemsById_(proposedItems);
  const upsertItems = [];
  const removeIds = [];

  proposedById.forEach((item, id) => {
    const baselineItem = baselineById.get(id) || null;

    if (!baselineItem || !areNextStepsComparisonItemsEqual_(baselineItem, item)) {
      upsertItems.push(item);
    }
  });

  baselineById.forEach((item, id) => {
    if (!proposedById.has(id)) {
      removeIds.push(id);
    }
  });

  return {
    upsertItems: upsertItems.sort(sortNextStepsComparisonItems_),
    removeIds: removeIds.sort(),
  };
}

function applyNextStepsChangeSet_(baselineItems, changeSet, currentItems) {
  const baselineById = mapNextStepsComparisonItemsById_(baselineItems);
  const currentById = mapNextStepsComparisonItemsById_(currentItems);
  const mergedById = new Map(currentById);
  const normalizedChangeSet = normalizeNextStepsChangeSet_(
      changeSet,
      baselineItems,
      [],
  );

  normalizedChangeSet.removeIds.forEach((id) => {
    const baselineItem = baselineById.get(id) || null;
    const currentItem = currentById.get(id) || null;

    if (!baselineItem) {
      if (currentItem) {
        throw createChangeRequestError_(
            "change-request-conflict",
            "Next Steps conflict on \"" +
            getNextStepConflictLabel_(null, currentItem, id) +
            "\". Submit a fresh request so you do not overwrite newer edits.",
        );
      }
      return;
    }

    if (!currentItem) {
      mergedById.delete(id);
      return;
    }

    if (!areNextStepsComparisonItemsEqual_(baselineItem, currentItem)) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Next Steps conflict on \"" +
          getNextStepConflictLabel_(baselineItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    mergedById.delete(id);
  });

  normalizedChangeSet.upsertItems.forEach((proposedItem) => {
    const id = String(proposedItem && proposedItem.id || "").trim();
    const baselineItem = baselineById.get(id) || null;
    const currentItem = currentById.get(id) || null;

    if (!baselineItem) {
      if (currentItem &&
        !areNextStepsComparisonItemsEqual_(proposedItem, currentItem)) {
        throw createChangeRequestError_(
            "change-request-conflict",
            "Next Steps conflict on \"" +
            getNextStepConflictLabel_(proposedItem, currentItem, id) +
            "\". Submit a fresh request so you do not overwrite newer edits.",
        );
      }

      mergedById.set(id, proposedItem);
      return;
    }

    if (!currentItem) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Next Steps conflict on \"" +
          getNextStepConflictLabel_(proposedItem, baselineItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    if (!areNextStepsComparisonItemsEqual_(baselineItem, currentItem) &&
      !areNextStepsComparisonItemsEqual_(proposedItem, currentItem)) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Next Steps conflict on \"" +
          getNextStepConflictLabel_(proposedItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    mergedById.set(id, proposedItem);
  });

  return Array.from(mergedById.values()).sort(sortNextStepsComparisonItems_);
}

function getNextStepConflictLabel_(proposedItem, currentItem, fallbackId) {
  return trimFirestoreStringValue_(
      proposedItem && proposedItem.title ||
      currentItem && currentItem.title ||
      fallbackId ||
      "this next step",
  ) || "this next step";
}

function buildNextStepsChangeRequestSummary_(breakdown) {
  const summary = breakdown || {};
  const parts = [];

  if (summary.added > 0) {
    parts.push(
        "add " + String(summary.added) + " " +
        getCountLabel_(summary.added, "next step", "next steps"),
    );
  }

  if (summary.updated > 0) {
    parts.push(
        "update " + String(summary.updated) + " " +
        getCountLabel_(summary.updated, "next step", "next steps"),
    );
  }

  if (summary.removed > 0) {
    parts.push(
        "remove " + String(summary.removed) + " " +
        getCountLabel_(summary.removed, "next step", "next steps"),
    );
  }

  if (!parts.length) {
    return "Next Steps: no changes detected";
  }

  return "Next Steps: " + parts.join(", ");
}

function summarizeNextStepsSubmittedChangeSet_(baselineItems, changeSet) {
  const normalizedBaselineItems = normalizeNextStepsComparisonItems_(
      baselineItems,
  );
  const normalizedChangeSet = normalizeNextStepsChangeSet_(
      changeSet,
      normalizedBaselineItems,
      [],
  );
  const baselineById = mapNextStepsComparisonItemsById_(
      normalizedBaselineItems,
  );
  let added = 0;
  let updated = 0;
  let removed = 0;

  normalizedChangeSet.upsertItems.forEach((item) => {
    const baselineItem = baselineById.get(item.id) || null;

    if (!baselineItem) {
      added += 1;
      return;
    }

    if (!areNextStepsComparisonItemsEqual_(baselineItem, item)) {
      updated += 1;
    }
  });

  normalizedChangeSet.removeIds.forEach((id) => {
    if (baselineById.has(id)) {
      removed += 1;
    }
  });

  return {
    added: added,
    updated: updated,
    removed: removed,
    unchanged: 0,
    currentItemCount: normalizedBaselineItems.length,
    proposedItemCount:
      normalizedBaselineItems.length + added - removed,
  };
}

function createNextStepsComparisonHash_(items) {
  return crypto.createHash("sha256")
      .update(JSON.stringify(normalizeNextStepsComparisonItems_(items)))
      .digest("hex");
}

function normalizeServeNeedPriorityValue_(value) {
  return trimFirestoreStringValue_(value || "normal").toLowerCase() || "normal";
}

async function getCurrentServeNeedsBaselineItems_() {
  return getCurrentListBaselineItems_({
    collectionPath: CENTRAL_SERVE_NEEDS_COLLECTION_PATH,
    normalizeItems: normalizeServeNeedsComparisonItems_,
  });
}

function normalizeServeNeedsComparisonItems_(items) {
  return (Array.isArray(items) ? items : [])
      .map((item, index) => normalizeServeNeedComparisonItem_(item, index))
      .sort(sortServeNeedsComparisonItems_);
}

function normalizeServeNeedsChangeSet_(changeSet, baselineItems, proposedItems) {
  const source = changeSet && typeof changeSet === "object" ?
    changeSet :
    computeServeNeedsChangeSet_(
        baselineItems || [],
        proposedItems || [],
    );

  return {
    upsertItems: normalizeServeNeedsComparisonItems_(
        source && source.upsertItems,
    ),
    removeIds: (Array.isArray(source && source.removeIds) ?
      source.removeIds :
      [])
        .map((value) => String(value || "").trim())
        .filter(Boolean)
        .sort(),
  };
}

function normalizeServeNeedComparisonItem_(item, index) {
  const source = item || {};
  const hasActiveValue = Object.prototype.hasOwnProperty.call(source, "active");

  return {
    id: normalizeServeNeedPublishDocId_(source.id, index),
    need: trimFirestoreStringValue_(source.need || source.title),
    ministry: trimFirestoreStringValue_(source.ministry),
    priority: normalizeServeNeedPriorityValue_(
        source.priority || source.urgency,
    ),
    description: trimFirestoreStringValue_(source.description),
    button_text: trimFirestoreStringValue_(source.button_text),
    contact_email: trimFirestoreStringValue_(
        source.contact_email || source.email,
    ).toLowerCase(),
    sort: normalizeSortValue_(source.sort, 50),
    active: hasActiveValue ? isTruthyValue_(source.active) : true,
  };
}

function summarizeServeNeedsChangeSet_(currentItems, proposedItems) {
  const currentById = new Map();
  const proposedById = new Map();
  let added = 0;
  let updated = 0;
  let removed = 0;
  let unchanged = 0;

  currentItems.forEach((item) => {
    currentById.set(item.id, item);
  });
  proposedItems.forEach((item) => {
    proposedById.set(item.id, item);
  });

  proposedById.forEach((item, id) => {
    if (!currentById.has(id)) {
      added += 1;
      return;
    }

    if (areServeNeedsComparisonItemsEqual_(currentById.get(id), item)) {
      unchanged += 1;
      return;
    }

    updated += 1;
  });

  currentById.forEach((item, id) => {
    if (!proposedById.has(id)) {
      removed += 1;
    }
  });

  return {
    added: added,
    updated: updated,
    removed: removed,
    unchanged: unchanged,
    currentItemCount: currentItems.length,
    proposedItemCount: proposedItems.length,
  };
}

function computeServeNeedsChangeSet_(baselineItems, proposedItems) {
  const baselineById = mapServeNeedsComparisonItemsById_(baselineItems);
  const proposedById = mapServeNeedsComparisonItemsById_(proposedItems);
  const upsertItems = [];
  const removeIds = [];

  proposedById.forEach((item, id) => {
    const baselineItem = baselineById.get(id) || null;

    if (!baselineItem || !areServeNeedsComparisonItemsEqual_(baselineItem, item)) {
      upsertItems.push(item);
    }
  });

  baselineById.forEach((item, id) => {
    if (!proposedById.has(id)) {
      removeIds.push(id);
    }
  });

  return {
    upsertItems: upsertItems.sort(sortServeNeedsComparisonItems_),
    removeIds: removeIds.sort(),
  };
}

function applyServeNeedsChangeSet_(baselineItems, changeSet, currentItems) {
  const baselineById = mapServeNeedsComparisonItemsById_(baselineItems);
  const currentById = mapServeNeedsComparisonItemsById_(currentItems);
  const mergedById = new Map(currentById);
  const normalizedChangeSet = normalizeServeNeedsChangeSet_(
      changeSet,
      baselineItems,
      [],
  );

  normalizedChangeSet.removeIds.forEach((id) => {
    const baselineItem = baselineById.get(id) || null;
    const currentItem = currentById.get(id) || null;

    if (!baselineItem) {
      if (currentItem) {
        throw createChangeRequestError_(
            "change-request-conflict",
            "Serve Needs conflict on \"" +
            getServeNeedConflictLabel_(null, currentItem, id) +
            "\". Submit a fresh request so you do not overwrite newer edits.",
        );
      }
      return;
    }

    if (!currentItem) {
      mergedById.delete(id);
      return;
    }

    if (!areServeNeedsComparisonItemsEqual_(baselineItem, currentItem)) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Serve Needs conflict on \"" +
          getServeNeedConflictLabel_(baselineItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    mergedById.delete(id);
  });

  normalizedChangeSet.upsertItems.forEach((proposedItem) => {
    const id = String(proposedItem && proposedItem.id || "").trim();
    const baselineItem = baselineById.get(id) || null;
    const currentItem = currentById.get(id) || null;

    if (!baselineItem) {
      if (currentItem &&
        !areServeNeedsComparisonItemsEqual_(proposedItem, currentItem)) {
        throw createChangeRequestError_(
            "change-request-conflict",
            "Serve Needs conflict on \"" +
            getServeNeedConflictLabel_(proposedItem, currentItem, id) +
            "\". Submit a fresh request so you do not overwrite newer edits.",
        );
      }

      mergedById.set(id, proposedItem);
      return;
    }

    if (!currentItem) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Serve Needs conflict on \"" +
          getServeNeedConflictLabel_(proposedItem, baselineItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    if (!areServeNeedsComparisonItemsEqual_(baselineItem, currentItem) &&
      !areServeNeedsComparisonItemsEqual_(proposedItem, currentItem)) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Serve Needs conflict on \"" +
          getServeNeedConflictLabel_(proposedItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    mergedById.set(id, proposedItem);
  });

  return Array.from(mergedById.values()).sort(sortServeNeedsComparisonItems_);
}

function buildServeNeedsChangeRequestSummary_(breakdown) {
  const summary = breakdown || {};
  const parts = [];

  if (summary.added > 0) {
    parts.push(
        "add " + String(summary.added) + " " +
        getCountLabel_(summary.added, "need", "needs"),
    );
  }

  if (summary.updated > 0) {
    parts.push(
        "update " + String(summary.updated) + " " +
        getCountLabel_(summary.updated, "need", "needs"),
    );
  }

  if (summary.removed > 0) {
    parts.push(
        "remove " + String(summary.removed) + " " +
        getCountLabel_(summary.removed, "need", "needs"),
    );
  }

  if (!parts.length) {
    return "Serve Needs: no changes detected";
  }

  return "Serve Needs: " + parts.join(", ");
}

function summarizeServeNeedsSubmittedChangeSet_(baselineItems, changeSet) {
  const normalizedBaselineItems = normalizeServeNeedsComparisonItems_(
      baselineItems,
  );
  const normalizedChangeSet = normalizeServeNeedsChangeSet_(
      changeSet,
      normalizedBaselineItems,
      [],
  );
  const baselineById = mapServeNeedsComparisonItemsById_(
      normalizedBaselineItems,
  );
  let added = 0;
  let updated = 0;
  let removed = 0;

  normalizedChangeSet.upsertItems.forEach((item) => {
    const baselineItem = baselineById.get(item.id) || null;

    if (!baselineItem) {
      added += 1;
      return;
    }

    if (!areServeNeedsComparisonItemsEqual_(baselineItem, item)) {
      updated += 1;
    }
  });

  normalizedChangeSet.removeIds.forEach((id) => {
    if (baselineById.has(id)) {
      removed += 1;
    }
  });

  return {
    added: added,
    updated: updated,
    removed: removed,
    unchanged: 0,
    currentItemCount: normalizedBaselineItems.length,
    proposedItemCount:
      normalizedBaselineItems.length + added - removed,
  };
}

function createServeNeedsComparisonHash_(items) {
  return crypto.createHash("sha256")
      .update(JSON.stringify(normalizeServeNeedsComparisonItems_(items)))
      .digest("hex");
}

async function getCurrentResourcesBaselineItems_() {
  return getCurrentListBaselineItems_({
    collectionPath: CENTRAL_RESOURCES_COLLECTION_PATH,
    normalizeItems: normalizeResourcesComparisonItems_,
  });
}

function normalizeResourcesComparisonItems_(items) {
  return (Array.isArray(items) ? items : [])
      .map((item, index) => normalizeResourceComparisonItem_(item, index))
      .sort(sortResourcesComparisonItems_);
}

function normalizeResourcesChangeSet_(changeSet, baselineItems, proposedItems) {
  const source = changeSet && typeof changeSet === "object" ?
    changeSet :
    computeResourcesChangeSet_(
        baselineItems || [],
        proposedItems || [],
    );

  return {
    upsertItems: normalizeResourcesComparisonItems_(
        source && source.upsertItems,
    ),
    removeIds: (Array.isArray(source && source.removeIds) ?
      source.removeIds :
      [])
        .map((value) => String(value || "").trim())
        .filter(Boolean)
        .sort(),
  };
}

function normalizeResourceComparisonItem_(item, index) {
  const source = item || {};
  const hasActiveValue = Object.prototype.hasOwnProperty.call(source, "active");

  return {
    id: normalizeResourcePublishDocId_(source.id, index),
    title: trimFirestoreStringValue_(source.title),
    type: trimFirestoreStringValue_(source.type),
    description: trimFirestoreStringValue_(source.description),
    button_text: trimFirestoreStringValue_(source.button_text),
    button_url: trimFirestoreStringValue_(source.button_url),
    sort: normalizeSortValue_(source.sort, 50),
    active: hasActiveValue ? isTruthyValue_(source.active) : true,
  };
}

function summarizeResourcesChangeSet_(currentItems, proposedItems) {
  const currentById = new Map();
  const proposedById = new Map();
  let added = 0;
  let updated = 0;
  let removed = 0;
  let unchanged = 0;

  currentItems.forEach((item) => {
    currentById.set(item.id, item);
  });
  proposedItems.forEach((item) => {
    proposedById.set(item.id, item);
  });

  proposedById.forEach((item, id) => {
    if (!currentById.has(id)) {
      added += 1;
      return;
    }

    if (areResourcesComparisonItemsEqual_(currentById.get(id), item)) {
      unchanged += 1;
      return;
    }

    updated += 1;
  });

  currentById.forEach((item, id) => {
    if (!proposedById.has(id)) {
      removed += 1;
    }
  });

  return {
    added: added,
    updated: updated,
    removed: removed,
    unchanged: unchanged,
    currentItemCount: currentItems.length,
    proposedItemCount: proposedItems.length,
  };
}

function computeResourcesChangeSet_(baselineItems, proposedItems) {
  const baselineById = mapResourcesComparisonItemsById_(baselineItems);
  const proposedById = mapResourcesComparisonItemsById_(proposedItems);
  const upsertItems = [];
  const removeIds = [];

  proposedById.forEach((item, id) => {
    const baselineItem = baselineById.get(id) || null;

    if (!baselineItem || !areResourcesComparisonItemsEqual_(baselineItem, item)) {
      upsertItems.push(item);
    }
  });

  baselineById.forEach((item, id) => {
    if (!proposedById.has(id)) {
      removeIds.push(id);
    }
  });

  return {
    upsertItems: upsertItems.sort(sortResourcesComparisonItems_),
    removeIds: removeIds.sort(),
  };
}

function mergeResourcesChangeSet_(baselineItems, proposedItems, currentItems) {
  const baselineById = mapResourcesComparisonItemsById_(baselineItems);
  const proposedById = mapResourcesComparisonItemsById_(proposedItems);
  const currentById = mapResourcesComparisonItemsById_(currentItems);
  const allIds = new Set([
    ...baselineById.keys(),
    ...proposedById.keys(),
    ...currentById.keys(),
  ]);
  const mergedItems = [];

  for (const id of allIds) {
    const baselineItem = baselineById.get(id) || null;
    const proposedItem = proposedById.get(id) || null;
    const currentItem = currentById.get(id) || null;
    const mergedItem = mergeResourcesItemChange_(
        id,
        baselineItem,
        proposedItem,
        currentItem,
    );

    if (mergedItem) {
      mergedItems.push(mergedItem);
    }
  }

  return mergedItems.sort(sortResourcesComparisonItems_);
}

function applyResourcesChangeSet_(baselineItems, changeSet, currentItems) {
  const baselineById = mapResourcesComparisonItemsById_(baselineItems);
  const currentById = mapResourcesComparisonItemsById_(currentItems);
  const mergedById = new Map(currentById);
  const normalizedChangeSet = normalizeResourcesChangeSet_(
      changeSet,
      baselineItems,
      [],
  );

  normalizedChangeSet.removeIds.forEach((id) => {
    const baselineItem = baselineById.get(id) || null;
    const currentItem = currentById.get(id) || null;

    if (!baselineItem) {
      if (currentItem) {
        throw createChangeRequestError_(
            "change-request-conflict",
            "Resources conflict on \"" +
            getResourceConflictLabel_(null, currentItem, id) +
            "\". Submit a fresh request so you do not overwrite newer edits.",
        );
      }
      return;
    }

    if (!currentItem) {
      mergedById.delete(id);
      return;
    }

    if (!areResourcesComparisonItemsEqual_(baselineItem, currentItem)) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Resources conflict on \"" +
          getResourceConflictLabel_(baselineItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    mergedById.delete(id);
  });

  normalizedChangeSet.upsertItems.forEach((proposedItem) => {
    const id = String(proposedItem && proposedItem.id || "").trim();
    const baselineItem = baselineById.get(id) || null;
    const currentItem = currentById.get(id) || null;

    if (!baselineItem) {
      if (currentItem &&
        !areResourcesComparisonItemsEqual_(proposedItem, currentItem)) {
        throw createChangeRequestError_(
            "change-request-conflict",
            "Resources conflict on \"" +
            getResourceConflictLabel_(proposedItem, currentItem, id) +
            "\". Submit a fresh request so you do not overwrite newer edits.",
        );
      }

      mergedById.set(id, proposedItem);
      return;
    }

    if (!currentItem) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Resources conflict on \"" +
          getResourceConflictLabel_(proposedItem, baselineItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    if (!areResourcesComparisonItemsEqual_(baselineItem, currentItem) &&
      !areResourcesComparisonItemsEqual_(proposedItem, currentItem)) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Resources conflict on \"" +
          getResourceConflictLabel_(proposedItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    mergedById.set(id, proposedItem);
  });

  return Array.from(mergedById.values()).sort(sortResourcesComparisonItems_);
}

function mergeResourcesItemChange_(id, baselineItem, proposedItem, currentItem) {
  if (!baselineItem) {
    if (proposedItem && currentItem) {
      if (areResourcesComparisonItemsEqual_(proposedItem, currentItem)) {
        return proposedItem;
      }

      throw createChangeRequestError_(
          "change-request-conflict",
          "Resources conflict on \"" +
          getResourceConflictLabel_(proposedItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    return proposedItem || currentItem || null;
  }

  const proposedChanged = !areResourcesItemsEqualOrMissing_(
      baselineItem,
      proposedItem,
  );
  const currentChanged = !areResourcesItemsEqualOrMissing_(
      baselineItem,
      currentItem,
  );

  if (!proposedChanged && !currentChanged) {
    return currentItem || baselineItem;
  }

  if (proposedChanged && !currentChanged) {
    return proposedItem;
  }

  if (!proposedChanged && currentChanged) {
    return currentItem;
  }

  if (areResourcesItemsEqualOrMissing_(proposedItem, currentItem)) {
    return proposedItem || currentItem;
  }

  throw createChangeRequestError_(
      "change-request-conflict",
      "Resources conflict on \"" +
      getResourceConflictLabel_(proposedItem, currentItem, id) +
      "\". Submit a fresh request so you do not overwrite newer edits.",
  );
}

function areResourcesItemsEqualOrMissing_(leftItem, rightItem) {
  if (!leftItem && !rightItem) {
    return true;
  }

  if (!leftItem || !rightItem) {
    return false;
  }

  return areResourcesComparisonItemsEqual_(leftItem, rightItem);
}

function buildResourcesChangeRequestSummary_(breakdown) {
  const summary = breakdown || {};
  const parts = [];

  if (summary.added > 0) {
    parts.push(
        "add " + String(summary.added) + " " +
        getCountLabel_(summary.added, "resource", "resources"),
    );
  }

  if (summary.updated > 0) {
    parts.push(
        "update " + String(summary.updated) + " " +
        getCountLabel_(summary.updated, "resource", "resources"),
    );
  }

  if (summary.removed > 0) {
    parts.push(
        "remove " + String(summary.removed) + " " +
        getCountLabel_(summary.removed, "resource", "resources"),
    );
  }

  if (!parts.length) {
    return "Resources: no changes detected";
  }

  return "Resources: " + parts.join(", ");
}

function summarizeResourcesSubmittedChangeSet_(baselineItems, changeSet) {
  const normalizedBaselineItems = normalizeResourcesComparisonItems_(
      baselineItems,
  );
  const normalizedChangeSet = normalizeResourcesChangeSet_(
      changeSet,
      normalizedBaselineItems,
      [],
  );
  const baselineById = mapResourcesComparisonItemsById_(
      normalizedBaselineItems,
  );
  let added = 0;
  let updated = 0;
  let removed = 0;

  normalizedChangeSet.upsertItems.forEach((item) => {
    const baselineItem = baselineById.get(item.id) || null;

    if (!baselineItem) {
      added += 1;
      return;
    }

    if (!areResourcesComparisonItemsEqual_(baselineItem, item)) {
      updated += 1;
    }
  });

  normalizedChangeSet.removeIds.forEach((id) => {
    if (baselineById.has(id)) {
      removed += 1;
    }
  });

  return {
    added: added,
    updated: updated,
    removed: removed,
    unchanged: 0,
    currentItemCount: normalizedBaselineItems.length,
    proposedItemCount:
      normalizedBaselineItems.length + added - removed,
  };
}

function createResourcesComparisonHash_(items) {
  return crypto.createHash("sha256")
      .update(JSON.stringify(normalizeResourcesComparisonItems_(items)))
      .digest("hex");
}

async function getCurrentRoomRulesBaselineItems_() {
  const roomRulesOverride = await getFirestoreRoomRulesOverride_();
  const effectiveItems = resolveEffectiveRoomRulesBaseline(
      roomRulesOverride,
      getDefaultCentralRoomRules_(),
  );

  return normalizeRoomRulesComparisonItems_(effectiveItems);
}

function normalizeRoomRulesComparisonItems_(items) {
  return (Array.isArray(items) ? items : [])
      .map((item, index) => normalizeRoomRuleComparisonItem_(item, index))
      .sort(sortRoomRulesComparisonItems_);
}

function normalizeRoomRulesChangeSet_(changeSet, baselineItems, proposedItems) {
  const source = changeSet && typeof changeSet === "object" ?
    changeSet :
    computeRoomRulesChangeSet_(
        baselineItems || [],
        proposedItems || [],
    );

  return {
    upsertItems: normalizeRoomRulesComparisonItems_(
        source && source.upsertItems,
    ),
    removeIds: (Array.isArray(source && source.removeIds) ?
      source.removeIds :
      [])
        .map((value) => String(value || "").trim())
        .filter(Boolean)
        .sort(),
  };
}

function normalizeRoomRuleComparisonItem_(item, index) {
  const source = item || {};
  const hasActiveValue = Object.prototype.hasOwnProperty.call(source, "active");

  return {
    id: normalizeRoomRulePublishDocId_(source.id, index),
    match_type: normalizeRoomRuleMatchType_(source.match_type),
    match_text: trimFirestoreStringValue_(source.match_text),
    display_location: trimFirestoreStringValue_(source.display_location),
    behavior: normalizeRoomRuleBehavior_(source.behavior),
    priority: normalizeSortValue_(source.priority, 50),
    active: hasActiveValue ? isTruthyValue_(source.active) : true,
  };
}

function sortRoomRulesComparisonItems_(a, b) {
  const sortDelta =
    Number(a && a.priority || 999) - Number(b && b.priority || 999);
  if (sortDelta !== 0) {
    return sortDelta;
  }

  return String(a && a.id || "").localeCompare(String(b && b.id || ""));
}

function summarizeRoomRulesChangeSet_(currentItems, proposedItems) {
  const currentById = new Map();
  const proposedById = new Map();
  let added = 0;
  let updated = 0;
  let removed = 0;
  let unchanged = 0;

  currentItems.forEach((item) => {
    currentById.set(item.id, item);
  });
  proposedItems.forEach((item) => {
    proposedById.set(item.id, item);
  });

  proposedById.forEach((item, id) => {
    if (!currentById.has(id)) {
      added += 1;
      return;
    }

    if (areRoomRulesComparisonItemsEqual_(currentById.get(id), item)) {
      unchanged += 1;
      return;
    }

    updated += 1;
  });

  currentById.forEach((item, id) => {
    if (!proposedById.has(id)) {
      removed += 1;
    }
  });

  return {
    added: added,
    updated: updated,
    removed: removed,
    unchanged: unchanged,
    currentItemCount: currentItems.length,
    proposedItemCount: proposedItems.length,
  };
}

function computeRoomRulesChangeSet_(baselineItems, proposedItems) {
  const baselineById = mapRoomRulesComparisonItemsById_(baselineItems);
  const proposedById = mapRoomRulesComparisonItemsById_(proposedItems);
  const upsertItems = [];
  const removeIds = [];

  proposedById.forEach((item, id) => {
    const baselineItem = baselineById.get(id) || null;

    if (!baselineItem || !areRoomRulesComparisonItemsEqual_(baselineItem, item)) {
      upsertItems.push(item);
    }
  });

  baselineById.forEach((item, id) => {
    if (!proposedById.has(id)) {
      removeIds.push(id);
    }
  });

  return {
    upsertItems: upsertItems.sort(sortRoomRulesComparisonItems_),
    removeIds: removeIds.sort(),
  };
}

function applyRoomRulesChangeSet_(baselineItems, changeSet, currentItems) {
  const baselineById = mapRoomRulesComparisonItemsById_(baselineItems);
  const currentById = mapRoomRulesComparisonItemsById_(currentItems);
  const mergedById = new Map(currentById);
  const normalizedChangeSet = normalizeRoomRulesChangeSet_(
      changeSet,
      baselineItems,
      [],
  );

  normalizedChangeSet.removeIds.forEach((id) => {
    const baselineItem = baselineById.get(id) || null;
    const currentItem = currentById.get(id) || null;

    if (!baselineItem) {
      if (currentItem) {
        throw createChangeRequestError_(
            "change-request-conflict",
            "Room Rules conflict on \"" +
            getRoomRuleConflictLabel_(null, currentItem, id) +
            "\". Submit a fresh request so you do not overwrite newer edits.",
        );
      }
      return;
    }

    if (!currentItem) {
      mergedById.delete(id);
      return;
    }

    if (!areRoomRulesComparisonItemsEqual_(baselineItem, currentItem)) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Room Rules conflict on \"" +
          getRoomRuleConflictLabel_(baselineItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    mergedById.delete(id);
  });

  normalizedChangeSet.upsertItems.forEach((proposedItem) => {
    const id = String(proposedItem && proposedItem.id || "").trim();
    const baselineItem = baselineById.get(id) || null;
    const currentItem = currentById.get(id) || null;

    if (!baselineItem) {
      if (currentItem &&
        !areRoomRulesComparisonItemsEqual_(proposedItem, currentItem)) {
        throw createChangeRequestError_(
            "change-request-conflict",
            "Room Rules conflict on \"" +
            getRoomRuleConflictLabel_(proposedItem, currentItem, id) +
            "\". Submit a fresh request so you do not overwrite newer edits.",
        );
      }

      mergedById.set(id, proposedItem);
      return;
    }

    if (!currentItem) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Room Rules conflict on \"" +
          getRoomRuleConflictLabel_(proposedItem, baselineItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    if (!areRoomRulesComparisonItemsEqual_(baselineItem, currentItem) &&
      !areRoomRulesComparisonItemsEqual_(proposedItem, currentItem)) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Room Rules conflict on \"" +
          getRoomRuleConflictLabel_(proposedItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    mergedById.set(id, proposedItem);
  });

  return Array.from(mergedById.values()).sort(sortRoomRulesComparisonItems_);
}

function getRoomRuleConflictLabel_(proposedItem, currentItem, fallbackId) {
  return trimFirestoreStringValue_(
      proposedItem && proposedItem.match_text ||
      currentItem && currentItem.match_text ||
      fallbackId ||
      "this room rule",
  ) || "this room rule";
}

function buildRoomRulesChangeRequestSummary_(breakdown) {
  const summary = breakdown || {};
  const parts = [];

  if (summary.added > 0) {
    parts.push(
        "add " + String(summary.added) + " " +
        getCountLabel_(summary.added, "rule", "rules"),
    );
  }

  if (summary.updated > 0) {
    parts.push(
        "update " + String(summary.updated) + " " +
        getCountLabel_(summary.updated, "rule", "rules"),
    );
  }

  if (summary.removed > 0) {
    parts.push(
        "remove " + String(summary.removed) + " " +
        getCountLabel_(summary.removed, "rule", "rules"),
    );
  }

  if (!parts.length) {
    return "Room Rules: no changes detected";
  }

  return "Room Rules: " + parts.join(", ");
}

function summarizeRoomRulesSubmittedChangeSet_(baselineItems, changeSet) {
  const normalizedBaselineItems = normalizeRoomRulesComparisonItems_(
      baselineItems,
  );
  const normalizedChangeSet = normalizeRoomRulesChangeSet_(
      changeSet,
      normalizedBaselineItems,
      [],
  );
  const baselineById = mapRoomRulesComparisonItemsById_(
      normalizedBaselineItems,
  );
  let added = 0;
  let updated = 0;
  let removed = 0;

  normalizedChangeSet.upsertItems.forEach((item) => {
    const baselineItem = baselineById.get(item.id) || null;

    if (!baselineItem) {
      added += 1;
      return;
    }

    if (!areRoomRulesComparisonItemsEqual_(baselineItem, item)) {
      updated += 1;
    }
  });

  normalizedChangeSet.removeIds.forEach((id) => {
    if (baselineById.has(id)) {
      removed += 1;
    }
  });

  return {
    added: added,
    updated: updated,
    removed: removed,
    unchanged: 0,
    currentItemCount: normalizedBaselineItems.length,
    proposedItemCount:
      normalizedBaselineItems.length + added - removed,
  };
}

function createRoomRulesComparisonHash_(items) {
  return crypto.createHash("sha256")
      .update(JSON.stringify(normalizeRoomRulesComparisonItems_(items)))
      .digest("hex");
}

async function resolveQuickLinksApprovalPayload_(requestData) {
  const rawBaselineItems = requestData && requestData.quickLinksBaselineItems;
  const baselineHash = String(
      requestData && requestData.quickLinksBaselineHash || "",
  ).trim();
  const hasBaselineItems = Array.isArray(rawBaselineItems);
  const baselineItems = normalizeQuickLinksComparisonItems_(rawBaselineItems);

  if (!baselineHash || !hasBaselineItems) {
    throw createChangeRequestError_(
        "change-request-conflict",
        "This Quick Links request is missing the merge-safe approval metadata. Please reload Quick Links and submit a fresh request so nothing gets overwritten.",
    );
  }

  const proposedItems = normalizeQuickLinksComparisonItems_(
      requestData &&
      requestData.payload &&
      requestData.payload.items,
  );
  const changeSet = normalizeQuickLinksChangeSet_(
      requestData && requestData.quickLinksChangeSet,
      baselineItems,
      proposedItems,
  );
  const currentItems = await getCurrentQuickLinksBaselineItems_();
  const mergedItems = applyQuickLinksChangeSet_(
      baselineItems,
      changeSet,
      currentItems,
  );

  return {
    items: mergedItems,
  };
}

async function getCurrentQuickLinksBaselineItems_() {
  return getCurrentListBaselineItems_({
    collectionPath: CENTRAL_QUICK_LINKS_COLLECTION_PATH,
    normalizeItems: normalizeQuickLinksComparisonItems_,
  });
}

function normalizeQuickLinksComparisonItems_(items) {
  return (Array.isArray(items) ? items : [])
      .map((item, index) => normalizeQuickLinkComparisonItem_(item, index))
      .sort(sortQuickLinksComparisonItems_);
}

function normalizeQuickLinkComparisonItem_(item, index) {
  const source = item || {};
  const hasActiveValue = Object.prototype.hasOwnProperty.call(source, "active");

  return {
    id: normalizeQuickLinkPublishDocId_(source.id, index),
    title: trimFirestoreStringValue_(source.title),
    url: trimFirestoreStringValue_(source.url),
    sort: normalizeSortValue_(source.sort, 50),
    active: hasActiveValue ? isTruthyValue_(source.active) : true,
    sunday_only: isTruthyValue_(source.sunday_only),
  };
}

function summarizeQuickLinksChangeSet_(currentItems, proposedItems) {
  const currentById = new Map();
  const proposedById = new Map();
  let added = 0;
  let updated = 0;
  let removed = 0;
  let unchanged = 0;

  currentItems.forEach((item) => {
    currentById.set(item.id, item);
  });
  proposedItems.forEach((item) => {
    proposedById.set(item.id, item);
  });

  proposedById.forEach((item, id) => {
    if (!currentById.has(id)) {
      added += 1;
      return;
    }

    if (areQuickLinksComparisonItemsEqual_(currentById.get(id), item)) {
      unchanged += 1;
      return;
    }

    updated += 1;
  });

  currentById.forEach((item, id) => {
    if (!proposedById.has(id)) {
      removed += 1;
    }
  });

  return {
    added: added,
    updated: updated,
    removed: removed,
    unchanged: unchanged,
    currentItemCount: currentItems.length,
    proposedItemCount: proposedItems.length,
  };
}

function normalizeQuickLinksChangeSet_(changeSet, baselineItems, proposedItems) {
  const source = changeSet && typeof changeSet === "object" ?
    changeSet :
    computeQuickLinksChangeSet_(
        baselineItems || [],
        proposedItems || [],
    );

  return {
    upsertItems: normalizeQuickLinksComparisonItems_(
        source && source.upsertItems,
    ),
    removeIds: (Array.isArray(source && source.removeIds) ?
      source.removeIds :
      [])
        .map((value) => String(value || "").trim())
        .filter(Boolean)
        .sort(),
  };
}

function computeQuickLinksChangeSet_(baselineItems, proposedItems) {
  const baselineById = mapQuickLinksComparisonItemsById_(baselineItems);
  const proposedById = mapQuickLinksComparisonItemsById_(proposedItems);
  const upsertItems = [];
  const removeIds = [];

  proposedById.forEach((item, id) => {
    const baselineItem = baselineById.get(id) || null;

    if (!baselineItem || !areQuickLinksComparisonItemsEqual_(baselineItem, item)) {
      upsertItems.push(item);
    }
  });

  baselineById.forEach((item, id) => {
    if (!proposedById.has(id)) {
      removeIds.push(id);
    }
  });

  return {
    upsertItems: upsertItems.sort(sortQuickLinksComparisonItems_),
    removeIds: removeIds.sort(),
  };
}

function applyQuickLinksChangeSet_(baselineItems, changeSet, currentItems) {
  const baselineById = mapQuickLinksComparisonItemsById_(baselineItems);
  const currentById = mapQuickLinksComparisonItemsById_(currentItems);
  const mergedById = new Map(currentById);
  const normalizedChangeSet = normalizeQuickLinksChangeSet_(
      changeSet,
      baselineItems,
      [],
  );

  normalizedChangeSet.removeIds.forEach((id) => {
    const baselineItem = baselineById.get(id) || null;
    const currentItem = currentById.get(id) || null;

    if (!baselineItem) {
      if (currentItem) {
        throw createChangeRequestError_(
            "change-request-conflict",
            "Quick Links conflict on \"" +
            getQuickLinkConflictLabel_(null, currentItem, id) +
            "\". Submit a fresh request so you do not overwrite newer edits.",
        );
      }
      return;
    }

    if (!currentItem) {
      mergedById.delete(id);
      return;
    }

    if (!areQuickLinksComparisonItemsEqual_(baselineItem, currentItem)) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Quick Links conflict on \"" +
          getQuickLinkConflictLabel_(baselineItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    mergedById.delete(id);
  });

  normalizedChangeSet.upsertItems.forEach((proposedItem) => {
    const id = String(proposedItem && proposedItem.id || "").trim();
    const baselineItem = baselineById.get(id) || null;
    const currentItem = currentById.get(id) || null;

    if (!baselineItem) {
      if (currentItem &&
        !areQuickLinksComparisonItemsEqual_(proposedItem, currentItem)) {
        throw createChangeRequestError_(
            "change-request-conflict",
            "Quick Links conflict on \"" +
            getQuickLinkConflictLabel_(proposedItem, currentItem, id) +
            "\". Submit a fresh request so you do not overwrite newer edits.",
        );
      }

      mergedById.set(id, proposedItem);
      return;
    }

    if (!currentItem) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Quick Links conflict on \"" +
          getQuickLinkConflictLabel_(proposedItem, baselineItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    if (!areQuickLinksComparisonItemsEqual_(baselineItem, currentItem) &&
      !areQuickLinksComparisonItemsEqual_(proposedItem, currentItem)) {
      throw createChangeRequestError_(
          "change-request-conflict",
          "Quick Links conflict on \"" +
          getQuickLinkConflictLabel_(proposedItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    mergedById.set(id, proposedItem);
  });

  return Array.from(mergedById.values()).sort(sortQuickLinksComparisonItems_);
}

function mergeQuickLinksChangeSet_(baselineItems, proposedItems, currentItems) {
  const baselineById = mapQuickLinksComparisonItemsById_(baselineItems);
  const proposedById = mapQuickLinksComparisonItemsById_(proposedItems);
  const currentById = mapQuickLinksComparisonItemsById_(currentItems);
  const allIds = new Set([
    ...baselineById.keys(),
    ...proposedById.keys(),
    ...currentById.keys(),
  ]);
  const mergedItems = [];

  for (const id of allIds) {
    const baselineItem = baselineById.get(id) || null;
    const proposedItem = proposedById.get(id) || null;
    const currentItem = currentById.get(id) || null;
    const mergedItem = mergeQuickLinksItemChange_(
        id,
        baselineItem,
        proposedItem,
        currentItem,
    );

    if (mergedItem) {
      mergedItems.push(mergedItem);
    }
  }

  return mergedItems.sort(sortQuickLinksComparisonItems_);
}

function mergeQuickLinksItemChange_(id, baselineItem, proposedItem, currentItem) {
  if (!baselineItem) {
    if (proposedItem && currentItem) {
      if (areQuickLinksComparisonItemsEqual_(proposedItem, currentItem)) {
        return proposedItem;
      }

      throw createChangeRequestError_(
          "change-request-conflict",
          "Quick Links conflict on \"" +
          getQuickLinkConflictLabel_(proposedItem, currentItem, id) +
          "\". Submit a fresh request so you do not overwrite newer edits.",
      );
    }

    return proposedItem || currentItem || null;
  }

  const proposedChanged = !areQuickLinksItemsEqualOrMissing_(
      baselineItem,
      proposedItem,
  );
  const currentChanged = !areQuickLinksItemsEqualOrMissing_(
      baselineItem,
      currentItem,
  );

  if (!proposedChanged && !currentChanged) {
    return currentItem || baselineItem;
  }

  if (proposedChanged && !currentChanged) {
    return proposedItem;
  }

  if (!proposedChanged && currentChanged) {
    return currentItem;
  }

  if (areQuickLinksItemsEqualOrMissing_(proposedItem, currentItem)) {
    return proposedItem || currentItem;
  }

  throw createChangeRequestError_(
      "change-request-conflict",
      "Quick Links conflict on \"" +
      getQuickLinkConflictLabel_(proposedItem, currentItem, id) +
      "\". Submit a fresh request so you do not overwrite newer edits.",
  );
}

function areQuickLinksItemsEqualOrMissing_(leftItem, rightItem) {
  if (!leftItem && !rightItem) {
    return true;
  }

  if (!leftItem || !rightItem) {
    return false;
  }

  return areQuickLinksComparisonItemsEqual_(leftItem, rightItem);
}

function getQuickLinkConflictLabel_(proposedItem, currentItem, fallbackId) {
  return trimFirestoreStringValue_(
      proposedItem && proposedItem.title ||
      currentItem && currentItem.title ||
      fallbackId ||
      "this link",
  ) || "this link";
}

function buildQuickLinksChangeRequestSummary_(breakdown) {
  const summary = breakdown || {};
  const parts = [];

  if (summary.added > 0) {
    parts.push(
        "add " + String(summary.added) + " " +
        getCountLabel_(summary.added, "link", "links"),
    );
  }

  if (summary.updated > 0) {
    parts.push(
        "update " + String(summary.updated) + " " +
        getCountLabel_(summary.updated, "link", "links"),
    );
  }

  if (summary.removed > 0) {
    parts.push(
        "remove " + String(summary.removed) + " " +
        getCountLabel_(summary.removed, "link", "links"),
    );
  }

  if (!parts.length) {
    return "Quick Links: no changes detected";
  }

  return "Quick Links: " + parts.join(", ");
}

function summarizeQuickLinksSubmittedChangeSet_(baselineItems, changeSet) {
  const normalizedBaselineItems = normalizeQuickLinksComparisonItems_(
      baselineItems,
  );
  const normalizedChangeSet = normalizeQuickLinksChangeSet_(
      changeSet,
      normalizedBaselineItems,
      [],
  );
  const baselineById = mapQuickLinksComparisonItemsById_(
      normalizedBaselineItems,
  );
  let added = 0;
  let updated = 0;
  let removed = 0;

  normalizedChangeSet.upsertItems.forEach((item) => {
    const baselineItem = baselineById.get(item.id) || null;

    if (!baselineItem) {
      added += 1;
      return;
    }

    if (!areQuickLinksComparisonItemsEqual_(baselineItem, item)) {
      updated += 1;
    }
  });

  normalizedChangeSet.removeIds.forEach((id) => {
    if (baselineById.has(id)) {
      removed += 1;
    }
  });

  return {
    added: added,
    updated: updated,
    removed: removed,
    unchanged: 0,
    currentItemCount: normalizedBaselineItems.length,
    proposedItemCount:
      normalizedBaselineItems.length + added - removed,
  };
}

function createQuickLinksComparisonHash_(items) {
  return crypto.createHash("sha256")
      .update(JSON.stringify(normalizeQuickLinksComparisonItems_(items)))
      .digest("hex");
}

function withPreviewPublishMetadata_(payload, sourceData, publisher) {
  return {
    ...payload,
    createdAt:
      sourceData && sourceData.createdAt ?
        sourceData.createdAt :
        admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    publishedToPreviewAt: admin.firestore.FieldValue.serverTimestamp(),
    publishedToPreviewByUid: String(publisher && publisher.uid || "").trim(),
    publishedToPreviewByEmail: String(
        publisher && publisher.email || "",
    ).trim(),
    publishedToPreviewByName: String(
        publisher && publisher.displayName || "",
    ).trim(),
  };
}

function buildPreviewListOverrideStatePayload_(itemCount, publisher) {
  return {
    overrideActive: true,
    initialized: true,
    itemCount: Number(itemCount || 0),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    publishedToPreviewAt: admin.firestore.FieldValue.serverTimestamp(),
    publishedToPreviewByUid: String(publisher && publisher.uid || "").trim(),
    publishedToPreviewByEmail: String(
        publisher && publisher.email || "",
    ).trim(),
    publishedToPreviewByName: String(
        publisher && publisher.displayName || "",
    ).trim(),
  };
}

function buildPublishedHubSettingsPayload_(sourceData) {
  return {
    site_title: trimFirestoreStringValue_(sourceData.site_title),
    hero_heading: trimFirestoreStringValue_(sourceData.hero_heading),
    hero_subheading: trimFirestoreStringValue_(sourceData.hero_subheading),
    ...heroRotationSetting_(sourceData),
    ...mediaFields("hubSettings", sourceData,
        admin.app().options.storageBucket),
    primary_button_text: trimFirestoreStringValue_(
        sourceData.primary_button_text,
    ),
    primary_button_url: trimFirestoreStringValue_(
        sourceData.primary_button_url,
    ),
    secondary_button_text: trimFirestoreStringValue_(
        sourceData.secondary_button_text,
    ),
    secondary_button_url: trimFirestoreStringValue_(
        sourceData.secondary_button_url,
    ),
    countdown_label: trimFirestoreStringValue_(sourceData.countdown_label),
    countdown_title: trimFirestoreStringValue_(sourceData.countdown_title),
    countdown_datetime: trimFirestoreStringValue_(
        sourceData.countdown_datetime,
    ),
    featured_event_enabled: normalizeOptionalBooleanConfigValue_(
        sourceData.featured_event_enabled,
    ) === true,
    homepage_modules: normalizeModuleConfigPayload_(
        sourceData.homepage_modules,
        HOMEPAGE_MODULE_DEFINITIONS,
    ),
  };
}

function buildPublishedHubSundayPayload_(sourceData) {
  return {
    sunday_eyebrow: trimFirestoreStringValue_(sourceData.sunday_eyebrow),
    sunday_heading: trimFirestoreStringValue_(sourceData.sunday_heading),
    sunday_subheading: trimFirestoreStringValue_(sourceData.sunday_subheading),
    sunday_primary_button_text: trimFirestoreStringValue_(
        sourceData.sunday_primary_button_text,
    ),
    sunday_primary_button_url: trimFirestoreStringValue_(
        sourceData.sunday_primary_button_url,
    ),
    sunday_secondary_button_text: trimFirestoreStringValue_(
        sourceData.sunday_secondary_button_text,
    ),
    sunday_secondary_button_url: trimFirestoreStringValue_(
        sourceData.sunday_secondary_button_url,
    ),
    sunday_status_label: trimFirestoreStringValue_(
        sourceData.sunday_status_label,
    ),
    sunday_speaker_label: trimFirestoreStringValue_(
        sourceData.sunday_speaker_label,
    ),
    sunday_scripture_label: trimFirestoreStringValue_(
        sourceData.sunday_scripture_label,
    ),
    sunday_livestream_title: trimFirestoreStringValue_(
        sourceData.sunday_livestream_title,
    ),
    sunday_scripture_reference: trimFirestoreStringValue_(
        sourceData.sunday_scripture_reference,
    ),
    sunday_scripture_title: trimFirestoreStringValue_(
        sourceData.sunday_scripture_title,
    ),
    sunday_scripture_helper_text: trimFirestoreStringValue_(
        sourceData.sunday_scripture_helper_text,
    ),
    sunday_modules: normalizeModuleConfigPayload_(
        sourceData.sunday_modules,
        SUNDAY_MODE_MODULE_DEFINITIONS,
    ),
  };
}

function buildPublishedSettingsSundayPayload_(sourceData) {
  const liveSettings = buildPublishedSundayModeEnvironmentPayload_(
      sourceData,
      "",
      "Live page",
  );
  const devSettings = buildPublishedSundayModeEnvironmentPayload_(
      sourceData,
      "dev_",
      "Dev preview",
  );

  return {
    ...liveSettings,
    force_sunday_mode: liveSettings.sunday_mode_override === "enabled",
    ...devSettings,
  };
}

/**
 * Normalizes one environment's Sunday control fields for publication.
 *
 * @param {Object} sourceData Submitted Sunday controls.
 * @param {string} fieldPrefix Environment field prefix.
 * @param {string} environmentLabel Human-readable validation label.
 * @return {Object} Normalized environment control fields.
 */
function buildPublishedSundayModeEnvironmentPayload_(
    sourceData,
    fieldPrefix,
    environmentLabel,
) {
  const overrideField = fieldPrefix + "sunday_mode_override";
  const startTimeField = fieldPrefix + "sunday_mode_start_time";
  const endTimeField = fieldPrefix + "sunday_mode_end_time";
  const fallbackOverride = fieldPrefix ? "" : sourceData.force_sunday_mode;
  const sundayModeOverride = normalizeSundayModeOverrideValue_(
      sourceData[overrideField] || fallbackOverride,
  );
  const sundayModeStartTime = normalizeSundayModeTimeInputValue_(
      sourceData[startTimeField],
  ) || DEFAULT_SUNDAY_MODE_START_TIME;
  const sundayModeEndTime = normalizeSundayModeTimeInputValue_(
      sourceData[endTimeField],
  ) || DEFAULT_SUNDAY_MODE_END_TIME;

  if (
    sundayModeTimeValueToMinutes_(sundayModeEndTime) <=
      sundayModeTimeValueToMinutes_(sundayModeStartTime)
  ) {
    throw createPreviewPublishError_(
        "invalid-payload",
        environmentLabel +
          " Sunday Mode end time must be later than the start time.",
    );
  }

  return {
    [overrideField]: sundayModeOverride,
    [startTimeField]: sundayModeStartTime,
    [endTimeField]: sundayModeEndTime,
  };
}

/**
 * Normalizes the connected-service settings published by the admin.
 *
 * @param {Object} sourceData Submitted integration settings.
 * @return {Object} Normalized Firestore payload.
 */
function buildPublishedIntegrationsPayload_(sourceData) {
  return {
    sunday_livestream_url: trimFirestoreStringValue_(
        sourceData.sunday_livestream_url,
    ),
    sunday_livestream_note: trimFirestoreStringValue_(
        sourceData.sunday_livestream_note,
    ),
    sunday_scripture_bible_id: trimFirestoreStringValue_(
        sourceData.sunday_scripture_bible_id,
    ),
    google_web_client_id: trimFirestoreStringValue_(
        sourceData.google_web_client_id || sourceData.googleWebClientId,
    ),
    google_docs_enabled: normalizeOptionalBooleanConfigValue_(
        Object.prototype.hasOwnProperty.call(sourceData, "google_docs_enabled") ?
          sourceData.google_docs_enabled :
          sourceData.googleDocsEnabled,
    ) !== false,
    calendar_integrations_enabled: normalizeOptionalBooleanConfigValue_(
        Object.prototype.hasOwnProperty.call(
            sourceData,
            "calendar_integrations_enabled",
        ) ?
          sourceData.calendar_integrations_enabled :
          sourceData.calendarIntegrationsEnabled,
    ) !== false,
  };
}

function withResolvedSundayModeWindowSettings_(settings) {
  const source = settings && typeof settings === "object" ? settings : {};

  return {
    ...source,
    sunday_mode_start_time: normalizeSundayModeTimeInputValue_(
        source.sunday_mode_start_time,
    ) || DEFAULT_SUNDAY_MODE_START_TIME,
    sunday_mode_end_time: normalizeSundayModeTimeInputValue_(
        source.sunday_mode_end_time,
    ) || DEFAULT_SUNDAY_MODE_END_TIME,
  };
}

function getSundayModeWindowConfig_(sundaySettings) {
  const resolvedSettings = withResolvedSundayModeWindowSettings_(sundaySettings);

  return {
    startTime: resolvedSettings.sunday_mode_start_time,
    endTime: resolvedSettings.sunday_mode_end_time,
    startMinutes: sundayModeTimeValueToMinutes_(
        resolvedSettings.sunday_mode_start_time,
    ),
    endMinutes: sundayModeTimeValueToMinutes_(
        resolvedSettings.sunday_mode_end_time,
    ),
  };
}

function normalizeSundayModeTimeInputValue_(value) {
  const rawValue = String(value || "").trim();

  if (!rawValue) {
    return "";
  }

  const match = rawValue.match(/^(\d{1,2}):(\d{2})$/);

  if (!match) {
    return "";
  }

  const hour = Number(match[1]);
  const minute = Number(match[2]);

  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return "";
  }

  return formatSundayModeTimeValue_(hour, minute);
}

function sundayModeTimeValueToMinutes_(value) {
  const normalizedValue = normalizeSundayModeTimeInputValue_(value) ||
    DEFAULT_SUNDAY_MODE_START_TIME;
  const parts = normalizedValue.split(":");

  return (Number(parts[0]) * 60) + Number(parts[1]);
}

function buildPublishedRoomRulePayload_(sourceData) {
  return {
    match_type: normalizeRoomRuleMatchType_(sourceData.match_type),
    match_text: trimFirestoreStringValue_(sourceData.match_text),
    display_location: trimFirestoreStringValue_(sourceData.display_location),
    behavior: normalizeRoomRuleBehavior_(sourceData.behavior),
    priority: normalizeSortValue_(sourceData.priority, 50),
    active: isTruthyValue_(sourceData.active),
  };
}

function buildPublishedThisSundayPayload_(sourceData) {
  const dateFields = buildThisSundayDateStorageFields(sourceData);

  return {
    ...dateFields,
    series: trimFirestoreStringValue_(sourceData.series),
    ...mediaFields("thisSunday", sourceData, admin.app().options.storageBucket),
    sermon_title: trimFirestoreStringValue_(sourceData.sermon_title),
    speaker: trimFirestoreStringValue_(sourceData.speaker),
    scripture: trimFirestoreStringValue_(sourceData.scripture),
    note: trimFirestoreStringValue_(sourceData.note || sourceData.notes),
  };
}

function buildPublishedStatusBannerPayload_(sourceData) {
  return {
    title: trimFirestoreStringValue_(sourceData.title),
    message: trimFirestoreStringValue_(sourceData.message),
    button_text: trimFirestoreStringValue_(sourceData.button_text),
    button_url: trimFirestoreStringValue_(sourceData.button_url),
    active: true,
  };
}

function buildPublishedCampaignPayload_(sourceData) {
  const ongoing = getNormalizedCampaignOngoingValue_(sourceData);
  const actionType = normalizeCampaignActionType(sourceData);

  return {
    title: trimFirestoreStringValue_(sourceData.title),
    description: trimFirestoreStringValue_(sourceData.description),
    button_text: trimFirestoreStringValue_(sourceData.button_text),
    button_url: actionType === CAMPAIGN_ACTION_CONTACT ? "" :
      trimFirestoreStringValue_(sourceData.button_url),
    action_type: actionType,
    contact_email: actionType === CAMPAIGN_ACTION_CONTACT ?
      trimFirestoreStringValue_(sourceData.contact_email).toLowerCase() :
      "",
    ongoing: ongoing,
    start_date: ongoing ? "" :
      normalizeCampaignDateValue_(sourceData.start_date),
    end_date: ongoing ? "" : normalizeCampaignDateValue_(sourceData.end_date),
    sort: normalizeSortValue_(sourceData.sort, 50),
    active: isTruthyValue_(sourceData.active),
  };
}

function buildPublishedNextStepPayload_(sourceData) {
  return {
    title: trimFirestoreStringValue_(sourceData.title),
    description: trimFirestoreStringValue_(sourceData.description),
    button_text: trimFirestoreStringValue_(sourceData.button_text),
    button_url: trimFirestoreStringValue_(sourceData.button_url),
    sort: normalizeSortValue_(sourceData.sort, 50),
    active: isTruthyValue_(sourceData.active),
  };
}

function buildPublishedServeNeedPayload_(sourceData) {
  return {
    need: trimFirestoreStringValue_(sourceData.need),
    ministry: trimFirestoreStringValue_(sourceData.ministry),
    priority: trimFirestoreStringValue_(sourceData.priority || "normal")
        .toLowerCase(),
    description: trimFirestoreStringValue_(sourceData.description),
    button_text: trimFirestoreStringValue_(sourceData.button_text),
    contact_email: trimFirestoreStringValue_(sourceData.contact_email)
        .toLowerCase(),
    sort: normalizeSortValue_(sourceData.sort, 50),
    active: isTruthyValue_(sourceData.active),
  };
}

function buildPublishedResourcePayload_(sourceData) {
  return {
    title: trimFirestoreStringValue_(sourceData.title),
    type: trimFirestoreStringValue_(sourceData.type),
    description: trimFirestoreStringValue_(sourceData.description),
    button_text: trimFirestoreStringValue_(sourceData.button_text),
    button_url: trimFirestoreStringValue_(sourceData.button_url),
    sort: normalizeSortValue_(sourceData.sort, 50),
    active: isTruthyValue_(sourceData.active),
  };
}

function buildPublishedQuickLinkPayload_(sourceData) {
  return {
    title: trimFirestoreStringValue_(sourceData.title),
    url: trimFirestoreStringValue_(sourceData.url),
    sort: normalizeSortValue_(sourceData.sort, 50),
    active: isTruthyValue_(sourceData.active),
  };
}

function normalizeRoomRuleMatchType_(value) {
  const normalized = trimFirestoreStringValue_(value).toLowerCase();

  if (normalized === "exact" ||
    normalized === "contains" ||
    normalized === "starts_with" ||
    normalized === "ends_with") {
    return normalized;
  }

  return "contains";
}

function normalizeRoomRuleBehavior_(value) {
  const normalized = trimFirestoreStringValue_(value).toLowerCase();

  if (normalized === "replace" ||
    normalized === "ignore" ||
    normalized === "ignore_if_multiple") {
    return normalized;
  }

  return "replace";
}

function serializeAdminTimestampForJson_(value) {
  const timestamp = getFirestoreTimestampMillis_(value);
  return timestamp ? new Date(timestamp).toISOString() : "";
}

function createCentralOpaqueToken_() {
  return crypto.randomBytes(24).toString("hex");
}

function hashCentralOpaqueToken_(value) {
  return crypto
      .createHash("sha256")
      .update(String(value || ""))
      .digest("hex");
}

async function writePreviewPublishAuditLog_(
    publisher,
    section,
    operation,
    publishResult,
) {
  try {
    await firestore.collection(CENTRAL_ADMIN_AUDIT_LOG_COLLECTION_PATH).add({
      action: "publishPreviewContent",
      target: "preview",
      section: String(section || "").trim(),
      operation: String(operation || "publish").trim(),
      itemCount: Number(publishResult && publishResult.itemCount || 0),
      clearedToFallback: publishResult &&
        publishResult.clearedToFallback === true,
      message: String(publishResult && publishResult.message || "").trim(),
      actorUid: String(publisher && publisher.uid || "").trim(),
      actorEmail: String(publisher && publisher.email || "").trim(),
      actorDisplayName: String(
          publisher && publisher.displayName || "",
      ).trim(),
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  } catch (error) {
    console.error("Preview publish audit log failed.", error);
  }
}

async function writeChangeRequestAuditLog_(entry) {
  try {
    await firestore.collection(CENTRAL_ADMIN_AUDIT_LOG_COLLECTION_PATH).add({
      action: String(entry && entry.action || "").trim(),
      target: "preview",
      section: String(entry && entry.section || "").trim(),
      operation: String(entry && entry.operation || "publish").trim(),
      requestId: String(entry && entry.requestId || "").trim(),
      summary: String(entry && entry.summary || "").trim(),
      status: String(entry && entry.status || "").trim(),
      actorUid: String(entry && entry.actor && entry.actor.uid || "").trim(),
      actorEmail: String(entry && entry.actor && entry.actor.email || "").trim(),
      actorDisplayName: String(
          entry && entry.actor && entry.actor.displayName || "",
      ).trim(),
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  } catch (error) {
    console.error("Change-request audit log failed.", error);
  }
}

async function cleanupReviewedChangeRequests_() {
  try {
    const statuses = ["approved", "rejected"];

    for (const status of statuses) {
      const snapshot = await firestore
          .collection(CENTRAL_ADMIN_CHANGE_REQUESTS_COLLECTION_PATH)
          .where("status", "==", status)
          .limit(CHANGE_REQUEST_CLEANUP_LIMIT_PER_STATUS)
          .get();

      if (snapshot.empty) {
        continue;
      }

      const batch = firestore.batch();
      snapshot.docs.forEach((docSnapshot) => {
        batch.delete(docSnapshot.ref);
      });
      await batch.commit();
    }
  } catch (error) {
    console.error("Reviewed change-request cleanup failed.", error);
  }
}

async function createFirstAdminUser_(decodedToken) {
  const userDocPath = getCentralAdminUserDocPath_(decodedToken.uid);
  const userRef = firestore.doc(userDocPath);
  const adminRootRef = firestore.doc(CENTRAL_ADMIN_ROOT_DOC_PATH);
  const usersQuery = firestore.collection(CENTRAL_ADMIN_USERS_COLLECTION_PATH).limit(1);

  return firestore.runTransaction(async (transaction) => {
    const userSnapshot = await transaction.get(userRef);
    if (userSnapshot.exists) {
      return {
        status: "exists",
      };
    }

    const rootSnapshot = await transaction.get(adminRootRef);
    const existingUsersSnapshot = await transaction.get(usersQuery);

    if (
      (rootSnapshot.exists && rootSnapshot.get("firstAdminUid")) ||
      !existingUsersSnapshot.empty
    ) {
      const error = new Error(
          "Automatic bootstrap is closed because an admin user already exists.",
      );
      error.code = "bootstrap-closed";
      throw error;
    }

    transaction.set(userRef, buildFirstAdminUserDoc_(decodedToken));
    transaction.set(
        adminRootRef,
        {
          firstAdminUid: decodedToken.uid,
          firstAdminEmail: normalizeAdminEmail_(decodedToken.email),
          firstAdminDisplayName: String(decodedToken.name || "").trim(),
          firstAdminBootstrappedAt:
            admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        {merge: true},
    );

    return {
      status: "created",
    };
  });
}

function buildFirstAdminUserDoc_(decodedToken) {
  return {
    uid: String(decodedToken.uid || "").trim(),
    email: normalizeAdminEmail_(decodedToken.email),
    displayName: String(decodedToken.name || "").trim(),
    photoUrl: String(decodedToken.picture || "").trim(),
    active: true,
    roleIds: [],
    pageAccess: buildFirstAdminPageAccess_(),
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  };
}

function getCentralAdminUserDocPath_(uid) {
  return CENTRAL_ADMIN_USERS_COLLECTION_PATH + "/" + String(uid || "").trim();
}

function getCentralAdminInviteDocPath_(inviteId) {
  return CENTRAL_ADMIN_INVITES_COLLECTION_PATH + "/" +
    String(inviteId || "").trim();
}

function isAllowedCentralAdminEmail_(email) {
  if (!email) return false;

  if (CENTRAL_ALLOWED_ADMIN_EMAILS.includes(email)) {
    return true;
  }

  return CENTRAL_ALLOWED_ADMIN_EMAIL_DOMAINS.some((domain) => {
    return email.endsWith("@" + domain);
  });
}
