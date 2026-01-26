/**
 * Notification Service
 *
 * Handles alerts via Slack, Discord, email, and webhooks.
 * Includes escalation rules, daily digests, and rate limiting.
 */

import { EventEmitter } from 'events';
import { v4 as uuidv4 } from 'uuid';
import * as https from 'https';
import * as http from 'http';
import {
  Notification,
  NotificationConfig,
  NotificationChannel,
  NotificationPriority,
  NotificationCategory,
  ChannelConfig,
  SlackConfig,
  DiscordConfig,
  WebhookConfig,
  NotificationTemplate,
  DailyDigest,
  ProjectDigestSummary,
  EscalationRule,
} from './types.js';

// Event emitter
export const notificationEvents = new EventEmitter();

// Priority order for comparison
const PRIORITY_ORDER: Record<NotificationPriority, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

// Default configuration
const DEFAULT_CONFIG: NotificationConfig = {
  enabled: true,
  channels: [
    {
      type: 'console',
      enabled: true,
      config: { colors: true, timestamps: true },
    },
  ],
  minPriority: 'medium',
  rateLimit: 30,
  batchSimilar: true,
  batchWindow: 5000,
  dailyDigestEnabled: false,
  dailyDigestTime: '09:00',
};

// State
let config: NotificationConfig = { ...DEFAULT_CONFIG };
const notifications: Map<string, Notification> = new Map();
const templates: Map<string, NotificationTemplate> = new Map();
const escalationRules: Map<string, EscalationRule> = new Map();
const sentThisMinute: string[] = [];
let lastMinuteReset = Date.now();

// Batching
const pendingBatch: Map<string, Notification[]> = new Map();
const batchTimers: Map<string, NodeJS.Timeout> = new Map();

/**
 * Configure notification service
 */
export function configure(newConfig: Partial<NotificationConfig>): void {
  config = { ...config, ...newConfig };
  notificationEvents.emit('configured', config);
}

/**
 * Add a notification channel
 */
export function addChannel(channel: ChannelConfig): void {
  const existing = config.channels.findIndex(c => c.type === channel.type);
  if (existing >= 0) {
    config.channels[existing] = channel;
  } else {
    config.channels.push(channel);
  }
  notificationEvents.emit('channelAdded', channel);
}

/**
 * Remove a notification channel
 */
export function removeChannel(type: NotificationChannel): boolean {
  const index = config.channels.findIndex(c => c.type === type);
  if (index >= 0) {
    config.channels.splice(index, 1);
    notificationEvents.emit('channelRemoved', type);
    return true;
  }
  return false;
}

/**
 * Get current config
 */
export function getConfig(): NotificationConfig {
  return { ...config };
}

/**
 * Send a notification
 */
export async function notify(
  title: string,
  message: string,
  options: {
    channel?: NotificationChannel;
    priority?: NotificationPriority;
    category?: NotificationCategory;
    projectId?: string;
    projectName?: string;
    metadata?: Record<string, any>;
  } = {}
): Promise<Notification> {
  const notification: Notification = {
    id: uuidv4(),
    channel: options.channel || 'console',
    priority: options.priority || 'medium',
    category: options.category || 'info',
    title,
    message,
    projectId: options.projectId,
    projectName: options.projectName,
    metadata: options.metadata,
    sent: false,
    createdAt: new Date().toISOString(),
  };

  notifications.set(notification.id, notification);

  if (!config.enabled) {
    notification.error = 'Notifications disabled';
    return notification;
  }

  // Check priority threshold
  if (PRIORITY_ORDER[notification.priority] < PRIORITY_ORDER[config.minPriority]) {
    notification.error = 'Below priority threshold';
    return notification;
  }

  // Check rate limit
  resetRateLimitIfNeeded();
  if (sentThisMinute.length >= config.rateLimit) {
    notification.error = 'Rate limit exceeded';
    notificationEvents.emit('rateLimitExceeded', notification);
    return notification;
  }

  // Batch similar notifications if enabled
  if (config.batchSimilar && notification.priority !== 'critical') {
    return batchNotification(notification);
  }

  // Send immediately
  await sendNotification(notification);

  return notification;
}

/**
 * Batch similar notifications
 */
function batchNotification(notification: Notification): Notification {
  const batchKey = `${notification.category}-${notification.projectId || 'global'}`;

  const batch = pendingBatch.get(batchKey) || [];
  batch.push(notification);
  pendingBatch.set(batchKey, batch);

  // Set timer if not already set
  if (!batchTimers.has(batchKey)) {
    const timer = setTimeout(() => {
      flushBatch(batchKey);
    }, config.batchWindow);
    batchTimers.set(batchKey, timer);
  }

  return notification;
}

/**
 * Flush a notification batch
 */
async function flushBatch(batchKey: string): Promise<void> {
  const batch = pendingBatch.get(batchKey) || [];
  pendingBatch.delete(batchKey);
  batchTimers.delete(batchKey);

  if (batch.length === 0) return;

  if (batch.length === 1) {
    await sendNotification(batch[0]);
    return;
  }

  // Combine into summary notification
  const first = batch[0];
  const summary: Notification = {
    id: uuidv4(),
    channel: first.channel,
    priority: batch.reduce((max, n) =>
      PRIORITY_ORDER[n.priority] > PRIORITY_ORDER[max] ? n.priority : max,
      first.priority as NotificationPriority
    ),
    category: first.category,
    title: `${batch.length} ${first.category} notifications`,
    message: batch.map(n => `- ${n.title}: ${n.message}`).join('\n'),
    projectId: first.projectId,
    projectName: first.projectName,
    metadata: { batchedCount: batch.length },
    sent: false,
    createdAt: new Date().toISOString(),
  };

  notifications.set(summary.id, summary);
  await sendNotification(summary);

  // Mark originals as batched
  for (const n of batch) {
    n.sent = true;
    n.metadata = { ...n.metadata, batchedInto: summary.id };
  }
}

/**
 * Send a notification to all applicable channels
 */
async function sendNotification(notification: Notification): Promise<void> {
  const applicableChannels = config.channels.filter(c => {
    if (!c.enabled) return false;
    if (c.categories && !c.categories.includes(notification.category)) return false;
    if (c.minPriority && PRIORITY_ORDER[notification.priority] < PRIORITY_ORDER[c.minPriority]) return false;
    return true;
  });

  const errors: string[] = [];

  for (const channel of applicableChannels) {
    try {
      await sendToChannel(notification, channel);
    } catch (error) {
      errors.push(`${channel.type}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  notification.sent = errors.length === 0 || errors.length < applicableChannels.length;
  notification.sentAt = new Date().toISOString();
  if (errors.length > 0) {
    notification.error = errors.join('; ');
  }

  sentThisMinute.push(notification.id);
  notificationEvents.emit('notificationSent', notification);
}

/**
 * Send to a specific channel
 */
async function sendToChannel(notification: Notification, channel: ChannelConfig): Promise<void> {
  switch (channel.type) {
    case 'slack':
      await sendSlack(notification, channel.config as SlackConfig);
      break;
    case 'discord':
      await sendDiscord(notification, channel.config as DiscordConfig);
      break;
    case 'webhook':
      await sendWebhook(notification, channel.config as WebhookConfig);
      break;
    case 'console':
      sendConsole(notification);
      break;
    case 'email':
      // Email would require nodemailer or similar
      console.log('[Notification] Email not implemented, logging:', notification.title);
      break;
  }
}

/**
 * Send to Slack
 */
async function sendSlack(notification: Notification, config: SlackConfig): Promise<void> {
  const color = {
    info: '#36a64f',
    success: '#2eb886',
    warning: '#daa038',
    error: '#cc0000',
    escalation: '#cc0000',
  }[notification.category];

  const payload = {
    channel: config.channel,
    username: config.username || 'Vibecoder Pipeline',
    icon_emoji: config.iconEmoji || ':robot_face:',
    attachments: [{
      color,
      title: notification.title,
      text: notification.message,
      fields: [
        notification.projectName && { title: 'Project', value: notification.projectName, short: true },
        { title: 'Priority', value: notification.priority, short: true },
        { title: 'Category', value: notification.category, short: true },
      ].filter(Boolean),
      ts: Math.floor(Date.now() / 1000),
    }],
  };

  await httpPost(config.webhookUrl, payload);
}

/**
 * Send to Discord
 */
async function sendDiscord(notification: Notification, config: DiscordConfig): Promise<void> {
  const color = {
    info: 0x36a64f,
    success: 0x2eb886,
    warning: 0xdaa038,
    error: 0xcc0000,
    escalation: 0xcc0000,
  }[notification.category];

  const payload = {
    username: config.username || 'Vibecoder Pipeline',
    avatar_url: config.avatarUrl,
    embeds: [{
      title: notification.title,
      description: notification.message,
      color,
      fields: [
        notification.projectName && { name: 'Project', value: notification.projectName, inline: true },
        { name: 'Priority', value: notification.priority, inline: true },
        { name: 'Category', value: notification.category, inline: true },
      ].filter(Boolean),
      timestamp: new Date().toISOString(),
    }],
  };

  await httpPost(config.webhookUrl, payload);
}

/**
 * Send to webhook
 */
async function sendWebhook(notification: Notification, config: WebhookConfig): Promise<void> {
  const payload = {
    id: notification.id,
    title: notification.title,
    message: notification.message,
    priority: notification.priority,
    category: notification.category,
    projectId: notification.projectId,
    projectName: notification.projectName,
    metadata: notification.metadata,
    timestamp: notification.createdAt,
  };

  const headers = { ...config.headers };
  if (config.authToken) {
    headers['Authorization'] = `Bearer ${config.authToken}`;
  }

  await httpPost(config.url, payload, headers);
}

/**
 * Send to console
 */
function sendConsole(notification: Notification): void {
  const prefix = {
    info: '\x1b[36m[INFO]\x1b[0m',
    success: '\x1b[32m[SUCCESS]\x1b[0m',
    warning: '\x1b[33m[WARNING]\x1b[0m',
    error: '\x1b[31m[ERROR]\x1b[0m',
    escalation: '\x1b[35m[ESCALATION]\x1b[0m',
  }[notification.category];

  const timestamp = new Date().toISOString();
  console.log(`${timestamp} ${prefix} ${notification.title}: ${notification.message}`);
}

/**
 * HTTP POST helper
 */
function httpPost(url: string, data: any, headers: Record<string, string> = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const protocol = urlObj.protocol === 'https:' ? https : http;

    const payload = JSON.stringify(data);

    const options = {
      hostname: urlObj.hostname,
      port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
      path: urlObj.pathname + urlObj.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        ...headers,
      },
    };

    const req = protocol.request(options, (res) => {
      if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
        resolve();
      } else {
        reject(new Error(`HTTP ${res.statusCode}`));
      }
    });

    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

/**
 * Reset rate limit counter if needed
 */
function resetRateLimitIfNeeded(): void {
  const now = Date.now();
  if (now - lastMinuteReset >= 60000) {
    sentThisMinute.length = 0;
    lastMinuteReset = now;
  }
}

/**
 * Add an escalation rule
 */
export function addEscalationRule(rule: Omit<EscalationRule, 'id'>): EscalationRule {
  const fullRule: EscalationRule = {
    id: uuidv4(),
    ...rule,
  };
  escalationRules.set(fullRule.id, fullRule);
  notificationEvents.emit('escalationRuleAdded', fullRule);
  return fullRule;
}

/**
 * Remove an escalation rule
 */
export function removeEscalationRule(ruleId: string): boolean {
  const deleted = escalationRules.delete(ruleId);
  if (deleted) {
    notificationEvents.emit('escalationRuleRemoved', ruleId);
  }
  return deleted;
}

/**
 * Get all escalation rules
 */
export function getEscalationRules(): EscalationRule[] {
  return Array.from(escalationRules.values());
}

/**
 * Check escalation rules against current state
 */
export async function checkEscalations(context: {
  failureCount?: number;
  consecutiveFailures?: number;
  projectId?: string;
  inSafeMode?: boolean;
}): Promise<void> {
  for (const rule of escalationRules.values()) {
    if (!rule.enabled) continue;

    // Check cooldown
    if (rule.lastTriggered) {
      const cooldownMs = rule.cooldown * 60 * 1000;
      if (Date.now() - new Date(rule.lastTriggered).getTime() < cooldownMs) {
        continue;
      }
    }

    let triggered = false;

    switch (rule.condition.type) {
      case 'failure-count':
        triggered = (context.failureCount || 0) >= (rule.condition.threshold || 5);
        break;
      case 'consecutive-failures':
        triggered = (context.consecutiveFailures || 0) >= (rule.condition.threshold || 3);
        break;
      case 'safe-mode':
        triggered = context.inSafeMode === true;
        break;
    }

    if (triggered) {
      rule.lastTriggered = new Date().toISOString();
      await notify(
        `Escalation: ${rule.name}`,
        `Escalation rule triggered: ${rule.name}`,
        {
          priority: rule.action.priority,
          category: 'escalation',
          projectId: context.projectId,
          metadata: { ruleId: rule.id, context },
        }
      );
      notificationEvents.emit('escalationTriggered', rule, context);
    }
  }
}

/**
 * Generate daily digest
 */
export function generateDailyDigest(projectSummaries: ProjectDigestSummary[]): DailyDigest {
  const today = new Date().toISOString().split('T')[0];

  // Get today's notifications
  const todayNotifications = Array.from(notifications.values())
    .filter(n => n.createdAt.startsWith(today));

  const byCategory: Record<NotificationCategory, number> = {
    info: 0, success: 0, warning: 0, error: 0, escalation: 0,
  };
  const byPriority: Record<NotificationPriority, number> = {
    low: 0, medium: 0, high: 0, critical: 0,
  };

  for (const n of todayNotifications) {
    byCategory[n.category]++;
    byPriority[n.priority]++;
  }

  const highlights: string[] = [];
  if (byCategory.error > 0) highlights.push(`${byCategory.error} errors occurred`);
  if (byCategory.escalation > 0) highlights.push(`${byCategory.escalation} escalations triggered`);

  const totalTests = projectSummaries.reduce((sum, p) => sum + p.testsRun, 0);
  const passRate = totalTests > 0
    ? Math.round(projectSummaries.reduce((sum, p) => sum + p.testsPassed, 0) / totalTests * 100)
    : 0;
  highlights.push(`Overall test pass rate: ${passRate}%`);

  return {
    date: today,
    projectSummaries,
    totalNotifications: todayNotifications.length,
    byCategory,
    byPriority,
    highlights,
  };
}

/**
 * Send daily digest
 */
export async function sendDailyDigest(digest: DailyDigest): Promise<Notification> {
  const message = [
    `Date: ${digest.date}`,
    `Total Notifications: ${digest.totalNotifications}`,
    '',
    'By Category:',
    ...Object.entries(digest.byCategory).map(([k, v]) => `  ${k}: ${v}`),
    '',
    'Highlights:',
    ...digest.highlights.map(h => `  - ${h}`),
    '',
    'Projects:',
    ...digest.projectSummaries.map(p =>
      `  ${p.projectName}: ${p.testsPassed}/${p.testsRun} tests, ${p.fixesSucceeded}/${p.fixesAttempted} fixes`
    ),
  ].join('\n');

  return notify('Daily Pipeline Digest', message, {
    priority: 'low',
    category: 'info',
  });
}

/**
 * Get all notifications
 */
export function getNotifications(limit: number = 100): Notification[] {
  return Array.from(notifications.values())
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, limit);
}

/**
 * Get notification by ID
 */
export function getNotification(id: string): Notification | null {
  return notifications.get(id) || null;
}

/**
 * Clear old notifications
 */
export function clearOldNotifications(olderThanDays: number = 7): number {
  const cutoff = Date.now() - olderThanDays * 24 * 60 * 60 * 1000;
  let cleared = 0;

  for (const [id, notification] of notifications) {
    if (new Date(notification.createdAt).getTime() < cutoff) {
      notifications.delete(id);
      cleared++;
    }
  }

  return cleared;
}

/**
 * Quick notification helpers
 */
export const notifyInfo = (title: string, message: string, projectId?: string) =>
  notify(title, message, { category: 'info', priority: 'low', projectId });

export const notifySuccess = (title: string, message: string, projectId?: string) =>
  notify(title, message, { category: 'success', priority: 'medium', projectId });

export const notifyWarning = (title: string, message: string, projectId?: string) =>
  notify(title, message, { category: 'warning', priority: 'high', projectId });

export const notifyError = (title: string, message: string, projectId?: string) =>
  notify(title, message, { category: 'error', priority: 'high', projectId });

export const notifyCritical = (title: string, message: string, projectId?: string) =>
  notify(title, message, { category: 'error', priority: 'critical', projectId });
