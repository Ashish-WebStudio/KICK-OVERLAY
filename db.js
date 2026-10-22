const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_FILE = path.join(DATA_DIR, 'kick_overlays.db');
const JSON_BACKUP_FILE = path.join(DATA_DIR, 'channel_state.json');

let db = null;
let useSqlite = false;

try {
  // node:sqlite is native built-in from Node.js 22.5.0+ (No npm install required)
  const { DatabaseSync } = require('node:sqlite');
  db = new DatabaseSync(DB_FILE);
  useSqlite = true;

  // Initialize SQLite schema
  db.exec(`
    CREATE TABLE IF NOT EXISTS channel_settings (
      channel_id TEXT PRIMARY KEY,
      channel_name TEXT,
      last_follower TEXT,
      followers_count INTEGER,
      target_followers INTEGER,
      follower_goal_title TEXT,
      location_tag TEXT,
      show_location_tag INTEGER,
      upi_goal_title TEXT,
      upi_goal_item TEXT,
      upi_goal_current INTEGER,
      upi_goal_target INTEGER,
      upi_id TEXT,
      upi_name TEXT,
      show_qr INTEGER,
      marathon_seconds INTEGER,
      raw_state TEXT,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS followers_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT,
      username TEXT,
      count_at_time INTEGER,
      source TEXT,
      created_at TEXT
    );

    CREATE TABLE IF NOT EXISTS goals_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT,
      goal_type TEXT,
      title TEXT,
      current INTEGER,
      target INTEGER,
      item_name TEXT,
      status TEXT,
      created_at TEXT
    );
  `);
  console.log('[Database] 🗄️ SQLite Database initialized successfully at:', DB_FILE);
} catch (err) {
  console.warn('[Database] Native SQLite not available, falling back to persistent JSON engine:', err.message);
  useSqlite = false;
}

// In-memory fallback if SQLite is not available
let fallbackData = {
  settings: {},
  followers_history: [],
  goals_history: []
};

if (!useSqlite && fs.existsSync(JSON_BACKUP_FILE)) {
  try {
    fallbackData = JSON.parse(fs.readFileSync(JSON_BACKUP_FILE, 'utf8'));
  } catch (e) {}
}

const Database = {
  // Save or update channel state
  saveChannelState(channelId, state) {
    const safeId = (channelId || 'ash_vex').toLowerCase().trim();
    const now = new Date().toISOString();
    const lastFollower = state.followerGoal?.lastFollower || '';
    const followersCount = state.followerGoal?.current ?? 65;
    const targetFollowers = state.followerGoal?.target ?? 100;

    // Filter out fake placeholders before saving to DB
    const cleanFollower = (lastFollower.startsWith('KickFollower') || lastFollower === 'Sam_Mehra') ? '' : lastFollower;

    if (useSqlite && db) {
      try {
        const stmt = db.prepare(`
          INSERT INTO channel_settings (
            channel_id, channel_name, last_follower, followers_count, target_followers,
            follower_goal_title, location_tag, show_location_tag,
            upi_goal_title, upi_goal_item, upi_goal_current, upi_goal_target,
            upi_id, upi_name, show_qr, marathon_seconds, raw_state, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(channel_id) DO UPDATE SET
            channel_name = excluded.channel_name,
            last_follower = CASE WHEN excluded.last_follower != '' THEN excluded.last_follower ELSE channel_settings.last_follower END,
            followers_count = excluded.followers_count,
            target_followers = excluded.target_followers,
            follower_goal_title = excluded.follower_goal_title,
            location_tag = excluded.location_tag,
            show_location_tag = excluded.show_location_tag,
            upi_goal_title = excluded.upi_goal_title,
            upi_goal_item = excluded.upi_goal_item,
            upi_goal_current = excluded.upi_goal_current,
            upi_goal_target = excluded.upi_goal_target,
            upi_id = excluded.upi_id,
            upi_name = excluded.upi_name,
            show_qr = excluded.show_qr,
            marathon_seconds = excluded.marathon_seconds,
            raw_state = excluded.raw_state,
            updated_at = excluded.updated_at
        `);

        stmt.run(
          safeId,
          state.channelName || safeId,
          cleanFollower,
          followersCount,
          targetFollowers,
          state.followerGoal?.title || 'FOLLOWERS GOAL',
          state.followerGoal?.locationTag || 'LIVE STREAM',
          state.followerGoal?.showLocationTag ? 1 : 0,
          state.goal?.title || 'UPI Support Goal',
          state.goal?.item || 'Stream Goal',
          state.goal?.current ?? 0,
          state.goal?.target ?? 10000,
          state.goal?.upiId || '',
          state.goal?.upiName || '',
          state.goal?.showQr ? 1 : 0,
          state.marathon?.totalSeconds ?? 0,
          JSON.stringify(state),
          now
        );
      } catch (e) {
        console.warn('[Database] Error saving channel settings:', e.message);
      }
    }

    // Always keep JSON file in sync as safety backup
    try {
      fs.writeFileSync(JSON_BACKUP_FILE, JSON.stringify(state, null, 2), 'utf8');
    } catch (e) {}
  },

  // Load channel state
  loadChannelState(channelId) {
    const safeId = (channelId || 'ash_vex').toLowerCase().trim();

    if (useSqlite && db) {
      try {
        const stmt = db.prepare('SELECT * FROM channel_settings WHERE channel_id = ?');
        const row = stmt.get(safeId);
        if (row && row.raw_state) {
          const parsed = JSON.parse(row.raw_state);
          // Ensure DB's clean last_follower takes precedence
          if (row.last_follower && !row.last_follower.startsWith('KickFollower') && row.last_follower !== 'Sam_Mehra') {
            if (!parsed.followerGoal) parsed.followerGoal = {};
            parsed.followerGoal.lastFollower = row.last_follower;
          }
          return parsed;
        }
      } catch (e) {
        console.warn('[Database] Error loading channel settings:', e.message);
      }
    }

    // Fallback JSON read
    if (fs.existsSync(JSON_BACKUP_FILE)) {
      try {
        return JSON.parse(fs.readFileSync(JSON_BACKUP_FILE, 'utf8'));
      } catch (e) {}
    }
    return null;
  },

  // Record a follower in history table
  recordFollower(channelId, username, currentCount, source = 'WEBHOOK') {
    if (!username || username.startsWith('KickFollower') || username === 'Sam_Mehra' || username === 'New Follower') {
      return;
    }
    const safeId = (channelId || 'ash_vex').toLowerCase().trim();
    const now = new Date().toISOString();

    if (useSqlite && db) {
      try {
        const stmt = db.prepare(`
          INSERT INTO followers_history (channel_id, username, count_at_time, source, created_at)
          VALUES (?, ?, ?, ?, ?)
        `);
        stmt.run(safeId, username, currentCount, source, now);
        console.log(`[Database] 👤 Recorded real follower in SQLite: @${username} (Count: ${currentCount})`);
      } catch (e) {
        console.warn('[Database] Error recording follower:', e.message);
      }
    } else {
      if (!fallbackData.followers_history) fallbackData.followers_history = [];
      fallbackData.followers_history.unshift({
        channel_id: safeId,
        username,
        count_at_time: currentCount,
        source,
        created_at: now
      });
    }
  },

  // Record a goal change or completion in history table
  recordGoalHistory(channelId, goalType, title, current, target, itemName = '', status = 'active') {
    const safeId = (channelId || 'ash_vex').toLowerCase().trim();
    const now = new Date().toISOString();

    if (useSqlite && db) {
      try {
        const stmt = db.prepare(`
          INSERT INTO goals_history (channel_id, goal_type, title, current, target, item_name, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        stmt.run(safeId, goalType, title, current, target, itemName, status, now);
        console.log(`[Database] 🎯 Recorded goal snapshot: "${title}" [${current}/${target}] (${status})`);
      } catch (e) {
        console.warn('[Database] Error recording goal:', e.message);
      }
    } else {
      if (!fallbackData.goals_history) fallbackData.goals_history = [];
      fallbackData.goals_history.unshift({
        channel_id: safeId,
        goal_type: goalType,
        title,
        current,
        target,
        item_name: itemName,
        status,
        created_at: now
      });
    }
  },

  // Fetch follower history
  getFollowersHistory(channelId, limit = 20) {
    const safeId = (channelId || 'ash_vex').toLowerCase().trim();
    if (useSqlite && db) {
      try {
        const stmt = db.prepare('SELECT * FROM followers_history WHERE channel_id = ? ORDER BY id DESC LIMIT ?');
        return stmt.all(safeId, limit);
      } catch (e) {
        return [];
      }
    }
    return (fallbackData.followers_history || []).filter(f => f.channel_id === safeId).slice(0, limit);
  },

  // Fetch goals history
  getGoalsHistory(channelId, limit = 20) {
    const safeId = (channelId || 'ash_vex').toLowerCase().trim();
    if (useSqlite && db) {
      try {
        const stmt = db.prepare('SELECT * FROM goals_history WHERE channel_id = ? ORDER BY id DESC LIMIT ?');
        return stmt.all(safeId, limit);
      } catch (e) {
        return [];
      }
    }
    return (fallbackData.goals_history || []).filter(g => g.channel_id === safeId).slice(0, limit);
  },

  // Get the absolute latest follower recorded in the database
  getLatestFollower(channelId) {
    const safeId = (channelId || 'ash_vex').toLowerCase().trim();
    if (useSqlite && db) {
      try {
        const stmt = db.prepare(`
          SELECT username FROM followers_history 
          WHERE channel_id = ? AND username NOT LIKE 'KickFollower%' AND username != 'Sam_Mehra'
          ORDER BY id DESC LIMIT 1
        `);
        const row = stmt.get(safeId);
        if (row && row.username) return row.username;

        // Fallback to channel_settings table
        const setStmt = db.prepare('SELECT last_follower FROM channel_settings WHERE channel_id = ?');
        const sRow = setStmt.get(safeId);
        if (sRow && sRow.last_follower && !sRow.last_follower.startsWith('KickFollower') && sRow.last_follower !== 'Sam_Mehra') {
          return sRow.last_follower;
        }
      } catch (e) {}
    }
    return null;
  }
};

module.exports = Database;
