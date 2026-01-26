/**
 * Notification System Types
 *
 * Types for alerts, notifications, and escalation.
 */

export type NotificationChannel = 'slack' | 'discord' | 'email' | 'webhook' | 'console';
export type NotificationPriority = 'low' | 'medium' | 'high' | 'critical';
export type NotificationCategory = 'info' | 'success' | 'warning' | 'error' | 'escalation';

export interface Notification {
  id: string;
  channel: NotificationChannel;
  priority: NotificationPriority;
  category: NotificationCategory;
  title: string;
  message: string;
  projectId?: string;
  projectName?: string;
  metadata?: Record<string, any>;
  sent: boolean;
  sentAt?: string;
  error?: string;
  createdAt: string;
}

export interface NotificationConfig {
  /** Enable notifications */
  enabled: boolean;
  /** Channels to use */
  channels: ChannelConfig[];
  /** Minimum priority to send */
  minPriority: NotificationPriority;
  /** Rate limit (max per minute) */
  rateLimit: number;
  /** Batch similar notifications */
  batchSimilar: boolean;
  /** Batch window in ms */
  batchWindow: number;
  /** Daily digest enabled */
  dailyDigestEnabled: boolean;
  /** Daily digest time (HH:MM) */
  dailyDigestTime: string;
}

export interface ChannelConfig {
  type: NotificationChannel;
  enabled: boolean;
  config: SlackConfig | DiscordConfig | EmailConfig | WebhookConfig | ConsoleConfig;
  categories?: NotificationCategory[];
  minPriority?: NotificationPriority;
}

export interface SlackConfig {
  webhookUrl: string;
  channel?: string;
  username?: string;
  iconEmoji?: string;
}

export interface DiscordConfig {
  webhookUrl: string;
  username?: string;
  avatarUrl?: string;
}

export interface EmailConfig {
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  from: string;
  to: string[];
  secure?: boolean;
}

export interface WebhookConfig {
  url: string;
  method: 'POST' | 'PUT';
  headers?: Record<string, string>;
  authToken?: string;
}

export interface ConsoleConfig {
  colors: boolean;
  timestamps: boolean;
}

export interface NotificationTemplate {
  id: string;
  name: string;
  category: NotificationCategory;
  titleTemplate: string;
  messageTemplate: string;
  defaultPriority: NotificationPriority;
}

export interface DailyDigest {
  date: string;
  projectSummaries: ProjectDigestSummary[];
  totalNotifications: number;
  byCategory: Record<NotificationCategory, number>;
  byPriority: Record<NotificationPriority, number>;
  highlights: string[];
}

export interface ProjectDigestSummary {
  projectId: string;
  projectName: string;
  testsRun: number;
  testsPassed: number;
  testsFailed: number;
  fixesAttempted: number;
  fixesSucceeded: number;
  pipelineStatus: string;
  notifications: number;
}

export interface EscalationRule {
  id: string;
  name: string;
  condition: EscalationCondition;
  action: EscalationAction;
  enabled: boolean;
  cooldown: number; // Minutes before re-escalating
  lastTriggered?: string;
}

export interface EscalationCondition {
  type: 'failure-count' | 'consecutive-failures' | 'safe-mode' | 'timeout' | 'custom';
  threshold?: number;
  projectId?: string;
  customCheck?: string;
}

export interface EscalationAction {
  channels: NotificationChannel[];
  priority: NotificationPriority;
  template?: string;
  additionalRecipients?: string[];
}
