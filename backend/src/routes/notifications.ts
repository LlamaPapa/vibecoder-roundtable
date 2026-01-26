/**
 * Notification System API Routes
 *
 * Endpoints for managing notifications and alerts.
 */

import { Router, Request, Response } from 'express';
import {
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
  notificationEvents,
} from '../services/notifications/index.js';

const router = Router();

// Get notification config
router.get('/config', (req: Request, res: Response) => {
  res.json(getConfig());
});

// Configure notifications
router.post('/configure', (req: Request, res: Response) => {
  try {
    configure(req.body);
    res.json({ success: true, config: getConfig() });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to configure' });
  }
});

// Add a channel
router.post('/channels', (req: Request, res: Response) => {
  try {
    addChannel(req.body);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to add channel' });
  }
});

// Remove a channel
router.delete('/channels/:type', (req: Request, res: Response) => {
  const success = removeChannel(req.params.type as any);
  res.json({ success });
});

// Send a notification
router.post('/send', async (req: Request, res: Response) => {
  try {
    const { title, message, channel, priority, category, projectId, projectName, metadata } = req.body;

    if (!title || !message) {
      res.status(400).json({ error: 'Missing required fields: title, message' });
      return;
    }

    const notification = await notify(title, message, {
      channel,
      priority,
      category,
      projectId,
      projectName,
      metadata,
    });
    res.json(notification);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to send notification' });
  }
});

// Get all notifications
router.get('/notifications', (req: Request, res: Response) => {
  const limit = parseInt(req.query.limit as string) || 100;
  res.json(getNotifications(limit));
});

// Get specific notification
router.get('/notifications/:id', (req: Request, res: Response) => {
  const notification = getNotification(req.params.id);
  if (!notification) {
    res.status(404).json({ error: 'Notification not found' });
    return;
  }
  res.json(notification);
});

// Clear old notifications
router.post('/clear-old', (req: Request, res: Response) => {
  const { days } = req.body;
  const cleared = clearOldNotifications(days || 7);
  res.json({ success: true, cleared });
});

// Escalation rules
router.get('/escalation-rules', (req: Request, res: Response) => {
  res.json(getEscalationRules());
});

router.post('/escalation-rules', (req: Request, res: Response) => {
  try {
    const rule = addEscalationRule(req.body);
    res.json(rule);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to add rule' });
  }
});

router.delete('/escalation-rules/:ruleId', (req: Request, res: Response) => {
  const success = removeEscalationRule(req.params.ruleId);
  res.json({ success });
});

// Check escalations
router.post('/check-escalations', async (req: Request, res: Response) => {
  try {
    await checkEscalations(req.body);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to check escalations' });
  }
});

// Daily digest
router.post('/daily-digest', async (req: Request, res: Response) => {
  try {
    const { projectSummaries } = req.body;
    const digest = generateDailyDigest(projectSummaries || []);
    const notification = await sendDailyDigest(digest);
    res.json({ digest, notification });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to send digest' });
  }
});

// Test notification
router.post('/test', async (req: Request, res: Response) => {
  try {
    const notification = await notify(
      'Test Notification',
      'This is a test notification from the debugging pipeline.',
      { priority: 'low', category: 'info' }
    );
    res.json(notification);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Test failed' });
  }
});

// SSE for real-time events
router.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const events = [
    'configured', 'channelAdded', 'channelRemoved',
    'notificationSent', 'rateLimitExceeded',
    'escalationRuleAdded', 'escalationRuleRemoved', 'escalationTriggered',
  ];

  const listeners: Array<{ event: string; handler: (...args: any[]) => void }> = [];

  for (const event of events) {
    const handler = (...args: any[]) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(args)}\n\n`);
    };
    notificationEvents.on(event, handler);
    listeners.push({ event, handler });
  }

  req.on('close', () => {
    for (const { event, handler } of listeners) {
      notificationEvents.off(event, handler);
    }
  });
});

export default router;
