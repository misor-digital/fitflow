/**
 * Data access layer module
 * Server-only functions for fetching business data from Supabase
 */

// Catalog data (box types, options, site config)
export {
  getBoxTypes,
  getBoxTypeById,
  getBoxPricesEur,
  getBoxTypeNames,
  getOptions,
  getOptionLabels,
  getColors,
  getColorNames,
  getSiteConfig,
  upsertSiteConfig,
  getAllBoxPrices,
  getAllBoxPricesMap,
  calculatePrice,
} from './catalog';

// Re-export formatPrice from its canonical location
export { formatPrice } from '@/lib/catalog/format';

// Promo code data
export {
  validatePromoCode,
  getDiscountPercent,
  isValidPromoCode,
  incrementPromoCodeUsage,
  decrementPromoCodeUsage,
  getAppliedPromo,
  listPromoCodes,
  getPromoCodeById,
  createPromoCode,
  updatePromoCode,
  deletePromoCode,
  togglePromoCode,
  getPromoCodeStats,
  derivePromoStatus,
  type AppliedPromo,
  type PromoCodeFilters,
  type PromoCodeListResult,
  type PromoCodeStats,
  type PromoStatus,
} from './promo';

// Address data
export {
  getAddressesByUser,
  getAddressById,
  getDefaultAddress,
  createAddress,
  updateAddress,
  deleteAddress,
  setDefaultAddress,
  countAddressesByUser,
  getAddressByIdAdmin,
  updateAddressAdmin,
  deleteAddressAdmin,
  syncPhoneToProfile,
  unsetDefaultAddresses,
} from './addresses';

// Order data
export {
  createOrder,
  createImmediateSelfPickOrder,
  createImmediateStaffPickOrder,
  getOrderItems,
  getOrderItemsByOrders,
  getOrderIdsWithItems,
  describeVariants,
  ImmediateOrderError,
  StaffPickOrderError,
  OrderStatusConflictError,
  ORDER_CANCELLED_MESSAGE,
  ORDER_NOT_CANCELLABLE_MESSAGE,
  ORDER_STATUS_CHANGED_MESSAGE,
  ORDER_NOT_ASSIGNED_MESSAGE,
  type VariantDescription,
  type ImmediateOrderErrorCode,
  type StaffPickOrderErrorCode,
  getOrderById,
  getOrderByNumber,
  getOrderByNumberAndEmail,
  getOrdersByUser,
  updateOrderStatus,
  readOrderStatus,
  applyPromoToOrder,
  getOrderStatusHistory,
  getOrderStatusHistoryBatch,
  getOrdersCount,
  getOrdersPaginated,
  getOrphanedOrderCount,
  backfillOrphanedOrders,
} from './orders';

// Preorder conversion
export {
  getPreorderByToken,
  markPreorderConverted,
  getPreorderConversionStatus,
  getPreordersWithConversionInfo,
  getPreordersByUser,
  getPreorderById,
  getPreorderByOrderId,
} from './preorder-conversion';

// Delivery cycles
export {
  getDeliveryCycles,
  getDeliveryCycleById,
  getDeliveryCycleByIdDirect,
  getUpcomingCycle,
  getUpcomingCycles,
  getEarliestEligibleCycle,
  getCurrentRevealedCycle,
  getDeliveredCycles,
  getDeliveryCyclesForDropdown,
  getCurrentCycleId,
  createDeliveryCycle,
  updateDeliveryCycle,
  deleteDeliveryCycle,
  markCycleDelivered,
  revealCycle,
  archiveCycle,
  getCycleItems,
  getCycleItemById,
  createCycleItem,
  updateCycleItem,
  deleteCycleItem,
  reorderCycleItems,
  getDeliveryConfigMap,
  updateDeliveryConfig,
} from './delivery-cycles';

// Subscriptions
export {
  createSubscription,
  getSubscriptionById,
  getSubscriptionsByUser,
  getActiveSubscriptions,
  getSubscriptionsCount,
  getSubscriptionMRR,
  pauseSubscription,
  resumeSubscription,
  cancelSubscription,
  expireSubscription,
  updateSubscriptionPreferences,
  updateSubscriptionAddress,
  updateSubscriptionFrequency,
  adminUpdateSubscriptionFrequency,
  generateOrdersForCycle,
  getSubscriptionHistory,
  getSubscriptionsPaginated,
  getSubscriptionsForCycle,
  getOrdersBySubscription,
  enrichSubscriptionsWithLastCycle,
  getOrphanedSubscriptionCount,
  backfillOrphanedSubscriptions,
} from './subscriptions';

// Email campaigns
export {
  createCampaign,
  getCampaignById,
  getCampaignsPaginated,
  updateCampaign,
  updateCampaignStatus,
  incrementCampaignCounters,
  getScheduledCampaigns,
  getSendingCampaigns,
} from './email-campaigns';

export {
  addRecipients,
  getNextBatch,
  markRecipientSent,
  markRecipientFailed,
  markRecipientSkipped,
  updateRecipientStatus,
  getRecipientStats,
  getRecipientsPaginated,
} from './email-recipients';

export {
  logEmailSent,
  updateEmailLogStatus,
  updateEmailLogFromWebhook,
  getEmailLog,
  getEmailLogByEntity,
  getEmailStats,
} from './email-log';

export {
  getOrCreateMonthUsage,
  incrementUsage,
  canSendEmails,
  getUsageHistory,
  markAlertSent,
} from './email-usage';

export {
  recordCampaignAction,
  getCampaignHistory,
} from './email-campaign-history';

export { initializeEmailSystem } from './email-init';

// Delivery confirmation reminders
export {
  recordReminderSent,
  getRemindersByOrder,
  getLatestReminderByOrder,
  getOrdersNeedingDeliveryAction,
  getReminderCountsByOrders,
  type OrderNeedingAction,
} from './delivery-reminders';

// Customer data
export {
  getCustomersPaginated,
  getCustomersStats,
} from './customers';

// Inventory (stock for immediate boxes)
export {
  InventoryError,
  listInventoryCategories,
  getInventoryCategory,
  createInventoryCategory,
  updateInventoryCategory,
  listCategoryProperties,
  createCategoryProperty,
  updateCategoryProperty,
  deleteCategoryProperty,
  listInventoryProducts,
  getInventoryProduct,
  createInventoryProduct,
  updateInventoryProduct,
  createInventoryVariant,
  updateInventoryVariant,
  recordInventoryMovement,
  listVariantMovements,
  type InventoryErrorCode,
  type InventoryProductWithVariants,
  type InventoryMovementWithRefs,
  type StaffInventoryMovementReason,
} from './inventory';

// Editions (special boxes "Специални кутии")
export {
  EditionError,
  listEditions,
  getEditionById,
  getEditionBySlug,
  getEditionNames,
  createEdition,
  updateEdition,
  setEditionActive,
  setEditionArchived,
  listProductChoices,
  type EditionErrorCode,
  type EditionProductChoice,
  type Edition,
  type EditionSlot,
  type EditionSlotInput,
  type EditionInput,
} from './editions';

// Edition storefront (public data for the special box page) and reservations
export {
  getEditionStorefront,
  getSelectionVariants,
  fillableTiers,
  tierSlots,
  type EditionStorefront,
  type StorefrontTier,
  type StorefrontTierSlot,
  type StorefrontCategory,
  type StorefrontProduct,
  type StorefrontVariant,
  type StorefrontProperty,
  type SelectionVariant,
} from './edition-storefront';

export {
  ReservationError,
  RESERVATION_TTL_MINUTES,
  reserveInventory,
  releaseInventoryReservation,
  type ReservationErrorCode,
  type ReserveInventoryInput,
} from './inventory-reservations';

// Staff side of "Остави избора на нас": assigning items to an order
export {
  AssignItemsError,
  assignOrderItems,
  getAssignableSlots,
  type AssignItemsErrorCode,
  type AssignableSlot,
  type AssignableVariant,
} from './staff-pick';

// Feedback forms
export {
  validateFormSchema,
  isValidSlug,
  createFeedbackForm,
  updateFeedbackForm,
  deleteFeedbackForm,
  getFeedbackFormById,
  getFeedbackFormBySlug,
  getFeedbackFormsPaginated,
  createFeedbackResponse,
  getResponsesByForm,
  getResponseCountByForm,
  hasUserResponded,
  recordFormAction,
  getFormHistory,
} from './feedback-forms';
