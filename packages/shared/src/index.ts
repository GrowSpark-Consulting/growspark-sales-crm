export { ROLES } from './roles.js';
export { healthResponseSchema } from './health.js';
export type { HealthResponse } from './health.js';
export { LOSS_REASONS, lossReasonSchema } from './loss-reasons.js';
export type { LossReason } from './loss-reasons.js';
export { PERMISSIONS, ROLE_PERMISSIONS, hasPermission } from './permissions.js';
export { activityTypeSchema, activityStatusSchema, nextActivitySummarySchema, createActivitySchema, updateActivitySchema, listActivitiesQuerySchema, activityResponseSchema, activitiesListResponseSchema, activityResponseEnvelopeSchema, timelineQuerySchema, timelineResponseSchema } from './activities.js';
export type { NextActivitySummary, CreateActivityInput, UpdateActivityInput, ListActivitiesQuery, ActivityResponse, TimelineEntry } from './activities.js';
export type { ActivityType, ActivityStatus } from './activities.js';
export { todayQuerySchema, dashboardQuerySchema, todayResponseSchema, dashboardResponseSchema } from './workspace.js';
export type { TodayQuery, TodayResponse, DashboardQuery, DashboardResponse } from './workspace.js';
export type { Permission } from './permissions.js';
export { loginSchema, changePasswordSchema, meResponseSchema } from './auth.js';
export type { LoginInput, ChangePasswordInput, MeResponse } from './auth.js';
export {
  idParamSchema,
  pageQuerySchema,
  paginationMetaSchema,
  sortQuerySchema,
  booleanQueryParam,
  dateRangeBoundQueryParam,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from './common.js';
export type { IdParam, PageQuery } from './common.js';
export {
  createUserSchema,
  updateUserSchema,
  resetUserPasswordSchema,
  listUsersQuerySchema,
  userResponseSchema,
  usersListResponseSchema,
  userOptionResponseSchema,
  userOptionsListResponseSchema,
} from './users.js';
export type {
  CreateUserInput,
  UpdateUserInput,
  ResetUserPasswordInput,
  ListUsersQuery,
  UserResponse,
  UserOptionResponse,
} from './users.js';
export {
  listAuditEventsQuerySchema,
  auditEventResponseSchema,
  auditEventsListResponseSchema,
} from './audit.js';
export type { ListAuditEventsQuery, AuditEventResponse } from './audit.js';
export {
  AUDIT_ENTITY_TYPE_LABELS,
  AUDIT_ACTION_LABELS,
  AUDIT_SEARCH_MAX_LENGTH,
  AUDIT_SEARCH_MAX_WORDS,
  AUDIT_SEARCH_STRIP_PATTERN,
  auditEntityTypeLabel,
  auditActionLabel,
  normalizeAuditText,
  auditSearchWords,
  auditActionsMatching,
  auditEntityTypesMatching,
} from './audit-labels.js';
export { normalizeEmail, normalizePhone, normalizeCompanyName } from './normalize.js';
export { toWhatsAppNumber } from './whatsapp.js';
export { EMAIL_PLACEHOLDER, PHONE_PLACEHOLDER, escapeRegExp, redactContactDetails } from './redact.js';
export type { ContactRedaction, ContactRedactionOptions } from './redact.js';
export {
  COUNTRY_CALLING_CODES,
  DEFAULT_COUNTRY_CALLING_CODE,
  E164_MAX_DIGITS,
  matchCountryCallingCode,
  phoneDigitLimits,
  phoneNumberProblem,
  isValidPhoneNumber,
  manualEntryPhoneProblem,
  isValidManualEntryPhone,
  toE164,
  cleanTypedPhoneDigits,
  parsePhoneInput,
  normalizePhoneInput,
  phoneFieldSchema,
  parsePhoneLenient,
} from './phone.js';
export type { CountryCallingCode, ParsedPhoneInput } from './phone.js';
export { LEAD_STATUSES, leadStatusSchema, OPEN_LEAD_STATUSES, openLeadStatusSchema } from './lead-statuses.js';
export type { LeadStatus, OpenLeadStatus } from './lead-statuses.js';
export { PRIORITIES, prioritySchema } from './priorities.js';
export type { Priority } from './priorities.js';
export { duplicateMatchSchema } from './duplicates.js';
export type { DuplicateMatch } from './duplicates.js';
export { leadSourceResponseSchema, leadSourcesListResponseSchema, listLeadSourcesQuerySchema } from './lead-sources.js';
export type { LeadSourceResponse, ListLeadSourcesQuery } from './lead-sources.js';
export {
  createCompanySchema,
  updateCompanySchema,
  listCompaniesQuerySchema,
  companyResponseSchema,
  companiesListResponseSchema,
  companyWithDuplicatesResponseSchema,
} from './companies.js';
export type {
  CreateCompanyInput,
  UpdateCompanyInput,
  ListCompaniesQuery,
  CompanyResponse,
} from './companies.js';
export {
  contactCreatableFields,
  createContactSchema,
  contactImportRowSchema,
  updateContactSchema,
  listContactsQuerySchema,
  contactResponseSchema,
  contactsListResponseSchema,
  contactWithDuplicatesResponseSchema,
} from './contacts.js';
export type {
  CreateContactInput,
  UpdateContactInput,
  ListContactsQuery,
  ContactResponse,
} from './contacts.js';
export {
  leadCreatableFields,
  createLeadSchema,
  updateLeadSchema,
  updateLeadStatusSchema,
  listLeadsQuerySchema,
  leadDuplicateCheckQuerySchema,
  leadResponseSchema,
  leadsListResponseSchema,
  leadWithDuplicatesResponseSchema,
  leadDuplicatesResponseSchema,
  leadStatusHistoryResponseSchema,
  leadStatusHistoryListResponseSchema,
} from './leads.js';
export type {
  CreateLeadInput,
  UpdateLeadInput,
  UpdateLeadStatusInput,
  ListLeadsQuery,
  LeadDuplicateCheckQuery,
  LeadResponse,
  LeadStatusHistoryResponse,
} from './leads.js';
export { convertLeadSchema, leadConversionResponseSchema, leadConversionMatchesResponseSchema } from './lead-conversion.js';
export type { ConvertLeadInput, LeadConversionResponse, LeadConversionMatchesResponse } from './lead-conversion.js';
export {
  dealStatusSchema,
  dealCreatableFields,
  createDealSchema,
  updateDealSchema,
  moveDealStageSchema,
  closeDealSchema,
  setDealContactsSchema,
  listDealsQuerySchema,
  dealContactSummarySchema,
  dealResponseSchema,
  dealsListResponseSchema,
  dealContactResponseSchema,
  dealContactsResponseSchema,
  dealStageHistoryResponseSchema,
  dealStageHistoryListResponseSchema,
} from './deals.js';
export type {
  DealStatus,
  CreateDealInput,
  UpdateDealInput,
  MoveDealStageInput,
  CloseDealInput,
  SetDealContactsInput,
  ListDealsQuery,
  DealContactSummary,
  DealResponse,
  DealContactResponse,
  DealStageHistoryResponse,
} from './deals.js';
export {
  stageTypeSchema,
  pipelineStageResponseSchema,
  pipelineStagesListResponseSchema,
  pipelineSummaryResponseSchema,
} from './pipeline.js';
export type { StageType, PipelineStageResponse, PipelineSummaryStage, PipelineSummaryResponse } from './pipeline.js';
export {
  createApiKeySchema,
  listApiKeysQuerySchema,
  apiKeyResponseSchema,
  apiKeysListResponseSchema,
  apiKeyCreatedResponseSchema,
} from './api-keys.js';
export type { CreateApiKeyInput, ListApiKeysQuery, ApiKeyResponse, ApiKeyCreatedResponse } from './api-keys.js';
export { websiteEnquiryIntakeSchema, intakeResponseSchema } from './intake.js';
export type { WebsiteEnquiryIntakeInput, IntakeResponse } from './intake.js';
export {
  SUBMISSION_STATUSES,
  submissionStatusSchema,
  listEnquiriesQuerySchema,
  enquiryResponseSchema,
  enquiriesListResponseSchema,
  enquiryDetailResponseSchema,
} from './enquiries.js';
export type { SubmissionStatus, ListEnquiriesQuery, EnquiryResponse, EnquiryDetailResponse } from './enquiries.js';
export { formatIndianDecimal, formatRupees } from './money-format.js';
export { calculateQuotationAmounts, groupGstByRate, normalizePercent } from './quotation-money.js';
export type {
  QuotationMoneyLine,
  QuotationLineAmounts,
  QuotationGstBreakdownRow,
  QuotationAmounts,
} from './quotation-money.js';
export {
  QUOTATION_STATUSES,
  QUOTATION_STATUS_TRANSITIONS,
  DEFAULT_QUOTATION_TAX_PERCENT,
  DEFAULT_QUOTATION_VALIDITY_DAYS,
  MAX_QUOTATION_LINE_ITEMS,
  quotationStatusSchema,
  quotationLineItemInputSchema,
  quotationCreatableFields,
  createQuotationSchema,
  updateQuotationSchema,
  calculateQuotationSchema,
  changeQuotationStatusSchema,
  listQuotationsQuerySchema,
  quotationTotalsSchema,
  quotationLineItemResponseSchema,
  quotationResponseSchema,
  quotationsListResponseSchema,
} from './quotations.js';
export type {
  QuotationStatus,
  QuotationLineItemInput,
  CreateQuotationInput,
  UpdateQuotationInput,
  CalculateQuotationInput,
  ChangeQuotationStatusInput,
  ListQuotationsQuery,
  QuotationTotals,
  QuotationLineItemResponse,
  QuotationResponse,
} from './quotations.js';
export {
  NOTIFICATION_TYPES,
  notificationTypeSchema,
  listNotificationsQuerySchema,
  notificationResponseSchema,
  notificationsListResponseSchema,
  unreadNotificationsCountResponseSchema,
  markAllNotificationsReadResponseSchema,
} from './notifications.js';
export type { NotificationType, ListNotificationsQuery, NotificationResponse, NotificationsListResponse } from './notifications.js';
export {
  reportsQuerySchema,
  REPORT_KEYS,
  reportKeySchema,
  reportExportParamsSchema,
  reportsResponseSchema,
} from './reports.js';
export type { ReportsQuery, ReportKey, ReportExportParams, ReportsResponse, ReportsData } from './reports.js';
export {
  GSTIN_PATTERN,
  organizationDetailsSchema,
  updateOrganizationSchema,
  organizationResponseSchema,
  organizationResponseEnvelopeSchema,
  LOCKED_LEAD_SOURCE_NAMES,
  isLockedLeadSourceName,
  createLeadSourceSchema,
  updateLeadSourceSchema,
  reorderSchema,
  settingsLeadSourceResponseSchema,
  settingsLeadSourcesListResponseSchema,
  settingsLeadSourceEnvelopeSchema,
  createPipelineStageSchema,
  updatePipelineStageSchema,
  settingsPipelineStageResponseSchema,
  settingsPipelineStagesListResponseSchema,
  settingsPipelineStageEnvelopeSchema,
} from './settings.js';
export type {
  OrganizationDetailsInput,
  UpdateOrganizationInput,
  OrganizationResponse,
  CreateLeadSourceInput,
  UpdateLeadSourceInput,
  ReorderInput,
  SettingsLeadSourceResponse,
  CreatePipelineStageInput,
  UpdatePipelineStageInput,
  SettingsPipelineStageResponse,
} from './settings.js';
export {
  SEARCH_MIN_LENGTH,
  SEARCH_MAX_LENGTH,
  SEARCH_RESULTS_PER_GROUP,
  SEARCH_GROUP_TYPES,
  searchQuerySchema,
  searchGroupTypeSchema,
  searchResultSchema,
  searchGroupSchema,
  searchResponseSchema,
} from './search.js';
export type { SearchQuery, SearchGroupType, SearchResult, SearchGroup, SearchResponse } from './search.js';
export {
  IMPORT_ENTITIES,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  IMPORT_MAX_COLUMNS,
  IMPORT_FIELDS,
  IMPORT_ROW_STATUSES,
  importEntitySchema,
  importEntityParamsSchema,
  importRequestSchema,
  importPreviewRowSchema,
  importSummarySchema,
  importPreviewResponseSchema,
  importCommitResponseSchema,
  normalizeHeader,
  suggestImportMapping,
} from './imports.js';
export type {
  ImportEntity,
  ImportFieldDefinition,
  ImportField,
  LeadImportField,
  ContactImportField,
  ImportRequest,
  ImportEntityParams,
  ImportRowStatus,
  ImportPreviewRow,
  ImportSummary,
  ImportPreviewResponse,
  ImportCommitResponse,
} from './imports.js';
export {
  AI_FEATURES,
  AI_USAGE_STATUSES,
  AI_ERRORS,
  AI_ERROR_CODES,
  isAiErrorCode,
  FOLLOW_UP_PURPOSES,
  FOLLOW_UP_TONES,
  FOLLOW_UP_RECORD_TYPES,
  FOLLOW_UP_INSTRUCTIONS_MAX,
  FOLLOW_UP_SUBJECT_MAX,
  FOLLOW_UP_BODY_MAX,
  FOLLOW_UP_WHATSAPP_MAX,
  FOLLOW_UP_CHANNELS,
  followUpChannelSchema,
  followUpWhatsappOutputSchema,
  followUpRecipientQuerySchema,
  followUpRecipientResponseSchema,
  aiFeatureSchema,
  aiUsageStatusSchema,
  aiStatusResponseSchema,
  aiUsageResponseSchema,
  followUpPurposeSchema,
  followUpToneSchema,
  followUpRecordTypeSchema,
  followUpRequestSchema,
  followUpModelOutputSchema,
  followUpResponseSchema,
  DRAFT_LANGUAGES,
  DEFAULT_DRAFT_LANGUAGE,
  draftLanguageSchema,
  toDraftLanguage,
  DRAFT_MODES,
  draftModeSchema,
  QUICK_EDITS,
  quickEditSchema,
  CUSTOMER_TONES,
  customerToneSchema,
  CUSTOMER_MESSAGE_MAX,
  UNDERSTOOD_MAX,
  SUBJECT_VARIANT_COUNT,
  followUpRevisionSchema,
  cleanSubjectVariants,
  DRAFT_CONTEXT_KEYS,
  draftContextItemSchema,
  nextFollowUpSchema,
  NEXT_FOLLOW_UP_BASES,
  nextFollowUpBasisSchema,
  draftContextResponseSchema,
  EMAIL_TEMPLATE_NAME_MAX,
  EMAIL_TEMPLATE_LIMIT,
  EMAIL_TEMPLATE_PURPOSES,
  emailTemplatePurposeSchema,
  createEmailTemplateSchema,
  renameEmailTemplateSchema,
  emailTemplateSchema,
  emailTemplateResponseSchema,
  emailTemplatesListResponseSchema,
  AI_ASSISTANT_NAME,
  ASSISTANT_CONTEXT_TYPES,
  assistantContextSchema,
  ASSISTANT_MAX_MESSAGES,
  ASSISTANT_QUESTION_MAX,
  ASSISTANT_PRIOR_ANSWER_MAX,
  ASSISTANT_REPLY_MAX,
  ASSISTANT_MAX_TOOL_ROUNDS,
  ASSISTANT_MAX_CALLS_PER_QUESTION,
  ASSISTANT_TOOL_NAMES,
  ASSISTANT_TOOL_SOURCE_LABELS,
  ASSISTANT_LINK_TYPES,
  assistantToolNameSchema,
  assistantLinkTypeSchema,
  assistantRequestSchema,
  assistantLinkSchema,
  assistantResponseSchema,
  ASSISTANT_FALLBACK_REASONS,
  ASSISTANT_FALLBACK_LEAD,
  assistantFallbackReasonSchema,
  ASSISTANT_BLOCK_ROW_MAX,
  assistantTableBlockSchema,
  assistantChartBlockSchema,
  assistantBlockSchema,
  ASSISTANT_FOLLOW_UP_MAX,
  ASSISTANT_FOLLOW_UP_LENGTH_MAX,
  ASSISTANT_TASK_TITLE_MAX,
  ASSISTANT_TASK_RECORD_TYPES,
  assistantTaskProposalSchema,
  ASSISTANT_FEEDBACK_RATINGS,
  ASSISTANT_FEEDBACK_REASONS,
  ASSISTANT_FEEDBACK_HOURLY_LIMIT,
  assistantFeedbackRatingSchema,
  assistantFeedbackReasonSchema,
  assistantFeedbackRequestSchema,
} from './ai.js';
export type {
  AiFeature,
  AiUsageStatus,
  AiErrorCode,
  AiStatusResponse,
  AiUsageResponse,
  FollowUpPurpose,
  FollowUpTone,
  FollowUpRecordType,
  FollowUpRequest,
  FollowUpModelOutput,
  FollowUpWhatsappOutput,
  FollowUpChannel,
  FollowUpRecipientQuery,
  FollowUpRecipientResponse,
  FollowUpResponse,
  DraftLanguage,
  DraftMode,
  QuickEdit,
  CustomerTone,
  FollowUpRevision,
  DraftContextItem,
  NextFollowUp,
  NextFollowUpBasis,
  DraftContextResponse,
  EmailTemplatePurpose,
  CreateEmailTemplateInput,
  RenameEmailTemplateInput,
  EmailTemplate,
  EmailTemplatesListResponse,
  AssistantToolName,
  AssistantLinkType,
  AssistantFallbackReason,
  AssistantRequest,
  AssistantContext,
  AssistantLink,
  AssistantResponse,
  AssistantTableBlock,
  AssistantChartBlock,
  AssistantBlock,
  AssistantTaskProposal,
  AssistantFeedbackRating,
  AssistantFeedbackReason,
  AssistantFeedbackRequest,
} from './ai.js';
export {
  SCORE_BANDS,
  SCORE_METHODS,
  SCORE_REASON_IMPACTS,
  LEAD_SCORE_ADJUSTMENT_MAX,
  LEAD_SCORE_REASONS_MIN,
  LEAD_SCORE_REASONS_MAX,
  LEAD_SCORE_REASON_TEXT_MAX,
  LEAD_SCORE_BATCH_MAX,
  LEAD_SCOREABLE_STATUSES,
  PRIORITY_OVERRIDE_REASON_MAX,
  PRIORITY_BAND_FILTERS,
  scoreBandSchema,
  scoreMethodSchema,
  leadScoreReasonSchema,
  leadScoreModelOutputSchema,
  leadScoreSchema,
  leadPriorityOverrideSchema,
  effectivePriority,
  priorityBandFilterSchema,
  scoreLeadResponseSchema,
  scoreBatchRequestSchema,
  scoreBatchResponseSchema,
  priorityOverrideRequestSchema,
} from './lead-score.js';
export type {
  ScoreBand,
  ScoreMethod,
  LeadScoreReason,
  LeadScoreModelOutput,
  LeadScore,
  LeadPriorityOverride,
  PriorityBandFilter,
  ScoreLeadResponse,
  ScoreBatchRequest,
  ScoreBatchResponse,
  PriorityOverrideRequest,
} from './lead-score.js';
export {
  LEAD_SCORE_CONFIG,
  LEAD_SCORE_SIGNALS,
  LEAD_SCORE_SIGNAL_LABELS,
} from './lead-score-config.js';
export type { LeadScoreSignal } from './lead-score-config.js';
export {
  BOOST_ACTIONS,
  LEAD_QUICK_FILTERS,
  GOING_COLD_DAYS,
  leadScoreFactorSchema,
  leadScoreBoostSchema,
  leadScoreDetailsSchema,
  leadScoreSummarySchema,
  leadQuickFilterSchema,
  leadScoreSummaryResponseSchema,
  scoreBatchResultSchema,
  leadQualityResponseSchema,
} from './lead-score.js';
export type {
  LeadScoreFactor,
  LeadScoreBoost,
  LeadScoreDetails,
  LeadScoreSummary,
  LeadQuickFilter,
  LeadScoreSummaryResponse,
  ScoreBatchResult,
  LeadQualityResponse,
} from './lead-score.js';
export { AI_RELAY_PATH, AI_RELAY_SECRET_HEADER, AI_RELAY_SECRET_MIN_LENGTH, AI_RELAY_GEMINI_API_VERSION, cleanHandTypedSetting } from './ai-relay.js';
