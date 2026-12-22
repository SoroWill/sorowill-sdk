/**
 * Public API surface of @sorowill/sdk.
 *
 * Everything exported from this module is part of the stable, semver-covered
 * API. Internal implementation types (e.g. Soroban's `xdr.ScVal`, the contract
 * spec adapter, RPC endpoint pool, debug logger) are intentionally NOT
 * re-exported and may change in any release. Import raw Soroban types from
 * `@stellar/stellar-sdk` directly if you need them.
 */
export {
  SoroWillClient,
  parseWillId,
  SoroWillInvalidIdError,
  buildContractDataLedgerKey,
  buildContractInstanceLedgerKey,
} from './SoroWillClient';
export { MAX_CHECKIN_PERIOD_DAYS } from './SoroWillClient';
export {
  MAX_CHECKIN_PERIOD_YEARS,
  getMaxCheckinPeriodDate,
  validateCheckinPeriodDate,
  validateCheckinPeriodDaysHorizon,
} from './validation';
export type {
  ContractStorageDurability,
  EventSubscription,
  EventSubscriptionOptions,
  EventSubscriptionTransport,
  RpcRetryOptions,
  SoroWillClientOptions,
  SoroWillNetwork,
  SoroWillRpcServer,
  SoroWillReadCacheOptions,
  SignedTransactionResult,
} from './SoroWillClient';
export { DEFAULT_CONTRACT_IDS } from './SoroWillClient';
export {
  SDK_REQUIRED_CONTRACT_METHODS,
  computeContractSpecVersion,
  describeContractVersionMismatch,
  readContractMeta,
} from './contractVersion';
export type { ContractSpecVersion } from './contractVersion';

export { HookManager } from './hooks';
export type {
  AfterInvokeContext,
  AfterInvokeHook,
  BeforeInvokeContext,
  BeforeInvokeHook,
  HookRegistry,
} from './hooks';

export {
  MultisigCollector,
  buildMultisigTransactionXdr,
  signWithSecretKey,
} from './multisig';
export type {
  CollectedSignature,
  MultisigCollectorOptions,
} from './multisig';

    export {
  buildFeeBumpXdr,
  clampFeeToBounds,
  computeNetworkFeeLoad,
  estimateFeeBumpFee,
  estimateSmartFee,
  isFeeEstimateStale,
  resolveFeeEstimationBounds,
  DEFAULT_CONGESTION_LOAD_RATIO,
  DEFAULT_CONGESTION_MULTIPLIER,
  DEFAULT_MAX_ESTIMATED_FEE,
  DEFAULT_MIN_ESTIMATED_FEE,
  refreshFeeEstimateIfStale,
  DEFAULT_FEE_STALENESS_THRESHOLD_MS,
  signFeeBumpXdr,
  submitFeeBump,
  submitFeeBumpTransaction,
  validateInnerTransactionSequence,
  StaleTransactionSequenceError,
} from './feeBump';
export type {
  ComputeTransactionCostBreakdownOptions,
  EstimateFeeBumpFeeOptions,
  EstimateSmartFeeOptions,
  FeeBumpOptions,
  FeeEstimate,
  FeeEstimationBounds,
  NetworkFeeLoad,
  SubmitFeeBumpOptions,
  TransactionCostBreakdown,
} from './feeBump';

export {
  SimulationResultError,
  UnsupportedSignatureAlgorithmError,
  NetworkMismatchError,
  assertSupportedSignatureAlgorithm,
  assertSignedTransactionXdrSignatures,
  assertTransactionNetwork,
  computeNetworkId,
  ED25519_SIGNATURE_LENGTH,
} from './txValidation';
export type {
  SimulationResponse,
  TransactionMatchOptions,
  SignatureValidationOptions,
  SignedTransactionLike,
} from './txValidation';

export type {
  BatchOperation,
  BatchOperationResult,
  BatchOperationStatus,
  BatchQueueOptions,
  BatchQueueResult,
  BatchResult,
  Beneficiary,
  CreateWillParams,
  EmergencyCheckInOptions,
  PaginatedWillsResult,
  PaginationOptions,
  RequestCostEstimate,
  RequestOptions,
  SoroWillEvent,
  SorobanEventType,
  UpdateBeneficiariesParams,
  Will,
  WillAccessControlInfo,
  WillAccessEntry,
  WillAccessType,
} from './types';
export { SOROBAN_EVENT_TYPES, WillStatus, WillErrorCode } from './types';
export { DEFAULT_WILL_STREAM_CHUNK_SIZE } from './types';
export type { WillStreamOptions } from './types';

export {
  WILL_STATES,
  WILL_STATE_TRANSITIONS,
  assertValidWillTransition,
  canTransitionWill,
  getValidNextStates,
  isTerminalWillState,
  isWillState,
} from './willStateMachine';

export {
  SDK_STATES,
  SDK_STATE_TRANSITIONS,
  SDK_STATE_EVENTS,
  SdkStateMachine,
  assertValidSdkTransition,
  canTransitionSdk,
  getValidNextSdkStates,
  isSdkState,
  isTerminalSdkState,
} from './sdkStateMachine';
export type {
  SdkState,
  SdkStateEvent,
  SdkStateTransition,
  SdkStateMachineOptions,
  SdkStateChangeListener,
} from './sdkStateMachine';

export { compareWills } from './willComparison';
export type {
  CompareWillsOptions,
  WillComparison,
  WillComparisonEntry,
  WillFieldName,
} from './willComparison';

export {
  DEFAULT_FREIGHTER_CONNECT_TIMEOUT_MS,
  DEFAULT_MULTISIG_SIGNER_TIMEOUT_MS,
  FreighterWalletAdapter,
  MultisigWalletAdapter,
  WalletSessionError,
  assertWalletSessionActive,
  connectWallet,
  freighterAdapter,
  getDefaultWalletAdapter,
  getPublicKey,
  isFreighterConnectionTimeoutError,
  isFreighterInstalled,
  isFreighterInstallCheckError,
  isSignTransactionTimeoutError,
  isValidWalletSessionToken,
  isWalletNetworkMismatchError,
  isWalletSessionError,
  signTransaction,
  validateWalletSessionToken,
} from './wallet';
export type {
  MultisigSigner,
  MultisigSignerResult,
  MultisigSignResult,
  MultisigWalletAdapterOptions,
  WalletAdapter,
  WalletAdapterError,
  WalletConnection,
  WalletSession,
  WalletSessionOptions,
} from './wallet';

export {
  DEFAULT_WEBHOOK_MAX_ATTEMPTS,
  DEFAULT_WEBHOOK_MAX_RETRY_DELAY_MS,
  DEFAULT_WEBHOOK_RETRY_BASE_DELAY_MS,
  DEFAULT_WEBHOOK_TIMEOUT_MS,
  InvalidWebhookUrlError,
  WEBHOOK_ATTEMPT_HEADER,
  WEBHOOK_DELIVERY_ID_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WebhookDeliveryError,
  WebhookManager,
  computeWebhookSignature,
  verifyWebhookSignature,
} from './webhooks';
export type {
  WebhookDeliveryResult,
  WebhookManagerOptions,
  WebhookPayload,
  WebhookRegistration,
} from './webhooks';

export { createAlbedoAdapter } from './adapters/albedo';
export type { AlbedoAdapterOptions } from './adapters/albedo';
export {
  LocalStorageWalletConnectSessionStore,
  MemoryWalletConnectSessionStore,
  WalletConnectAdapter,
  WalletConnectQrExpiredError,
  WalletConnectTimeoutError,
  WalletConnectUnsupportedMethodError,
} from './walletConnect';
export type {
  WalletConnectAdapterOptions,
  WalletConnectClient,
  WalletConnectConnectResult,
  WalletConnectSession,
  WalletConnectSessionNamespace,
  WalletConnectSessionStore,
} from './walletConnect';

export {
  IndexedDbCachePersistenceAdapter,
  LocalStorageCachePersistenceAdapter,
  MemoryCachePersistenceAdapter,
  ReadCache,
  applyCacheFieldChanges,
  createReadCacheKey,
  diffCacheValues,
  escapeCacheKeyComponent,
  escapeKeyComponent,
} from './cache';
export type {
  CacheFieldChange,
  CacheGetResult,
  CachePersistenceAdapter,
  CacheQueryOptions,
  CacheStrategy,
  PersistedCacheEntry,
  PersistedCachePatch,
  ReadCacheOptions,
} from './cache';

export {
  EventDeduplicator,
  addEventListener,
  getEventDeduplicationKey,
  matchesEventFilter,
  unsubscribeFromWillEvents,
  validateEventTypeFilter,
} from './events';
export type {
  DeduplicatableEvent,
  EventDeduplicatorOptions,
  EventFilter,
  WillEvent,
  WillEventListener,
  WillEventSource,
  WillEventSubscription,
} from './events';

export {
  AccountNotFundedError,
  AlreadyClaimedError,
  AlreadyVotedError,
  BatchNetworkMismatchError,
  BeneficiaryNotFoundError,
  BeneficiaryNotWhitelistedError,
  BeneficiaryValidationError,
  CheckinNotDueError,
  CheckinPeriodExceedsTtlError,
  ConfirmationWindowExpiredError,
  DuplicateBeneficiaryError,
  DuplicateGuardianError,
  DuplicateOperationError,
  ExorbitantFeeError,
  FixedAmountExceedsBalanceError,
  FreighterConnectionTimeoutError,
  FreighterInstallCheckError,
  FreighterNotAvailableError,
  GracePeriodActiveError,
  GracePeriodExpiredError,
  GracePeriodNotExpiredError,
  GuardianCooldownActiveError,
  HookExecutionError,
  HookRecursionError,
  InsufficientBalanceError,
  InvalidBeneficiaryAddressError,
  InvalidContractIdError,
  InvalidDayCountError,
  InvalidEventTypeFilterError,
  InvalidGuardianSignatureError,
  InvalidGuardianThresholdError,
  InvalidPaginationOptionsError,
  InvalidPercentageError,
  InvalidPercentagesError,
  InvalidPeriodError,
  InvalidPreimageError,
  InvalidPublicKeyError,
  InvalidSecretKeyError,
  InvalidSignedXdrEncodingError,
  InvalidSplitError,
  InvalidStellarAddressError,
  InvalidTimeLockError,
  InvalidTokenError,
  InvalidTransactionXdrError,
  InvalidWebSocketUrlError,
  TimeLockActiveError,
  InvokeFailedError,
  KeeperBountyExceedsMaxError,
  MergeWouldExceedLimitsError,
  MultisigTimeoutError,
  NotGuardianError,
  GuardianValidationError,
  InvalidCursorError,
  N

/* … truncated 5252 chars — edit only what you need near the top … */
