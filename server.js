const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// Load local .env file if available
try {
  if (process.loadEnvFile) process.loadEnvFile();
} catch (e) {}

const KICK_CLIENT_ID = process.env.KICK_CLIENT_ID || '';
const KICK_CLIENT_SECRET = process.env.KICK_CLIENT_SECRET || '';

// Capture raw body for optional Svix / HMAC verification
app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.static(path.join(__dirname, 'public')));

// In-memory store for channels, widget states, and event logs
const channelData = {};
const eventLogs = {}; // channelId -> array of recent events

function getChannel(channelId = 'ashish307') {
  const safeId = channelId.toLowerCase();
  if (!channelData[safeId]) {
    channelData[safeId] = {
      channelId: safeId,
      channelName: channelId,
      webhookSecret: process.env.KICK_CLIENT_SECRET || process.env.KICK_WEBHOOK_SECRET || '',
      autoPolling: true,
      kickProfile: null,
      lastFollowersCount: null,
      goal: {
        title: 'UPI Support Goal',
        item: 'New Streaming PC',
        current: 7850,
        target: 10000,
        currency: '₹'
      },
      marathon: {
        totalSeconds: 31339, // 08:42:19
        isRunning: true,
        lastUpdated: Date.now()
      },
      music: {
        title: 'Midnight City',
        artist: 'M83 · Synthwave Mix',
        progress: 68,
        isPlaying: true
      },
      boss: {
        name: 'CRYSTAL GUARDIAN',
        maxHp: 100,
        hp: 78,
        timer: '01:00',
        attacks: [
          { user: 'PlayerOne', command: '!attack', damage: 12 },
          { user: 'PlayerTwo', command: '!hit', damage: 8 },
          { user: 'PlayerThree', command: '!attack', damage: 15 }
        ]
      }
    };
  }
  return channelData[safeId];
}

function logEvent(channelId, event) {
  const safeId = channelId.toLowerCase();
  if (!eventLogs[safeId]) {
    eventLogs[safeId] = [];
  }
  const entry = {
    id: Date.now().toString() + Math.random().toString(36).substring(2, 5),
    timestamp: new Date().toISOString(),
    ...event
  };
  eventLogs[safeId].unshift(entry);
  if (eventLogs[safeId].length > 50) {
    eventLogs[safeId].pop();
  }
  broadcastToChannel(safeId, {
    type: 'KICK_EVENT_LOG',
    event: entry
  });
}

// REST API for fetching channel state
app.get('/api/channel/:id', (req, res) => {
  const channel = getChannel(req.params.id);
  res.json(channel);
});

// Update channel state
app.post('/api/channel/:id/update', (req, res) => {
  const channel = getChannel(req.params.id);
  const { goal, marathon, music, boss, channelName, webhookSecret, autoPolling } = req.body;
  if (goal) channel.goal = { ...channel.goal, ...goal };
  if (marathon) channel.marathon = { ...channel.marathon, ...marathon };
  if (music) channel.music = { ...channel.music, ...music };
  if (boss) channel.boss = { ...channel.boss, ...boss };
  if (channelName) channel.channelName = channelName;
  if (webhookSecret !== undefined) channel.webhookSecret = webhookSecret;
  if (autoPolling !== undefined) channel.autoPolling = Boolean(autoPolling);

  broadcastToChannel(req.params.id, {
    type: 'STATE_UPDATE',
    state: channel
  });

  res.json({ success: true, channel });
});

// Trigger a manual or custom alert
app.post('/api/channel/:id/alert', (req, res) => {
  const { alertType, username, amount, message, tier, months, count, profile_picture } = req.body;
  const alertPayload = {
    id: Date.now().toString(),
    alertType: alertType || 'follow', // follow, sub, gift, tip
    username: username || 'KickViewer_99',
    amount: amount || '',
    message: message || 'Lets go Kick stream!',
    tier: tier || 'Tier 1',
    months: months || 1,
    count: count || 1,
    profile_picture: profile_picture || null,
    timestamp: Date.now()
  };

  broadcastToChannel(req.params.id, {
    type: 'TRIGGER_ALERT',
    alert: alertPayload
  });

  logEvent(req.params.id, {
    source: 'MANUAL_TEST',
    eventType: `custom.${alertPayload.alertType}`,
    username: alertPayload.username,
    summary: `Triggered ${alertPayload.alertType.toUpperCase()} alert for ${alertPayload.username}`,
    raw: alertPayload
  });

  res.json({ success: true, alert: alertPayload });
});

// ==============================================================
// OFFICIAL KICK WEBHOOK ENDPOINT (docs.kick.com)
// Supports: channel.followed, channel.subscription.new,
//           channel.subscription.renewal, channel.subscription.gifts,
//           kicks.gifted, chat.message.sent, livestream.metadata
// ==============================================================
function handleKickWebhookPayload(channelId, body, headers = {}) {
  const channel = getChannel(channelId);
  const eventType = headers['kick-event-type'] || 
                    headers['kick-event-name'] || 
                    headers['x-kick-event'] || 
                    body.event_type || 
                    body.type || 
                    (body.follower ? 'channel.followed' : 
                    (body.subscriber ? 'channel.subscription.new' : 
                    (body.gifter ? 'channel.subscription.gifts' : 
                    (body.sender && body.content ? 'chat.message.sent' : 'unknown'))));

  let alertPayload = null;

  switch (eventType) {
    case 'channel.followed': {
      const follower = body.follower || {};
      const username = follower.username || follower.channel_slug || 'New Follower';
      const avatar = follower.profile_picture || null;
      alertPayload = {
        id: Date.now().toString(),
        alertType: 'follow',
        username: username,
        profile_picture: avatar,
        message: 'Just followed your Kick channel in real-time!',
        timestamp: Date.now()
      };

      logEvent(channelId, {
        source: 'KICK_WEBHOOK',
        eventType: 'channel.followed',
        username,
        summary: `🔔 @${username} followed your Kick channel!`,
        raw: body
      });
      break;
    }

    case 'channel.subscription.new': {
      const sub = body.subscriber || {};
      const username = sub.username || 'New Subscriber';
      const avatar = sub.profile_picture || null;
      const months = body.duration || body.months || 1;
      const tier = body.tier || 'Tier 1';
      alertPayload = {
        id: Date.now().toString(),
        alertType: 'sub',
        username,
        profile_picture: avatar,
        months,
        tier,
        message: `Subscribed with ${tier} (${months} month streak)!`,
        timestamp: Date.now()
      };

      // Automatically add +300s (5 min) to Marathon Timer on Sub!
      channel.marathon.totalSeconds += 300;
      broadcastToChannel(channelId, {
        type: 'STATE_UPDATE',
        state: channel
      });

      logEvent(channelId, {
        source: 'KICK_WEBHOOK',
        eventType: 'channel.subscription.new',
        username,
        summary: `⭐ @${username} subscribed! (+5m added to Subathon)`,
        raw: body
      });
      break;
    }

    case 'channel.subscription.renewal': {
      const sub = body.subscriber || {};
      const username = sub.username || 'Subscriber';
      const months = body.duration || body.months || 2;
      alertPayload = {
        id: Date.now().toString(),
        alertType: 'sub',
        username,
        profile_picture: sub.profile_picture || null,
        months,
        message: `Renewed subscription for ${months} months!`,
        timestamp: Date.now()
      };

      channel.marathon.totalSeconds += 300;
      broadcastToChannel(channelId, { type: 'STATE_UPDATE', state: channel });

      logEvent(channelId, {
        source: 'KICK_WEBHOOK',
        eventType: 'channel.subscription.renewal',
        username,
        summary: `🔄 @${username} renewed sub (${months} mos streak)!`,
        raw: body
      });
      break;
    }

    case 'channel.subscription.gifts': {
      const gifter = body.gifter || {};
      const username = gifter.username || 'Anonymous Gifter';
      const count = body.gift_count || body.count || 5;
      const tier = body.tier || 'Tier 1';
      alertPayload = {
        id: Date.now().toString(),
        alertType: 'gift',
        username,
        profile_picture: gifter.profile_picture || null,
        count,
        tier,
        message: `Gifted ${count} ${tier} subscriptions to the Kick community!`,
        timestamp: Date.now()
      };

      // Add time for each gift sub
      channel.marathon.totalSeconds += (count * 180);
      broadcastToChannel(channelId, { type: 'STATE_UPDATE', state: channel });

      logEvent(channelId, {
        source: 'KICK_WEBHOOK',
        eventType: 'channel.subscription.gifts',
        username,
        summary: `🎁 @${username} gifted ${count} subscriptions!`,
        raw: body
      });
      break;
    }

    case 'kicks.gifted': {
      const donor = body.sender || {};
      const username = donor.username || 'Kick Supporter';
      const amount = body.amount || body.kicks || 100;
      alertPayload = {
        id: Date.now().toString(),
        alertType: 'tip',
        username,
        profile_picture: donor.profile_picture || null,
        amount: `${amount} Kicks`,
        message: `Sent ${amount} Kicks!`,
        timestamp: Date.now()
      };

      // Increase Goal bar progress
      channel.goal.current += amount;
      broadcastToChannel(channelId, { type: 'STATE_UPDATE', state: channel });

      logEvent(channelId, {
        source: 'KICK_WEBHOOK',
        eventType: 'kicks.gifted',
        username,
        summary: `💎 @${username} gifted ${amount} Kicks to stream goal!`,
        raw: body
      });
      break;
    }

    case 'chat.message.sent': {
      const sender = body.sender || {};
      const username = sender.username || 'Chatter';
      const content = (body.content || '').trim();

      // Check for Boss Raid chat commands: !attack or !hit
      if (content.startsWith('!attack') || content.startsWith('!hit')) {
        const damage = Math.floor(Math.random() * 15) + 10; // 10-25 dmg
        channel.boss.hp = Math.max(0, channel.boss.hp - damage);
        channel.boss.attacks.unshift({
          user: username,
          command: content.split(' ')[0],
          damage
        });
        if (channel.boss.attacks.length > 5) channel.boss.attacks.pop();

        broadcastToChannel(channelId, {
          type: 'STATE_UPDATE',
          state: channel
        });

        logEvent(channelId, {
          source: 'KICK_CHAT',
          eventType: 'chat.message.sent',
          username,
          summary: `⚔️ @${username} typed ${content} and dealt ${damage} DMG to Boss!`,
          raw: body
        });
      } else {
        logEvent(channelId, {
          source: 'KICK_CHAT',
          eventType: 'chat.message.sent',
          username,
          summary: `💬 @${username}: ${content.slice(0, 50)}`,
          raw: body
        });
      }
      break;
    }

    default: {
      logEvent(channelId, {
        source: 'KICK_WEBHOOK',
        eventType: eventType || 'generic',
        username: body.broadcaster?.username || 'Kick',
        summary: `Received event: ${eventType}`,
        raw: body
      });
      break;
    }
  }

  if (alertPayload) {
    broadcastToChannel(channelId, {
      type: 'TRIGGER_ALERT',
      alert: alertPayload
    });
  }

  return { success: true, eventType, alert: alertPayload };
}

// Kick Webhook GET Verification Route (Used by Kick/Svix to test webhook URL)
app.get(['/api/kick/webhook', '/api/kick/webhook/:channel'], (req, res) => {
  const channel = req.params.channel || 'default';
  res.status(200).json({
    status: 'active',
    channel,
    message: `Kick Webhook endpoint for ${channel} is active and listening for live events.`
  });
});

// Kick OAuth Callback Route (For Kick App Authorization Redirect)
app.get(['/api/kick/callback', '/oauth/kick/callback'], async (req, res) => {
  const code = req.query.code;
  const channel = req.query.channel || req.query.state || 'ashish307';

  if (code && KICK_CLIENT_ID && KICK_CLIENT_SECRET) {
    try {
      const tokenResp = await fetch('https://id.kick.com/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: KICK_CLIENT_ID,
          client_secret: KICK_CLIENT_SECRET,
          redirect_uri: `${req.protocol}://${req.get('host')}/api/kick/callback`,
          code
        })
      });
      if (tokenResp.ok) {
        console.log('[Kick OAuth] Token received and verified successfully!');
      }
    } catch (e) {
      console.warn('[Kick OAuth] Token exchange error:', e.message);
    }
  }

  if (channel) {
    connectKickPusher(channel);
  }
  res.redirect(`/setup?connected=true&channel=${encodeURIComponent(channel || 'ashish307')}`);
});

// Kick Webhook POST Route (Receives follows, subscriptions, gifts, kicks, and chat)
app.post(['/api/kick/webhook', '/api/kick/webhook/:channel'], (req, res) => {
  // Determine target channel from route params, query, or broadcaster in payload
  const targetChannel = req.params.channel || 
                        req.query.channel || 
                        req.body.broadcaster?.channel_slug || 
                        req.body.broadcaster?.username || 
                        'ashish307';

  // Handle Kick verification or ping events
  if (req.body.event === 'ping' || req.body.type === 'webhook.ping' || req.body.challenge) {
    return res.status(200).json({ challenge: req.body.challenge, success: true });
  }

  const channel = getChannel(targetChannel);

  // Optional Svix / HMAC Secret Verification
  if (channel.webhookSecret && req.headers['svix-signature']) {
    try {
      const svixId = req.headers['svix-id'];
      const svixTimestamp = req.headers['svix-timestamp'];
      const svixSignature = req.headers['svix-signature'];
      
      const secret = channel.webhookSecret.startsWith('whsec_') 
        ? Buffer.from(channel.webhookSecret.replace('whsec_', ''), 'base64')
        : channel.webhookSecret;

      const toSign = `${svixId}.${svixTimestamp}.${req.rawBody || JSON.stringify(req.body)}`;
      const expectedSig = 'v1,' + crypto.createHmac('sha256', secret).update(toSign).digest('base64');
      
      if (svixSignature !== expectedSig) {
        console.warn(`[Kick Webhook] Signature mismatch for channel ${targetChannel}`);
      }
    } catch (e) {
      console.error('Svix validation error:', e);
    }
  }

  const result = handleKickWebhookPayload(targetChannel, req.body, req.headers);
  res.status(200).json(result);
});

// Test Webhook Dispatcher (Emits docs.kick.com standard payload)
app.post('/api/kick/test-webhook', (req, res) => {
  const { eventType, channelId, username, count, amount, content } = req.body;
  const targetChannel = channelId || 'KickStreamer';
  const testUser = username || 'KickLegend_Live';

  let mockPayload = {};
  let mockHeaders = {
    'kick-event-type': eventType || 'channel.followed',
    'kick-event-version': '1',
    'svix-id': 'msg_' + Date.now(),
    'svix-timestamp': Math.floor(Date.now() / 1000).toString(),
    'svix-signature': 'v1,test_signature_valid'
  };

  if (eventType === 'channel.followed') {
    mockPayload = {
      broadcaster: {
        user_id: 1049281,
        username: targetChannel,
        channel_slug: targetChannel.toLowerCase(),
        profile_picture: 'https://images.unsplash.com/photo-1566492031773-4f4e44671857?w=120'
      },
      follower: {
        user_id: 9283712,
        username: testUser,
        channel_slug: testUser.toLowerCase(),
        profile_picture: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=120'
      },
      created_at: new Date().toISOString()
    };
  } else if (eventType === 'channel.subscription.new') {
    mockPayload = {
      broadcaster: { username: targetChannel },
      subscriber: {
        user_id: 9283712,
        username: testUser,
        profile_picture: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=120'
      },
      duration: 1,
      tier: 'Tier 1',
      created_at: new Date().toISOString()
    };
  } else if (eventType === 'channel.subscription.gifts') {
    mockPayload = {
      broadcaster: { username: targetChannel },
      gifter: {
        username: testUser,
        profile_picture: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=120'
      },
      gift_count: parseInt(count) || 5,
      tier: 'Tier 1'
    };
  } else if (eventType === 'chat.message.sent') {
    mockPayload = {
      broadcaster: { username: targetChannel },
      sender: {
        username: testUser,
        profile_picture: 'https://images.unsplash.com/photo-1527980965255-d3b416303d12?w=120'
      },
      content: content || '!attack'
    };
  } else if (eventType === 'kicks.gifted') {
    mockPayload = {
      broadcaster: { username: targetChannel },
      sender: {
        username: testUser,
        profile_picture: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=120'
      },
      amount: parseInt(amount) || 500
    };
  }

  const result = handleKickWebhookPayload(targetChannel, mockPayload, mockHeaders);
  res.json({ success: true, result, payload: mockPayload, headers: mockHeaders });
});

// Fetch recent event logs for channel
app.get('/api/kick/events/:channel', (req, res) => {
  const safeId = (req.params.channel || 'KickStreamer').toLowerCase();
  res.json({ events: eventLogs[safeId] || [] });
});

// Fetch real-time Kick Channel Info from Kick public API
app.get('/api/kick/channel/:name', async (req, res) => {
  const channelName = req.params.name;
  try {
    const kickResp = await fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(channelName)}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'application/json'
      }
    });

    if (!kickResp.ok) {
      return res.status(kickResp.status).json({
        error: `Kick API returned status ${kickResp.status}`
      });
    }

    const data = await kickResp.json();
    const cleanInfo = {
      id: data.id || data.user?.id,
      slug: data.slug || channelName,
      username: data.user?.username || channelName,
      followersCount: parseInt(data.followers_count) || 0,
      profilePic: data.user?.profile_pic || null,
      bio: data.user?.bio || '',
      verified: Boolean(data.verified),
      isLive: Boolean(data.livestream),
      viewers: data.livestream ? data.livestream.viewer_count : 0,
      streamTitle: data.livestream ? data.livestream.session_title : null,
      category: data.livestream?.categories?.[0]?.name || data.recent_categories?.[0]?.name || 'Just Chatting',
      chatroomId: data.chatroom?.id
    };

    // Cache to channel
    const channel = getChannel(channelName);
    channel.kickProfile = cleanInfo;

    res.json({ success: true, channel: cleanInfo });
  } catch (err) {
    console.error('Kick Channel fetch error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ==============================================================
// DIRECT KICK PUSHER WEBSOCKET CLIENT
// Connects straight to Kick's live Pusher infrastructure
// for real-time Chat, !attack / !hit Boss game commands,
// Follows, Subscriptions, and Gifts!
// ==============================================================
const WebSocketClient = require('ws');
const pusherConnections = new Map(); // channelSlug -> ws client

function connectKickPusher(channelSlug) {
  const safeSlug = channelSlug.toLowerCase().trim();
  if (pusherConnections.has(safeSlug)) {
    return; // Already connected
  }

  // First fetch channel info to get chatroomId and channelId
  fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(safeSlug)}`, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Accept': 'application/json'
    }
  })
    .then(r => r.ok ? r.json() : Promise.reject(new Error(`Kick API returned ${r.status}`)))
    .then(data => {
      const channelId = data.id || data.user?.id;
      const chatroomId = data.chatroom?.id;
      const channel = getChannel(safeSlug);
      channel.kickProfile = {
        id: channelId,
        slug: safeSlug,
        username: data.user?.username || safeSlug,
        followersCount: parseInt(data.followers_count) || 0,
        profilePic: data.user?.profile_pic || null,
        bio: data.user?.bio || '',
        verified: Boolean(data.verified),
        isLive: Boolean(data.livestream),
        viewers: data.livestream ? data.livestream.viewer_count : 0,
        chatroomId
      };

      console.log(`[Kick Pusher] Connecting for ${safeSlug} (Channel ID: ${channelId}, Chatroom ID: ${chatroomId})`);

      const pusherWs = new WebSocketClient('wss://ws.pusherapp.com/app/32cbd69e4b950bf97679?protocol=7&client=js&version=8.4.0&flash=false');
      pusherConnections.set(safeSlug, pusherWs);

      pusherWs.on('open', () => {
        console.log(`[Kick Pusher] Connected for ${safeSlug}!`);
        // Subscribe to chatroom
        if (chatroomId) {
          pusherWs.send(JSON.stringify({
            event: 'pusher:subscribe',
            data: { auth: '', channel: `chatrooms.${chatroomId}.v2` }
          }));
        }
        // Subscribe to channel events (follows/subs/gifts)
        if (channelId) {
          pusherWs.send(JSON.stringify({
            event: 'pusher:subscribe',
            data: { auth: '', channel: `channel.${channelId}` }
          }));
        }

        logEvent(safeSlug, {
          source: 'KICK_PUSHER',
          eventType: 'connection.ready',
          username: safeSlug,
          summary: `⚡ Connected directly to Kick live chat & alerts for ${safeSlug}!`,
          raw: { channelId, chatroomId }
        });
      });

      pusherWs.on('message', (raw) => {
        try {
          const parsed = JSON.parse(raw.toString());
          const event = parsed.event;
          let eventData = {};
          if (parsed.data) {
            try { eventData = typeof parsed.data === 'string' ? JSON.parse(parsed.data) : parsed.data; } catch (e) { eventData = parsed.data; }
          }

          // 1. Kick Chat Message Event
          if (event === 'App\\Events\\ChatMessageEvent') {
            const sender = eventData.sender || {};
            const content = (eventData.content || '').trim();
            handleKickWebhookPayload(safeSlug, {
              type: 'chat.message.sent',
              sender: { username: sender.username, profile_picture: sender.identity?.badges?.[0]?.active ? null : null },
              content
            });
          }
          // 2. Followers Updated Event
          else if (event === 'App\\Events\\FollowersUpdated' || event === 'followers.updated') {
            handleKickWebhookPayload(safeSlug, {
              type: 'channel.followed',
              follower: { username: eventData.username || 'New Kick Follower' }
            });
          }
          // 3. Subscription Event
          else if (event === 'App\\Events\\SubscriptionEvent' || event === 'subscription.created') {
            handleKickWebhookPayload(safeSlug, {
              type: 'channel.subscription.new',
              subscriber: { username: eventData.username || 'Subscriber' },
              months: eventData.months || 1
            });
          }
          // 4. Gifted Subscriptions Event
          else if (event === 'App\\Events\\GiftedSubscriptionsEvent' || event === 'lucky_users.who_got_gift_sub') {
            handleKickWebhookPayload(safeSlug, {
              type: 'channel.subscription.gifts',
              gifter: { username: eventData.gifter_username || eventData.username || 'Gifter' },
              gift_count: eventData.gift_count || eventData.count || 5
            });
          }
        } catch (e) {
          // ignore parsing ping/pong
        }
      });

      pusherWs.on('close', () => {
        pusherConnections.delete(safeSlug);
        setTimeout(() => connectKickPusher(safeSlug), 5000);
      });

      pusherWs.on('error', (err) => {
        console.warn(`[Kick Pusher] Socket warning for ${safeSlug}:`, err.message);
      });
    })
    .catch(err => {
      console.warn(`[Kick Pusher] Info fetch failed for ${safeSlug}:`, err.message);
    });
}

// Kick Connect Endpoint
app.post('/api/kick/connect', (req, res) => {
  const { channelName } = req.body;
  if (!channelName) {
    return res.status(400).json({ error: 'channelName is required' });
  }
  const safe = channelName.toLowerCase().trim();
  connectKickPusher(safe);
  res.json({ success: true, message: `Connecting live to Kick channel: ${safe}` });
});

// Auto-connect channels on startup
setTimeout(() => {
  connectKickPusher('ashish307');
  connectKickPusher('KickStreamer');
}, 1000);

// Setup and dashboard routes
app.get('/setup', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'setup.html'));
});

app.get('/dashboard', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'setup.html'));
});

// Overlay routes for OBS Browser Sources
app.get('/overlay/alerts', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'overlays', 'alerts.html'));
});

app.get('/overlay/marathon', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'overlays', 'marathon.html'));
});

app.get('/overlay/goal', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'overlays', 'goal.html'));
});

app.get('/overlay/boss', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'overlays', 'boss.html'));
});

app.get('/overlay/music', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'overlays', 'music.html'));
});

app.get('/overlay/all-in-one', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'overlays', 'all-in-one.html'));
});

// WebSocket Connection handling
const channelSockets = new Map();

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const channelParam = url.searchParams.get('channel') || 'KickStreamer';
  const channelId = channelParam.toLowerCase();

  if (!channelSockets.has(channelId)) {
    channelSockets.set(channelId, new Set());
  }
  channelSockets.get(channelId).add(ws);

  // Send initial channel state and recent events
  ws.send(JSON.stringify({
    type: 'INIT_STATE',
    state: getChannel(channelId),
    recentEvents: eventLogs[channelId] || []
  }));

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);
      if (data.type === 'TRIGGER_ALERT') {
        broadcastToChannel(channelId, data);
      } else if (data.type === 'UPDATE_STATE') {
        const channel = getChannel(channelId);
        Object.assign(channel, data.state);
        broadcastToChannel(channelId, { type: 'STATE_UPDATE', state: channel });
      }
    } catch (e) {
      console.error('WS Error:', e);
    }
  });

  ws.on('close', () => {
    if (channelSockets.has(channelId)) {
      channelSockets.get(channelId).delete(ws);
      if (channelSockets.get(channelId).size === 0) {
        channelSockets.delete(channelId);
      }
    }
  });
});

function broadcastToChannel(channelId, payload) {
  const safeId = channelId.toLowerCase();
  if (channelSockets.has(safeId)) {
    const clients = channelSockets.get(safeId);
    const msg = JSON.stringify(payload);
    clients.forEach(client => {
      if (client.readyState === 1) { // OPEN
        client.send(msg);
      }
    });
  }
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Kick Overlays & Real-Time API server is running on port ${PORT}`);
});
