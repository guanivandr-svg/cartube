(() => {
  'use strict';

  const INSTANCES = [
    'https://api.piped.private.coffee',
    'https://pipedapi.kavin.rocks'
  ];
  let instance = localStorage.getItem('ct_instance') || INSTANCES[0];

  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* нет места — не страшно */ } }
  };

  const S = {
    view: 'home',
    returnTo: 'home',
    query: '',
    results: [],
    resultsLoading: false,
    resultsError: '',
    trend: null,
    trendTried: false,
    trendError: '',
    history: store.get('ct_history', []),
    pos: store.get('ct_pos', {}),
    wake: store.get('ct_wake', true),
    player: null,
    video: null,
    list: [],
    index: 0,
    ticket: 0,
    ticker: null,
    posTick: 0,
    ytPromise: null
  };

  const YT_ID = /^[A-Za-z0-9_-]{11}$/;
  const viewEl = () => $('#view');

  /* ---------------- сеть ---------------- */

  async function api(path) {
    const bases = [instance].concat(INSTANCES.filter((b) => b !== instance));
    let lastErr = null;
    for (const base of bases) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      try {
        const r = await fetch(base + path, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!r.ok) throw new Error('сервер ответил ' + r.status);
        const j = await r.json();
        instance = base;
        localStorage.setItem('ct_instance', base);
        return j;
      } catch (e) {
        clearTimeout(timer);
        lastErr = e;
      }
    }
    throw lastErr || new Error('нет связи');
  }

  function videoIdOf(str) {
    const s = String(str || '').trim();
    if (YT_ID.test(s)) return s;
    try {
      let u;
      try { u = new URL(s); } catch (e) { u = new URL(s, 'https://www.youtube.com'); }
      const host = u.hostname.replace(/^www\./i, '');
      if (host === 'youtu.be') {
        const id = u.pathname.slice(1).split('/')[0];
        if (YT_ID.test(id)) return id;
      }
      if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
        const v = u.searchParams.get('v');
        if (v && YT_ID.test(v)) return v;
        const m = u.pathname.match(/\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
        if (m) return m[1];
      }
    } catch (e) { /* не ссылка */ }
    return null;
  }

  function thumbFor(id) { return 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg'; }
  function thumbSmall(id) { return 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg'; }

  function fmtDur(sec) {
    sec = Math.floor(Number(sec) || 0);
    const m = Math.floor(sec / 60), s = sec % 60;
    if (m >= 60) {
      const h = Math.floor(m / 60);
      return h + ':' + String(m % 60).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    }
    return m + ':' + String(s).padStart(2, '0');
  }

  function normOne(x) {
    if (!x || x.type !== 'stream') return null;
    const id = videoIdOf(x.url || '') || (/^[A-Za-z0-9_-]{11}$/.test(x.videoId || '') ? x.videoId : null);
    if (!id) return null;
    return {
      id,
      title: x.title || 'Видео',
      channel: x.uploaderName || '',
      duration: typeof x.duration === 'number' ? x.duration : -1
    };
  }

  function normList(items) {
    return (items || []).map(normOne).filter(Boolean);
  }

  /* ---------------- отрисовка списков ---------------- */

  function renderCards(list, listName) {
    if (!list.length) return '<div class="loading">Ничего не нашлось.</div>';
    const parts = ['<div class="grid">'];
    for (let i = 0; i < list.length; i++) {
      const v = list[i];
      const d = v.duration > 0 ? '<span class="dur">' + fmtDur(v.duration) + '</span>' : '';
      const fb = "this.onerror=null;this.src='" + thumbSmall(v.id) + "';this.onerror=function(){this.style.display='none'}";
      const first = i < 6 ? 'eager' : 'lazy';
      parts.push(
        '<article class="card" data-list="' + listName + '" data-idx="' + i + '" tabindex="0">' +
          '<div class="thumb"><img loading="' + first + '" decoding="async" src="' + thumbFor(v.id) + '" alt="" onerror="' + fb + '">' + d + '</div>' +
          '<div class="ctitle">' + esc(v.title) + '</div>' +
          '<div class="cchan">' + esc(v.channel || '') + '</div>' +
        '</article>'
      );
    }
    parts.push('</div>');
    return parts.join('');
  }

  function listsByName() {
    return {
      results: S.results,
      trend: S.trend || [],
      history: S.history.map((h) => ({ id: h.id, title: h.title || 'Видео', channel: h.channel || '', duration: -1 }))
    };
  }

  function errorBlock(text, act) {
    return '<div class="errorbox"><p>' + esc(text) + '</p>' +
      '<button type="button" data-act="' + act + '">Повторить</button></div>';
  }

  function renderHome() {
    const h = ['<div class="wrap">'];
    if (S.history.length) {
      h.push('<h2>Смотреть дальше</h2>');
      h.push(renderCards(listsByName().history.slice(0, 12), 'history'));
    }
    h.push('<h2>Тренды</h2>');
    if (S.trend) h.push(renderCards(S.trend, 'trend'));
    else if (S.trendError) h.push(errorBlock('Не загрузились тренды: ' + S.trendError, 'trend'));
    else h.push('<div class="loading">Загружаю тренды…</div>');
    h.push('<div class="hint">Вставьте в строку поиска ссылку на видео или его ID — видео откроется сразу.</div>');
    h.push('</div>');
    viewEl().innerHTML = h.join('');
    if (!S.trend && !S.trendTried) loadTrend();
  }

  async function loadTrend() {
    S.trendTried = true;
    try {
      const d = await api('/trending?region=RU');
      S.trend = normList(Array.isArray(d) ? d : (d.items || []));
      S.trendError = '';
    } catch (e) {
      S.trendError = e && e.message ? e.message : 'ошибка сети';
    }
    if (S.view === 'home') renderHome();
  }

  function renderResults() {
    const h = ['<div class="wrap">'];
    h.push('<h2>' + esc(S.query || 'Результаты') + '</h2>');
    if (S.resultsLoading) h.push('<div class="loading">Ищу…</div>');
    else if (S.resultsError) h.push(errorBlock('Поиск не сработал: ' + S.resultsError, 'search'));
    else if (!S.results.length) h.push('<div class="loading">Ничего не нашлось. Попробуйте другой запрос.</div>');
    else h.push(renderCards(S.results, 'results'));
    h.push('</div>');
    viewEl().innerHTML = h.join('');
  }

  function renderHistory() {
    const h = ['<div class="wrap">'];
    h.push('<div class="toolbar"><h2 style="margin:0">История</h2>' +
      (S.history.length ? '<button type="button" data-act="clear-history">Очистить</button>' : '') + '</div>');
    if (!S.history.length) h.push('<div class="loading">История пуста — откройте любое видео.</div>');
    else h.push(renderCards(listsByName().history, 'history'));
    h.push('</div>');
    viewEl().innerHTML = h.join('');
  }

  /* ---------------- переключение экранов ---------------- */

  function showView(name) {
    S.view = name;
    const playerSec = $('#player');
    const view = $('#view');
    const back = $('#back');

    if (name === 'player') {
      playerSec.hidden = false;
      view.hidden = true;
      back.hidden = false;
      document.body.classList.add('playing');
      return;
    }

    // уходим с плеера — всё останавливаем
    playerSec.hidden = true;
    view.hidden = false;
    document.body.classList.remove('playing', 'fs-mode');
    $('#playerWrap').classList.remove('fs');
    stopWake();
    stopTicker();
    destroyPlayer();

    back.hidden = name === 'home';
    if (name === 'home') renderHome();
    else if (name === 'results') renderResults();
    else if (name === 'history') renderHistory();
    window.scrollTo(0, 0);
  }

  /* ---------------- поиск ---------------- */

  async function submitSearch() {
    const raw = $('#q').value.trim();
    hideSuggest();
    if (!raw) return;

    const id = videoIdOf(raw);
    if (id) {
      openById(id);
      return;
    }

    S.query = raw;
    S.results = [];
    S.resultsError = '';
    S.resultsLoading = true;
    if (S.view !== 'results') showView('results'); else renderResults();

    try {
      const d = await api('/search?q=' + encodeURIComponent(raw) + '&filter=videos');
      S.results = normList(d.items);
      S.resultsLoading = false;
    } catch (e) {
      S.resultsLoading = false;
      S.resultsError = e && e.message ? e.message : 'ошибка сети';
    }
    if (S.view === 'results') renderResults();
  }

  function openById(id) {
    const video = { id, title: 'Видео с YouTube', channel: '', duration: -1 };
    playVideo(video, [video]);
    // подтянуть нормальное название, не блокируя запуск
    fetch('https://noembed.com/embed?url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id))
      .then((r) => r.json())
      .then((j) => {
        if (j && j.title && S.video && S.video.id === id) {
          S.video.title = j.title;
          if (j.author_name) S.video.channel = j.author_name;
          $('#pTitle').textContent = S.video.title;
          $('#pChannel').textContent = S.video.channel;
          const h = S.history.find((x) => x.id === id);
          if (h) { h.title = S.video.title; h.channel = S.video.channel; store.set('ct_history', S.history); }
        }
      })
      .catch(() => {});
  }

  let sugTimer = null;
  let sugSeq = 0;

  function showSuggest(arr) {
    const box = $('#suggest');
    if (!arr.length) { hideSuggest(); return; }
    box.innerHTML = arr.map((s) => '<button type="button">' + esc(s) + '</button>').join('');
    box.hidden = false;
    box.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', () => {
        $('#q').value = b.textContent;
        hideSuggest();
        submitSearch();
      });
    });
  }

  function hideSuggest() { $('#suggest').hidden = true; sugSeq++; }

  function onQueryInput() {
    clearTimeout(sugTimer);
    const q = $('#q').value.trim();
    if (q.length < 2 || videoIdOf(q)) { hideSuggest(); return; }
    sugTimer = setTimeout(async () => {
      const mine = ++sugSeq;
      try {
        const arr = await api('/suggestions?query=' + encodeURIComponent(q));
        if (mine !== sugSeq) return;
        showSuggest(Array.isArray(arr) ? arr.slice(0, 8) : []);
      } catch (e) { hideSuggest(); }
    }, 250);
  }

  /* ---------------- плеер ---------------- */

  function loadYT() {
    if (S.ytPromise) return S.ytPromise;
    S.ytPromise = new Promise((res, rej) => {
      if (window.YT && window.YT.Player) { res(); return; }
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => { S.ytPromise = null; rej(new Error('плеер YouTube не загрузился')); };
      document.head.appendChild(s);
      window.onYouTubeIframeAPIReady = () => res();
    });
    return S.ytPromise;
  }

  function destroyPlayer() {
    if (S.player) {
      try { S.player.destroy(); } catch (e) { /* уже мёртв */ }
      S.player = null;
    }
    const host = $('#ytHost');
    if (host) host.innerHTML = '';
    S.video = null;
    S.ticket++;
  }

  function showOverlay(text) {
    const o = $('#playerOverlay');
    $('#overlayText').innerHTML = text;
    o.hidden = false;
  }
  function hideOverlay() { $('#playerOverlay').hidden = true; }

  function setPlayIcon(playing) {
    $('#playIcon').innerHTML = playing
      ? '<svg viewBox="0 0 24 24" width="34" height="34"><path d="M6 5h4v14H6zM14 5h4v14h-4z" fill="currentColor"/></svg>'
      : '<svg viewBox="0 0 24 24" width="34" height="34"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
  }

  function playVideo(video, list) {
    if (!video || !video.id) return;
    S.list = (list && list.length) ? list : [video];
    S.index = Math.max(0, S.list.findIndex((v) => v.id === video.id));
    S.video = { id: video.id, title: video.title || 'Видео', channel: video.channel || '' };
    if (S.view !== 'player') S.returnTo = S.view;

    S.history = [{ id: S.video.id, title: S.video.title, channel: S.video.channel, ts: Date.now() }]
      .concat(S.history.filter((h) => h.id !== S.video.id)).slice(0, 80);
    store.set('ct_history', S.history);

    $('#pTitle').textContent = S.video.title;
    $('#pChannel').textContent = S.video.channel;
    $('#pOpenYT').href = 'https://www.youtube.com/watch?v=' + S.video.id;
    $('#resumeToast').hidden = true;
    $('#progressFill').style.width = '0%';
    setPlayIcon(false);

    showView('player');
    if (S.wake) startWake();
    mountPlayer(S.video);
  }

  async function mountPlayer(video) {
    destroyPlayer(); // сбрасывает S.video и увеличивает ticket — вернём
    const ticket = ++S.ticket;
    S.video = video;
    showOverlay('Загружаю видео…');

    try {
      await loadYT();
    } catch (e) {
      if (ticket !== S.ticket) return;
      showOverlay('Не удалось загрузить плеер YouTube.<br>Проверьте интернет и попробуйте ещё раз.');
      return;
    }
    if (ticket !== S.ticket) return;

    const host = $('#ytHost');
    host.innerHTML = '';
    const el = document.createElement('div');
    el.id = 'ytPlayer';
    host.appendChild(el);

    const saved = Number(S.pos[video.id] || 0);
    const start = saved > 20 ? Math.floor(saved) : 0;

    const vars = {
      autoplay: 1,
      playsinline: 1,
      rel: 0,
      fs: 1,
      iv_load_policy: 3,
      modestbranding: 1
    };
    if (start) vars.start = start;
    if (/^https?:/.test(location.protocol)) vars.origin = location.origin;

    S.player = new window.YT.Player(el, {
      videoId: video.id,
      playerVars: vars,
      events: {
        onReady: (e) => {
          if (ticket !== S.ticket) return;
          hideOverlay();
          try { e.target.playVideo(); } catch (err) { /* автоплей не сработал — нажмут кнопку */ }
          if (start > 20) {
            $('#resumeText').textContent = 'Продолжаю с ' + fmtDur(start);
            $('#resumeToast').hidden = false;
          }
        },
        onStateChange: (e) => {
          if (ticket !== S.ticket) return;
          onPlayerState(e.data);
        },
        onError: (e) => {
          if (ticket !== S.ticket) return;
          onPlayerError(e.data);
        }
      }
    });
  }

  function onPlayerState(st) {
    if (st === 1) { // playing
      hideOverlay();
      setPlayIcon(true);
      startTicker();
    } else if (st === 2) { // paused
      setPlayIcon(false);
      savePos();
      stopTicker();
    } else if (st === 0) { // ended
      stopTicker();
      delete S.pos[S.video.id];
      store.set('ct_pos', S.pos);
      setPlayIcon(false);
      $('#progressFill').style.width = '100%';
      if (S.index < S.list.length - 1) playVideo(S.list[S.index + 1], S.list);
      else showOverlay('Видео закончилось');
    } else if (st === 3) {
      showOverlay('Буферизуется…');
    } else if (st === 5) {
      hideOverlay();
    }
  }

  function onPlayerError(code) {
    stopTicker();
    setPlayIcon(false);
    const errs = { 2: 'неверная ссылка на видео', 5: 'плеер не смог воспроизвести', 100: 'видео удалено или закрыто', 101: 'автор запретил встроенное воспроизведение', 150: 'автор запретил встроенное воспроизведение' };
    const ytUrl = 'https://www.youtube.com/watch?v=' + S.video.id;
    showOverlay('Не получилось: ' + (errs[code] || ('ошибка ' + code)) +
      '<br><a href="' + ytUrl + '" target="_blank" rel="noopener">Открыть на YouTube</a>');
  }

  function togglePlay() {
    if (!S.player) return;
    try {
      const st = S.player.getPlayerState();
      if (st === 1) S.player.pauseVideo();
      else S.player.playVideo();
    } catch (e) { /* плеер ещё не готов */ }
  }

  function seekBy(delta) {
    if (!S.player) return;
    try {
      const t = S.player.getCurrentTime() || 0;
      const dur = S.player.getDuration() || 0;
      let to = t + delta;
      if (to < 0) to = 0;
      if (dur && to > dur - 2) to = Math.max(0, dur - 2);
      S.player.seekTo(to, true);
      setTimeout(updateProgress, 200);
    } catch (e) { /* плеер ещё не готов */ }
  }

  function playNeighbor(delta) {
    const i = S.index + delta;
    if (i < 0 || i >= S.list.length) return;
    playVideo(S.list[i], S.list);
  }

  function toggleFs() {
    const on = !$('#playerWrap').classList.contains('fs');
    $('#playerWrap').classList.toggle('fs', on);
    document.body.classList.toggle('fs-mode', on);
  }

  /* ---------------- прогресс и позиция ---------------- */

  function startTicker() {
    stopTicker();
    S.ticker = setInterval(() => {
      updateProgress();
      if (++S.posTick % 6 === 0) savePos();
    }, 500);
  }

  function updateProgress() {
    if (!S.player || !S.video) return;
    try {
      const t = S.player.getCurrentTime();
      const d = S.player.getDuration();
      if (d > 0) $('#progressFill').style.width = Math.min(100, (t / d) * 100) + '%';
    } catch (e) { /* плеер ещё не готов */ }
  }

  function stopTicker() {
    if (S.ticker) { clearInterval(S.ticker); S.ticker = null; }
  }

  function savePos() {
    if (!S.player || !S.video) return;
    try {
      const t = S.player.getCurrentTime();
      if (typeof t !== 'number' || !isFinite(t) || t < 3) return;
      S.pos[S.video.id] = Math.floor(t);
      const keys = Object.keys(S.pos);
      if (keys.length > 300) {
        keys.sort((a, b) => S.pos[a] - S.pos[b]);
        for (const k of keys.slice(0, keys.length - 300)) delete S.pos[k];
      }
      store.set('ct_pos', S.pos);
    } catch (e) { /* ignore */ }
  }

  /* ---------------- экран не гаснет ---------------- */

  function startWake() {
    if (!S.wake) return;
    const w = $('#wake');
    try { const p = w.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* ignore */ }
  }
  function stopWake() {
    const w = $('#wake');
    try { w.pause(); } catch (e) { /* ignore */ }
  }
  function updateWakeLabel() {
    $('#bWake').textContent = 'Не гасить экран: ' + (S.wake ? 'вкл' : 'выкл');
    $('#bWake').style.opacity = S.wake ? '1' : '.6';
  }

  /* ---------------- события ---------------- */

  function bind() {
    $('#searchForm').addEventListener('submit', (e) => { e.preventDefault(); submitSearch(); });
    $('#q').addEventListener('input', onQueryInput);
    $('#q').addEventListener('focus', () => { if ($('#q').value.trim().length >= 2) onQueryInput(); });

    document.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('#searchForm')) hideSuggest();
    });

    $('#back').addEventListener('click', () => {
      if (S.view === 'player') showView(S.returnTo || 'home');
      else showView('home');
    });

    viewEl().addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]');
      if (act) {
        const a = act.dataset.act;
        if (a === 'trend') { S.trend = null; S.trendTried = false; S.trendError = ''; renderHome(); }
        if (a === 'search') submitSearch();
        if (a === 'clear-history') { S.history = []; store.set('ct_history', []); renderHistory(); }
        return;
      }
      const card = e.target.closest('.card');
      if (card) {
        const list = listsByName()[card.dataset.list] || [];
        const v = list[Number(card.dataset.idx)];
        if (v) playVideo(v, list);
      }
    });
    viewEl().addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.card');
      if (card) { e.preventDefault(); card.click(); }
    });

    $('#bPlay').addEventListener('click', togglePlay);
    $('#bBack10').addEventListener('click', () => seekBy(-10));
    $('#bFwd10').addEventListener('click', () => seekBy(10));
    $('#bPrev').addEventListener('click', () => playNeighbor(-1));
    $('#bNext').addEventListener('click', () => playNeighbor(1));
    $('#bFs').addEventListener('click', toggleFs);
    $('#bRestart').addEventListener('click', () => {
      $('#resumeToast').hidden = true;
      try { if (S.player) S.player.seekTo(0, true); } catch (e) { /* ignore */ }
    });
    $('#bWake').addEventListener('click', () => {
      S.wake = !S.wake;
      store.set('ct_wake', S.wake);
      updateWakeLabel();
      if (S.wake) startWake(); else stopWake();
    });

    document.addEventListener('visibilitychange', () => { if (document.hidden) savePos(); });
    window.addEventListener('pagehide', savePos);

    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  function init() {
    bind();
    updateWakeLabel();
    setPlayIcon(false);
    showView('home');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
