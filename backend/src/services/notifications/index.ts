/**
 * Notification System Module
 *
 * Alerts via Slack, Discord, email, and webhooks.
 */

export * from './types.js';

export {
  configure,
  addChannel,
  removeChannel,
  getConfig,
  notify,
  addEscalationRule,
  removeEscalationRule,
  getEscalationRules,
  checkEscalations,
  generateDailyDigest,
  sendDailyDigest,
  getNotifications,
  getNotification,
  clearOldNotifications,
  notifyInfo,
  notifySuccess,
  notifyWarning,
  notifyError,
  notifyCritical,
  notificationEvents,
} from './notificationService.js';
