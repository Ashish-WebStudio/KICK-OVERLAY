const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// Load local .env file directly to guarantee latest variables
const fs = require('fs');
try {
  if (fs.existsSync('.env')) {
    const envFileContent = fs.readFileSync('.env', 'utf8');
    envFileContent.split(/\r?\n/).forEach(line => {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        const idx = trimmed.indexOf('=');
        if (idx !== -1) {
          const k = trimmed.slice(0, idx).trim();
          const v = trimmed.slice(idx + 1).trim();
          process.env[k] = v;
        }
      }
    });
  }
} catch (e) {
  console.warn('[Env] Notice loading .env:', e.message);
}

const KICK_CLIENT_ID = process.env.KICK_CLIENT_ID || '';
const KICK_CLIENT_SECRET = process.env.KICK_CLIENT_SECRET || '';
const KICK_REDIRECT_URI = process.env.KICK_REDIRECT_URI || '';
const KICK_BOT_UA = 'KickBot/1.0';
const FALLBACK_UA = 'PostmanRuntime/7.39.0';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const BOTRIX_BID = process.env.BOTRIX_BID || 'LMqptfgGT6XXN64pdzny9g';

async function fetchBotrixLastFollower(bid = BOTRIX_BID) {
  if (!bid) return null;
  try {
    const res = await fetch(`https://botrix.live/api/v2/labels?bid=${encodeURIComponent(bid)}&type=ultimoFollow&platform=kick`, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': BROWSER_UA
      },
      signal: AbortSignal.timeout(4500)
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.value && typeof data.value === 'string') {
        const val = data.value.trim();
        if (val && val !== '{value}' && !val.startsWith('KickFollower') && val !== 'Sam_Mehra') {
          return val;
        }
      }
    }
  } catch (err) {
    // quiet fail
  }
  return null;
}

// Capture raw body for optional Svix / HMAC verification & support QR images up to 10MB
app.use(express.json({
  limit: '10mb',
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// Global state & SQLite Database persistence
const Database = require('./db');
let activePrimaryChannel = (process.env.KICK_CHANNEL || 'Ash_Vex').toLowerCase().trim();
const channelData = {};
const eventLogs = {}; // channelId -> array of recent events

function saveStateToFile(channelId = activePrimaryChannel) {
  const safeId = (channelId || activePrimaryChannel).toLowerCase().trim();
  if (channelData[safeId]) {
    Database.saveChannelState(safeId, channelData[safeId]);
  }
}

function getChannel(channelId = activePrimaryChannel) {
  const safeId = (channelId || activePrimaryChannel).toLowerCase().trim();
  if (!channelData[safeId]) {
    const saved = Database.loadChannelState(safeId);
    if (saved) {
      channelData[safeId] = saved;
    } else {
      channelData[safeId] = {
        channelId: safeId,
        channelName: channelId,
        webhookSecret: process.env.KICK_CLIENT_SECRET || process.env.KICK_WEBHOOK_SECRET || '',
        autoPolling: true,
        kickProfile: null,
        lastFollowersCount: null,
        lastSubscribersCount: null,
        lastPollTimestamp: null,
        pollerStatus: 'active',
        isAccountLinked: false,
        goal: {
          title: 'UPI Support Goal',
          item: 'Stream Goal',
          current: 0,
          target: 10000,
          currency: '₹',
          upiId: 'ashish3072002@okaxis',
          upiName: 'Ashish',
          qrImage: '',
          showQr: true
        },
        marathon: {
          totalSeconds: 0,
          isRunning: false,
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
        },
        followerGoal: {
          title: 'FOLLOWERS GOAL',
          current: 65,
          target: 100,
          lastFollower: '',
          locationTag: 'LIVE KICK STREAM',
          showLocationTag: true,
          barColor: '#53fc18',
          theme: 'kick-neon'
        }
      };
    }
  }

  // Restore latest known real follower from DB if not present in memory
  if (channelData[safeId]?.followerGoal && !channelData[safeId].followerGoal.lastFollower) {
    const dbFollower = Database.getLatestFollower(safeId);
    if (dbFollower) {
      channelData[safeId].followerGoal.lastFollower = dbFollower;
    }
  }

  // Ensure subscriber names (from leaderboards) or placeholders are never treated as followers
  if (channelData[safeId]?.followerGoal?.lastFollower) {
    const lf = channelData[safeId].followerGoal.lastFollower;
    if (lf.startsWith('KickFollower') || lf === 'Sam_Mehra' || lf.includes('_65')) {
      channelData[safeId].followerGoal.lastFollower = '';
    }
  }

  return channelData[safeId];
}

function logEvent(channelId, event) {
  const safeId = (channelId || activePrimaryChannel).toLowerCase().trim();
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

// ==============================================================
// KICK OFFICIAL APP OAUTH TOKEN MANAGER
// Uses Client Credentials to query official Kick Public v1 API
// ==============================================================
let appOAuthToken = null;
let tokenExpiresAt = 0;

async function getKickAppToken() {
  if (appOAuthToken && Date.now() < tokenExpiresAt - 60000) {
    return appOAuthToken;
  }
  if (!KICK_CLIENT_ID || !KICK_CLIENT_SECRET) {
    return null;
  }
  try {
    const resp = await fetch('https://id.kick.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': BROWSER_UA
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: KICK_CLIENT_ID,
        client_secret: KICK_CLIENT_SECRET
      }),
      signal: AbortSignal.timeout(10000)
    });
    if (resp.ok) {
      const data = await resp.json();
      appOAuthToken = data.access_token;
      tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;
      console.log('[Kick Auth] Successfully acquired Kick App OAuth Access Token');
      return appOAuthToken;
    } else {
      console.warn('[Kick Auth] Failed to get OAuth token:', resp.status);
    }
  } catch (err) {
    console.warn('[Kick Auth] Error requesting OAuth token:', err.message);
  }
  return null;
}

// Webhook auto-registration tracker
const registeredBroadcasters = new Set();
async function ensureWebhookSubscriptions(broadcasterId) {
  if (!broadcasterId || registeredBroadcasters.has(broadcasterId)) return;
  const token = await getKickAppToken();
  if (!token) return;

  const eventTypes = [
    { name: 'channel.followed', version: 1 },
    { name: 'channel.subscription.new', version: 1 },
    { name: 'channel.subscription.renewal', version: 1 },
    { name: 'channel.subscription.gifts', version: 1 },
    { name: 'chat.message.sent', version: 1 }
  ];

  try {
    for (const ev of eventTypes) {
      await fetch('https://api.kick.com/public/v1/events/subscriptions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({
          broadcaster_user_id: parseInt(broadcasterId),
          events: [ev],
          method: 'webhook'
        }),
        signal: AbortSignal.timeout(6000)
      }).catch(() => {});
    }
    registeredBroadcasters.add(broadcasterId);
    console.log(`[Kick Webhooks] ✅ Registered official webhook subscriptions for broadcaster ID: ${broadcasterId}`);
  } catch (e) {
    console.warn('[Kick Webhooks] Subscription note:', e.message);
  }
}

// ==============================================================
// REAL-TIME KICK LIVE POLLER
// Checks Kick channel status, followers, and subs every 3.5s
// When followers_count changes, it triggers a LIVE ALERT instantly!
// ==============================================================
async function pollKickChannel(channelSlug) {
  const safeSlug = (channelSlug || activePrimaryChannel).toLowerCase().trim();
  const channel = getChannel(safeSlug);

  let v2Followers = null;
  let v2ProfileData = null;

  // 1. KICK CHANNEL PUBLIC API (Fetches exact live followers_count, avatar, bio, stream info)
  // Use KickBot / PostmanRuntime User-Agents to avoid Cloudflare 403 blocks
  for (const ua of [KICK_BOT_UA, FALLBACK_UA]) {
    try {
      const resp = await fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(safeSlug)}`, {
        headers: {
          'User-Agent': ua,
          'Accept': 'application/json',
          'Accept-Language': 'en-US,en;q=0.9',
          'Referer': 'https://kick.com/'
        },
        signal: AbortSignal.timeout(6000)
      });

      if (resp.ok) {
        v2ProfileData = await resp.json();
        if (v2ProfileData && v2ProfileData.followers_count !== undefined) {
          v2Followers = parseInt(v2ProfileData.followers_count) || 0;
          break;
        }
      }
    } catch (err) {
      // try next UA
    }
  }

  // 2. OFFICIAL KICK v1 API (Authenticated via OAuth for subs and broadcaster user ID)
  let v1Subs = null;
  let broadcasterUserId = null;
  try {
    const token = await getKickAppToken();
    if (token) {
      const v1Resp = await fetch(`https://api.kick.com/public/v1/channels?slug=${encodeURIComponent(safeSlug)}`, {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/json',
          'User-Agent': BROWSER_UA
        },
        signal: AbortSignal.timeout(6000)
      });

      if (v1Resp.ok) {
        const v1Data = await v1Resp.json();
        const chInfo = v1Data.data?.[0];
        if (chInfo) {
          v1Subs = parseInt(chInfo.active_subscribers_count) || 0;
          broadcasterUserId = chInfo.broadcaster_user_id || chInfo.id;
          if (broadcasterUserId) {
            ensureWebhookSubscriptions(broadcasterUserId);
          }
        }
      }
    }
  } catch (err) {
    console.warn(`[Kick v1 API] Note polling ${safeSlug}:`, err.message);
  }

  // 3. Process Profile Data
  if (v2ProfileData) {
    const userObj = v2ProfileData.user || {};
    const effectiveFollowers = (v2Followers !== null) ? v2Followers : (channel.kickProfile?.followersCount || 0);

    if (!channel.kickProfile) {
      channel.kickProfile = {
        id: v2ProfileData.id || userObj.id || broadcasterUserId,
        slug: v2ProfileData.slug || safeSlug,
        username: userObj.username || v2ProfileData.slug || safeSlug,
        followersCount: effectiveFollowers,
        profilePic: userObj.profile_pic || userObj.profile_picture || null,
        bio: userObj.bio || '',
        verified: Boolean(v2ProfileData.verified),
        isLive: Boolean(v2ProfileData.livestream),
        viewers: v2ProfileData.livestream ? v2ProfileData.livestream.viewer_count : 0,
        streamTitle: v2ProfileData.livestream ? v2ProfileData.livestream.session_title : null,
        category: v2ProfileData.livestream?.categories?.[0]?.name || v2ProfileData.recent_categories?.[0]?.name || 'Just Chatting',
        chatroomId: v2ProfileData.chatroom?.id
      };
    } else {
      channel.kickProfile.followersCount = effectiveFollowers;
      if (userObj.username) channel.kickProfile.username = userObj.username;
      if (userObj.profile_pic) channel.kickProfile.profilePic = userObj.profile_pic;
      if (userObj.bio) channel.kickProfile.bio = userObj.bio;
      channel.kickProfile.isLive = Boolean(v2ProfileData.livestream);
      channel.kickProfile.viewers = v2ProfileData.livestream ? v2ProfileData.livestream.viewer_count : 0;
      channel.kickProfile.streamTitle = v2ProfileData.livestream ? v2ProfileData.livestream.session_title : channel.kickProfile.streamTitle;
      channel.kickProfile.chatroomId = v2ProfileData.chatroom?.id || channel.kickProfile.chatroomId;
    }

    channel.lastPollTimestamp = Date.now();
    channel.pollerStatus = 'active';

    // =========================================
    // FOLLOWER TRACKING & REAL-TIME ALERTS
    // =========================================
    if (channel.lastFollowersCount === null) {
      // First boot: set baseline with real follower count (e.g. 65)
      channel.lastFollowersCount = effectiveFollowers;
      if (channel.followerGoal) {
        channel.followerGoal.current = effectiveFollowers;
        if (channel.followerGoal.target <= effectiveFollowers) {
          channel.followerGoal.target = Math.max(100, Math.ceil((effectiveFollowers + 15) / 10) * 10);
        }
      }

      // Check BotRix for genuine last follower name on boot
      if (!channel.followerGoal.lastFollower || channel.followerGoal.lastFollower.startsWith('KickFollower') || channel.followerGoal.lastFollower === 'Sam_Mehra') {
        const bName = await fetchBotrixLastFollower();
        if (bName) {
          channel.followerGoal.lastFollower = bName;
          Database.recordFollower(safeSlug, bName, effectiveFollowers, 'BOTRIX_SYNC');
          saveStateToFile(safeSlug);
          console.log(`[BotRix Sync] ✅ Loaded genuine last follower for ${safeSlug}: @${bName}`);
        }
      }

      console.log(`[Kick Live Poller] ✅ Baseline established for ${safeSlug}: ${effectiveFollowers} followers! Goal synced.`);
      broadcastToChannel(safeSlug, { type: 'STATE_UPDATE', state: channel });
    } else if (effectiveFollowers > channel.lastFollowersCount) {
      const diff = effectiveFollowers - channel.lastFollowersCount;
      const previousFollower = channel.followerGoal?.lastFollower || '';
      console.log(`[Kick Live Poller] 🎉 NEW FOLLOWER DETECTED for ${safeSlug}! ${channel.lastFollowersCount} → ${effectiveFollowers} (+${diff})`);

      // Update counts immediately to prevent re-triggering on next poll
      channel.lastFollowersCount = effectiveFollowers;
      if (channel.followerGoal) {
        channel.followerGoal.current = effectiveFollowers;
        if (channel.followerGoal.target <= channel.followerGoal.current) {
          channel.followerGoal.target = Math.max(100, Math.ceil((channel.followerGoal.current + 15) / 10) * 10);
        }
      }

      // Fetch BotRix name — but BotRix API often lags behind Kick count updates
      let freshBotrixName = await fetchBotrixLastFollower();
      
      // If BotRix returned the SAME name we already have, it hasn't caught up yet
      // Retry after a short delay to give BotRix time to update
      if (freshBotrixName && freshBotrixName === previousFollower) {
        console.log(`[BotRix] ⏳ BotRix returned stale name @${freshBotrixName}, retrying in 2.5s...`);
        await new Promise(resolve => setTimeout(resolve, 2500));
        const retryName = await fetchBotrixLastFollower();
        if (retryName && retryName !== previousFollower) {
          freshBotrixName = retryName;
          console.log(`[BotRix] ✅ Retry got fresh name: @${freshBotrixName}`);
        } else {
          // Still stale — mark this event as pending so silent sync will alert later
          console.log(`[BotRix] ⏳ BotRix still stale after retry, deferring alert to BotRix sync...`);
          channel._pendingFollowerAlertCount = (channel._pendingFollowerAlertCount || 0) + diff;
          channel._pendingFollowerProfilePic = channel.kickProfile?.profilePic || null;
          freshBotrixName = null; // Don't use the stale name
        }
      }

      if (freshBotrixName && freshBotrixName !== previousFollower) {
        // BotRix has the actual new follower name — fire alert immediately
        channel.followerGoal.lastFollower = freshBotrixName;
        Database.recordFollower(safeSlug, freshBotrixName, effectiveFollowers, 'BOTRIX_LIVE');
        saveStateToFile(safeSlug);

        for (let i = 0; i < diff; i++) {
          const alertPayload = {
            id: Date.now().toString() + '_follow_' + i,
            alertType: 'follow',
            username: freshBotrixName,
            profile_picture: channel.kickProfile?.profilePic || null,
            message: 'Just followed your Kick stream in real-time!',
            timestamp: Date.now()
          };

          broadcastToChannel(safeSlug, { type: 'STATE_UPDATE', state: channel });
          broadcastToChannel(safeSlug, { type: 'TRIGGER_ALERT', alert: alertPayload });

          logEvent(safeSlug, {
            source: 'KICK_LIVE_SYNC',
            eventType: 'channel.followed',
            username: freshBotrixName,
            summary: `🔔 New follower on Kick: @${freshBotrixName}! Total: ${effectiveFollowers} followers`,
            raw: { currentFollowers: effectiveFollowers, diff, follower: freshBotrixName }
          });
        }
        console.log(`[Kick Alert] ✅ Fired alert for @${freshBotrixName} (count: ${effectiveFollowers})`);
      } else {
        // Update goal bar with count change but no alert yet (waiting for BotRix to catch up)
        broadcastToChannel(safeSlug, { type: 'STATE_UPDATE', state: channel });
        saveStateToFile(safeSlug);
        console.log(`[Kick Alert] ⏳ Count increased but BotRix name not ready, alert deferred (pending: ${channel._pendingFollowerAlertCount || 0})`);
      }
    } else if (effectiveFollowers < channel.lastFollowersCount) {
      console.log(`[Kick Live Poller] Follower count updated for ${safeSlug}: ${channel.lastFollowersCount} → ${effectiveFollowers}`);
      channel.lastFollowersCount = effectiveFollowers;
      if (channel.followerGoal) {
        channel.followerGoal.current = effectiveFollowers;
        broadcastToChannel(safeSlug, { type: 'STATE_UPDATE', state: channel });
      }
    } else {
      // Follower count unchanged — check BotRix for name updates
      const liveBotrix = await fetchBotrixLastFollower();
      if (liveBotrix && liveBotrix !== channel.followerGoal?.lastFollower) {
        channel.followerGoal.lastFollower = liveBotrix;
        Database.recordFollower(safeSlug, liveBotrix, effectiveFollowers, 'BOTRIX_SYNC');
        saveStateToFile(safeSlug);

        // If we have pending deferred alerts (BotRix was lagging when count increased),
        // NOW fire the alert with the correct name
        if (channel._pendingFollowerAlertCount && channel._pendingFollowerAlertCount > 0) {
          const pendingCount = channel._pendingFollowerAlertCount;
          channel._pendingFollowerAlertCount = 0;
          console.log(`[BotRix Sync] 🎉 BotRix caught up! Firing deferred alert for @${liveBotrix} (${pendingCount} pending)`);

          for (let i = 0; i < pendingCount; i++) {
            const alertPayload = {
              id: Date.now().toString() + '_deferred_follow_' + i,
              alertType: 'follow',
              username: liveBotrix,
              profile_picture: channel._pendingFollowerProfilePic || channel.kickProfile?.profilePic || null,
              message: 'Just followed your Kick stream in real-time!',
              timestamp: Date.now()
            };

            broadcastToChannel(safeSlug, { type: 'STATE_UPDATE', state: channel });
            broadcastToChannel(safeSlug, { type: 'TRIGGER_ALERT', alert: alertPayload });

            logEvent(safeSlug, {
              source: 'BOTRIX_DEFERRED',
              eventType: 'channel.followed',
              username: liveBotrix,
              summary: `🔔 @${liveBotrix} followed on Kick! (deferred alert)`,
              raw: { follower: liveBotrix, currentFollowers: effectiveFollowers }
            });
          }
          delete channel._pendingFollowerProfilePic;
        } else {
          // Just a quiet name sync for goal bar, no alert
          console.log(`[BotRix Sync] 📝 Updated last follower name: @${liveBotrix} (silent)`);
          broadcastToChannel(safeSlug, { type: 'STATE_UPDATE', state: channel });
        }
      }
    }
  }

  // Handle Subscriber count updates if available
  if (v1Subs !== null) {
    if (channel.lastSubscribersCount === null) {
      channel.lastSubscribersCount = v1Subs;
    } else if (v1Subs > channel.lastSubscribersCount) {
      const subDiff = v1Subs - channel.lastSubscribersCount;
      console.log(`[Kick Live Poller] ⭐ NEW SUBSCRIBER for ${safeSlug}! ${channel.lastSubscribersCount} → ${v1Subs} (+${subDiff})`);
      for (let i = 0; i < subDiff; i++) {
        const alertPayload = {
          id: Date.now().toString() + '_sub_' + i,
          alertType: 'sub',
          username: `KickSubscriber_${channel.lastSubscribersCount + 1 + i}`,
          profile_picture: channel.kickProfile?.profilePic || null,
          months: 1,
          tier: 'Tier 1',
          message: 'Subscribed to your Kick channel live!',
          timestamp: Date.now()
        };

        channel.marathon.totalSeconds += 300;
        broadcastToChannel(safeSlug, { type: 'STATE_UPDATE', state: channel });
        broadcastToChannel(safeSlug, { type: 'TRIGGER_ALERT', alert: alertPayload });

        logEvent(safeSlug, {
          source: 'KICK_V1_API',
          eventType: 'channel.subscription.new',
          username: alertPayload.username,
          summary: `⭐ New subscriber! (+5m added to Marathon)`,
          raw: { currentSubs: v1Subs, subDiff }
        });
      }
      channel.lastSubscribersCount = v1Subs;
    } else {
      channel.lastSubscribersCount = v1Subs;
    }
  }
}

// Start Background Poller (runs every 3.5 seconds once streamer links account or enables sync)
let pollerInterval = setInterval(() => {
  const channel = getChannel(activePrimaryChannel);
  if (channel && channel.autoPolling && channel.lastFollowersCount !== null) {
    pollKickChannel(activePrimaryChannel);
  }
}, 3500);

// Kick Webhook Payload Processor
function handleKickWebhookPayload(channelId, body, headers = {}) {
  const targetChannel = (channelId || activePrimaryChannel).toLowerCase().trim();
  const channel = getChannel(targetChannel);
  const eventType = headers['kick-event-type'] || 
                    headers['kick-event-name'] || 
                    headers['x-kick-event'] || 
                    body.event_type || 
                    body.type || 
                    body.event || 
                    (body.follower || body.data?.follower ? 'channel.followed' : 
                    (body.subscriber || body.data?.subscriber ? 'channel.subscription.new' : 
                    (body.gifter || body.data?.gifter ? 'channel.subscription.gifts' : 
                    (body.sender && body.content ? 'chat.message.sent' : 'unknown'))));

  let alertPayload = null;

  switch (eventType) {
    case 'channel.followed': {
      // Official Kick Developer Docs payload extraction:
      const follower = body.follower || body.data?.follower || body.user || body.data?.user || {};
      const username = follower.username || follower.channel_slug || follower.name || body.username || 'New Follower';
      const avatar = follower.profile_picture || follower.profile_pic || follower.avatar || null;
      
      alertPayload = {
        id: Date.now().toString(),
        alertType: 'follow',
        username: username,
        profile_picture: avatar,
        message: 'Just followed your Kick stream in real-time!',
        timestamp: Date.now()
      };

      if (channel.followerGoal) {
        channel.followerGoal.current = (channel.followerGoal.current || 0) + 1;
        channel.followerGoal.lastFollower = username;
        if (channel.followerGoal.target <= channel.followerGoal.current) {
          channel.followerGoal.target = Math.max(100, Math.ceil((channel.followerGoal.current + 15) / 10) * 10);
        }
        broadcastToChannel(targetChannel, { type: 'STATE_UPDATE', state: channel });
      }
      if (channel.kickProfile) {
        channel.kickProfile.followersCount = (channel.kickProfile.followersCount || 0) + 1;
      }
      
      // Persist to SQLite Database
      Database.recordFollower(targetChannel, username, channel.followerGoal?.current || 65, 'KICK_WEBHOOK');
      saveStateToFile(targetChannel);

      logEvent(targetChannel, {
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

      channel.marathon.totalSeconds += 300;
      broadcastToChannel(targetChannel, {
        type: 'STATE_UPDATE',
        state: channel
      });

      logEvent(targetChannel, {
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
      broadcastToChannel(targetChannel, { type: 'STATE_UPDATE', state: channel });

      logEvent(targetChannel, {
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

      channel.marathon.totalSeconds += (count * 180);
      broadcastToChannel(targetChannel, { type: 'STATE_UPDATE', state: channel });

      logEvent(targetChannel, {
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

      channel.goal.current += amount;
      broadcastToChannel(targetChannel, { type: 'STATE_UPDATE', state: channel });

      logEvent(targetChannel, {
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

      if (content.startsWith('!attack') || content.startsWith('!hit')) {
        const damage = Math.floor(Math.random() * 15) + 10;
        channel.boss.hp = Math.max(0, channel.boss.hp - damage);
        channel.boss.attacks.unshift({
          user: username,
          command: content.split(' ')[0],
          damage
        });
        if (channel.boss.attacks.length > 5) channel.boss.attacks.pop();

        broadcastToChannel(targetChannel, {
          type: 'STATE_UPDATE',
          state: channel
        });

        logEvent(targetChannel, {
          source: 'KICK_CHAT',
          eventType: 'chat.message.sent',
          username,
          summary: `⚔️ @${username} typed ${content} and dealt ${damage} DMG to Boss!`,
          raw: body
        });
      } else {
        logEvent(targetChannel, {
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
      logEvent(targetChannel, {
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
    broadcastToChannel(targetChannel, {
      type: 'TRIGGER_ALERT',
      alert: alertPayload
    });
  }

  return { success: true, eventType, alert: alertPayload };
}

// REST API for fetching channel state
app.get(['/api/state', '/api/channel/:id/state'], (req, res) => {
  const targetChannel = (req.params.id || req.query.channel || activePrimaryChannel).toLowerCase().trim();
  const channel = getChannel(targetChannel);
  res.json({ success: true, channel: targetChannel, state: channel });
});

app.get('/api/channel/:id', (req, res) => {
  const channel = getChannel(req.params.id);
  res.json(channel);
});

// Update channel state
app.post('/api/channel/:id/update', (req, res) => {
  const channel = getChannel(req.params.id);
  const { goal, followerGoal, marathon, music, boss, channelName, webhookSecret, autoPolling } = req.body;
  if (goal) channel.goal = { ...channel.goal, ...goal };
  if (followerGoal) {
    channel.followerGoal = { ...channel.followerGoal, ...followerGoal };
    if (followerGoal.lastFollower && !followerGoal.lastFollower.startsWith('KickFollower') && followerGoal.lastFollower !== 'Sam_Mehra') {
      Database.recordFollower(req.params.id, followerGoal.lastFollower, channel.followerGoal.current || 65, 'DASHBOARD');
    }
    Database.recordGoalHistory(req.params.id, 'follower', channel.followerGoal.title || 'FOLLOWERS GOAL', channel.followerGoal.current || 0, channel.followerGoal.target || 100, channel.followerGoal.locationTag || '');
  }
  if (marathon) channel.marathon = { ...channel.marathon, ...marathon };
  if (music) channel.music = { ...channel.music, ...music };
  if (boss) channel.boss = { ...channel.boss, ...boss };
  if (channelName) channel.channelName = channelName;
  if (webhookSecret !== undefined) channel.webhookSecret = webhookSecret;
  if (autoPolling !== undefined) channel.autoPolling = Boolean(autoPolling);

  if (goal) {
    Database.recordGoalHistory(req.params.id, 'upi', channel.goal.title || 'UPI Support Goal', channel.goal.current || 0, channel.goal.target || 10000, channel.goal.item || 'Stream Goal');
  }

  saveStateToFile(req.params.id);

  broadcastToChannel(req.params.id, {
    type: 'STATE_UPDATE',
    state: channel
  });

  res.json({ success: true, channel });
});

// History endpoint: Retrieve stored goals and follower history from SQLite
app.get('/api/channel/:id/history', (req, res) => {
  const safeId = (req.params.id || activePrimaryChannel).toLowerCase().trim();
  res.json({
    success: true,
    channel: safeId,
    followersHistory: Database.getFollowersHistory(safeId, 50),
    goalsHistory: Database.getGoalsHistory(safeId, 50),
    latestFollower: Database.getLatestFollower(safeId)
  });
});

// Sync real follower directly from BotRix live API
app.post(['/api/botrix/sync', '/api/channel/:id/botrix-sync'], async (req, res) => {
  const targetChannel = (req.params.id || req.body?.channel || activePrimaryChannel).toLowerCase().trim();
  const channel = getChannel(targetChannel);
  const botrixBid = req.body?.bid || BOTRIX_BID;

  const followerName = await fetchBotrixLastFollower(botrixBid);
  if (followerName) {
    channel.followerGoal.lastFollower = followerName;
    Database.recordFollower(targetChannel, followerName, channel.followerGoal.current || 65, 'BOTRIX_SYNC');
    saveStateToFile(targetChannel);

    broadcastToChannel(targetChannel, {
      type: 'STATE_UPDATE',
      state: channel
    });

    return res.json({
      success: true,
      lastFollower: followerName,
      message: `Successfully synced last follower from BotRix: @${followerName}`
    });
  }

  res.json({
    success: false,
    message: 'Could not retrieve follower label from BotRix'
  });
});

// Trigger a manual or custom alert directly to OBS
app.post('/api/channel/:id/alert', (req, res) => {
  const { alertType, username, amount, message, tier, months, count, profile_picture } = req.body;
  const targetChannel = (req.params.id || activePrimaryChannel).toLowerCase().trim();
  const alertPayload = {
    id: Date.now().toString(),
    alertType: alertType || 'follow',
    username: username || 'KickViewer_99',
    amount: amount || '',
    message: message || 'Just followed your Kick stream in real-time!',
    tier: tier || 'Tier 1',
    months: months || 1,
    count: count || 1,
    profile_picture: profile_picture || null,
    timestamp: Date.now()
  };

  const channel = getChannel(targetChannel);
  if (alertPayload.alertType === 'follow' && channel.followerGoal) {
    // For test alerts: update the display name but do NOT increment followerGoal.current
    // Incrementing current here causes the poller to see a mismatch with lastFollowersCount
    // and fire a duplicate stale alert on next poll cycle
    channel.followerGoal.lastFollower = alertPayload.username;
    broadcastToChannel(targetChannel, {
      type: 'STATE_UPDATE',
      state: channel
    });
  }

  broadcastToChannel(targetChannel, {
    type: 'TRIGGER_ALERT',
    alert: alertPayload
  });

  logEvent(targetChannel, {
    source: 'MANUAL_TEST',
    eventType: `custom.${alertPayload.alertType}`,
    username: alertPayload.username,
    summary: `Triggered ${alertPayload.alertType.toUpperCase()} alert for ${alertPayload.username}`,
    raw: alertPayload
  });

  res.json({ success: true, alert: alertPayload });
});

// Force Immediate Kick API Sync & Push live to OBS
app.post(['/api/kick/sync', '/api/channel/:id/sync'], async (req, res) => {
  const targetChannel = (req.params.id || req.body.channel || req.query.channel || activePrimaryChannel).toLowerCase().trim();
  const channel = getChannel(targetChannel);
  
  await pollKickChannel(targetChannel);

  const realFollowers = channel.kickProfile?.followersCount ?? channel.lastFollowersCount ?? 0;
  if (channel.followerGoal) {
    channel.followerGoal.current = realFollowers;
    if (channel.followerGoal.target <= realFollowers) {
      channel.followerGoal.target = Math.ceil((realFollowers + 15) / 10) * 10;
    }
  }

  broadcastToChannel(targetChannel, {
    type: 'STATE_UPDATE',
    state: channel
  });

  logEvent(targetChannel, {
    source: 'KICK_SYNC',
    eventType: 'channel.synced',
    username: targetChannel,
    summary: `🔄 Manual sync with Kick API completed! Live followers: ${realFollowers}`,
    raw: { followers: realFollowers, profile: channel.kickProfile }
  });

  res.json({
    success: true,
    channel: targetChannel,
    followersCount: realFollowers,
    subscribersCount: channel.lastSubscribersCount || 0,
    followerGoal: channel.followerGoal,
    profile: channel.kickProfile
  });
});

// Real-Time Kick Status endpoint for frontend and OBS
app.get('/api/kick/status', (req, res) => {
  const targetChannel = (req.query.channel || activePrimaryChannel).toLowerCase().trim();
  const channel = getChannel(targetChannel);
  const count = channel.kickProfile?.followersCount ?? channel.followerGoal?.current ?? channel.lastFollowersCount ?? 0;
  res.json({
    activePrimaryChannel,
    channel: targetChannel,
    username: channel.kickProfile?.username || targetChannel,
    followersCount: count,
    subscribersCount: channel.lastSubscribersCount ?? 0,
    isLive: Boolean(channel.kickProfile?.isLive),
    viewers: channel.kickProfile?.viewers ?? 0,
    streamTitle: channel.kickProfile?.streamTitle ?? null,
    profilePic: channel.kickProfile?.profilePic ?? null,
    pollerStatus: channel.pollerStatus,
    lastPollTimestamp: channel.lastPollTimestamp,
    hasOAuthToken: Boolean(appOAuthToken),
    recentEventsCount: (eventLogs[targetChannel] || []).length
  });
});

// Set active monitored channel dynamically
app.post('/api/kick/set-channel', async (req, res) => {
  const { channelName } = req.body;
  if (!channelName) {
    return res.status(400).json({ error: 'channelName is required' });
  }
  const safe = channelName.toLowerCase().trim();
  activePrimaryChannel = safe;
  const channel = getChannel(safe);
  channel.lastFollowersCount = null; // reset to establish fresh baseline
  await pollKickChannel(safe);

  const realFollowers = channel.kickProfile?.followersCount ?? 0;
  if (channel.followerGoal && realFollowers > 0) {
    channel.followerGoal.current = realFollowers;
    if (channel.followerGoal.target <= realFollowers) {
      channel.followerGoal.target = Math.ceil((realFollowers + 15) / 10) * 10;
    }
  }

  broadcastToChannel(safe, {
    type: 'STATE_UPDATE',
    state: channel
  });

  res.json({
    success: true,
    activePrimaryChannel: safe,
    channel: channel.kickProfile || channel,
    followersCount: realFollowers
  });
});

// Trigger a Real-Time Follow Event (Used by dashboard, webhooks, or test simulations)
app.post(['/api/channel/:name/follow', '/api/kick/follow'], (req, res) => {
  const targetChannel = (req.params.name || req.body.channel || activePrimaryChannel).toLowerCase().trim();
  const channel = getChannel(targetChannel);
  const username = req.body.username || req.body.name || 'New Follower';
  const avatar = req.body.profile_picture || req.body.avatar || null;

  if (channel.followerGoal) {
    channel.followerGoal.current = (parseInt(channel.followerGoal.current) || 0) + 1;
    channel.followerGoal.lastFollower = username;
  }
  if (channel.kickProfile) {
    channel.kickProfile.followersCount = (parseInt(channel.kickProfile.followersCount) || 0) + 1;
  }
  Database.recordFollower(targetChannel, username, channel.followerGoal?.current || 65, req.body.source || 'MANUAL_TRIGGER');
  saveStateToFile(targetChannel);

  const alertPayload = {
    id: Date.now().toString() + '_follow',
    alertType: 'follow',
    username,
    profile_picture: avatar,
    message: req.body.message || 'Just followed your Kick stream in real-time!',
    timestamp: Date.now()
  };

  broadcastToChannel(targetChannel, {
    type: 'STATE_UPDATE',
    state: channel
  });

  broadcastToChannel(targetChannel, {
    type: 'TRIGGER_ALERT',
    alert: alertPayload
  });

  logEvent(targetChannel, {
    source: req.body.source || 'REALTIME_TRIGGER',
    eventType: 'channel.followed',
    username,
    summary: `🔔 @${username} followed your Kick channel!`,
    raw: req.body
  });

  console.log(`[Kick Follow Event] 🎉 Follower recorded for ${targetChannel}: @${username} (Total: ${channel.followerGoal?.current})`);

  res.json({
    success: true,
    channel,
    alert: alertPayload
  });
});

// Kick Webhook GET Verification Route (Used by Kick/Svix to test webhook URL)
app.get(['/api/kick/webhook', '/api/kick/webhook/:channel'], (req, res) => {
  const channel = req.params.channel || activePrimaryChannel;
  res.status(200).json({
    status: 'active',
    channel,
    message: `Kick Webhook endpoint for ${channel} is active and listening for live events.`
  });
});

// Kick Webhook POST Route (Receives follows, subscriptions, gifts, kicks, and chat from Kick cloud)
app.post(['/api/kick/webhook', '/api/kick/webhook/:channel'], (req, res) => {
  const targetChannel = req.params.channel || 
                        req.query.channel || 
                        req.body.broadcaster?.channel_slug || 
                        req.body.broadcaster?.username || 
                        activePrimaryChannel;

  if (req.body.event === 'ping' || req.body.type === 'webhook.ping' || req.body.challenge) {
    return res.status(200).json({ challenge: req.body.challenge, success: true });
  }

  const result = handleKickWebhookPayload(targetChannel, req.body, req.headers);
  res.status(200).json(result);
});

// Test Webhook Dispatcher
app.post('/api/kick/test-webhook', (req, res) => {
  const { eventType, channelId, username, count, amount, content } = req.body;
  const targetChannel = channelId || activePrimaryChannel;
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
      broadcaster: { username: targetChannel, channel_slug: targetChannel.toLowerCase() },
      follower: {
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
        username: testUser,
        profile_picture: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=120'
      },
      duration: 1,
      tier: 'Tier 1'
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
  res.json({ success: true, result, payload: mockPayload });
});

// Fetch recent event logs for channel
app.get('/api/kick/events/:channel', (req, res) => {
  const safeId = (req.params.channel || activePrimaryChannel).toLowerCase().trim();
  res.json({ events: eventLogs[safeId] || [] });
});

// Fetch public channel info
app.get('/api/kick/channel/:name', async (req, res) => {
  const channelName = req.params.name;
  await pollKickChannel(channelName);
  const ch = getChannel(channelName);
  res.json({ success: true, channel: ch.kickProfile || ch });
});

// ==============================================================
// KICK OAUTH 2.1 AUTHENTICATION & ACCOUNT LINKING (docs.kick.com)
// Allows streamers to click "Link Kick Account" via official OAuth
// ==============================================================
let linkedKickUser = null;
const oauthPkceStore = new Map();

function generateRandomString(length = 64) {
  return crypto.randomBytes(length).toString('base64url').slice(0, length);
}

function generateCodeChallenge(verifier) {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

// 1. Initiate Kick OAuth 2.1 with PKCE
app.get('/auth/kick', (req, res) => {
  if (!KICK_CLIENT_ID) {
    return res.status(500).send('KICK_CLIENT_ID is not configured in .env');
  }

  const verifier = generateRandomString(64);
  const challenge = generateCodeChallenge(verifier);
  const state = generateRandomString(32);

  oauthPkceStore.set(state, {
    verifier,
    createdAt: Date.now()
  });

  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host') || `localhost:${PORT}`;
  const redirectUri = KICK_REDIRECT_URI || `${protocol}://${host}/auth/kick/callback`;

  const authUrl = new URL('https://id.kick.com/oauth/authorize');
  authUrl.searchParams.set('client_id', KICK_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'user:read channel:read events:subscribe');
  authUrl.searchParams.set('code_challenge', challenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('state', state);

  console.log(`[Kick OAuth] Initiating OAuth request:`);
  console.log(`  - Client ID: ${KICK_CLIENT_ID}`);
  console.log(`  - Redirect URI: ${redirectUri}`);
  console.log(`  - Target URL: ${authUrl.toString()}`);

  res.redirect(authUrl.toString());
});

// 2. Kick OAuth 2.1 Callback
app.get('/auth/kick/callback', async (req, res) => {
  const { code, state, error, error_description } = req.query;

  if (error) {
    return res.redirect(`/setup?oauth_error=${encodeURIComponent(error_description || error)}`);
  }

  const session = oauthPkceStore.get(state);
  if (!session) {
    return res.redirect('/setup?oauth_error=invalid_or_expired_state');
  }
  oauthPkceStore.delete(state);

  const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.get('host') || `localhost:${PORT}`;
  const redirectUri = KICK_REDIRECT_URI || `${protocol}://${host}/auth/kick/callback`;

  try {
    const tokenResp = await fetch('https://id.kick.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': BROWSER_UA
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: KICK_CLIENT_ID,
        client_secret: KICK_CLIENT_SECRET,
        redirect_uri: redirectUri,
        code,
        code_verifier: session.verifier
      }),
      signal: AbortSignal.timeout(12000)
    });

    if (!tokenResp.ok) {
      const errText = await tokenResp.text();
      console.error('[Kick OAuth] Token exchange error:', tokenResp.status, errText);
      return res.redirect(`/setup?oauth_error=token_failed_${tokenResp.status}`);
    }

    const tokenData = await tokenResp.json();
    const userAccessToken = tokenData.access_token;

    let username = '';
    let userId = null;
    let profilePic = null;

    try {
      const userResp = await fetch('https://api.kick.com/public/v1/users', {
        headers: {
          'Authorization': `Bearer ${userAccessToken}`,
          'Accept': 'application/json',
          'User-Agent': BROWSER_UA
        },
        signal: AbortSignal.timeout(8000)
      });
      if (userResp.ok) {
        const uData = await userResp.json();
        const userObj = uData.data?.[0] || uData.data || uData;
        username = userObj.username || userObj.name || '';
        userId = userObj.user_id || userObj.id || null;
        profilePic = userObj.profile_picture || null;
      }
    } catch (e) {
      console.warn('[Kick OAuth] User lookup error:', e.message);
    }

    if (!username) {
      username = activePrimaryChannel;
    }

    const safeUser = username.toLowerCase().trim();
    activePrimaryChannel = safeUser;
    const channel = getChannel(safeUser);

    linkedKickUser = {
      username: safeUser,
      displayName: username,
      userId,
      profilePic,
      accessToken: userAccessToken,
      refreshToken: tokenData.refresh_token || null,
      scope: tokenData.scope || '',
      linkedAt: Date.now()
    };

    if (profilePic && channel.kickProfile) {
      channel.kickProfile.profilePic = profilePic;
    }

    channel.isAccountLinked = true;
    channel.autoPolling = true;
    channel.lastFollowersCount = null; // Clean baseline upon account linking

    // Poll right away to sync live follower & stats for the newly linked account
    await pollKickChannel(safeUser);

    broadcastToChannel(safeUser, {
      type: 'STATE_UPDATE',
      state: channel
    });

    res.redirect(`/setup?oauth=success&channel=${encodeURIComponent(safeUser)}`);
  } catch (err) {
    console.error('[Kick OAuth] Exception:', err);
    res.redirect(`/setup?oauth_error=${encodeURIComponent(err.message)}`);
  }
});

// 3. OAuth Status Endpoint
app.get('/auth/kick/status', (req, res) => {
  res.json({
    linked: Boolean(linkedKickUser),
    user: linkedKickUser ? {
      username: linkedKickUser.username,
      displayName: linkedKickUser.displayName,
      userId: linkedKickUser.userId,
      profilePic: linkedKickUser.profilePic,
      linkedAt: linkedKickUser.linkedAt
    } : null,
    activePrimaryChannel
  });
});

// 4. Unlink Kick Account
app.post('/auth/kick/unlink', (req, res) => {
  linkedKickUser = null;
  res.json({ success: true, message: 'Kick account unlinked successfully' });
});

// Setup and dashboard routes
app.get(['/setup', '/dashboard'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'setup.html'));
});

// Overlay routes for OBS Browser Sources
app.get('/overlay/follower-goal', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'overlays', 'follower-goal.html'));
});
app.get('/overlay/alerts', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'overlays', 'alerts.html'));
});
app.get('/overlay/marathon', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'overlays', 'marathon.html'));
});
app.get('/overlay/goal', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'overlays', 'goal.html'));
});
app.get(['/overlay/qr', '/overlay/upi', '/overlay/upi-qr'], (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'overlays', 'upi.html'));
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

// WebSocket Connection handling for OBS Overlays & Studio
const channelSockets = new Map(); // channelId -> Set(ws)
const allSockets = new Set(); // Global set for broadcast fallback

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const channelParam = url.searchParams.get('channel');
  const channelId = (channelParam && !['default', 'kickstreamer', 'null', 'undefined'].includes(channelParam.toLowerCase().trim()))
    ? channelParam.toLowerCase().trim()
    : activePrimaryChannel;

  if (!channelSockets.has(channelId)) {
    channelSockets.set(channelId, new Set());
  }
  channelSockets.get(channelId).add(ws);
  allSockets.add(ws);

  // Send initial channel state and recent events to OBS overlay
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
      console.error('WS Message Error:', e);
    }
  });

  ws.on('close', () => {
    allSockets.delete(ws);
    if (channelSockets.has(channelId)) {
      channelSockets.get(channelId).delete(ws);
      if (channelSockets.get(channelId).size === 0) {
        channelSockets.delete(channelId);
      }
    }
  });
});

// Reliable Broadcast Function
// Broadcasts to matching channel subscribers AND any overlay client connected with fallback
function broadcastToChannel(channelId, payload) {
  const safeId = (channelId || activePrimaryChannel).toLowerCase().trim();
  const msg = JSON.stringify(payload);
  const sentSockets = new Set();

  // 1. Send to specific channel sockets
  if (channelSockets.has(safeId)) {
    channelSockets.get(safeId).forEach(client => {
      if (client.readyState === 1) { // OPEN
        client.send(msg);
        sentSockets.add(client);
      }
    });
  }

  // 2. Also send to 'all' or 'default' sockets
  ['all', 'default'].forEach(altId => {
    if (channelSockets.has(altId)) {
      channelSockets.get(altId).forEach(client => {
        if (!sentSockets.has(client) && client.readyState === 1) {
          client.send(msg);
          sentSockets.add(client);
        }
      });
    }
  });

  // 3. For TRIGGER_ALERT and STATE_UPDATE, broadcast to all active OBS overlays to prevent dropped alerts or mismatched states
  if (payload.type === 'TRIGGER_ALERT' || payload.type === 'STATE_UPDATE') {
    allSockets.forEach(client => {
      if (!sentSockets.has(client) && client.readyState === 1) {
        client.send(msg);
        sentSockets.add(client);
      }
    });
  }
}

// Initial Kick boot — acquires token and syncs activePrimaryChannel live follower baseline
(async () => {
  await getKickAppToken();
  if (activePrimaryChannel) {
    console.log(`⚡ Initializing live Kick channel sync for ${activePrimaryChannel}...`);
    await pollKickChannel(activePrimaryChannel);
  }
  console.log('⚡ Kick Overlays server ready & live sync active.');
})();

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`⚡ Kick Overlays & Real-Time Sync server is running on http://localhost:${PORT}`);
  console.log(`⚡ Active Kick Channel: ${activePrimaryChannel}`);
});
