document.addEventListener('DOMContentLoaded', () => {
  // 1. Hero Widget Rotation & Tab Switching
  const items = [
    { type: 'games', title: 'CHAT BOSS RAID', name: 'CRYSTAL GUARDIAN' },
    { type: 'marathon', title: 'MARATHON OVERLAY', name: 'LIVE STREAM TIMER' },
    { type: 'upi', title: 'UPI GOAL', name: 'CUSTOM ITEM GOAL' },
    { type: 'alerts', title: 'ALERTS', name: 'LIVE STREAM ALERTS' },
    { type: 'clip', title: 'CLIP → DISCORD', name: 'NEW KICK CLIP' },
    { type: 'music', title: 'MUSIC · NOW PLAYING', name: 'CURRENT TRACK' }
  ];

  let currentIndex = 0;
  let autoRotateInterval = null;

  const titleEl = document.getElementById('previewTitle');
  const nameEl = document.getElementById('previewName');
  const gamesEl = document.getElementById('gamesPreview');
  const marathonEl = document.getElementById('marathonPreview');
  const upiEl = document.getElementById('upiPreview');
  const alertEl = document.getElementById('alertPreview');
  const clipEl = document.getElementById('clipPreview');
  const musicEl = document.getElementById('musicPreview');
  const metaEl = document.getElementById('gamesMeta');
  const hpEl = document.getElementById('gamesHp');
  const actionsEl = document.getElementById('gamesActions');
  const footEl = document.getElementById('previewFoot');
  const tabBtns = document.querySelectorAll('.previewTabBtn');

  function showPreview(type, userClicked = false) {
    if (userClicked) {
      clearInterval(autoRotateInterval);
      // Restart rotation after 12s of user inactivity
      setTimeout(startRotation, 12000);
    }

    // Toggle active tab buttons
    tabBtns.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.type === type);
    });

    // Toggle views
    if (gamesEl) gamesEl.classList.toggle('hiddenPreview', type !== 'games');
    if (marathonEl) marathonEl.classList.toggle('hiddenPreview', type !== 'marathon');
    if (upiEl) upiEl.classList.toggle('hiddenPreview', type !== 'upi');
    if (alertEl) alertEl.classList.toggle('hiddenPreview', type !== 'alerts');
    if (clipEl) clipEl.classList.toggle('hiddenPreview', type !== 'clip');
    if (musicEl) musicEl.classList.toggle('hiddenPreview', type !== 'music');

    const isGames = (type === 'games');
    if (metaEl) metaEl.style.display = isGames ? 'flex' : 'none';
    if (hpEl) hpEl.style.display = isGames ? 'block' : 'none';
    if (actionsEl) actionsEl.style.display = isGames ? 'flex' : 'none';
    if (footEl) footEl.style.display = isGames ? 'block' : 'none';

    const currentItem = items.find(i => i.type === type) || items[0];
    if (titleEl) titleEl.textContent = currentItem.title;
    if (nameEl) nameEl.textContent = currentItem.name;
  }

  function startRotation() {
    clearInterval(autoRotateInterval);
    autoRotateInterval = setInterval(() => {
      currentIndex = (currentIndex + 1) % items.length;
      showPreview(items[currentIndex].type);
    }, 4500);
  }

  // Hook tab click events
  tabBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      currentIndex = idx;
      showPreview(btn.dataset.type, true);
    });
  });

  startRotation();

  // 2. Animated Marathon Timer in Hero
  const timerEl = document.getElementById('previewMarathonTimer');
  let seconds = 31339; // 08:42:19
  setInterval(() => {
    if (seconds > 0) {
      seconds--;
      const hrs = String(Math.floor(seconds / 3600)).padStart(2, '0');
      const mins = String(Math.floor((seconds % 3600) / 60)).padStart(2, '0');
      const secs = String(seconds % 60).padStart(2, '0');
      if (timerEl) timerEl.textContent = `${hrs}:${mins}:${secs}`;
    }
  }, 1000);

  // 3. Boss Raid HP micro-damage simulation
  const hpBar = document.getElementById('gamesHpBar');
  let bossHp = 78;
  setInterval(() => {
    bossHp = bossHp <= 20 ? 95 : bossHp - Math.floor(Math.random() * 5 + 1);
    if (hpBar) hpBar.style.width = `${bossHp}%`;
    const metaSpan = metaEl ? metaEl.querySelector('span') : null;
    if (metaSpan) metaSpan.textContent = `${bossHp} / 100 HP`;
  }, 3500);

  // 4. Load Streamers for marquee
  const track = document.getElementById('streamersTrack');
  if (track) {
    fetch('/api/public/streamers')
      .then(res => res.json())
      .then(data => {
        const streamers = data.streamers || [];
        track.innerHTML = '';
        // Duplicate list for seamless infinite marquee scroll
        [...streamers, ...streamers].forEach(s => {
          const card = document.createElement('div');
          card.className = 'streamerCard';
          card.innerHTML = `
            <img src="${s.logo}" alt="${s.name}" onerror="this.src='https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=100&auto=format&fit=crop&q=80'">
            <div>
              <b>${s.name}</b>
              <span>● LIVE ON KICK</span>
            </div>
          `;
          track.appendChild(card);
        });
      })
      .catch(err => {
        console.warn('Could not load streamers:', err);
      });
  }
});
