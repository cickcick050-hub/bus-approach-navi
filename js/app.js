/**
 * バス接近ナビ メインUIコントローラ
 */
(function (global) {
  'use strict';

  var STORAGE_FAVS_KEY = 'bus_approach_favs_v1';
  var STORAGE_STATE_KEY = 'bus_approach_last_state_v1';
  var STORAGE_INTERVAL_KEY = 'bus_approach_refresh_sec_v1';
  var STORAGE_THEME_KEY = 'bus_approach_theme_v1';

  var state = {
    stopId: 'nogata_kita',
    destId: 'all',
    favorites: [],
    refreshSec: 30,
    elapsedSec: 0,
    isLoading: false,
    tickTimer: null,
    toastTimer: null
  };

  var el = {};

  function qs(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function loadInitialPreferences() {
    // テーマ
    try {
      var savedTheme = localStorage.getItem(STORAGE_THEME_KEY);
      if (savedTheme === 'dark' || savedTheme === 'light') {
        applyTheme(savedTheme);
      } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        applyTheme('dark');
      }
    } catch (e) {}

    // お気に入り
    try {
      var rawFavs = localStorage.getItem(STORAGE_FAVS_KEY);
      state.favorites = rawFavs ? JSON.parse(rawFavs) : global.BusRoutesData.DEFAULT_FAVORITES.slice();
    } catch (e) {
      state.favorites = global.BusRoutesData.DEFAULT_FAVORITES.slice();
    }

    // 前回選択
    try {
      var rawLast = localStorage.getItem(STORAGE_STATE_KEY);
      if (rawLast) {
        var parsed = JSON.parse(rawLast);
        if (parsed.stopId) state.stopId = parsed.stopId;
        if (parsed.destId) state.destId = parsed.destId;
      }
    } catch (e) {}

    // 更新間隔
    try {
      var sec = parseInt(localStorage.getItem(STORAGE_INTERVAL_KEY), 10);
      if (!isNaN(sec) && [0, 15, 30, 60].indexOf(sec) !== -1) {
        state.refreshSec = sec;
      }
    } catch (e) {}
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify({
        stopId: state.stopId,
        destId: state.destId
      }));
    } catch (e) {}
  }

  function saveFavorites() {
    try {
      localStorage.setItem(STORAGE_FAVS_KEY, JSON.stringify(state.favorites));
    } catch (e) {}
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    if (el.themeIcon) {
      el.themeIcon.textContent = theme === 'dark' ? '☀️' : '🌙';
    }
    try {
      localStorage.setItem(STORAGE_THEME_KEY, theme);
    } catch (e) {}
  }

  function showToast(msg) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.hidden = false;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      el.toast.hidden = true;
    }, 2600);
  }

  function updateTokenIndicators() {
    var hasToken = !!global.BusApiClient.getSavedToken();
    if (el.tokenAlertDot) {
      el.tokenAlertDot.hidden = hasToken;
    }
  }

  function updateAutoRefreshBadge() {
    if (!el.autoRefreshBadge) return;
    if (state.refreshSec > 0) {
      el.autoRefreshBadge.textContent = state.refreshSec + '秒自動更新';
    } else {
      el.autoRefreshBadge.textContent = '手動更新モード';
    }
  }

  // =========================================================================
  // 描画関数
  // =========================================================================

  function renderFavorites() {
    if (!el.favoritesBar) return;
    if (!state.favorites || state.favorites.length === 0) {
      el.favoritesBar.innerHTML = '<span style="font-size:12px;color:var(--text-soft);padding:4px 2px;">「☆ お気に入り登録」でよく使うルートを追加できます</span>';
      return;
    }

    el.favoritesBar.innerHTML = state.favorites.map(function (fav, idx) {
      var isActive = fav.stopId === state.stopId && fav.destId === state.destId;
      return '<button type="button" class="fav-chip' + (isActive ? ' active' : '') + '" data-fav-idx="' + idx + '">' +
        escapeHtml(fav.label) +
        '</button>';
    }).join('');
  }

  function renderStopTabs() {
    var stops = global.BusRoutesData.STOPS;
    el.stopTabs.innerHTML = stops.map(function (s) {
      var isActive = s.id === state.stopId;
      return '<button type="button" role="tab" aria-selected="' + isActive + '" class="stop-btn' + (isActive ? ' active' : '') + '" data-stop-id="' + s.id + '">' +
        '<span class="stop-btn-name">' + escapeHtml(s.shortName) + '</span>' +
        '<span class="stop-btn-tag">' + escapeHtml(s.tag) + '</span>' +
        '</button>';
    }).join('');

    var curStop = global.BusRoutesData.getStopById(state.stopId);
    el.stopAreaText.textContent = curStop.area;
  }

  function renderDestChips() {
    var stop = global.BusRoutesData.getStopById(state.stopId);
    var html = '<button type="button" class="dest-chip' + (state.destId === 'all' ? ' active' : '') + '" data-dest-id="all">すべて</button>';

    stop.destinations.forEach(function (d) {
      var isActive = state.destId === d.id;
      html += '<button type="button" class="dest-chip' + (isActive ? ' active' : '') + '" data-dest-id="' + d.id + '">' +
        escapeHtml(d.shortLabel) +
        '</button>';
    });

    el.destChips.innerHTML = html;
    renderFavToggleButton();
  }

  function isCurrentFavorited() {
    return state.favorites.some(function (f) {
      return f.stopId === state.stopId && f.destId === state.destId;
    });
  }

  function renderFavToggleButton() {
    var saved = isCurrentFavorited();
    el.favToggleBtn.classList.toggle('saved', saved);
    el.favToggleIcon.textContent = saved ? '★' : '☆';
    el.favToggleText.textContent = saved ? '登録済み' : 'お気に入り登録';
  }

  function renderLaneHtml(lane) {
    if (!lane || !lane.stops || lane.stops.length < 2) return '';
    var farNote = lane.isFurtherBefore
      ? '<div class="lane-far-note">🚌 さらに手前の停留所を走行中（順次接近しています）</div>'
      : '';

    var nodesHtml = lane.stops.map(function (name, idx) {
      var isTarget = idx === lane.stops.length - 1;
      var hasBus = lane.busStep === idx;
      var pinHtml = '';
      if (hasBus) {
        pinHtml = '<span class="lane-bus-pin' + (lane.isBetween ? ' between' : '') + '" title="現在位置">🚌</span>';
      }
      return '<div class="lane-node' + (isTarget ? ' is-target' : '') + (hasBus ? ' has-bus' : '') + '">' +
        pinHtml +
        '<span class="lane-dot"></span>' +
        '<span class="lane-stop-name" title="' + escapeHtml(name) + '">' + escapeHtml(name) + '</span>' +
        '</div>';
    }).join('');

    return '<div class="lane-wrap">' +
      farNote +
      '<div class="lane-track">' +
      '<div class="lane-line"></div>' +
      nodesHtml +
      '</div>' +
      '</div>';
  }

  function formatEtaBlock(item) {
    if (item.noActiveBus) {
      if (item.estMinutes !== null && item.estMinutes !== undefined) {
        var nextTime = item.timetable && item.timetable[0] ? item.timetable[0].time : '';
        if (item.estMinutes >= 60 && nextTime) {
          return '<div class="eta-box">' +
            '<div class="eta-primary">' + escapeHtml(nextTime) + ' 発</div>' +
            '<div class="eta-secondary">次の定刻便</div>' +
            '</div>';
        }
        return '<div class="eta-box">' +
          '<div class="eta-primary">あと ' + item.estMinutes + ' 分</div>' +
          '<div class="eta-secondary">定刻発車まで</div>' +
          '</div>';
      }
      return '<div class="eta-box"><div class="eta-primary eta-none">接近便なし</div></div>';
    }

    var primary = '';
    var secondary = '';

    if (item.mode === 'timetable' || item.mode === 'mytrip') {
      if (item.estMinutes === 0) {
        primary = 'まもなく';
        secondary = '発車時刻';
      } else if (item.estMinutes >= 60) {
        var h = Math.floor(item.estMinutes / 60);
        var m = item.estMinutes % 60;
        primary = h + '時間' + m + '分';
        secondary = '目安発車まで';
      } else {
        primary = 'あと ' + item.estMinutes + ' 分';
        secondary = item.mode === 'mytrip' ? '登録時刻まで' : '目安発車まで';
      }
    } else if (item.stopsAway === 0) {
      primary = '到着中';
      secondary = 'まもなく発車';
    } else if (item.stopsAway === 1) {
      primary = 'まもなく';
      secondary = '1停前（約' + Math.max(1, item.estMinutes || 1) + '分）';
    } else if (item.stopsAway !== null && item.stopsAway !== undefined) {
      primary = 'あと ' + item.stopsAway + ' 停';
      secondary = item.estMinutes !== null && item.estMinutes !== undefined ? '約 ' + item.estMinutes + ' 分' : '接近中';
    } else if (item.estMinutes !== null && item.estMinutes !== undefined) {
      primary = '約 ' + item.estMinutes + ' 分';
      secondary = '接近中';
    } else {
      primary = '運行中';
      secondary = '';
    }

    return '<div class="eta-box">' +
      '<div class="eta-primary">' + escapeHtml(primary) + '</div>' +
      (secondary ? '<div class="eta-secondary">' + escapeHtml(secondary) + '</div>' : '') +
      '</div>';
  }

  function renderApproachCards(result) {
    var stop = result.stop;
    var destObj = null;
    if (state.destId !== 'all') {
      stop.destinations.forEach(function (d) {
        if (d.id === state.destId) destObj = d;
      });
    }

    el.resultsTitle.textContent = stop.name + (destObj ? ' → ' + destObj.shortLabel : '（全方面）');
    el.resultsMeta.textContent = result.items.length + '件表示';

    // デモ案内バナーの表示制御
    el.demoNoticeBanner.hidden = !result.usingDemo;

    // 東名大和エクストラの表示制御
    if (stop.type === 'highway') {
      el.highwayExtras.hidden = false;
      renderHighwayLinks(stop);
    } else {
      el.highwayExtras.hidden = true;
    }

    if (!result.items || result.items.length === 0) {
      el.approachList.innerHTML = '<div class="empty-card">該当するバス情報が見つかりませんでした。</div>';
      return;
    }

    el.approachList.innerHTML = result.items.map(function (item) {
      var op = global.BusRoutesData.OPERATORS[item.operatorId] || {
        name: 'バス',
        shortName: 'バス',
        color: '#334155',
        badgeBg: '#e2e8f0',
        badgeText: '#1e293b'
      };

      var modeClass = 'mode-' + (item.mode || 'live');
      var cardClasses = ['bus-card'];
      if (item.isArriving && !item.noActiveBus) cardClasses.push('is-arriving');
      if (item.isSecondBus) cardClasses.push('is-second');

      var timetableHtml = '';
      if (item.timetable && item.timetable.length > 0) {
        timetableHtml = '<div class="timetable-row">' +
          '<span class="timetable-label">' + escapeHtml(item.calendarLabel || '次の発車予定') + '</span>' +
          '<div class="timetable-chips">' +
          item.timetable.map(function (tt) {
            return '<span class="time-chip">' + escapeHtml(tt.time) + '</span>';
          }).join('') +
          '</div>' +
          '</div>';
      }

      var deleteMyTripHtml = item.myTripId
        ? '<button type="button" class="delete-mytrip-btn" data-delete-mytrip="' + escapeHtml(item.myTripId) + '">この登録を削除</button>'
        : '';

      var kusekiHtml = '';
      if (item.kusekiLabel) {
        var kClass = 'kuseki-ok';
        if (item.kuseki === '△') kClass = 'kuseki-few';
        else if (item.kuseki === '×') kClass = 'kuseki-full';
        kusekiHtml = '<span class="kuseki-pill ' + kClass + '">' + escapeHtml(item.kusekiLabel) + '</span>';
      }

      return '<article class="' + cardClasses.join(' ') + '">' +
        '<div class="card-top">' +
          '<div class="route-badges">' +
            '<span class="route-code" style="background:' + op.color + '">' + escapeHtml(item.routeCode) + '</span>' +
            (op.shortName !== item.routeCode
              ? '<span class="operator-pill" style="background:' + op.badgeBg + ';color:' + op.badgeText + '">' + escapeHtml(op.shortName) + '</span>'
              : '') +
            (item.poleNumber ? '<span class="pole-pill">' + escapeHtml(item.poleNumber) + '</span>' : '') +
            kusekiHtml +
            (item.isSecondBus ? '<span class="pole-pill">後続便</span>' : '') +
          '</div>' +
          '<span class="mode-badge ' + modeClass + '">' + escapeHtml(item.modeLabel) + '</span>' +
        '</div>' +

        '<div class="card-main">' +
          '<div class="dest-info">' +
            '<h3 class="dest-title">' + escapeHtml(item.destinationName) + ' 行</h3>' +
            '<div class="dest-via">' + escapeHtml(item.via || '') + '</div>' +
          '</div>' +
          formatEtaBlock(item) +
        '</div>' +

        renderLaneHtml(item.lane) +

        '<div class="location-row">' +
          '<span class="location-text">' + escapeHtml(item.locationText || '') + '</span>' +
          (item.busNumber ? '<span class="bus-number-tag">車番 ' + escapeHtml(item.busNumber) + '</span>' : '') +
        '</div>' +

        timetableHtml +

        '<div class="card-footer-row">' +
          (item.officialUrl
            ? '<a class="official-link" href="' + escapeHtml(item.officialUrl) + '" target="_blank" rel="noopener noreferrer">公式バスロケ・運行情報を見る ↗</a>'
            : '<span></span>') +
          deleteMyTripHtml +
        '</div>' +
      '</article>';
    }).join('');
  }

  function renderHighwayLinks(stop) {
    if (!el.highwayLinksList || !stop.officialLinks) return;
    el.highwayLinksList.innerHTML = stop.officialLinks.map(function (link) {
      return '<a class="official-card-link" href="' + escapeHtml(link.url) + '" target="_blank" rel="noopener noreferrer">' +
        '<div>' +
          '<div class="official-card-title">' + escapeHtml(link.title) + '</div>' +
          '<div class="official-card-desc">' + escapeHtml(link.desc) + '</div>' +
        '</div>' +
        '<span class="official-card-arrow">↗</span>' +
      '</a>';
    }).join('');
  }

  // =========================================================================
  // データ取得・自動更新タイマー
  // =========================================================================

  function refreshData(showLoadingSpinner) {
    if (state.isLoading) return;
    state.isLoading = true;
    state.elapsedSec = 0;

    el.refreshBtn.classList.add('spinning');
    el.liveDot.className = 'status-dot loading';
    el.lastUpdatedText.textContent = '最新情報を取得中...';

    if (showLoadingSpinner) {
      el.approachList.innerHTML = '<div class="loading-card">接近情報を取得しています...</div>';
    }

    global.BusApiClient.fetchApproaches(state.stopId, state.destId)
      .then(function (result) {
        renderApproachCards(result);
        var t = result.fetchedAt;
        var hh = ('0' + t.getHours()).slice(-2);
        var mm = ('0' + t.getMinutes()).slice(-2);
        var ss = ('0' + t.getSeconds()).slice(-2);

        el.liveDot.className = 'status-dot';
        el.lastUpdatedText.textContent = '最終更新 ' + hh + ':' + mm + ':' + ss;
      })
      .catch(function (err) {
        el.liveDot.className = 'status-dot error';
        el.lastUpdatedText.textContent = '取得エラー';
        el.approachList.innerHTML = '<div class="empty-card">データの取得に失敗しました：' + escapeHtml(err && err.message ? err.message : '不明なエラー') + '</div>';
      })
      .then(function () {
        state.isLoading = false;
        el.refreshBtn.classList.remove('spinning');
        updateProgressBar();
      });
  }

  function updateProgressBar() {
    if (!el.refreshProgressBar) return;
    if (state.refreshSec <= 0) {
      el.refreshProgressBar.style.width = '0%';
      return;
    }
    var pct = Math.min(100, (state.elapsedSec / state.refreshSec) * 100);
    el.refreshProgressBar.style.width = pct + '%';
  }

  function startAutoRefreshLoop() {
    if (state.tickTimer) clearInterval(state.tickTimer);
    state.elapsedSec = 0;
    updateProgressBar();

    state.tickTimer = setInterval(function () {
      if (state.refreshSec <= 0 || state.isLoading || document.hidden) return;
      state.elapsedSec += 1;
      updateProgressBar();
      if (state.elapsedSec >= state.refreshSec) {
        refreshData(false);
      }
    }, 1000);
  }

  // =========================================================================
  // イベントハンドラ
  // =========================================================================

  function selectStopAndDest(stopId, destId) {
    state.stopId = stopId;
    var stop = global.BusRoutesData.getStopById(stopId);
    var validDest = destId === 'all' || stop.destinations.some(function (d) { return d.id === destId; });
    state.destId = validDest ? destId : 'all';

    saveState();
    renderStopTabs();
    renderDestChips();
    renderFavorites();
    refreshData(true);
  }

  function toggleFavorite() {
    var idx = -1;
    for (var i = 0; i < state.favorites.length; i++) {
      if (state.favorites[i].stopId === state.stopId && state.favorites[i].destId === state.destId) {
        idx = i;
        break;
      }
    }

    if (idx !== -1) {
      state.favorites.splice(idx, 1);
      showToast('お気に入りから削除しました');
    } else {
      var stop = global.BusRoutesData.getStopById(state.stopId);
      var destLabel = '全方面';
      stop.destinations.forEach(function (d) {
        if (d.id === state.destId) destLabel = d.shortLabel;
      });
      state.favorites.unshift({
        stopId: state.stopId,
        destId: state.destId,
        label: stop.shortName + ' → ' + destLabel
      });
      showToast('お気に入りに登録しました');
    }

    saveFavorites();
    renderFavorites();
    renderFavToggleButton();
  }

  function openSettingsModal() {
    el.odptTokenInput.value = global.BusApiClient.getSavedToken();
    el.odptTokenInput.type = 'password';
    el.toggleTokenVisBtn.textContent = '表示';
    el.odakyuProxyInput.value = global.BusApiClient.getSavedOdakyuProxyUrl();
    el.refreshIntervalSelect.value = String(state.refreshSec);
    el.tokenTestResult.hidden = true;
    el.odakyuProxyTestResult.hidden = true;
    el.settingsModal.hidden = false;
  }

  function closeSettingsModal() {
    el.settingsModal.hidden = true;
  }

  function bindEvents() {
    el.stopTabs.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-stop-id]');
      if (!btn) return;
      var stopId = btn.getAttribute('data-stop-id');
      if (stopId !== state.stopId) {
        selectStopAndDest(stopId, 'all');
      }
    });

    el.destChips.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-dest-id]');
      if (!btn) return;
      var destId = btn.getAttribute('data-dest-id');
      if (destId !== state.destId) {
        selectStopAndDest(state.stopId, destId);
      }
    });

    el.favoritesBar.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-fav-idx]');
      if (!btn) return;
      var idx = parseInt(btn.getAttribute('data-fav-idx'), 10);
      var fav = state.favorites[idx];
      if (fav) {
        selectStopAndDest(fav.stopId, fav.destId);
      }
    });

    el.favToggleBtn.addEventListener('click', toggleFavorite);

    el.refreshBtn.addEventListener('click', function () {
      refreshData(false);
    });

    el.themeBtn.addEventListener('click', function () {
      var cur = document.documentElement.getAttribute('data-theme');
      applyTheme(cur === 'dark' ? 'light' : 'dark');
    });

    el.settingsBtn.addEventListener('click', openSettingsModal);
    el.openTokenFromBannerBtn.addEventListener('click', openSettingsModal);
    el.closeSettingsBtn.addEventListener('click', closeSettingsModal);

    el.settingsModal.addEventListener('click', function (e) {
      if (e.target === el.settingsModal) closeSettingsModal();
    });

    el.toggleTokenVisBtn.addEventListener('click', function () {
      if (el.odptTokenInput.type === 'password') {
        el.odptTokenInput.type = 'text';
        el.toggleTokenVisBtn.textContent = '隠す';
      } else {
        el.odptTokenInput.type = 'password';
        el.toggleTokenVisBtn.textContent = '表示';
      }
    });

    el.testTokenBtn.addEventListener('click', function () {
      var token = el.odptTokenInput.value.trim();
      el.tokenTestResult.hidden = false;
      el.tokenTestResult.className = 'test-result';
      el.tokenTestResult.textContent = 'ODPT APIへ接続テスト中...';

      global.BusApiClient.testOdptToken(token).then(function (res) {
        el.tokenTestResult.className = 'test-result ' + (res.ok ? 'ok' : 'ng');
        el.tokenTestResult.textContent = res.message;
      });
    });

    el.saveTokenBtn.addEventListener('click', function () {
      var token = el.odptTokenInput.value.trim();
      global.BusApiClient.saveToken(token);
      updateTokenIndicators();
      closeSettingsModal();
      showToast(token ? 'ODPTトークンを保存しました（実データ取得に切替）' : 'トークンを空にしました（デモ表示）');
      refreshData(true);
    });

    el.clearTokenBtn.addEventListener('click', function () {
      el.odptTokenInput.value = '';
      global.BusApiClient.saveToken('');
      updateTokenIndicators();
      el.tokenTestResult.hidden = true;
      showToast('トークンを削除しました（デモ表示に戻りました）');
      refreshData(true);
    });

    el.testOdakyuProxyBtn.addEventListener('click', function () {
      var url = el.odakyuProxyInput.value.trim();
      el.odakyuProxyTestResult.hidden = false;
      el.odakyuProxyTestResult.className = 'test-result';
      el.odakyuProxyTestResult.textContent = '小田急中継APIへ接続テスト中...';

      global.BusApiClient.testOdakyuProxyUrl(url).then(function (res) {
        el.odakyuProxyTestResult.className = 'test-result ' + (res.ok ? 'ok' : 'ng');
        el.odakyuProxyTestResult.textContent = res.message;
      });
    });

    el.saveOdakyuProxyBtn.addEventListener('click', function () {
      var url = el.odakyuProxyInput.value.trim();
      global.BusApiClient.saveOdakyuProxyUrl(url);
      closeSettingsModal();
      showToast(url ? '小田急中継URLを保存しました' : '小田急中継URLをクリアしました');
      refreshData(true);
    });

    el.clearOdakyuProxyBtn.addEventListener('click', function () {
      global.BusApiClient.saveOdakyuProxyUrl('');
      el.odakyuProxyInput.value = global.BusApiClient.getSavedOdakyuProxyUrl();
      el.odakyuProxyTestResult.hidden = true;
      showToast('初期の中継URLに戻しました');
      refreshData(true);
    });

    el.refreshIntervalSelect.addEventListener('change', function () {
      var val = parseInt(el.refreshIntervalSelect.value, 10);
      state.refreshSec = isNaN(val) ? 30 : val;
      try {
        localStorage.setItem(STORAGE_INTERVAL_KEY, String(state.refreshSec));
      } catch (e) {}
      state.elapsedSec = 0;
      updateAutoRefreshBadge();
      updateProgressBar();
      showToast(state.refreshSec > 0 ? state.refreshSec + '秒ごとの自動更新に変更しました' : '手動更新モードに変更しました');
    });

    // 東名大和：マイ便登録
    el.myTripForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = el.myTripName.value.trim();
      var time = el.myTripTime.value;
      var delay = parseInt(el.myTripDelay.value, 10) || 0;
      if (!name || !time) return;

      var trips = global.BusApiClient.getMyHighwayTrips();
      trips.push({
        id: 'mt_' + Date.now(),
        name: name,
        time: time,
        delayMin: delay,
        destId: state.destId,
        direction: state.destId.indexOf('down') !== -1 ? '下り' : '上り'
      });
      global.BusApiClient.saveMyHighwayTrips(trips);
      el.myTripName.value = '';
      el.myTripDelay.value = '0';
      showToast('マイ便を登録しました');
      refreshData(false);
    });

    // マイ便削除
    el.approachList.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-delete-mytrip]');
      if (!btn) return;
      var id = btn.getAttribute('data-delete-mytrip');
      var trips = global.BusApiClient.getMyHighwayTrips().filter(function (t) {
        return t.id !== id;
      });
      global.BusApiClient.saveMyHighwayTrips(trips);
      showToast('登録マイ便を削除しました');
      refreshData(false);
    });

    // ページ復帰時に自動リフレッシュ
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && state.elapsedSec >= 10) {
        refreshData(false);
      }
    });
  }

  function init() {
    el = {
      liveDot: qs('liveDot'),
      lastUpdatedText: qs('lastUpdatedText'),
      refreshBtn: qs('refreshBtn'),
      settingsBtn: qs('settingsBtn'),
      tokenAlertDot: qs('tokenAlertDot'),
      themeBtn: qs('themeBtn'),
      themeIcon: qs('themeIcon'),
      refreshProgressBar: qs('refreshProgressBar'),
      autoRefreshBadge: qs('autoRefreshBadge'),
      favoritesBar: qs('favoritesBar'),
      stopAreaText: qs('stopAreaText'),
      stopTabs: qs('stopTabs'),
      destChips: qs('destChips'),
      favToggleBtn: qs('favToggleBtn'),
      favToggleIcon: qs('favToggleIcon'),
      favToggleText: qs('favToggleText'),
      demoNoticeBanner: qs('demoNoticeBanner'),
      openTokenFromBannerBtn: qs('openTokenFromBannerBtn'),
      resultsTitle: qs('resultsTitle'),
      resultsMeta: qs('resultsMeta'),
      approachList: qs('approachList'),
      highwayExtras: qs('highwayExtras'),
      myTripForm: qs('myTripForm'),
      myTripName: qs('myTripName'),
      myTripTime: qs('myTripTime'),
      myTripDelay: qs('myTripDelay'),
      highwayLinksList: qs('highwayLinksList'),
      settingsModal: qs('settingsModal'),
      closeSettingsBtn: qs('closeSettingsBtn'),
      odptTokenInput: qs('odptTokenInput'),
      toggleTokenVisBtn: qs('toggleTokenVisBtn'),
      testTokenBtn: qs('testTokenBtn'),
      saveTokenBtn: qs('saveTokenBtn'),
      clearTokenBtn: qs('clearTokenBtn'),
      tokenTestResult: qs('tokenTestResult'),
      odakyuProxyInput: qs('odakyuProxyInput'),
      testOdakyuProxyBtn: qs('testOdakyuProxyBtn'),
      saveOdakyuProxyBtn: qs('saveOdakyuProxyBtn'),
      clearOdakyuProxyBtn: qs('clearOdakyuProxyBtn'),
      odakyuProxyTestResult: qs('odakyuProxyTestResult'),
      refreshIntervalSelect: qs('refreshIntervalSelect'),
      toast: qs('toast')
    };

    loadInitialPreferences();
    updateTokenIndicators();
    updateAutoRefreshBadge();
    renderStopTabs();
    renderDestChips();
    renderFavorites();
    bindEvents();
    startAutoRefreshLoop();
    refreshData(true);
  }

  document.addEventListener('DOMContentLoaded', init);
})(window);
