// Setup Studio Dashboard Controller
let currentChannel = 'KickStreamer';
let channelState = null;
let socket = null;

document.addEventListener('DOMContentLoaded', () => {
  const channelInput = document.getElementById('kickChannelInput');
  const urlParams = new URLSearchParams(window.location.search);
  const requestedTab = urlParams.get('tab');

  // Load saved channel or fallback
  if (channelInput) {
    channelInput.value = localStorage.getItem('kick_channel') || 'KickStreamer';
    currentChannel = channelInput.value.trim() || 'KickStreamer';

    channelInput.addEventListener('change', (e) => {
      currentChannel = e.target.value.trim() || 'KickStreamer';
      localStorage.setItem('kick_channel', currentChannel);
      updateAllObsUrls();
      reloadAllIframes();
      connectWebSocket();
      connectKickAccount(currentChannel);
      showToast(`⚡ Connecting to Kick channel: ${currentChannel}`);
    });
  }

  // Handle Tab navigation
  const tabBtns = document.querySelectorAll('.widget-nav-btn');
  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      switchTab(btn.dataset.tab);
    });
  });

  if (requestedTab) {
    switchTab(requestedTab);
  }

  updateAllObsUrls();
  connectWebSocket();
  connectKickAccount(currentChannel);
  fetchInitialState();
});

function connectKickAccount(channel) {
  fetch('/api/kick/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channelName: channel })
  }).then(r => r.json()).then(data => {
    console.log('Kick live connect:', data);
  }).catch(err => console.warn(err));
}

function switchTab(tabId) {
  // Update nav buttons
  document.querySelectorAll('.widget-nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tabId);
  });

  // Update tab panels
  document.querySelectorAll('.tab-content').forEach(p => {
    p.style.display = (p.id === `tab-${tabId}`) ? 'block' : 'none';
  });
}

function updateAllObsUrls() {
  const origin = window.location.origin;
  const safeChannel = encodeURIComponent(currentChannel);

  const alertsUrl = `${origin}/overlay/alerts?channel=${safeChannel}`;
  const marathonUrl = `${origin}/overlay/marathon?channel=${safeChannel}`;
  const goalUrl = `${origin}/overlay/goal?channel=${safeChannel}`;
  const bossUrl = `${origin}/overlay/boss?channel=${safeChannel}`;
  const musicUrl = `${origin}/overlay/music?channel=${safeChannel}`;
  const allInOneUrl = `${origin}/overlay/all-in-one?channel=${safeChannel}`;

  setInputVal('alertsObsUrl', alertsUrl);
  setInputVal('marathonObsUrl', marathonUrl);
  setInputVal('goalObsUrl', goalUrl);
  setInputVal('bossObsUrl', bossUrl);
  setInputVal('musicObsUrl', musicUrl);
  setInputVal('allInOneObsUrl', allInOneUrl);
}

function setInputVal(id, val) {
  const el = document.getElementById(id);
  if (el) el.value = val;
}

function reloadAllIframes() {
  const safeChannel = encodeURIComponent(currentChannel);
  setIframeSrc('alertsFrame', `/overlay/alerts?channel=${safeChannel}`);
  setIframeSrc('marathonFrame', `/overlay/marathon?channel=${safeChannel}`);
  setIframeSrc('goalFrame', `/overlay/goal?channel=${safeChannel}`);
  setIframeSrc('bossFrame', `/overlay/boss?channel=${safeChannel}`);
  setIframeSrc('musicFrame', `/overlay/music?channel=${safeChannel}`);
  setIframeSrc('allInOneFrame', `/overlay/all-in-one?channel=${safeChannel}`);
}

function setIframeSrc(id, src) {
  const iframe = document.getElementById(id);
  if (iframe) iframe.src = src;
}

// WebSocket Connection to broadcast live test events
function connectWebSocket() {
  if (socket) {
    socket.close();
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/?channel=${encodeURIComponent(currentChannel)}`;

  try {
    socket = new WebSocket(wsUrl);

    socket.onopen = () => {
      const badge = document.getElementById('connectionBadge');
      if (badge) {
        badge.innerHTML = '● OBS LIVE SYNC ACTIVE';
        badge.style.color = 'var(--kick-green)';
        badge.style.borderColor = 'rgba(83, 252, 24, 0.4)';
      }
    };

    socket.onclose = () => {
      const badge = document.getElementById('connectionBadge');
      if (badge) {
        badge.innerHTML = '○ RECONNECTING...';
        badge.style.color = '#fca518';
      }
      setTimeout(connectWebSocket, 3000);
    };

    socket.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === 'INIT_STATE' || data.type === 'STATE_UPDATE') {
          channelState = data.state;
          populateFormWithState(data.state);
        }
      } catch (e) {
        console.error(e);
      }
    };
  } catch (e) {
    console.error('WS Connect error:', e);
  }
}

function fetchInitialState() {
  fetch(`/api/channel/${encodeURIComponent(currentChannel)}`)
    .then(r => r.json())
    .then(data => {
      channelState = data;
      populateFormWithState(data);
    })
    .catch(console.warn);
}

function populateFormWithState(state) {
  if (!state) return;
  if (state.goal) {
    const title = document.getElementById('goalTitleInput');
    const item = document.getElementById('goalItemInput');
    const currency = document.getElementById('goalCurrencyInput');
    const current = document.getElementById('goalCurrentInput');
    const target = document.getElementById('goalTargetInput');

    if (title) title.value = state.goal.title || 'UPI Support Goal';
    if (item) item.value = state.goal.item || 'New Streaming PC';
    if (currency) currency.value = state.goal.currency || '₹';
    if (current) current.value = state.goal.current || 7850;
    if (target) target.value = state.goal.target || 10000;
  }
}

// 1. Alerts trigger test
function sendTestAlert(type) {
  let payload = { alertType: type };

  if (type === 'follow') {
    payload.username = document.getElementById('testFollowUser').value || 'Ayush_KickGamer';
    payload.message = 'Just followed your Kick channel!';
  } else if (type === 'sub') {
    payload.username = document.getElementById('testSubUser').value || 'KickLegend_Vip';
    payload.months = document.getElementById('testSubMonths').value || '1';
    payload.tier = 'Tier 1';
    payload.message = `Subscribed for ${payload.months} month(s)!`;
  } else if (type === 'gift') {
    payload.username = document.getElementById('testGiftUser').value || 'BigWhale_OG';
    payload.count = document.getElementById('testGiftCount').value || '5';
    payload.message = `Gifted ${payload.count} Subs to the Kick community!`;
  } else if (type === 'tip') {
    payload.username = document.getElementById('testTipUser').value || 'SuperChatter';
    payload.amount = document.getElementById('testTipAmount').value || '₹500';
    payload.message = 'Supporter Donation / UPI Tip';
  }

  fetch(`/api/channel/${encodeURIComponent(currentChannel)}/alert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
    .then(r => r.json())
    .then(() => {
      showToast(`🔔 Triggered test ${type.toUpperCase()} alert to OBS!`);
    })
    .catch(err => {
      console.error(err);
      showToast('⚠️ Could not send alert');
    });
}

// 2. Marathon Controls
function adjustTimer(extraSeconds) {
  if (channelState && channelState.marathon) {
    const newSecs = (channelState.marathon.totalSeconds || 30000) + extraSeconds;
    updateChannelRemote({
      marathon: { totalSeconds: newSecs, isRunning: true }
    });
    showToast(`⏱️ Added +${Math.round(extraSeconds / 60)} minutes to Marathon timer!`);
  }
}

function toggleMarathon(isRunning) {
  updateChannelRemote({
    marathon: { isRunning }
  });
  showToast(isRunning ? '▶ Marathon timer resumed' : '⏸ Marathon timer paused');
}

function resetMarathon() {
  updateChannelRemote({
    marathon: { totalSeconds: 28800, isRunning: true } // 8 hours
  });
  showToast('↺ Marathon timer reset to 08:00:00');
}

// 3. Goal Controls
function addGoalAmount(amt) {
  const currentInput = document.getElementById('goalCurrentInput');
  if (currentInput) {
    const newVal = (parseInt(currentInput.value) || 0) + amt;
    currentInput.value = newVal;
    saveGoalSettings();
  }
}

function saveGoalSettings() {
  const title = document.getElementById('goalTitleInput').value;
  const item = document.getElementById('goalItemInput').value;
  const currency = document.getElementById('goalCurrencyInput').value;
  const current = parseInt(document.getElementById('goalCurrentInput').value) || 0;
  const target = parseInt(document.getElementById('goalTargetInput').value) || 10000;

  updateChannelRemote({
    goal: { title, item, currency, current, target }
  });
  showToast('💾 Goal settings saved and broadcasted to OBS!');
}

// 4. Boss Controls
function simulateAttack(user, command, damage) {
  if (channelState && channelState.boss) {
    const curHp = Math.max(0, (channelState.boss.hp || 100) - damage);
    const attacks = [...(channelState.boss.attacks || [])];
    attacks.unshift({ user, command, damage });
    if (attacks.length > 5) attacks.pop();

    updateChannelRemote({
      boss: { ...channelState.boss, hp: curHp, attacks }
    });
    showToast(`⚔️ ${user} dealt ${damage} damage with ${command}!`);
  }
}

function resetBoss() {
  updateChannelRemote({
    boss: {
      name: 'CRYSTAL GUARDIAN',
      maxHp: 100,
      hp: 100,
      timer: '01:00',
      attacks: []
    }
  });
  showToast('↺ Boss HP reset to 100%!');
}

function updateChannelRemote(payload) {
  fetch(`/api/channel/${encodeURIComponent(currentChannel)}/update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).catch(console.error);
}

// Copy OBS URL to Clipboard
function copyObsUrl(inputId) {
  const input = document.getElementById(inputId);
  if (!input) return;
  input.select();
  navigator.clipboard.writeText(input.value).then(() => {
    showToast('✓ OBS Browser Source URL copied to clipboard!');
  }).catch(() => {
    document.execCommand('copy');
    showToast('✓ Copied to clipboard!');
  });
}

function showToast(msg) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => {
    toast.classList.remove('show');
  }, 2800);
}

// Simulator Background Toggle
function setSimBg(iframeId, bgClass) {
  const wrap = document.getElementById(`${iframeId}Wrap`);
  if (!wrap) return;
  wrap.className = `simulator-canvas ${bgClass}`;
  
  // Set active toggle button
  const btns = wrap.parentElement.querySelectorAll('.bg-toggle-btn');
  btns.forEach(b => {
    b.classList.toggle('active', b.getAttribute('onclick').includes(bgClass));
  });
}
