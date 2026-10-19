# ⚡ OverlayForge — Interactive Kick Stream Overlays & Widgets

High-performance, ultra-low-latency interactive Kick stream overlays, alert bars, marathon subathons, UPI donation goals, chat boss raids, and music widgets built for OBS Studio.

---

## 🚀 Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Start the Server
```bash
npm start
```
Server runs at: **`http://localhost:3000`**

---

## 🖥️ OBS Studio Browser Source URLs

Replace `KickStreamer` with your Kick username:

| Overlay Widget | OBS Browser Source URL | Resolution |
| :--- | :--- | :--- |
| **Alerts Bar (Follow / Sub / Gift / Tip)** | `http://localhost:3000/overlay/alerts?channel=KickStreamer` | 650 × 200 |
| **Marathon Subathon Timer** | `http://localhost:3000/overlay/marathon?channel=KickStreamer` | 450 × 200 |
| **UPI / Donation Goal Bar** | `http://localhost:3000/overlay/goal?channel=KickStreamer` | 480 × 180 |
| **Chat Boss Raid Game** | `http://localhost:3000/overlay/boss?channel=KickStreamer` | 450 × 240 |
| **Now Playing Music Card** | `http://localhost:3000/overlay/music?channel=KickStreamer` | 420 × 140 |
| **All-In-One Stream HUD** | `http://localhost:3000/overlay/all-in-one?channel=KickStreamer` | 1920 × 1080 |

---

## 🎮 Features

- **Kick Direct Pusher Integration**: Automatically connects to Kick live chatrooms and channel events (`FollowersUpdated`, `SubscriptionEvent`, `GiftedSubscriptionsEvent`).
- **Interactive Chat Boss Raid**: Viewers can attack the boss live using `!attack` and `!hit` directly in Kick chat!
- **Zero-Lag Audio**: Synthesized Web Audio API sound alerts built directly into the browser source with no external dependencies.
- **Customizable Studio**: Configure goals, timer additions, test alerts, and preview with transparency checkerboard at `/setup`.
- **Kick Webhook Ready**: Full support for docs.kick.com standard webhooks and Svix signature verification.
