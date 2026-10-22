// Setup Studio Dashboard Controller
let currentChannel = localStorage.getItem('kick_channel');
if (!currentChannel || currentChannel === 'ashish307') {
  currentChannel = 'Ash_Vex';
}
let channelState = null;
let socket = null;

document.addEventListener('DOMContentLoaded', async () => {
  const channelInput = document.getElementById('kickChannelInput');
  const urlParams = new URLSearchParams(window.location.search);
  const requestedTab = urlParams.get('tab');

  // Fetch active channel from server
  try {
    const res = await fetch('/api/kick/status');
    const data = await res.json();
    if (data && data.activePrimaryChannel) {
      if (!localStorage.getItem('kick_channel') || localStorage.getItem('kick_channel') === 'ashish307') {
        currentChannel = data.activePrimaryChannel;
        localStorage.setItem('kick_channel', currentChannel);
      }
    }
  } catch (e) {}

  if (channelInput) {
    channelInput.value = currentChannel;

    // Apply channel on pressing Enter
    channelInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        applyChannel();
      }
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
  switchMonitoredKickChannel(currentChannel);
  fetchKickStatus();
  fetchRecentEvents();
  checkKickOAuthStatus();

  if (urlParams.get('oauth') === 'success') {
    showToast('🎉 Kick Account Linked Successfully via OAuth 2.1!');
  } else if (urlParams.get('oauth_error')) {
    showToast(`⚠️ Kick OAuth Error: ${decodeURIComponent(urlParams.get('oauth_error'))}`);
  }

  // Poll Kick status every 3.5 seconds in the dashboard
  setInterval(fetchKickStatus, 3500);
});

// Apply Channel — called from the ⚡ Apply Channel button or Enter key
function applyChannel() {
  const channelInput = document.getElementById('kickChannelInput');
  const val = channelInput ? channelInput.value.trim() : '';
  if (!val) {
    showToast('⚠️ Please enter a Kick channel name');
    return;
  }
  currentChannel = val.toLowerCase();
  localStorage.setItem('kick_channel', currentChannel);
  updateAllObsUrls();
  reloadAllIframes();
  connectWebSocket();
  switchMonitoredKickChannel(currentChannel);
  showToast(`⚡ Switched to Kick channel: ${currentChannel}`);
}

function switchMonitoredKickChannel(channel) {
  fetch('/api/kick/set-channel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channelName: channel })
  })
    .then(r => r.json())
    .then(data => {
      console.log('[Kick Studio] Switched channel:', data);
      fetchKickStatus();
    })
    .catch(err => console.warn(err));
}

function fetchKickStatus() {
  fetch(`/api/kick/status?channel=${encodeURIComponent(currentChannel)}`)
    .then(r => r.json())
    .then(data => {
      const nameEl = document.getElementById('kickUsernameDisplay');
      const followersEl = document.getElementById('kickFollowersDisplay');
      const avatarEl = document.getElementById('kickUserAvatar');
      const liveBadge = document.getElementById('kickLiveStatusBadge');

      if (nameEl) nameEl.textContent = (data.username || currentChannel).toUpperCase();
      if (followersEl) followersEl.textContent = `${data.followersCount || 0} Followers`;
      if (avatarEl && data.profilePic) avatarEl.src = data.profilePic;

      if (liveBadge) {
        if (data.isLive) {
          liveBadge.innerHTML = `🔴 STREAMING LIVE (${data.viewers} Viewers)`;
          liveBadge.style.color = '#ff3344';
        } else {
          liveBadge.innerHTML = `● LIVE SYNC ACTIVE (3.5s)`;
          liveBadge.style.color = 'var(--kick-green)';
        }
      }
    })
    .catch(console.warn);
}

function pollKickNow() {
  showToast('🔄 Checking Kick live API for new followers...');
  fetchKickStatus();
  fetchRecentEvents();
}

function fetchRecentEvents() {
  fetch(`/api/kick/events/${encodeURIComponent(currentChannel)}`)
    .then(r => r.json())
    .then(data => {
      renderEventsLog(data.events || []);
    })
    .catch(console.warn);
}

function renderEventsLog(events) {
  const container = document.getElementById('eventsLogContainer');
  if (!container) return;

  if (!events || events.length === 0) {
    container.innerHTML = '<div style="color: var(--text-dim); font-size: 12px; text-align: center; padding: 16px;">Listening for live follows, subscriptions, and gifts...</div>';
    return;
  }

  container.innerHTML = events.slice(0, 10).map(ev => {
    const timeStr = ev.timestamp ? new Date(ev.timestamp).toLocaleTimeString() : 'Just now';
    let icon = '🔔';
    if (ev.eventType?.includes('sub')) icon = '⭐';
    if (ev.eventType?.includes('gift')) icon = '🎁';
    if (ev.eventType?.includes('tip') || ev.eventType?.includes('kicks')) icon = '💎';
    if (ev.eventType?.includes('chat')) icon = '💬';

    return `
      <div style="background: #0d1712; border: 1px solid #1a2a20; border-radius: 10px; padding: 8px 12px; display: flex; align-items: center; justify-content: space-between; gap: 8px;">
        <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
          <span style="font-size: 16px;">${icon}</span>
          <div style="min-width: 0;">
            <div style="color: #fff; font-size: 13px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
              ${escapeHtml(ev.summary || ev.username || 'Kick Event')}
            </div>
            <div style="color: var(--text-dim); font-size: 10px;">
              ${escapeHtml(ev.source || 'LIVE')} · ${escapeHtml(ev.eventType || '')}
            </div>
          </div>
        </div>
        <span style="color: #688274; font-size: 10px; font-family: var(--font-mono); white-space: nowrap;">
          ${timeStr}
        </span>
      </div>
    `;
  }).join('');
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text || '';
  return div.innerHTML;
}

function switchTab(tabId) {
  document.querySelectorAll('.widget-nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tabId);
  });
  document.querySelectorAll('.tab-content').forEach(p => {
    p.style.display = (p.id === `tab-${tabId}`) ? 'block' : 'none';
  });
}

function updateAllObsUrls() {
  const origin = window.location.origin;
  const safeChannel = encodeURIComponent(currentChannel);

  setInputVal('followerGoalObsUrl', `${origin}/overlay/follower-goal?channel=${safeChannel}`);
  setInputVal('alertsObsUrl', `${origin}/overlay/alerts?channel=${safeChannel}`);
  setInputVal('marathonObsUrl', `${origin}/overlay/marathon?channel=${safeChannel}`);
  setInputVal('goalObsUrl', `${origin}/overlay/goal?channel=${safeChannel}`);
  setInputVal('bossObsUrl', `${origin}/overlay/boss?channel=${safeChannel}`);
  setInputVal('musicObsUrl', `${origin}/overlay/music?channel=${safeChannel}`);
  setInputVal('allInOneObsUrl', `${origin}/overlay/all-in-one?channel=${safeChannel}`);
}

function setInputVal(id, val) {
  const el = document.getElementById(id);
  if (el) el.value = val;
}

function reloadAllIframes() {
  const safeChannel = encodeURIComponent(currentChannel);
  setIframeSrc('followerGoalFrame', `/overlay/follower-goal?channel=${safeChannel}`);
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

// WebSocket Connection to broadcast and listen to live events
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
        } else if (data.type === 'KICK_EVENT_LOG') {
          fetchRecentEvents();
        } else if (data.type === 'TRIGGER_ALERT') {
          showToast(`🔔 LIVE ALERT SENT TO OBS: ${data.alert.alertType.toUpperCase()} (${data.alert.username})`);
          fetchRecentEvents();
        }
      } catch (e) {
        console.error(e);
      }
    };
  } catch (e) {
    console.error('WS Connect error:', e);
  }
}

function populateFormWithState(state) {
  if (!state) return;
  if (state.goal) {
    const title = document.getElementById('goalTitleInput');
    const item = document.getElementById('goalItemInput');
    const currency = document.getElementById('goalCurrencyInput');
    const current = document.getElementById('goalCurrentInput');
    const target = document.getElementById('goalTargetInput');
    const upiId = document.getElementById('goalUpiIdInput');
    const upiName = document.getElementById('goalUpiNameInput');
    const showQr = document.getElementById('goalShowQrCheckbox');
    const qrUrl = document.getElementById('goalQrUrlInput');

    if (title) title.value = state.goal.title || 'UPI Support Goal';
    if (item) item.value = state.goal.item || 'Stream Goal';
    if (currency) currency.value = state.goal.currency || '₹';
    if (current) current.value = state.goal.current ?? 0;
    if (target) target.value = state.goal.target || 10000;
    if (upiId) upiId.value = state.goal.upiId || 'ashish307@upi';
    if (upiName) upiName.value = state.goal.upiName || 'Ashish';
    if (showQr) showQr.checked = state.goal.showQr !== false;
    if (qrUrl && state.goal.qrImage && !state.goal.qrImage.startsWith('data:')) {
      qrUrl.value = state.goal.qrImage;
    }
    updateQrPreviewDashboard();
  }

  // Populate Followers Goal state
  if (state.followerGoal) {
    const fTitle = document.getElementById('fGoalTitleInput');
    const fTarget = document.getElementById('fGoalTargetInput');
    const fCurrent = document.getElementById('fGoalCurrentInput');
    const fTag = document.getElementById('fGoalTagInput');
    const fLast = document.getElementById('fGoalLastUserInput');
    const fShowTag = document.getElementById('fGoalShowTagCheckbox');

    const curVal = state.followerGoal.current ?? 65;
    let tarVal = state.followerGoal.target ?? 100;
    if (tarVal <= curVal && curVal > 0) {
      tarVal = Math.max(curVal + 10, 100);
    }

    if (fTitle) fTitle.value = state.followerGoal.title || 'FOLLOWERS GOAL';
    if (fTarget) fTarget.value = tarVal;
    if (fCurrent) fCurrent.value = curVal;
    if (fTag) fTag.value = state.followerGoal.locationTag || 'LIVE STREAM';
    const rawLast = state.followerGoal.lastFollower || '';
    if (fLast) fLast.value = (rawLast.startsWith('KickFollower') || rawLast === 'Sam_Mehra') ? '' : rawLast;
    if (fShowTag) fShowTag.checked = state.followerGoal.showLocationTag !== false;
  }
}

// 1. Alerts trigger test (Fires directly into OBS Browser Source)
function sendTestAlert(type) {
  let payload = { alertType: type };

  if (type === 'follow') {
    payload.username = document.getElementById('testFollowUser').value || 'Ayush_KickGamer';
    payload.message = 'Just followed your Kick stream in real-time!';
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
      showToast(`🔔 Live ${type.toUpperCase()} alert fired into OBS! Check your OBS screen.`);
      fetchRecentEvents();
    })
    .catch(err => {
      console.error(err);
      showToast('⚠️ Could not send alert');
    });
}

// =============================================
// 2. MARATHON TIMER CONTROLS (counts UP from 0)
// =============================================
function adjustTimer(extraSeconds) {
  const currentSecs = channelState?.marathon?.totalSeconds ?? 0;
  const newSecs = currentSecs + extraSeconds;
  updateChannelRemote({
    marathon: { totalSeconds: newSecs, isRunning: channelState?.marathon?.isRunning ?? true }
  });
  showToast(`⏱️ Added +${Math.round(extraSeconds / 60)} minutes to Marathon timer!`);
}

function toggleMarathon(isRunning) {
  updateChannelRemote({
    marathon: { isRunning }
  });
  showToast(isRunning ? '▶ Marathon timer started' : '⏸ Marathon timer paused');
}

function resetMarathon() {
  updateChannelRemote({
    marathon: { totalSeconds: 0, isRunning: false }
  });
  showToast('↺ Marathon timer reset to 00:00:00');
}

function addCustomTime() {
  const minutesInput = document.getElementById('customTimerMinutes');
  const minutes = parseInt(minutesInput?.value) || 0;
  if (minutes <= 0) {
    showToast('⚠️ Enter a valid number of minutes');
    return;
  }
  const extraSeconds = minutes * 60;
  const currentSecs = channelState?.marathon?.totalSeconds ?? 0;
  updateChannelRemote({
    marathon: { totalSeconds: currentSecs + extraSeconds, isRunning: channelState?.marathon?.isRunning ?? true }
  });
  showToast(`⏱️ Added +${minutes} minutes to Marathon timer!`);
}

function setTimerExact() {
  const hrs = parseInt(document.getElementById('setTimerHours')?.value) || 0;
  const mins = parseInt(document.getElementById('setTimerMinutes')?.value) || 0;
  const secs = parseInt(document.getElementById('setTimerSeconds')?.value) || 0;
  const totalSeconds = (hrs * 3600) + (mins * 60) + secs;
  
  updateChannelRemote({
    marathon: { totalSeconds, isRunning: channelState?.marathon?.isRunning ?? false }
  });
  
  const hrsStr = String(hrs).padStart(2, '0');
  const minsStr = String(mins).padStart(2, '0');
  const secsStr = String(secs).padStart(2, '0');
  showToast(`🔧 Marathon timer set to ${hrsStr}:${minsStr}:${secsStr}`);
}

// =============================================
// 3. UPI GOAL CONTROLS & LIVE QR CODE
// =============================================
let customQrImageData = '';

function getUpiQrUrl(upiId, upiName) {
  const safeId = (upiId || 'ashish307@upi').trim();
  const safeName = encodeURIComponent((upiName || 'Ashish').trim());
  const upiUri = `upi://pay?pa=${encodeURIComponent(safeId)}&pn=${safeName}&cu=INR&tn=StreamSupport`;
  return `https://api.qrserver.com/v1/create-qr-code/?size=250x250&margin=2&data=${encodeURIComponent(upiUri)}`;
}

function updateQrPreviewDashboard() {
  const previewImg = document.getElementById('dashboardQrPreview');
  if (!previewImg) return;

  const qrUrlInput = document.getElementById('goalQrUrlInput');
  const urlVal = qrUrlInput?.value?.trim();

  if (customQrImageData) {
    previewImg.src = customQrImageData;
  } else if (urlVal) {
    previewImg.src = urlVal;
  } else {
    const upiId = document.getElementById('goalUpiIdInput')?.value || 'ashish307@upi';
    const upiName = document.getElementById('goalUpiNameInput')?.value || 'Ashish';
    previewImg.src = getUpiQrUrl(upiId, upiName);
  }
}

function handleQrFileUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  if (!file.type.startsWith('image/')) {
    showToast('⚠️ Please upload an image file (PNG, JPG, WebP)');
    return;
  }

  const reader = new FileReader();
  reader.onload = function(e) {
    customQrImageData = e.target.result;
    const qrUrlInput = document.getElementById('goalQrUrlInput');
    if (qrUrlInput) qrUrlInput.value = '';
    updateQrPreviewDashboard();
    saveGoalSettings();
    showToast('✅ Custom QR Image uploaded and broadcasted to stream!');
  };
  reader.readAsDataURL(file);
}

function clearCustomQrImage() {
  customQrImageData = '';
  const qrUrlInput = document.getElementById('goalQrUrlInput');
  if (qrUrlInput) qrUrlInput.value = '';
  const fileInput = document.getElementById('goalQrFileInput');
  if (fileInput) fileInput.value = '';
  updateQrPreviewDashboard();
  saveGoalSettings();
  showToast('↺ Reset QR code to auto-generated UPI ID');
}

function handleQrUrlInput() {
  customQrImageData = '';
  updateQrPreviewDashboard();
}

function addGoalAmount(amt) {
  const currentInput = document.getElementById('goalCurrentInput');
  if (currentInput) {
    const newVal = (parseInt(currentInput.value) || 0) + amt;
    currentInput.value = newVal;
    saveGoalSettings();
  }
}

function addCustomGoalAmount() {
  const customInput = document.getElementById('customGoalAmount');
  const amt = parseInt(customInput?.value) || 0;
  if (amt <= 0) {
    showToast('⚠️ Enter a valid amount');
    return;
  }
  addGoalAmount(amt);
  showToast(`💵 Added ₹${amt.toLocaleString()} to UPI Goal!`);
}

function saveGoalSettings() {
  const title = document.getElementById('goalTitleInput')?.value || 'UPI Support Goal';
  const item = document.getElementById('goalItemInput')?.value || 'Stream Goal';
  const currency = document.getElementById('goalCurrencyInput')?.value || '₹';
  const current = parseInt(document.getElementById('goalCurrentInput')?.value) || 0;
  const target = parseInt(document.getElementById('goalTargetInput')?.value) || 10000;
  const upiId = document.getElementById('goalUpiIdInput')?.value || 'ashish307@upi';
  const upiName = document.getElementById('goalUpiNameInput')?.value || 'Ashish';
  const showQr = document.getElementById('goalShowQrCheckbox')?.checked !== false;

  let qrImage = '';
  if (customQrImageData) {
    qrImage = customQrImageData;
  } else {
    const qrUrlInput = document.getElementById('goalQrUrlInput');
    if (qrUrlInput && qrUrlInput.value.trim()) {
      qrImage = qrUrlInput.value.trim();
    } else if (channelState?.goal?.qrImage && !channelState.goal.qrImage.startsWith('data:')) {
      qrImage = channelState.goal.qrImage;
    }
  }

  updateChannelRemote({
    goal: { title, item, currency, current, target, upiId, upiName, showQr, qrImage }
  });
  updateQrPreviewDashboard();
  showToast('💾 Goal & UPI QR settings saved and broadcasted to OBS!');
}

function resetGoal() {
  const currentInput = document.getElementById('goalCurrentInput');
  if (currentInput) currentInput.value = 0;
  saveGoalSettings();
  showToast('↺ UPI Goal reset to ₹0');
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
  
  const btns = wrap.parentElement.querySelectorAll('.bg-toggle-btn');
  btns.forEach(b => {
    b.classList.toggle('active', b.getAttribute('onclick').includes(bgClass));
  });
}

// =============================================
// 5. KICK OAUTH 2.1 ACCOUNT LINKING
// =============================================
function checkKickOAuthStatus() {
  fetch('/auth/kick/status')
    .then(r => r.json())
    .then(data => {
      const oauthBtn = document.getElementById('oauthLinkBtn');
      const unlinkBtn = document.getElementById('unlinkBtn');
      const liveBadge = document.getElementById('kickLiveStatusBadge');

      if (data.linked && data.user) {
        if (oauthBtn) {
          oauthBtn.innerHTML = `🟢 Linked: @${data.user.displayName || data.user.username}`;
          oauthBtn.style.background = 'rgba(83, 252, 24, 0.2)';
          oauthBtn.style.color = 'var(--kick-green)';
          oauthBtn.style.borderColor = 'var(--kick-green)';
          oauthBtn.href = '#';
        }
        if (unlinkBtn) unlinkBtn.style.display = 'block';
        if (liveBadge) liveBadge.innerHTML = '● OAUTH 2.1 LINKED & SYNCED';

        if (data.user.profilePic) {
          const avatar = document.getElementById('kickUserAvatar');
          if (avatar) avatar.src = data.user.profilePic;
        }
      } else {
        if (oauthBtn) {
          oauthBtn.innerHTML = '🔗 Link Kick Account';
          oauthBtn.style.background = 'var(--kick-green)';
          oauthBtn.style.color = '#030805';
          oauthBtn.href = '/auth/kick';
        }
        if (unlinkBtn) unlinkBtn.style.display = 'none';
      }
    })
    .catch(console.error);
}

function unlinkKickAccount() {
  if (!confirm('Unlink this Kick account?')) return;
  fetch('/auth/kick/unlink', { method: 'POST' })
    .then(r => r.json())
    .then(() => {
      showToast('Unlinked Kick account');
      checkKickOAuthStatus();
    })
    .catch(console.error);
}

// =============================================
// 6. FOLLOWERS GOAL CAPSULE CONTROLS
// =============================================
function saveFollowerGoalSettings() {
  const title = document.getElementById('fGoalTitleInput')?.value || 'FOLLOWERS GOAL';
  let target = parseInt(document.getElementById('fGoalTargetInput')?.value) || 100;
  const current = parseInt(document.getElementById('fGoalCurrentInput')?.value) || 0;
  const locationTag = document.getElementById('fGoalTagInput')?.value || 'LIVE STREAM';
  const lastFollower = document.getElementById('fGoalLastUserInput')?.value || '';
  const showLocationTag = document.getElementById('fGoalShowTagCheckbox')?.checked !== false;

  // Follower goal target must be strictly greater than current followers
  if (target <= current) {
    target = Math.max(current + 10, 100);
    const targetInput = document.getElementById('fGoalTargetInput');
    if (targetInput) targetInput.value = target;
  }

  updateChannelRemote({
    followerGoal: { title, target, current, locationTag, lastFollower, showLocationTag }
  });
  showToast('💾 Followers Goal saved & pushed live to OBS!');
}

function adjustFollowerGoal(amt) {
  const currentInput = document.getElementById('fGoalCurrentInput');
  if (currentInput) {
    const newVal = Math.max(0, (parseInt(currentInput.value) || 0) + amt);
    currentInput.value = newVal;
    saveFollowerGoalSettings();
    showToast(`👥 Follower count updated: ${newVal}`);
  }
}

function syncFollowersFromKick() {
  showToast('🔄 Syncing live with Kick API...');
  fetch('/api/kick/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channel: currentChannel })
  })
    .then(r => r.json())
    .then(data => {
      const count = data.followersCount || 0;
      const currentInput = document.getElementById('fGoalCurrentInput');
      const targetInput = document.getElementById('fGoalTargetInput');
      if (currentInput) currentInput.value = count;
      if (targetInput && data.followerGoal?.target) {
        targetInput.value = data.followerGoal.target;
      }
      saveFollowerGoalSettings();
      fetchKickStatus();
      reloadAllIframes();
      showToast(`✅ Synced with Kick: ${count} real-time followers live in OBS!`);
    })
    .catch(err => {
      showToast('⚠️ Could not sync Kick follower count');
      console.error(err);
    });
}

function syncBotrixFollower() {
  showToast('🤖 Fetching genuine follower from BotRix...');
  fetch(`/api/channel/${encodeURIComponent(currentChannel)}/botrix-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  })
    .then(r => r.json())
    .then(data => {
      if (data.success && data.lastFollower) {
        const lastInput = document.getElementById('fGoalLastUserInput');
        if (lastInput) lastInput.value = data.lastFollower;
        saveFollowerGoalSettings();
        reloadAllIframes();
        loadDbHistory();
        showToast(`✅ Synced follower from BotRix: @${data.lastFollower}`);
      } else {
        showToast('⚠️ BotRix label unavailable');
      }
    })
    .catch(err => {
      showToast('⚠️ Error connecting to BotRix sync');
      console.error(err);
    });
}

function simulateLiveFollower(customUsername) {
  const customNameInput = document.getElementById('testFollowerNameInput');
  const customName = customUsername || customNameInput?.value?.trim();
  const testNames = ['GhostOP_4U', 'KushGamer_YT', 'AlphaWolf_99', 'NeonKick_VIP', 'ShadowStriker', 'KickWarrior_77'];
  const followerName = customName || testNames[Math.floor(Math.random() * testNames.length)];

  const lastInput = document.getElementById('fGoalLastUserInput');
  if (lastInput) lastInput.value = followerName;

  fetch(`/api/channel/${encodeURIComponent(currentChannel)}/follow`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: followerName,
      message: 'Just followed your Kick stream in real-time!'
    })
  })
  .then(r => r.json())
  .then(data => {
    const curVal = data.channel?.followerGoal?.current;
    const currentInput = document.getElementById('fGoalCurrentInput');
    if (currentInput && curVal !== undefined) currentInput.value = curVal;
    showToast(`🎉 Follower fired into OBS: @${followerName} (Goal: ${curVal})`);
    loadDbHistory();
  })
  .catch(err => {
    showToast('⚠️ Error firing follow event');
    console.error(err);
  });
}

function loadDbHistory() {
  fetch(`/api/channel/${encodeURIComponent(currentChannel)}/history`)
    .then(r => r.json())
    .then(data => {
      const followersEl = document.getElementById('dbFollowersList');
      const goalsEl = document.getElementById('dbGoalsList');

      if (followersEl) {
        if (!data.followersHistory || data.followersHistory.length === 0) {
          followersEl.innerHTML = '<div style="color: var(--text-muted); font-size: 11px; padding: 4px;">No followers recorded in DB yet. Real followers will appear here as they follow or when saved in settings!</div>';
        } else {
          followersEl.innerHTML = data.followersHistory.map(f => {
            const timeStr = f.created_at ? new Date(f.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
            return `
              <div style="display: flex; justify-content: space-between; align-items: center; background: rgba(255,255,255,0.03); padding: 5px 8px; border-radius: 5px; border-left: 2px solid var(--kick-green);">
                <span style="font-weight: 700; color: #fff;">@${f.username}</span>
                <span style="font-size: 10px; color: var(--text-muted);">Count: ${f.count_at_time || '-'} · ${timeStr}</span>
              </div>
            `;
          }).join('');
        }
      }

      if (goalsEl) {
        if (!data.goalsHistory || data.goalsHistory.length === 0) {
          goalsEl.innerHTML = '<div style="color: var(--text-muted); font-size: 11px; padding: 4px;">No previous goals saved yet. All goal changes are saved to SQLite automatically.</div>';
        } else {
          goalsEl.innerHTML = data.goalsHistory.map(g => {
            const timeStr = g.created_at ? new Date(g.created_at).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '';
            const typeBadge = g.goal_type === 'follower' ? '👥 Follower' : '💰 UPI';
            return `
              <div style="display: flex; justify-content: space-between; align-items: center; background: rgba(255,255,255,0.03); padding: 5px 8px; border-radius: 5px; border-left: 2px solid #50e3c2;">
                <div>
                  <span style="font-size: 10px; color: #50e3c2; font-weight: 700;">${typeBadge}</span>
                  <span style="color: #fff; font-weight: 600; margin-left: 4px;">${g.title}</span>
                </div>
                <span style="font-size: 11px; font-weight: 700; color: var(--kick-green);">${g.current}/${g.target} <small style="color: var(--text-muted); font-size: 9px;">(${timeStr})</small></span>
              </div>
            `;
          }).join('');
        }
      }
    })
    .catch(err => {
      console.warn('Could not load DB history:', err);
    });
}

// Auto-load history on initialization
document.addEventListener('DOMContentLoaded', () => {
  setTimeout(loadDbHistory, 800);
});

