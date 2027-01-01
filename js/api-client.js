/**
 * バス接近情報 APIクライアント
 * - 都営バス：ODPT公開API（api-public.odpt.org / トークン不要）からリアルタイム実データ取得
 * - 関東バス・国際興業バス：ODPT開発者トークン入力時は api.odpt.org（JSON API + GTFS-RT）で実データ取得、未入力時はデモ稼働
 * - 東名大和（高速バス）：代表ダイヤ＋マイ便カウントダウン＋公式リアルタイム運行情報リンク
 */
(function (global) {
  'use strict';

  var PUBLIC_API_BASE = 'https://api-public.odpt.org/api/v4';
  var PRIVATE_API_BASE = 'https://api.odpt.org/api/v4';

  var STORAGE_TOKEN_KEY = 'bus_approach_odpt_token_v1';
  var STORAGE_MY_TRIPS_KEY = 'bus_approach_highway_mytrips_v1';
  var STORAGE_ODAKYU_PROXY_KEY = 'bus_approach_odakyu_proxy_v1';
  var DEFAULT_ODAKYU_PROXY_URL = 'https://odakyu-proxy.hdyss12510.workers.dev';

  // メモリキャッシュ
  var cache = {
    toeiPatterns: {},         // patternId -> { id, title, routeId, routeTitle, stops: [{ index, poleId, name }] }
    toeiTimetables: {},       // poleId -> [ timetableObj, ... ]
    toeiAllStopsIndex: null,  // [{ name, kana, poleIds, patternIds, lat, lng }, ...]
    toeiAllStopsPromise: null,
    kantoGtfs: null,          // GtfsZipLoader.parseGtfsZip の結果
    kantoGtfsToken: '',
    kantoGtfsPromise: null,
    kanachuStopNoByName: {},  // stopName -> stopNo
    kanachuDestsByFno: {},    // fNO -> [{ stopNo, name, displayName, city }, ...]
    lastToeiFetch: 0,
    lastToeiBuses: null
  };

  function getSavedToken() {
    try {
      return (localStorage.getItem(STORAGE_TOKEN_KEY) || '').trim();
    } catch (e) {
      return '';
    }
  }

  function saveToken(token) {
    try {
      var trimmed = (token || '').trim();
      if (trimmed) {
        localStorage.setItem(STORAGE_TOKEN_KEY, trimmed);
      } else {
        localStorage.removeItem(STORAGE_TOKEN_KEY);
      }
      // トークン変更時は関東バスキャッシュをクリア
      cache.kantoGtfs = null;
      cache.kantoGtfsToken = '';
      cache.kantoGtfsPromise = null;
    } catch (e) {
      // ignore storage errors
    }
  }

  function getMyHighwayTrips() {
    try {
      var raw = localStorage.getItem(STORAGE_MY_TRIPS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  }

  function saveMyHighwayTrips(trips) {
    try {
      localStorage.setItem(STORAGE_MY_TRIPS_KEY, JSON.stringify(trips || []));
    } catch (e) {
      // ignore
    }
  }

  function getSavedOdakyuProxyUrl() {
    try {
      var saved = (localStorage.getItem(STORAGE_ODAKYU_PROXY_KEY) || '').trim();
      return saved || DEFAULT_ODAKYU_PROXY_URL;
    } catch (e) {
      return DEFAULT_ODAKYU_PROXY_URL;
    }
  }

  function saveOdakyuProxyUrl(url) {
    try {
      var trimmed = (url || '').trim().replace(/\/+$/, '');
      if (trimmed && trimmed !== DEFAULT_ODAKYU_PROXY_URL) {
        localStorage.setItem(STORAGE_ODAKYU_PROXY_KEY, trimmed);
      } else {
        localStorage.removeItem(STORAGE_ODAKYU_PROXY_KEY);
      }
    } catch (e) {
      // ignore
    }
  }

  function fetchJson(url, timeoutMs) {
    var ms = timeoutMs || 12000;
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, ms) : null;

    return fetch(url, controller ? { signal: controller.signal } : {})
      .then(function (res) {
        if (timer) clearTimeout(timer);
        if (!res.ok) {
          var err = new Error('HTTP ' + res.status);
          err.status = res.status;
          throw err;
        }
        return res.json();
      })
      .catch(function (err) {
        if (timer) clearTimeout(timer);
        throw err;
      });
  }

  function fetchArrayBuffer(url, timeoutMs) {
    var ms = timeoutMs || 12000;
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, ms) : null;

    return fetch(url, controller ? { signal: controller.signal } : {})
      .then(function (res) {
        if (timer) clearTimeout(timer);
        if (!res.ok) {
          var err = new Error('HTTP ' + res.status);
          err.status = res.status;
          throw err;
        }
        return res.arrayBuffer();
      })
      .catch(function (err) {
        if (timer) clearTimeout(timer);
        throw err;
      });
  }

  // =========================================================================
  // 1. 都営バス（王78）実データ取得（ODPT公開API・トークン不要）
  // =========================================================================

  var OU78_PATTERN_IDS = [
    'odpt.BusroutePattern:Toei.Ou78.24101.1',
    'odpt.BusroutePattern:Toei.Ou78.24101.2',
    'odpt.BusroutePattern:Toei.Ou78.24102.1',
    'odpt.BusroutePattern:Toei.Ou78.24103.1',
    'odpt.BusroutePattern:Toei.Ou78.24103.2',
    'odpt.BusroutePattern:Toei.Ou78.24104.1'
  ];

  function ensureToeiPatternsLoaded(patternIds) {
    var targetIds = Array.isArray(patternIds) && patternIds.length > 0 ? patternIds : OU78_PATTERN_IDS;
    var missing = targetIds.filter(function (id) {
      return !cache.toeiPatterns[id];
    });
    if (missing.length === 0) {
      return Promise.resolve(cache.toeiPatterns);
    }

    var tasks = missing.map(function (id) {
      var url = PUBLIC_API_BASE + '/odpt:BusroutePattern?owl:sameAs=' + encodeURIComponent(id);
      return fetchJson(url)
        .then(function (arr) {
          if (Array.isArray(arr) && arr.length > 0) {
            var p = arr[0];
            var order = (p['odpt:busstopPoleOrder'] || []).map(function (s) {
              return {
                index: s['odpt:index'],
                poleId: s['odpt:busstopPole'],
                name: s['odpt:note'] || ''
              };
            }).sort(function (a, b) { return a.index - b.index; });
            var rawTitle = (p['dc:title'] || '').trim();
            var titleParts = rawTitle.split(/\s+/);
            var routeTitle = titleParts[0] || '';
            var titleDest = titleParts.length > 1 ? titleParts.slice(1).join(' ').replace(/行$/, '').trim() : '';
            var lastStopName = order.length > 0 ? order[order.length - 1].name : '';
            var terminalName = titleDest || lastStopName;
            cache.toeiPatterns[id] = {
              id: id,
              title: rawTitle,
              routeId: p['odpt:busroute'] || '',
              routeCode: routeTitle,
              terminalName: terminalName,
              note: p['odpt:note'] || '',
              stops: order
            };
          }
        })
        .catch(function () {
          // 一部失敗しても他は継続
        });
    });

    return Promise.all(tasks).then(function () {
      return cache.toeiPatterns;
    });
  }

  /**
   * 都営バスの全停留所インデックスを読み込む（検索モーダル用・初回キャッシュ）
   */
  function ensureToeiStopsIndexLoaded() {
    if (cache.toeiAllStopsIndex) {
      return Promise.resolve(cache.toeiAllStopsIndex);
    }
    if (cache.toeiAllStopsPromise) {
      return cache.toeiAllStopsPromise;
    }
    var url = PUBLIC_API_BASE + '/odpt:BusstopPole?odpt:operator=odpt.Operator:Toei';
    cache.toeiAllStopsPromise = fetchJson(url, 20000).then(function (poles) {
      var byName = {};
      var list = [];
      (Array.isArray(poles) ? poles : []).forEach(function (p) {
        var name = (p['dc:title'] || '').trim();
        var sameAs = p['owl:sameAs'] || '';
        if (!name || !sameAs) return;
        var patterns = Array.isArray(p['odpt:busroutePattern']) ? p['odpt:busroutePattern'] : [];
        if (!byName[name]) {
          byName[name] = {
            name: name,
            kana: (p['odpt:kana'] || '').trim(),
            poleIds: [],
            patternIds: [],
            lat: p['geo:lat'] || null,
            lng: p['geo:long'] || null
          };
          list.push(byName[name]);
        }
        if (byName[name].poleIds.indexOf(sameAs) === -1) {
          byName[name].poleIds.push(sameAs);
        }
        patterns.forEach(function (pat) {
          if (byName[name].patternIds.indexOf(pat) === -1) {
            byName[name].patternIds.push(pat);
          }
        });
      });
      list.sort(function (a, b) {
        return (a.kana || a.name).localeCompare(b.kana || b.name, 'ja');
      });
      cache.toeiAllStopsIndex = list;
      cache.toeiAllStopsPromise = null;
      return list;
    }).catch(function (err) {
      cache.toeiAllStopsPromise = null;
      throw err;
    });
    return cache.toeiAllStopsPromise;
  }

  function searchToeiStops(query) {
    var q = (query || '').trim().toLowerCase();
    return ensureToeiStopsIndexLoaded().then(function (list) {
      if (!q) return list.slice(0, 25);
      var hits = [];
      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        if (item.name.toLowerCase().indexOf(q) !== -1 || (item.kana && item.kana.toLowerCase().indexOf(q) !== -1)) {
          hits.push(item);
          if (hits.length >= 30) break;
        }
      }
      return hits;
    });
  }

  /**
   * ユーザーが任意追加した都営バス停留所のリアルタイム接近情報を動的取得
   */
  function fetchDynamicToeiStop(stopObj, destId, now) {
    var poleIds = stopObj.toeiPoleIds || [];
    var patternIds = (stopObj.toeiPatternIds || []).slice(0, 45);

    // 標柱番号マップも含めて最新標柱情報を取得（未キャッシュ時）
    var prepTask = fetchJson(PUBLIC_API_BASE + '/odpt:BusstopPole?odpt:operator=odpt.Operator:Toei&dc:title=' + encodeURIComponent(stopObj.toeiStopName || stopObj.name))
      .then(function (arr) {
        var pIds = [];
        var patIds = [];
        var poleNumMap = {};
        (Array.isArray(arr) ? arr : []).forEach(function (p) {
          var pid = p['owl:sameAs'];
          if (pid) {
            pIds.push(pid);
            if (p['odpt:busstopPoleNumber']) {
              poleNumMap[pid] = p['odpt:busstopPoleNumber'] + '番';
            }
          }
          (p['odpt:busroutePattern'] || []).forEach(function (pat) {
            if (patIds.indexOf(pat) === -1) patIds.push(pat);
          });
        });
        if (pIds.length === 0) {
          return { poleIds: poleIds, patternIds: patternIds, poleNumMap: {} };
        }
        return { poleIds: pIds, patternIds: patIds.slice(0, 45), poleNumMap: poleNumMap };
      })
      .catch(function () {
        return { poleIds: poleIds, patternIds: patternIds, poleNumMap: {} };
      });

    return prepTask.then(function (meta) {
      return ensureToeiPatternsLoaded(meta.patternIds).then(function (patternsMap) {
        var routeIds = [];
        var destGroups = {};
        var poleIdsToLoad = meta.poleIds.slice(0, 12);

        meta.patternIds.forEach(function (patId) {
          var pat = patternsMap[patId];
          if (!pat || !pat.stops || pat.stops.length === 0) return;

          // 標柱IDの完全一致を最優先で乗車位置を特定（終点＝降車専用は厳密除外）
          var targetIdx = -1;
          var matchedPoleId = '';
          for (var i = 0; i < pat.stops.length - 1; i++) {
            if (meta.poleIds.indexOf(pat.stops[i].poleId) !== -1) {
              targetIdx = i;
              matchedPoleId = pat.stops[i].poleId;
              break;
            }
          }
          if (targetIdx === -1) {
            for (var j = 0; j < pat.stops.length - 1; j++) {
              if (pat.stops[j].name === (stopObj.toeiStopName || stopObj.name)) {
                targetIdx = j;
                matchedPoleId = pat.stops[j].poleId;
                break;
              }
            }
          }
          if (targetIdx === -1 || targetIdx >= pat.stops.length - 1) return;

          if (pat.routeId && routeIds.indexOf(pat.routeId) === -1) {
            routeIds.push(pat.routeId);
          }

          var term = pat.terminalName || pat.stops[pat.stops.length - 1].name || pat.title;
          var code = pat.routeCode || '都バス';
          var dKey = term;
          if (!destGroups[dKey]) {
            destGroups[dKey] = {
              id: 'dyn_' + encodeURIComponent(term),
              label: term + ' 方面',
              shortLabel: term,
              routesByCode: {}
            };
          }
          var routeKey = code + '|' + matchedPoleId;
          if (!destGroups[dKey].routesByCode[routeKey]) {
            destGroups[dKey].routesByCode[routeKey] = {
              operator: 'toei',
              routeCode: code,
              destinationName: term,
              via: '次停：' + pat.stops[Math.min(pat.stops.length - 1, targetIdx + 1)].name + ' 方面',
              poleNumber: meta.poleNumMap[matchedPoleId] || '',
              toeiPatterns: [],
              toeiPoleId: matchedPoleId,
              targetStopName: stopObj.toeiStopName || stopObj.name
            };
          }
          if (destGroups[dKey].routesByCode[routeKey].toeiPatterns.indexOf(patId) === -1) {
            destGroups[dKey].routesByCode[routeKey].toeiPatterns.push(patId);
          }
        });

        var dynamicDestinations = Object.keys(destGroups).map(function (k) {
          var g = destGroups[k];
          return {
            id: g.id,
            label: g.label,
            shortLabel: g.shortLabel,
            routes: Object.keys(g.routesByCode).map(function (rc) { return g.routesByCode[rc]; })
          };
        });

        var selectedRoutes = [];
        dynamicDestinations.forEach(function (d) {
          if (destId === 'all' || d.id === destId) {
            d.routes.forEach(function (r) { selectedRoutes.push(r); });
          }
        });

        if (selectedRoutes.length === 0) {
          return {
            stop: stopObj,
            destId: destId,
            fetchedAt: now,
            items: [],
            dynamicDestinations: dynamicDestinations,
            hasToeiLive: true,
            hasPrivateLive: false,
            usingDemo: false
          };
        }

        // 各系統のリアルタイム車両を並列取得（最大15系統）
        var busTasks = routeIds.slice(0, 15).map(function (rid) {
          var u = PUBLIC_API_BASE + '/odpt:Bus?odpt:operator=odpt.Operator:Toei&odpt:busroute=' + encodeURIComponent(rid);
          return fetchJson(u).catch(function () { return []; });
        });

        return Promise.all([
          Promise.all(busTasks),
          Promise.all(poleIdsToLoad.map(ensureToeiTimetableLoaded))
        ]).then(function (res) {
          var liveBuses = [];
          res[0].forEach(function (arr) {
            if (Array.isArray(arr)) liveBuses = liveBuses.concat(arr);
          });
          var poleTimetableMap = {};
          poleIdsToLoad.forEach(function (pid, idx) {
            poleTimetableMap[pid] = res[1][idx] || [];
          });

          var items = buildToeiItemsFromLive(selectedRoutes, patternsMap, liveBuses, poleTimetableMap, now);
          items.sort(function (a, b) {
            var scoreA = a.noActiveBus ? 9999 : (a.estMinutes !== null && a.estMinutes !== undefined ? a.estMinutes : 500);
            var scoreB = b.noActiveBus ? 9999 : (b.estMinutes !== null && b.estMinutes !== undefined ? b.estMinutes : 500);
            return scoreA - scoreB;
          });

          return {
            stop: stopObj,
            destId: destId,
            fetchedAt: now,
            items: items,
            dynamicDestinations: dynamicDestinations,
            hasToeiLive: true,
            hasPrivateLive: false,
            usingDemo: false
          };
        });
      });
    });
  }

  function ensureToeiTimetableLoaded(poleId) {
    if (!poleId) return Promise.resolve([]);
    if (cache.toeiTimetables[poleId]) {
      return Promise.resolve(cache.toeiTimetables[poleId]);
    }
    var url = PUBLIC_API_BASE + '/odpt:BusstopPoleTimetable?odpt:busstopPole=' + encodeURIComponent(poleId);
    return fetchJson(url)
      .then(function (data) {
        cache.toeiTimetables[poleId] = Array.isArray(data) ? data : [];
        return cache.toeiTimetables[poleId];
      })
      .catch(function () {
        return [];
      });
  }

  function getTodayToeiCalendarSuffix(now) {
    var day = now.getDay(); // 0=日, 6=土
    if (day === 0) return '21-100'; // 休日
    if (day === 6) return '21-160'; // 土曜
    return '21-170'; // 平日
  }

  function getCalendarLabel(now) {
    var day = now.getDay();
    if (day === 0) return '休日ダイヤ';
    if (day === 6) return '土曜ダイヤ';
    return '平日ダイヤ';
  }

  function parseHHMMToMinutes(hhmm) {
    if (!hhmm || typeof hhmm !== 'string') return -1;
    var parts = hhmm.split(':');
    if (parts.length < 2) return -1;
    var h = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10);
    if (isNaN(h) || isNaN(m)) return -1;
    return h * 60 + m;
  }

  function extractUpcomingToeiTimetable(timetables, allowedPatterns, now) {
    var calSuffix = getTodayToeiCalendarSuffix(now);
    var nowMins = now.getHours() * 60 + now.getMinutes();
    var upcoming = [];

    (timetables || []).forEach(function (tt) {
      var cal = tt['odpt:calendar'] || '';
      if (cal.indexOf(calSuffix) === -1) return;

      var objects = tt['odpt:busstopPoleTimetableObject'] || [];
      objects.forEach(function (entry) {
        var pat = entry['odpt:busroutePattern'] || '';
        if (allowedPatterns && allowedPatterns.length > 0 && allowedPatterns.indexOf(pat) === -1) {
          return;
        }
        var dep = entry['odpt:departureTime'];
        var mins = parseHHMMToMinutes(dep);
        if (mins >= nowMins) {
          upcoming.push({
            time: dep,
            diffMin: mins - nowMins,
            destination: entry['odpt:destinationSign'] || '',
            isNonStep: !!entry['odpt:isNonStepBus'],
            patternId: pat
          });
        }
      });
    });

    upcoming.sort(function (a, b) { return a.diffMin - b.diffMin; });
    return upcoming.slice(0, 5);
  }

  function buildStopLane(stops, currentFromIdx, targetIdx, isArriving) {
    // 目的停留所までの直近最大5停分（手前4停 + 目的停留所）を切り出す
    var targetPos = -1;
    for (var i = 0; i < stops.length; i++) {
      if (stops[i].index === targetIdx) {
        targetPos = i;
        break;
      }
    }
    if (targetPos === -1) return null;

    var startPos = Math.max(0, targetPos - 4);
    var slice = stops.slice(startPos, targetPos + 1);
    var busStep = -1; // slice内のどの位置にいるか（0..slice.length-1、範囲外なら -1=さらに手前）
    for (var j = 0; j < slice.length; j++) {
      if (slice[j].index === currentFromIdx) {
        busStep = j;
        break;
      }
    }
    if (currentFromIdx < slice[0].index) {
      busStep = -1; // 表示レーンよりさらに手前
    }

    return {
      stops: slice.map(function (s) { return s.name; }),
      busStep: busStep,
      isBetween: !isArriving && busStep >= 0 && busStep < slice.length - 1,
      isFurtherBefore: busStep === -1
    };
  }

  function buildToeiItemsFromLive(routes, patternsMap, liveBuses, poleTimetableMap, now) {
    var items = [];

    routes.forEach(function (route) {
      var allowedPatterns = route.toeiPatterns || [];
      var matchingVehicles = [];

      liveBuses.forEach(function (bus) {
        var patId = bus['odpt:busroutePattern'];
        if (allowedPatterns.indexOf(patId) === -1) return;

        var pattern = patternsMap[patId];
        if (!pattern || !pattern.stops || pattern.stops.length === 0) return;

        var stops = pattern.stops;
        var targetStop = null;
        var fromStop = null;
        var toStop = null;

        // 標柱ID完全一致を最優先し、終点（降車専用）を除外して targetStop を確定
        for (var i = 0; i < stops.length; i++) {
          var s = stops[i];
          if (!targetStop && i < stops.length - 1 && route.toeiPoleId && s.poleId === route.toeiPoleId) {
            targetStop = s;
          }
          if (s.poleId === bus['odpt:fromBusstopPole']) {
            fromStop = s;
          }
          if (s.poleId === bus['odpt:toBusstopPole']) {
            toStop = s;
          }
        }
        if (!targetStop && route.targetStopName) {
          for (var tIdx = 0; tIdx < stops.length - 1; tIdx++) {
            if (stops[tIdx].name === route.targetStopName) {
              targetStop = stops[tIdx];
              break;
            }
          }
        }

        if (!targetStop || !fromStop) return;

        // すでに目的停留所を通過した車両は除外
        if (fromStop.index > targetStop.index) return;
        if (fromStop.index === targetStop.index && toStop && toStop.index > targetStop.index) return;

        var stopsAway = targetStop.index - fromStop.index;
        var isArriving = (stopsAway === 0) || (stopsAway === 1 && toStop && toStop.index === targetStop.index);

        // 経過秒数で予測分数を微調整
        var elapsedSec = 0;
        if (bus['odpt:fromBusstopPoleTime']) {
          var t = Date.parse(bus['odpt:fromBusstopPoleTime']);
          if (!isNaN(t)) {
            elapsedSec = Math.max(0, Math.min(180, (now.getTime() - t) / 1000));
          }
        }
        var estMinutes;
        if (stopsAway === 0) {
          estMinutes = 0;
        } else if (stopsAway === 1) {
          estMinutes = elapsedSec > 60 ? 1 : 2;
        } else {
          estMinutes = Math.max(2, Math.round(stopsAway * 1.9 - elapsedSec / 90));
        }

        var locationText;
        if (stopsAway === 0) {
          locationText = targetStop.name + ' に停車中・まもなく発車';
        } else if (toStop) {
          locationText = '「' + fromStop.name + '」出発 → 「' + toStop.name + '」へ走行中';
        } else {
          locationText = '「' + fromStop.name + '」付近を走行中';
        }

        matchingVehicles.push({
          busNumber: bus['odpt:busNumber'] || '',
          stopsAway: stopsAway,
          isArriving: isArriving,
          estMinutes: estMinutes,
          locationText: locationText,
          updatedAt: bus['dc:date'] || '',
          lane: buildStopLane(stops, fromStop.index, targetStop.index, stopsAway === 0)
        });
      });

      matchingVehicles.sort(function (a, b) {
        if (a.stopsAway !== b.stopsAway) return a.stopsAway - b.stopsAway;
        return a.estMinutes - b.estMinutes;
      });

      var upcomingTimetable = extractUpcomingToeiTimetable(
        poleTimetableMap[route.toeiPoleId] || [],
        allowedPatterns,
        now
      );

      if (matchingVehicles.length > 0) {
        matchingVehicles.slice(0, 2).forEach(function (v, idx) {
          items.push({
            operatorId: 'toei',
            routeCode: route.routeCode,
            destinationName: route.destinationName,
            via: route.via,
            poleNumber: route.poleNumber,
            mode: 'live',
            modeLabel: 'LIVE 実データ',
            stopsAway: v.stopsAway,
            isArriving: v.isArriving,
            estMinutes: v.estMinutes,
            locationText: v.locationText,
            busNumber: v.busNumber,
            lane: v.lane,
            isSecondBus: idx > 0,
            updatedAt: v.updatedAt,
            timetable: idx === 0 ? upcomingTimetable : [],
            calendarLabel: getCalendarLabel(now),
            officialUrl: global.BusRoutesData.OPERATORS.toei.officialUrl
          });
        });
      } else {
        var nextTt = upcomingTimetable.length > 0 ? upcomingTimetable[0] : null;
        items.push({
          operatorId: 'toei',
          routeCode: route.routeCode,
          destinationName: route.destinationName,
          via: route.via,
          poleNumber: route.poleNumber,
          mode: 'live',
          modeLabel: 'LIVE 実データ',
          noActiveBus: true,
          stopsAway: null,
          isArriving: false,
          estMinutes: nextTt ? nextTt.diffMin : null,
          locationText: nextTt
            ? '現在接近中の車両なし（次の定刻 ' + nextTt.time + ' 発）'
            : '現在接近中の車両はありません（本日の運行終了または始発待ち）',
          timetable: upcomingTimetable,
          calendarLabel: getCalendarLabel(now),
          officialUrl: global.BusRoutesData.OPERATORS.toei.officialUrl
        });
      }
    });

    return items;
  }

  function fetchToeiApproaches(routes, now) {
    if (!routes || routes.length === 0) {
      return Promise.resolve({ items: [], status: 'none' });
    }

    var poleIds = [];
    routes.forEach(function (r) {
      if (r.toeiPoleId && poleIds.indexOf(r.toeiPoleId) === -1) {
        poleIds.push(r.toeiPoleId);
      }
    });

    var liveUrl = PUBLIC_API_BASE + '/odpt:Bus?odpt:operator=odpt.Operator:Toei&odpt:busroute=odpt.Busroute:Toei.Ou78';

    return Promise.all([
      ensureToeiPatternsLoaded(OU78_PATTERN_IDS),
      fetchJson(liveUrl),
      Promise.all(poleIds.map(ensureToeiTimetableLoaded))
    ]).then(function (results) {
      var patternsMap = results[0];
      var liveBuses = Array.isArray(results[1]) ? results[1] : [];
      var timetablesList = results[2];

      var poleTimetableMap = {};
      poleIds.forEach(function (pid, idx) {
        poleTimetableMap[pid] = timetablesList[idx] || [];
      });

      var items = buildToeiItemsFromLive(routes, patternsMap, liveBuses, poleTimetableMap, now);
      return { items: items, status: 'live', liveCount: liveBuses.length };
    }).catch(function (err) {
      var items = routes.map(function (route) {
        return {
          operatorId: 'toei',
          routeCode: route.routeCode,
          destinationName: route.destinationName,
          via: route.via,
          poleNumber: route.poleNumber,
          mode: 'error',
          modeLabel: '通信エラー',
          noActiveBus: true,
          locationText: '都営バスODPT APIへの接続に失敗しました（' + (err.message || 'オフライン') + '）',
          officialUrl: global.BusRoutesData.OPERATORS.toei.officialUrl
        };
      });
      return { items: items, status: 'error', error: err.message };
    });
  }

  // =========================================================================
  // 2. 関東バス・国際興業バス（ODPTトークン連携 ＋ 未設定時デモ表示）
  // =========================================================================

  function buildDemoApproaches(routes, now) {
    // 時間経過に応じて自然にバスが近づく決定論的デモ
    var totalSeconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
    var items = [];

    routes.forEach(function (route) {
      var headwaySec = (route.avgHeadwayMin || 12) * 60;
      var seedOffset = (route.demoSeed || 7) * 173;
      var remainSec = headwaySec - ((totalSeconds + seedOffset) % headwaySec);
      var estMin = Math.max(0, Math.round(remainSec / 60));

      var stopsArr = route.stopsBefore || ['前停留所2', '前停留所1', '対象バス停'];
      var maxStopsAway = Math.max(1, stopsArr.length - 1);
      var stopsAway = Math.min(maxStopsAway, Math.max(0, Math.ceil(estMin / 2)));
      var isArriving = stopsAway <= 1;

      var busIndexInArr = Math.max(0, stopsArr.length - 1 - stopsAway);
      var fromName = stopsArr[busIndexInArr] || stopsArr[0];
      var nextName = stopsArr[Math.min(stopsArr.length - 1, busIndexInArr + 1)] || stopsArr[stopsArr.length - 1];

      var locText;
      if (stopsAway === 0) {
        locText = '「' + stopsArr[stopsArr.length - 1] + '」へまもなく到着（デモ）';
      } else if (stopsArr.length <= 2) {
        locText = '始発のりば待機中・まもなく発車予定（デモ）';
      } else {
        locText = '「' + fromName + '」出発 → 「' + nextName + '」へ走行中（デモ）';
      }

      var laneStops = stopsArr.slice(Math.max(0, stopsArr.length - 5));
      var laneTargetIdx = laneStops.length - 1;
      var laneBusStep = laneTargetIdx - stopsAway;

      // デモ用の次便時刻表も生成
      var nextTimes = [];
      for (var k = 1; k <= 3; k++) {
        var futureDate = new Date(now.getTime() + (estMin + (k * (route.avgHeadwayMin || 12))) * 60000);
        var hh = ('0' + futureDate.getHours()).slice(-2);
        var mm = ('0' + futureDate.getMinutes()).slice(-2);
        nextTimes.push({
          time: hh + ':' + mm,
          diffMin: estMin + k * (route.avgHeadwayMin || 12),
          destination: route.destinationName
        });
      }

      items.push({
        operatorId: route.operator,
        routeCode: route.routeCode,
        destinationName: route.destinationName,
        via: route.via,
        poleNumber: route.poleNumber,
        mode: 'demo',
        modeLabel: 'デモ表示（トークン未設定）',
        stopsAway: stopsAway,
        isArriving: isArriving,
        estMinutes: estMin,
        locationText: locText,
        lane: {
          stops: laneStops,
          busStep: laneBusStep >= 0 ? laneBusStep : -1,
          isBetween: stopsAway > 0 && laneBusStep >= 0 && laneBusStep < laneStops.length - 1,
          isFurtherBefore: laneBusStep < 0
        },
        timetable: nextTimes,
        calendarLabel: 'デモ間隔（約' + (route.avgHeadwayMin || 12) + '分毎）',
        officialUrl: global.BusRoutesData.OPERATORS[route.operator].officialUrl
      });
    });

    return items;
  }

  function ensureKantoGtfsLoaded(token) {
    if (!token) return Promise.reject(new Error('ODPTトークンが未設定です'));
    if (cache.kantoGtfs && cache.kantoGtfsToken === token) {
      return Promise.resolve(cache.kantoGtfs);
    }
    if (cache.kantoGtfsPromise && cache.kantoGtfsToken === token) {
      return cache.kantoGtfsPromise;
    }
    var url = PRIVATE_API_BASE + '/files/odpt/KantoBus/AllLines.zip?date=current&acl:consumerKey=' + encodeURIComponent(token);
    cache.kantoGtfsToken = token;
    cache.kantoGtfsPromise = fetchArrayBuffer(url, 25000)
      .then(function (buf) {
        return global.GtfsZipLoader.parseGtfsZip(buf);
      })
      .then(function (gtfs) {
        cache.kantoGtfs = gtfs;
        cache.kantoGtfsPromise = null;
        return gtfs;
      })
      .catch(function (err) {
        cache.kantoGtfsPromise = null;
        throw err;
      });
    return cache.kantoGtfsPromise;
  }

  function searchKantoStops(query) {
    var token = getSavedToken();
    if (!token) {
      return Promise.resolve({ needsToken: true, results: [] });
    }
    var q = (query || '').trim().toLowerCase();
    return ensureKantoGtfsLoaded(token).then(function (gtfs) {
      var list = gtfs.uniqueStopNames || [];
      if (!q) return { needsToken: false, results: list.slice(0, 25) };
      var hits = [];
      for (var i = 0; i < list.length; i++) {
        if (list[i].name.toLowerCase().indexOf(q) !== -1) {
          hits.push(list[i]);
          if (hits.length >= 30) break;
        }
      }
      return { needsToken: false, results: hits };
    });
  }

  function searchOdakyuStops(query) {
    var q = (query || '').trim().toLowerCase();
    var list = global.BusRoutesData.ODAKYU_HIGHWAY_STOPS || [];
    if (!q) return Promise.resolve(list);
    return Promise.resolve(list.filter(function (s) {
      return s.name.toLowerCase().indexOf(q) !== -1 || s.area.toLowerCase().indexOf(q) !== -1;
    }));
  }

  /**
   * 神奈中バスロケ中継プロキシ呼び出し（ローカルサーバー優先 → Cloudflare Worker 自動フォールバック）
   */
  function fetchKanachuProxy(subPath) {
    var customUrl = '';
    try {
      customUrl = (localStorage.getItem(STORAGE_ODAKYU_PROXY_KEY) || '').trim().replace(/\/+$/, '');
    } catch (e) {}

    var workerBase = customUrl || DEFAULT_ODAKYU_PROXY_URL;
    var workerUrl = workerBase + subPath;

    if (!customUrl && typeof location !== 'undefined' && (location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      return fetchJson('/api' + subPath, 8000)
        .then(function (data) {
          if (data && data.ok) return data;
          throw new Error('local kanachu proxy unavailable');
        })
        .catch(function () {
          return fetchJson(workerUrl, 9000)
            .then(function (data) { return (data && data.ok) ? data : null; })
            .catch(function () { return null; });
        });
    }

    return fetchJson(workerUrl, 9000)
      .then(function (data) { return (data && data.ok) ? data : null; })
      .catch(function () { return null; });
  }

  /**
   * 神奈中バス停留所検索（real.kanachu.jp 中継で全停留所リアルタイム検索 ＋ プリセット補完）
   */
  function searchKanachuStops(query) {
    var qRaw = (query || '').trim();
    var q = qRaw.toLowerCase();
    var presets = global.BusRoutesData.KANACHU_PRESET_STOPS || [];
    var matchedPresets = !q
      ? presets.slice(0, 30)
      : presets.filter(function (s) {
          return s.name.toLowerCase().indexOf(q) !== -1 ||
            (s.kana && s.kana.toLowerCase().indexOf(q) !== -1) ||
            (s.area && s.area.toLowerCase().indexOf(q) !== -1);
        });

    if (!qRaw) {
      return Promise.resolve({
        source: 'preset',
        results: matchedPresets,
        allowCustomName: ''
      });
    }

    return fetchKanachuProxy('/kanachu/stops?q=' + encodeURIComponent(qRaw))
      .then(function (data) {
        if (data && Array.isArray(data.stops) && data.stops.length > 0) {
          var liveStops = data.stops.map(function (s) {
            cache.kanachuStopNoByName[s.name] = s.stopNo;
            return {
              name: s.name,
              stopNo: s.stopNo,
              area: (s.city ? s.city + ' / ' : '') + '神奈中バスロケ LIVE対応（コード ' + s.stopNo + '）',
              fromLive: true
            };
          });
          return {
            source: 'live',
            results: liveStops,
            allowCustomName: ''
          };
        }
        return {
          source: 'preset',
          results: matchedPresets,
          allowCustomName: qRaw.length >= 2 && !matchedPresets.some(function (p) { return p.name === qRaw; }) ? qRaw : ''
        };
      });
  }

  function resolveKanachuStopNo(stopObj) {
    if (stopObj.kanachuStopNo && /^\d+$/.test(String(stopObj.kanachuStopNo))) {
      return Promise.resolve(String(stopObj.kanachuStopNo));
    }
    var name = stopObj.kanachuStopName || stopObj.name;
    if (cache.kanachuStopNoByName[name]) {
      return Promise.resolve(cache.kanachuStopNoByName[name]);
    }
    return fetchKanachuProxy('/kanachu/stops?q=' + encodeURIComponent(name))
      .then(function (data) {
        if (!data || !Array.isArray(data.stops) || data.stops.length === 0) return '';
        var exact = null;
        for (var i = 0; i < data.stops.length; i++) {
          if (data.stops[i].name === name) {
            exact = data.stops[i];
            break;
          }
        }
        var chosen = exact || data.stops[0];
        cache.kanachuStopNoByName[name] = chosen.stopNo;
        return chosen.stopNo;
      });
  }

  function ensureKanachuDestinations(fNO) {
    if (cache.kanachuDestsByFno[fNO]) {
      return Promise.resolve(cache.kanachuDestsByFno[fNO]);
    }
    return fetchKanachuProxy('/kanachu/destinations?fNO=' + encodeURIComponent(fNO))
      .then(function (data) {
        if (data && Array.isArray(data.destinations)) {
          cache.kanachuDestsByFno[fNO] = data.destinations;
          return data.destinations;
        }
        return [];
      });
  }

  function estimateKanachuMinutes(rawItem, now) {
    var status = rawItem.statusText || '';
    var arrTxt = rawItem.arrivalTimeText || '';

    // 「まもなく」系
    if (/まもなく|到着しています|停車中/.test(status)) {
      return { estMinutes: 0, isArriving: true, stopsAway: 0 };
    }
    // 「約○分」系
    var minMatch = status.match(/約?\s*(\d+)\s*分(?:で到着|後|程度)/);
    if (minMatch) {
      var mVal = parseInt(minMatch[1], 10);
      return { estMinutes: mVal, isArriving: mVal <= 4, stopsAway: null };
    }
    // 「○つ前」系
    var stopMatch = status.match(/(\d+)\s*(?:つ|停)前/);
    var stopsAway = stopMatch ? parseInt(stopMatch[1], 10) : null;

    // 到着予定時刻または発車予定時刻（HH:MM）から現在時刻との差分を計算
    var nowMins = now.getHours() * 60 + now.getMinutes();
    var hhmmMatch = arrTxt.match(/(\d{1,2}):(\d{2})/) || status.match(/(\d{1,2}):(\d{2})/);
    if (hhmmMatch) {
      var tMins = parseInt(hhmmMatch[1], 10) * 60 + parseInt(hhmmMatch[2], 10);
      var diff = tMins - nowMins;
      if (diff < -720) diff += 1440; // 日跨ぎ補正
      if (diff >= -5 && diff <= 360) {
        var clamped = Math.max(0, diff);
        return {
          estMinutes: clamped,
          isArriving: clamped <= 4 || (stopsAway !== null && stopsAway <= 1),
          stopsAway: stopsAway
        };
      }
    }

    return {
      estMinutes: null,
      isArriving: stopsAway !== null && stopsAway <= 1,
      stopsAway: stopsAway
    };
  }

  /**
   * 神奈中バス停留所のリアルタイム接近情報取得（real.kanachu.jp 中継LIVE）
   */
  function fetchKanachuStop(stopObj, destId, now) {
    var stopName = stopObj.kanachuStopName || stopObj.name;
    var opKanachu = global.BusRoutesData.OPERATORS.kanachu;

    var buildFallbackResult = function (reasonText) {
      return {
        stop: stopObj,
        destId: destId,
        fetchedAt: now,
        items: [
          {
            operatorId: 'kanachu',
            routeCode: '神奈中バス',
            destinationName: stopName + ' 発着便',
            via: '神奈川中央交通 公式バスロケーション連携',
            poleNumber: '',
            mode: 'timetable',
            modeLabel: '公式バスロケ確認',
            noActiveBus: true,
            locationText: reasonText,
            officialUrl: opKanachu.officialUrl,
            extraOfficialUrl: opKanachu.timetableUrl,
            extraOfficialLabel: '神奈中 時刻表・運賃検索を見る ↗'
          }
        ],
        hasToeiLive: false,
        hasPrivateLive: false,
        usingDemo: false
      };
    };

    return resolveKanachuStopNo(stopObj).then(function (fNO) {
      if (!fNO) {
        return buildFallbackResult('中継サーバー（Cloudflare Worker）に神奈中ルートが未反映、または該当停留所が見つかりませんでした。Workerを最新コードへ更新するか、下の公式「神奈中バスロケ」をご利用ください。');
      }

      return ensureKanachuDestinations(fNO).then(function (destList) {
        if (!destList || destList.length === 0) {
          return buildFallbackResult('「' + stopName + '」から直通する降車バス停を取得できませんでした。公式「神奈中バスロケ」をご確認ください。');
        }

        var dynamicDestinations = destList.slice(0, 20).map(function (d) {
          return {
            id: 'kn_tno_' + d.stopNo,
            stopNo: d.stopNo,
            label: d.name + ' 方面',
            shortLabel: d.name
          };
        });

        // 選択中の行き先、または「すべて」時は代表的な先頭2目的地を並列取得
        var targets = [];
        if (destId && destId !== 'all' && destId.indexOf('kn_tno_') === 0) {
          var tno = destId.replace('kn_tno_', '');
          var found = dynamicDestinations.filter(function (d) { return d.stopNo === tno; })[0];
          targets.push({ stopNo: tno, name: found ? found.shortLabel : '' });
        } else {
          targets = dynamicDestinations.slice(0, 2).map(function (d) {
            return { stopNo: d.stopNo, name: d.shortLabel };
          });
        }

        var tasks = targets.map(function (t) {
          return fetchKanachuProxy('/kanachu/approach?fNO=' + encodeURIComponent(fNO) + '&tNO=' + encodeURIComponent(t.stopNo))
            .then(function (res) { return { target: t, data: res }; });
        });

        return Promise.all(tasks).then(function (results) {
          var cards = [];
          var seenKey = {};

          results.forEach(function (entry) {
            var data = entry.data;
            if (!data || !Array.isArray(data.items)) return;

            data.items.slice(0, 4).forEach(function (raw, idx) {
              var dedup = (raw.routeCode || '') + '|' + (raw.destination || '') + '|' + (raw.busNumber || '') + '|' + (raw.statusText || '');
              if (seenKey[dedup]) return;
              seenKey[dedup] = true;

              var eta = estimateKanachuMinutes(raw, now);
              var locParts = [];
              if (raw.statusText) locParts.push(raw.statusText);
              if (raw.arrivalTimeText) locParts.push(raw.arrivalTimeText);
              if (raw.travelTime) locParts.push('所要 ' + raw.travelTime);
              if (raw.fareIc || raw.fareCash) {
                locParts.push('運賃 IC ' + (raw.fareIc || '-') + ' / 現金 ' + (raw.fareCash || '-'));
              }

              var lane = null;
              if (Array.isArray(raw.laneStops) && raw.laneStops.length >= 2) {
                var slice = raw.laneStops.slice(Math.max(0, raw.laneStops.length - 5));
                var offset = raw.laneStops.length - slice.length;
                var bStep = raw.busLaneIndex >= 0 ? (raw.busLaneIndex - offset) : -1;
                lane = {
                  stops: slice,
                  busStep: bStep >= 0 ? bStep : -1,
                  isBetween: bStep >= 0 && bStep < slice.length - 1,
                  isFurtherBefore: raw.busLaneIndex >= 0 && bStep < 0
                };
              }

              var stopsAwayFinal = eta.stopsAway;
              if (stopsAwayFinal === null && lane && lane.busStep >= 0) {
                stopsAwayFinal = Math.max(0, lane.stops.length - 1 - lane.busStep);
              }

              cards.push({
                operatorId: 'kanachu',
                routeCode: raw.routeCode || '神奈中',
                destinationName: raw.destination || entry.target.name || '方面',
                via: (raw.via ? raw.via + ' 経由' : '') + (entry.target.name ? (raw.via ? ' / ' : '') + entry.target.name + ' 方面' : ''),
                poleNumber: data.asOf || '',
                mode: 'live',
                modeLabel: 'LIVE 神奈中バスロケ',
                stopsAway: stopsAwayFinal,
                isArriving: eta.isArriving,
                estMinutes: eta.estMinutes,
                busNumber: raw.busNumber || '',
                isSecondBus: idx > 0,
                lane: lane,
                locationText: locParts.join(' / '),
                officialUrl: data.officialUrl || opKanachu.officialUrl,
                extraOfficialUrl: opKanachu.timetableUrl,
                extraOfficialLabel: '時刻表・運賃検索 ↗'
              });
            });
          });

          cards.sort(function (a, b) {
            var sa = a.estMinutes !== null && a.estMinutes !== undefined ? a.estMinutes : 9999;
            var sb = b.estMinutes !== null && b.estMinutes !== undefined ? b.estMinutes : 9999;
            return sa - sb;
          });

          if (cards.length === 0) {
            cards.push({
              operatorId: 'kanachu',
              routeCode: '神奈中バス',
              destinationName: stopName,
              via: '神奈中バスロケ 照会済',
              mode: 'live',
              modeLabel: 'LIVE 神奈中バスロケ',
              noActiveBus: true,
              locationText: '現在この区間の接近情報はありません（上の「2. 行き先」から別の降車バス停を選ぶと確認できます）',
              officialUrl: opKanachu.officialUrl,
              extraOfficialUrl: opKanachu.timetableUrl,
              extraOfficialLabel: '時刻表・運賃検索 ↗'
            });
          }

          return {
            stop: stopObj,
            destId: destId,
            fetchedAt: now,
            items: cards,
            dynamicDestinations: dynamicDestinations,
            hasToeiLive: false,
            hasPrivateLive: true,
            usingDemo: false
          };
        });
      });
    });
  }

  function formatUnixHHMM(sec) {
    if (!sec) return '';
    var d = new Date(sec * 1000);
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  function collectMatchingKantoStopIds(gtfs, keywords) {
    var stopIdSet = {};
    var names = Object.keys(gtfs.stopsByName || {});
    // 1. 厳密な完全一致のみを最優先で収集
    keywords.forEach(function (kw) {
      var trimmed = (kw || '').trim();
      var ids = gtfs.stopsByName[trimmed];
      if (ids) {
        ids.forEach(function (id) { stopIdSet[id] = true; });
      }
    });
    // 2. 完全一致が1件も無い場合のみ、厳格な前方一致（2文字以上）でフォールバック（逆方向一致は禁止）
    if (Object.keys(stopIdSet).length === 0) {
      names.forEach(function (n) {
        var hit = keywords.some(function (kw) {
          var t = (kw || '').trim();
          return t.length >= 2 && n.indexOf(t) === 0;
        });
        if (hit) {
          gtfs.stopsByName[n].forEach(function (id) { stopIdSet[id] = true; });
        }
      });
    }
    return stopIdSet;
  }

  function parseGtfsTimeToUnixSec(gtfsTimeStr, now) {
    if (!gtfsTimeStr) return 0;
    var parts = gtfsTimeStr.split(':');
    if (parts.length < 2) return 0;
    var h = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10);
    var s = parts.length >= 3 ? parseInt(parts[2], 10) : 0;
    if (isNaN(h) || isNaN(m) || isNaN(s)) return 0;
    var base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    return Math.floor(base.getTime() / 1000) + h * 3600 + m * 60 + s;
  }

  function cleanDestinationName(name) {
    return String(name || '').replace(/行$/, '').trim();
  }

  function fetchPrivateOperatorLive(operatorId, routes, stopObj, token, now, destFilterKeywords) {
    if (operatorId === 'kanto') {
      // 関東バスは GTFS-JP + GTFS-RT を主軸に、実際の停留所発着便を動的・厳密に抽出
      return fetchKantoGtfsRt(routes, stopObj, token, now, false, null, destFilterKeywords).catch(function (gtfsErr) {
        if (gtfsErr.status === 401 || gtfsErr.status === 403) {
          return handlePrivateError(operatorId, routes, gtfsErr, now);
        }
        var opDef = global.BusRoutesData.OPERATORS[operatorId];
        var busUrl = PRIVATE_API_BASE + '/odpt:Bus?odpt:operator=' + encodeURIComponent(opDef.odptOperator) + '&acl:consumerKey=' + encodeURIComponent(token);
        return fetchJson(busUrl).then(function (buses) {
          if (Array.isArray(buses) && buses.length > 0) {
            return parseOdptJsonBuses(operatorId, buses, routes, stopObj, token, now);
          }
          return handlePrivateError(operatorId, routes, gtfsErr, now);
        }).catch(function () {
          return handlePrivateError(operatorId, routes, gtfsErr, now);
        });
      });
    }

    var opDef2 = global.BusRoutesData.OPERATORS[operatorId];
    var busUrl2 = PRIVATE_API_BASE + '/odpt:Bus?odpt:operator=' + encodeURIComponent(opDef2.odptOperator) + '&acl:consumerKey=' + encodeURIComponent(token);
    return fetchJson(busUrl2)
      .then(function (buses) {
        if (Array.isArray(buses) && buses.length > 0) {
          return parseOdptJsonBuses(operatorId, buses, routes, stopObj, token, now);
        }
        return {
          items: buildNoLiveOrFallback(operatorId, routes, now, 'ODPT APIに接続しましたが、現在リアルタイム車両データが空です'),
          status: 'live_empty'
        };
      })
      .catch(function (err) {
        return handlePrivateError(operatorId, routes, err, now);
      });
  }

  function handlePrivateError(operatorId, routes, err, now) {
    var reason;
    if (err.status === 401 || err.status === 403) {
      reason = 'ODPTアクセストークンが無効、または該当事業者の利用権限がありません（設定を確認してください）';
    } else {
      reason = 'ODPT API取得エラー（' + (err.message || '通信失敗') + '）';
    }
    var items = routes.map(function (route) {
      return {
        operatorId: operatorId,
        routeCode: route.routeCode,
        destinationName: route.destinationName,
        via: route.via,
        poleNumber: route.poleNumber,
        mode: 'error',
        modeLabel: 'トークン要確認',
        noActiveBus: true,
        locationText: reason,
        officialUrl: global.BusRoutesData.OPERATORS[operatorId].officialUrl
      };
    });
    return { items: items, status: 'error', error: reason };
  }

  function buildNoLiveOrFallback(operatorId, routes, now, msg) {
    return routes.map(function (route) {
      return {
        operatorId: operatorId,
        routeCode: route.routeCode,
        destinationName: route.destinationName,
        via: route.via,
        poleNumber: route.poleNumber,
        mode: 'live',
        modeLabel: 'LIVE 実データ',
        noActiveBus: true,
        locationText: msg,
        officialUrl: global.BusRoutesData.OPERATORS[operatorId].officialUrl
      };
    });
  }

  function parseOdptJsonBuses(operatorId, buses, routes, stopObj, token, now) {
    var keywords = stopObj.odptKeywords || [stopObj.name];
    var items = [];

    routes.forEach(function (route) {
      var matchCode = (route.kantoMatch && route.kantoMatch.route) || route.routeCode;
      var destWords = (route.kantoMatch && route.kantoMatch.dest) || [route.destinationName];

      var matched = buses.filter(function (b) {
        var text = [
          b['odpt:note'] || '',
          b['odpt:busroute'] || '',
          b['odpt:busroutePattern'] || '',
          b['odpt:terminalBusstopPole'] || ''
        ].join(' ');
        var codeOk = text.indexOf(matchCode) !== -1;
        var destOk = destWords.some(function (w) { return text.indexOf(w) !== -1; });
        return codeOk && destOk;
      });

      if (matched.length > 0) {
        matched.slice(0, 2).forEach(function (b, idx) {
          var fromRaw = b['odpt:fromBusstopPole'] || '';
          var toRaw = b['odpt:toBusstopPole'] || '';
          var note = b['odpt:note'] || '';
          var nearStop = keywords.some(function (kw) { return note.indexOf(kw) !== -1; });
          items.push({
            operatorId: operatorId,
            routeCode: route.routeCode,
            destinationName: route.destinationName,
            via: route.via,
            poleNumber: route.poleNumber,
            mode: 'live',
            modeLabel: 'LIVE 実データ',
            stopsAway: nearStop ? 1 : null,
            isArriving: nearStop,
            estMinutes: nearStop ? 2 : null,
            busNumber: b['odpt:busNumber'] || '',
            locationText: note || ('走行中車両検出（' + fromRaw.split('.').pop() + ' → ' + toRaw.split('.').pop() + '）'),
            updatedAt: b['dc:date'] || '',
            isSecondBus: idx > 0,
            officialUrl: global.BusRoutesData.OPERATORS[operatorId].officialUrl
          });
        });
      } else {
        items.push({
          operatorId: operatorId,
          routeCode: route.routeCode,
          destinationName: route.destinationName,
          via: route.via,
          poleNumber: route.poleNumber,
          mode: 'live',
          modeLabel: 'LIVE 実データ',
          noActiveBus: true,
          locationText: '現在この系統の走行中車両は見つかりませんでした（ODPT実データ照会済）',
          officialUrl: global.BusRoutesData.OPERATORS[operatorId].officialUrl
        });
      }
    });

    return { items: items, status: 'live', liveCount: buses.length };
  }

  function fetchKantoGtfsRt(routes, stopObj, token, now, isDynamicCustom, destId, destFilterKeywords) {
    var keyParam = 'acl:consumerKey=' + encodeURIComponent(token);
    var tripUpdateUrl = PRIVATE_API_BASE + '/gtfs/realtime/odpt_KantoBus_AllLines_trip_update?' + keyParam;
    var vehicleUrl = PRIVATE_API_BASE + '/gtfs/realtime/odpt_KantoBus_AllLines_vehicle?' + keyParam;

    // 静的GTFS（AllLines.zip）の取得は必須：未取得のまま全便を素通りさせない
    return Promise.all([
      ensureKantoGtfsLoaded(token),
      fetchArrayBuffer(tripUpdateUrl).then(function (buf) {
        return global.GtfsRtDecoder.decodeFeedMessage(buf);
      }),
      fetchArrayBuffer(vehicleUrl).then(function (buf) {
        return global.GtfsRtDecoder.decodeFeedMessage(buf);
      }).catch(function () { return { entity: [] }; })
    ]).then(function (res) {
      var gtfs = res[0];
      var tuFeed = res[1] || { entity: [] };
      var vpFeed = res[2] || { entity: [] };
      var nowSec = Math.floor(now.getTime() / 1000);

      var keywords = stopObj.odptKeywords || [stopObj.kantoStopName || stopObj.name];
      var targetStopIdSet = collectMatchingKantoStopIds(gtfs, keywords);

      if (Object.keys(targetStopIdSet).length === 0) {
        var notFoundItem = {
          operatorId: 'kanto',
          routeCode: '関東バス',
          destinationName: stopObj.name,
          via: 'GTFS停留所照合',
          mode: 'live',
          modeLabel: 'LIVE GTFS-RT',
          noActiveBus: true,
          locationText: '関東バスGTFS内に「' + keywords.join(' / ') + '」と一致する停留所が見つかりませんでした',
          officialUrl: global.BusRoutesData.OPERATORS.kanto.officialUrl
        };
        return { items: [notFoundItem], dynamicDestinations: [], status: 'live', liveCount: 0 };
      }

      // stop_times.txt から「この停留所から乗車可能な便（降車専用・終点除外）」と「系統別・方向別の代表停留所列」を抽出
      var boardingTrips = global.GtfsZipLoader.getBoardingTripsForStopIds(gtfs, targetStopIdSet);
      var routePatternsByRouteId = global.GtfsZipLoader.getRoutePatternsForStopIds(gtfs, targetStopIdSet);
      var activeServiceIds = global.GtfsZipLoader.getActiveServiceIds(gtfs, now);
      var hasActiveServices = Object.keys(activeServiceIds).length > 0;

      // trip_id 先頭プレフィックス（例：0001_1_... -> "0001"）→ 対象停留所を通るパターン群 の索引（特別ダイヤ対応）
      var patternsByTripPrefix = {};
      Object.keys(boardingTrips).forEach(function (tid) {
        var uPos = tid.indexOf('_');
        if (uPos <= 0) return;
        var prefix = tid.slice(0, uPos);
        var tm = gtfs.tripsById[tid];
        if (!tm || !tm.routeId || !routePatternsByRouteId[tm.routeId]) return;
        if (!patternsByTripPrefix[prefix]) patternsByTripPrefix[prefix] = [];
        routePatternsByRouteId[tm.routeId].forEach(function (pat) {
          if (patternsByTripPrefix[prefix].indexOf(pat) === -1) {
            patternsByTripPrefix[prefix].push(pat);
          }
        });
      });

      function buildKantoLane(pat, curIdx) {
        if (!pat || !pat.stops || pat.stops.length < 2) return null;
        var start = Math.max(0, pat.targetIdx - 4);
        var slice = pat.stops.slice(start, pat.targetIdx + 1);
        var bStep = curIdx >= 0 ? (curIdx - start) : -1;
        return {
          stops: slice.map(function (s) { return s.name; }),
          busStep: bStep >= 0 ? bStep : -1,
          isBetween: bStep >= 0 && bStep < slice.length - 1,
          isFurtherBefore: curIdx >= 0 && bStep < 0
        };
      }

      /**
       * 特別ダイヤ・臨時便（trip_idがtrips.txtに無い場合）でも、
       * route_id / tripIdプレフィックス ＋ stopId / stop_sequence / GPS座標 から
       * 対象停留所を通る方向パターンと現在位置を厳密に特定する
       */
      function matchSpecialPatternForRt(tripDesc, updates, vp) {
        var cands = [];
        if (tripDesc && tripDesc.routeId && routePatternsByRouteId[tripDesc.routeId]) {
          cands = routePatternsByRouteId[tripDesc.routeId];
        } else if (tripDesc && tripDesc.tripId) {
          var uPos = tripDesc.tripId.indexOf('_');
          if (uPos > 0 && patternsByTripPrefix[tripDesc.tripId.slice(0, uPos)]) {
            cands = patternsByTripPrefix[tripDesc.tripId.slice(0, uPos)];
          }
        }
        if (!cands || cands.length === 0) return null;

        var stuStopIds = [];
        (updates || []).forEach(function (u) {
          if (u.stopId) stuStopIds.push(u.stopId);
        });
        var vpStopId = vp && vp.stopId ? vp.stopId : '';
        var vpSeq = vp && vp.currentStopSequence ? vp.currentStopSequence : 0;
        var vpLat = vp && vp.position ? vp.position.latitude : null;
        var vpLng = vp && vp.position ? vp.position.longitude : null;
        var dirStr = (tripDesc && tripDesc.directionId !== undefined && tripDesc.directionId !== null)
          ? String(tripDesc.directionId) : '';

        var best = null;
        var bestScore = -1;

        cands.forEach(function (pat) {
          var score = 0;
          var evidence = 0;
          var curIdx = -1;

          // 証拠1: VehiclePosition の stopId がこの方向パターンの停留所列に存在するか
          if (vpStopId && pat.stopIdIndexMap[vpStopId] !== undefined) {
            score += 50;
            evidence++;
            curIdx = pat.stopIdIndexMap[vpStopId];
          }

          // 証拠2: TripUpdate の stopTimeUpdate 内の stopId 群がこの方向パターンに何個含まれるか
          var stuHits = 0;
          var earliestStuIdx = -1;
          for (var i = 0; i < stuStopIds.length; i++) {
            var si = pat.stopIdIndexMap[stuStopIds[i]];
            if (si !== undefined) {
              stuHits++;
              if (earliestStuIdx === -1 || si < earliestStuIdx) earliestStuIdx = si;
            }
          }
          if (stuHits > 0) {
            score += stuHits * 25;
            evidence++;
            if (curIdx === -1) curIdx = earliestStuIdx;
          }

          // 証拠3: direction_id 一致
          if (dirStr && pat.directionId && pat.directionId === dirStr) {
            score += 15;
          }

          // 証拠4: VehiclePosition の GPS 座標がこの方向パターンの停留所に近接しているか（0.65km以内）
          if (vpLat && vpLng) {
            var minKm = Infinity;
            var nearIdx = -1;
            for (var k = 0; k < pat.stops.length; k++) {
              var st = pat.stops[k];
              if (st.lat === null || st.lng === null) continue;
              var d = haversineKm(vpLat, vpLng, st.lat, st.lng);
              if (d < minKm) {
                minKm = d;
                nearIdx = k;
              }
            }
            if (minKm <= 0.65 && nearIdx !== -1) {
              score += 20;
              evidence++;
              if (curIdx === -1) curIdx = nearIdx;
            }
          }

          // 証拠5: currentStopSequence がパターンの範囲内
          if (curIdx === -1 && vpSeq > 0 && pat.seqIndexMap[vpSeq] !== undefined) {
            score += 10;
            evidence++;
            curIdx = pat.seqIndexMap[vpSeq];
          }

          // 証拠が一切ない場合は誤マッチ防止のため不採用
          if (evidence === 0 || curIdx === -1) return;

          // すでに対象停留所を通過した車両は除外
          if (curIdx > pat.targetIdx) return;

          if (score > bestScore) {
            bestScore = score;
            best = { pat: pat, curIdx: curIdx };
          }
        });

        return best;
      }

      // routeId + 始発発車時刻(HH:MM) の副索引を構築（tripId表記揺れ時のフォールバック照合用）
      var boardingByRouteStart = {};
      Object.keys(boardingTrips).forEach(function (tid) {
        var b = boardingTrips[tid];
        var tMeta = gtfs.tripsById[tid];
        if (!tMeta || !tMeta.routeId || !b.firstDepTime) return;
        var key = tMeta.routeId + '|' + b.firstDepTime.slice(0, 5);
        if (!boardingByRouteStart[key]) boardingByRouteStart[key] = [];
        boardingByRouteStart[key].push(b);
      });

      function findBoardForTrip(tripDesc) {
        if (!tripDesc) return null;
        if (tripDesc.tripId && boardingTrips[tripDesc.tripId]) {
          return boardingTrips[tripDesc.tripId];
        }
        if (tripDesc.routeId && tripDesc.startTime) {
          var key = tripDesc.routeId + '|' + tripDesc.startTime.slice(0, 5);
          var cands = boardingByRouteStart[key];
          if (cands && cands.length > 0) {
            if (hasActiveServices) {
              for (var i = 0; i < cands.length; i++) {
                var tm = gtfs.tripsById[cands[i].tripId];
                if (tm && activeServiceIds[tm.serviceId]) return cands[i];
              }
            }
            return cands[0];
          }
        }
        return null;
      }

      // VehiclePosition を tripId および routeId|startTime で索引化
      var vehicleByTrip = {};
      var vehicleByRouteStart = {};
      (vpFeed.entity || []).forEach(function (ent) {
        if (!ent.vehicle) return;
        var vp = ent.vehicle;
        var tid = (vp.trip && vp.trip.tripId) || '';
        if (tid) vehicleByTrip[tid] = vp;
        if (vp.trip && vp.trip.routeId && vp.trip.startTime) {
          vehicleByRouteStart[vp.trip.routeId + '|' + vp.trip.startTime.slice(0, 5)] = vp;
        }
      });

      // リアルタイム接近便の抽出（1. TripUpdate からの抽出）
      var liveTripIdSeen = {};
      var stopApproaches = [];

      (tuFeed.entity || []).forEach(function (ent) {
        if (!ent.tripUpdate) return;
        var tu = ent.tripUpdate;
        var trip = tu.trip || {};
        var updates = tu.stopTimeUpdate || [];

        var vp = vehicleByTrip[trip.tripId] ||
          (trip.routeId && trip.startTime ? vehicleByRouteStart[trip.routeId + '|' + trip.startTime.slice(0, 5)] : null) || null;

        // 照合①②：boardingTrips（通常ダイヤ：tripId一致 または routeId+startTime一致）
        var board = findBoardForTrip(trip);
        var specialMatch = null;
        var matchedStu = null;
        var prevStu = null;
        var currentNextStu = null;

        // 照合③（特別ダイヤ・臨時便対応）：routeId/prefix＋stopId/GPSで方向と現在地を特定
        if (!board) {
          specialMatch = matchSpecialPatternForRt(trip, updates, vp);
          if (specialMatch) {
            board = {
              tripId: trip.tripId || ('sp_' + ent.id),
              stopId: specialMatch.pat.targetStopId,
              stopSeq: specialMatch.pat.targetSeq,
              arrivalTime: '',
              departureTime: '',
              stopHeadsign: specialMatch.pat.headsign,
              routeIdOverride: specialMatch.pat.routeId
            };
          }
        }

        if (!board) return;

        var resolvedTripId = board.tripId || trip.tripId || '';
        var tripMeta = gtfs.tripsById[resolvedTripId] || gtfs.tripsById[trip.tripId] || {};
        var routeId = board.routeIdOverride || trip.routeId || tripMeta.routeId || '';
        var routeMeta = gtfs.routesById[routeId] || {};

        for (var i = 0; i < updates.length; i++) {
          var stu = updates[i];
          var evTime = (stu.arrival && stu.arrival.time) || (stu.departure && stu.departure.time) || 0;
          if (!currentNextStu && evTime >= nowSec - 60) {
            currentNextStu = { stu: stu, idx: i };
          }
          if ((stu.stopId && (stu.stopId === board.stopId || targetStopIdSet[stu.stopId])) ||
              (stu.stopSequence && board.stopSeq && stu.stopSequence === board.stopSeq)) {
            matchedStu = { stu: stu, idx: i, time: evTime };
            break;
          }
          if (stu.stopSequence && board.stopSeq && stu.stopSequence < board.stopSeq) {
            prevStu = stu;
          }
        }

        var delaySec = 0;
        if (matchedStu && matchedStu.stu.arrival && typeof matchedStu.stu.arrival.delay === 'number') {
          delaySec = matchedStu.stu.arrival.delay;
        } else if (matchedStu && matchedStu.stu.departure && typeof matchedStu.stu.departure.delay === 'number') {
          delaySec = matchedStu.stu.departure.delay;
        } else if (prevStu && prevStu.departure && typeof prevStu.departure.delay === 'number') {
          delaySec = prevStu.departure.delay;
        } else if (prevStu && prevStu.arrival && typeof prevStu.arrival.delay === 'number') {
          delaySec = prevStu.arrival.delay;
        } else if (typeof tu.delay === 'number') {
          delaySec = tu.delay;
        }
        if (Math.abs(delaySec) > 10800) delaySec = 0;

        var stopsAwayEst = null;
        var lane = null;
        var curStopName = '';

        if (specialMatch) {
          stopsAwayEst = Math.max(0, specialMatch.pat.targetIdx - specialMatch.curIdx);
          lane = buildKantoLane(specialMatch.pat, specialMatch.curIdx);
          curStopName = (specialMatch.pat.stops[specialMatch.curIdx] && specialMatch.pat.stops[specialMatch.curIdx].name) || '';
        } else {
          if (vp && vp.currentStopSequence && board.stopSeq && board.stopSeq >= vp.currentStopSequence) {
            stopsAwayEst = board.stopSeq - vp.currentStopSequence;
          } else if (matchedStu && currentNextStu && matchedStu.idx >= currentNextStu.idx) {
            stopsAwayEst = matchedStu.idx - currentNextStu.idx + 1;
          }
          if (vp && vp.stopId && gtfs.stopsById[vp.stopId]) {
            curStopName = gtfs.stopsById[vp.stopId].name;
          } else if (currentNextStu && currentNextStu.stu.stopId && gtfs.stopsById[currentNextStu.stu.stopId]) {
            curStopName = gtfs.stopsById[currentNextStu.stu.stopId].name;
          }
          var normMatch = matchSpecialPatternForRt({ routeId: routeId, directionId: tripMeta.directionId }, updates, vp);
          if (normMatch) {
            lane = buildKantoLane(normMatch.pat, normMatch.curIdx);
          }
        }

        var schedSec = parseGtfsTimeToUnixSec(board.departureTime || board.arrivalTime, now);
        var targetTime = (matchedStu && matchedStu.time) ? matchedStu.time : (schedSec ? schedSec + delaySec : 0);
        var diffMin = targetTime ? Math.max(0, Math.round((targetTime - nowSec) / 60)) : null;

        if (diffMin === null && stopsAwayEst !== null) {
          diffMin = stopsAwayEst === 0 ? 0 : Math.max(1, Math.round(stopsAwayEst * 1.9));
          targetTime = nowSec + diffMin * 60;
        }

        // すでに通過済み（2分以上過去）や遠すぎる便（2時間超先）を除外
        if (targetTime && (targetTime < nowSec - 120 || targetTime > nowSec + 7200)) {
          return;
        }

        var routeCode = routeMeta.shortName || routeMeta.longName || '関東バス';
        var headsign = cleanDestinationName(board.stopHeadsign || tripMeta.headsign || routeMeta.longName);
        var stopMeta = gtfs.stopsById[board.stopId] || {};
        var vehicleLabel = (tu.vehicle && (tu.vehicle.label || tu.vehicle.id)) || (vp && vp.vehicle && (vp.vehicle.label || vp.vehicle.id)) || '';

        liveTripIdSeen[resolvedTripId] = true;
        if (trip.tripId) liveTripIdSeen[trip.tripId] = true;

        stopApproaches.push({
          tripId: resolvedTripId,
          routeCode: routeCode,
          routeLong: routeMeta.longName || '',
          headsign: headsign,
          polePlatform: stopMeta.platform || '',
          targetTime: targetTime,
          schedHHMM: (board.departureTime || board.arrivalTime || '').slice(0, 5),
          diffMin: diffMin,
          delayMin: Math.round(delaySec / 60),
          stopsAway: stopsAwayEst,
          curStopName: curStopName,
          vehicleId: vehicleLabel,
          lane: lane,
          isLiveRt: true
        });
      });

      // リアルタイム接近便の抽出（2. VehiclePosition 単独の運行中車両もマージ・特別ダイヤ対応）
      (vpFeed.entity || []).forEach(function (ent) {
        if (!ent.vehicle) return;
        var vp = ent.vehicle;
        var trip = vp.trip || {};
        if (trip.tripId && liveTripIdSeen[trip.tripId]) return;

        var board = findBoardForTrip(trip);
        var specialMatch = null;
        if (!board) {
          specialMatch = matchSpecialPatternForRt(trip, [], vp);
          if (specialMatch) {
            board = {
              tripId: trip.tripId || ('vp_' + ent.id),
              stopId: specialMatch.pat.targetStopId,
              stopSeq: specialMatch.pat.targetSeq,
              arrivalTime: '',
              departureTime: '',
              stopHeadsign: specialMatch.pat.headsign,
              routeIdOverride: specialMatch.pat.routeId
            };
          }
        }
        if (!board) return;
        if (liveTripIdSeen[board.tripId]) return;

        if (!specialMatch && vp.currentStopSequence && board.stopSeq && vp.currentStopSequence > board.stopSeq) {
          return;
        }

        var stopsAwayEst = specialMatch
          ? Math.max(0, specialMatch.pat.targetIdx - specialMatch.curIdx)
          : ((vp.currentStopSequence && board.stopSeq) ? Math.max(0, board.stopSeq - vp.currentStopSequence) : null);

        var schedSec = parseGtfsTimeToUnixSec(board.departureTime || board.arrivalTime, now);
        var estDiffMin = null;
        if (stopsAwayEst !== null) {
          estDiffMin = stopsAwayEst === 0 ? 0 : Math.max(1, Math.round(stopsAwayEst * 1.9));
        } else if (vp.position && vp.position.latitude && vp.position.longitude && gtfs.stopsById[board.stopId]) {
          var sMeta = gtfs.stopsById[board.stopId];
          if (sMeta.lat && sMeta.lng) {
            var km = haversineKm(vp.position.latitude, vp.position.longitude, sMeta.lat, sMeta.lng);
            estDiffMin = Math.max(1, Math.round((km * 1.25 / 16) * 60));
          }
        }
        if (estDiffMin === null && schedSec && schedSec >= nowSec - 120) {
          estDiffMin = Math.max(0, Math.round((schedSec - nowSec) / 60));
        }

        if (estDiffMin !== null && estDiffMin > 90) return;

        var tripMeta = gtfs.tripsById[board.tripId] || {};
        var routeId = board.routeIdOverride || trip.routeId || tripMeta.routeId || '';
        var routeMeta = gtfs.routesById[routeId] || {};
        var curStopName = specialMatch
          ? ((specialMatch.pat.stops[specialMatch.curIdx] && specialMatch.pat.stops[specialMatch.curIdx].name) || '')
          : ((vp.stopId && gtfs.stopsById[vp.stopId]) ? gtfs.stopsById[vp.stopId].name : '');
        var lane = specialMatch ? buildKantoLane(specialMatch.pat, specialMatch.curIdx) : null;
        var stopMeta = gtfs.stopsById[board.stopId] || {};
        var vehicleLabel = (vp.vehicle && (vp.vehicle.label || vp.vehicle.id)) || '';
        var delayMin = (schedSec && estDiffMin !== null) ? Math.max(0, Math.round(((nowSec + estDiffMin * 60) - schedSec) / 60)) : 0;

        liveTripIdSeen[board.tripId] = true;
        if (trip.tripId) liveTripIdSeen[trip.tripId] = true;
        stopApproaches.push({
          tripId: board.tripId,
          routeCode: routeMeta.shortName || routeMeta.longName || '関東バス',
          routeLong: routeMeta.longName || '',
          headsign: cleanDestinationName(board.stopHeadsign || tripMeta.headsign || routeMeta.longName),
          polePlatform: stopMeta.platform || '',
          targetTime: estDiffMin !== null ? (nowSec + estDiffMin * 60) : schedSec,
          schedHHMM: (board.departureTime || board.arrivalTime || '').slice(0, 5),
          diffMin: estDiffMin,
          delayMin: delayMin,
          stopsAway: stopsAwayEst,
          curStopName: curStopName,
          vehicleId: vehicleLabel,
          lane: lane,
          isLiveRt: true
        });
      });

      // 本日の定刻時刻表も boardingTrips から構築（始発便や接近前便の案内・行き先一覧用）
      var scheduledUpcoming = [];
      Object.keys(boardingTrips).forEach(function (tid) {
        var b = boardingTrips[tid];
        var tMeta = gtfs.tripsById[tid] || {};
        if (hasActiveServices && tMeta.serviceId && !activeServiceIds[tMeta.serviceId]) return;
        var sSec = parseGtfsTimeToUnixSec(b.departureTime || b.arrivalTime, now);
        if (!sSec || sSec < nowSec || sSec > nowSec + 14400) return; // 今後4時間以内
        var rMeta = gtfs.routesById[tMeta.routeId] || {};
        scheduledUpcoming.push({
          tripId: tid,
          routeCode: rMeta.shortName || rMeta.longName || '関東バス',
          routeLong: rMeta.longName || '',
          headsign: cleanDestinationName(b.stopHeadsign || tMeta.headsign || rMeta.longName),
          polePlatform: (gtfs.stopsById[b.stopId] && gtfs.stopsById[b.stopId].platform) || '',
          targetTime: sSec,
          time: (b.departureTime || b.arrivalTime || '').slice(0, 5),
          diffMin: Math.max(0, Math.round((sSec - nowSec) / 60))
        });
      });
      scheduledUpcoming.sort(function (a, b) { return a.targetTime - b.targetTime; });

      stopApproaches.sort(function (a, b) {
        return (a.targetTime || 9e12) - (b.targetTime || 9e12);
      });

      // カスタム追加した関東バス停留所の場合
      if (isDynamicCustom) {
        var destMap = {};
        var registerDest = function (name) {
          var dName = cleanDestinationName(name) || '方面';
          var dId = 'kdyn_' + encodeURIComponent(dName);
          if (!destMap[dId]) {
            destMap[dId] = { id: dId, label: dName + ' 方面', shortLabel: dName };
          }
          return dId;
        };

        stopApproaches.forEach(function (a) {
          a.dynDestId = registerDest(a.headsign || a.routeCode);
        });
        scheduledUpcoming.forEach(function (s) {
          s.dynDestId = registerDest(s.headsign || s.routeCode);
        });

        var dynDests = Object.keys(destMap).map(function (k) { return destMap[k]; });
        var filteredLive = (!destId || destId === 'all')
          ? stopApproaches
          : stopApproaches.filter(function (a) { return a.dynDestId === destId; });
        var filteredSched = (!destId || destId === 'all')
          ? scheduledUpcoming
          : scheduledUpcoming.filter(function (s) { return s.dynDestId === destId; });

        var dynItems = filteredLive.slice(0, 10).map(function (a) {
          var delayNote = a.delayMin > 1 ? ('約' + a.delayMin + '分遅れ') : 'ほぼ定刻';
          var arrStr = a.targetTime ? (formatUnixHHMM(a.targetTime) + '頃発') : '';
          var locParts = [];
          if (a.curStopName) locParts.push('現在「' + a.curStopName + '」付近');
          if (arrStr) locParts.push(arrStr);
          locParts.push(delayNote);

          return {
            operatorId: 'kanto',
            routeCode: a.routeCode,
            destinationName: a.headsign || a.routeLong || '関東バス',
            via: a.routeLong || ('定刻 ' + a.schedHHMM),
            poleNumber: a.polePlatform ? (a.polePlatform + '番') : '',
            mode: 'live',
            modeLabel: 'LIVE GTFS-RT',
            stopsAway: a.stopsAway,
            isArriving: (a.diffMin !== null && a.diffMin <= 3) || (a.stopsAway !== null && a.stopsAway <= 1),
            estMinutes: a.diffMin,
            busNumber: a.vehicleId,
            lane: a.lane || null,
            locationText: locParts.join(' / '),
            officialUrl: global.BusRoutesData.OPERATORS.kanto.officialUrl
          };
        });

        // リアルタイム便が無い行き先は定刻ダイヤから直近便を案内（始発バス停対応）
        if (dynItems.length === 0 && filteredSched.length > 0) {
          var byRouteDest = {};
          filteredSched.forEach(function (s) {
            var key = s.routeCode + '|' + s.headsign;
            if (!byRouteDest[key]) byRouteDest[key] = [];
            if (byRouteDest[key].length < 4) byRouteDest[key].push(s);
          });
          Object.keys(byRouteDest).slice(0, 8).forEach(function (key) {
            var arr = byRouteDest[key];
            var first = arr[0];
            dynItems.push({
              operatorId: 'kanto',
              routeCode: first.routeCode,
              destinationName: first.headsign || first.routeLong || '関東バス',
              via: first.routeLong || '関東バス 本日ダイヤ',
              poleNumber: first.polePlatform ? (first.polePlatform + '番') : '',
              mode: 'live',
              modeLabel: 'LIVE GTFS照会済',
              noActiveBus: true,
              estMinutes: first.diffMin,
              locationText: '現在接近中の車両なし（次の定刻 ' + first.time + ' 発）',
              timetable: arr.map(function (x) { return { time: x.time, diffMin: x.diffMin }; }),
              calendarLabel: '本日ダイヤ（GTFS-JP）',
              officialUrl: global.BusRoutesData.OPERATORS.kanto.officialUrl
            });
          });
        }

        if (dynItems.length === 0) {
          dynItems.push({
            operatorId: 'kanto',
            routeCode: '関東バス',
            destinationName: stopObj.name,
            via: 'GTFS-RT 照会済',
            mode: 'live',
            modeLabel: 'LIVE GTFS-RT',
            noActiveBus: true,
            locationText: '現在この停留所を発車する関東バス便はありません',
            officialUrl: global.BusRoutesData.OPERATORS.kanto.officialUrl
          });
        }

        return {
          items: dynItems,
          dynamicDestinations: dynDests,
          status: 'live',
          liveCount: stopApproaches.length
        };
      }

      // 既存停留所（野方駅北口・野方駅・野方駅入口）：
      // ハードコード系統に無理やり当てはめず、GTFS実データから実際にその停留所を発着する本物の便をそのまま表示
      var filterByDestKeywords = function (a) {
        if (!Array.isArray(destFilterKeywords) || destFilterKeywords.length === 0) return true;
        var text = (a.headsign + ' ' + a.routeLong + ' ' + a.routeCode);
        return destFilterKeywords.some(function (kw) { return text.indexOf(kw) !== -1; });
      };

      var realLive = stopApproaches.filter(filterByDestKeywords);
      var realSched = scheduledUpcoming.filter(filterByDestKeywords);

      // 系統×行き先ごとに整理（リアルタイム便を優先しつつ、未走行の本物系統も本日ダイヤから表示）
      var items = [];
      var shownGroupKeys = {};

      realLive.slice(0, 10).forEach(function (top) {
        var gKey = top.routeCode + '|' + top.headsign;
        var isSecond = !!shownGroupKeys[gKey];
        shownGroupKeys[gKey] = (shownGroupKeys[gKey] || 0) + 1;
        if (shownGroupKeys[gKey] > 2) return; // 同一系統×行き先は最大2便まで

        var groupSched = realSched.filter(function (s) {
          return s.routeCode === top.routeCode && s.headsign === top.headsign;
        }).slice(0, 4);

        var delayNote = top.delayMin > 1 ? ('約' + top.delayMin + '分遅れ') : 'ほぼ定刻';
        var arrStr = top.targetTime ? (formatUnixHHMM(top.targetTime) + '頃発') : '';
        var locParts = [];
        if (top.curStopName) locParts.push('現在「' + top.curStopName + '」付近');
        if (arrStr) locParts.push(arrStr);
        locParts.push(delayNote);

        items.push({
          operatorId: 'kanto',
          routeCode: top.routeCode,
          destinationName: top.headsign || top.routeLong || '関東バス',
          via: top.routeLong || ('定刻 ' + top.schedHHMM),
          poleNumber: top.polePlatform ? (top.polePlatform + '番') : '',
          mode: 'live',
          modeLabel: 'LIVE GTFS-RT',
          stopsAway: top.stopsAway,
          isArriving: (top.diffMin !== null && top.diffMin <= 3) || (top.stopsAway !== null && top.stopsAway <= 1),
          estMinutes: top.diffMin,
          busNumber: top.vehicleId,
          lane: top.lane || null,
          isSecondBus: isSecond,
          locationText: locParts.join(' / '),
          timetable: !isSecond ? groupSched.map(function (x) { return { time: x.time, diffMin: x.diffMin }; }) : [],
          calendarLabel: '本日ダイヤ（GTFS-JP）',
          officialUrl: global.BusRoutesData.OPERATORS.kanto.officialUrl
        });
      });

      // リアルタイム接近便がまだ出ていない系統（始発便等）を本日ダイヤから補完
      var schedGroups = {};
      realSched.forEach(function (s) {
        var gKey = s.routeCode + '|' + s.headsign;
        if (shownGroupKeys[gKey]) return;
        if (!schedGroups[gKey]) schedGroups[gKey] = [];
        if (schedGroups[gKey].length < 4) schedGroups[gKey].push(s);
      });

      Object.keys(schedGroups).slice(0, 8).forEach(function (gKey) {
        var arr = schedGroups[gKey];
        var first = arr[0];
        items.push({
          operatorId: 'kanto',
          routeCode: first.routeCode,
          destinationName: first.headsign || first.routeLong || '関東バス',
          via: first.routeLong || '関東バス 本日ダイヤ',
          poleNumber: first.polePlatform ? (first.polePlatform + '番') : '',
          mode: 'live',
          modeLabel: 'LIVE GTFS照会済',
          noActiveBus: true,
          estMinutes: first.diffMin,
          locationText: '現在接近中の車両なし（次の定刻 ' + first.time + ' 発）',
          timetable: arr.map(function (x) { return { time: x.time, diffMin: x.diffMin }; }),
          calendarLabel: '本日ダイヤ（GTFS-JP）',
          officialUrl: global.BusRoutesData.OPERATORS.kanto.officialUrl
        });
      });

      if (items.length === 0) {
        items.push({
          operatorId: 'kanto',
          routeCode: '関東バス',
          destinationName: stopObj.name,
          via: 'GTFS-RT 照会済',
          mode: 'live',
          modeLabel: 'LIVE GTFS-RT',
          noActiveBus: true,
          locationText: '現在この方面で発着予定の関東バス便はありません（GTFS-RT照会済）',
          officialUrl: global.BusRoutesData.OPERATORS.kanto.officialUrl
        });
      }

      return { items: items, status: 'live', liveCount: realLive.length };
    });
  }

  // =========================================================================
  // 3. 東名大和（小田急ハイウェイバス実データ中継 ＋ その他高速バス目安）
  // =========================================================================

  // webbus.jp 公式座標に基づく箱根線ポリライン（西→東：上り順）
  var ODAKYU_STOPS_UP = [
    { name: '箱根桃源台', lat: 35.2378, lng: 138.9950 },
    { name: '御殿場駅', lat: 35.3006, lng: 138.9350 },
    { name: '東名御殿場', lat: 35.2950, lng: 138.9450 },
    { name: '東名足柄', lat: 35.3282, lng: 138.9720 },
    { name: '東名小山', lat: 35.3544, lng: 138.9870 },
    { name: '東名山北', lat: 35.3642, lng: 139.1020 },
    { name: '東名松田', lat: 35.3508, lng: 139.1350 },
    { name: '東名大井', lat: 35.3405, lng: 139.1650 },
    { name: '東名秦野', lat: 35.3524, lng: 139.2340 },
    { name: '東名伊勢原', lat: 35.4072, lng: 139.2960 },
    { name: '東名厚木', lat: 35.4251, lng: 139.3450 },
    { name: '東名綾瀬', lat: 35.4481, lng: 139.4190 },
    { name: '東名大和', lat: 35.4797, lng: 139.4540 },
    { name: '東名江田', lat: 35.5635, lng: 139.5580 },
    { name: '東名向ヶ丘', lat: 35.5942, lng: 139.5720 },
    { name: '池尻大橋', lat: 35.6512, lng: 139.6850 },
    { name: 'バスタ新宿', lat: 35.6890, lng: 139.7000 }
  ];

  var ODAKYU_STOPS_DOWN = ODAKYU_STOPS_UP.slice().reverse();

  function haversineKm(lat1, lng1, lat2, lng2) {
    var rad = Math.PI / 180;
    var dLat = (lat2 - lat1) * rad;
    var dLng = (lng2 - lng1) * rad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function projectOntoPolyline(lat, lng, stops) {
    var bestDist = Infinity;
    var bestSeg = 0;
    var bestT = 0;
    var bestProjLat = stops[0].lat;
    var bestProjLng = stops[0].lng;

    // 緯度35.4度付近の経度スケール補正
    var cosLat = Math.cos(35.45 * Math.PI / 180);

    for (var i = 0; i < stops.length - 1; i++) {
      var a = stops[i];
      var b = stops[i + 1];
      var ax = a.lng * cosLat, ay = a.lat;
      var bx = b.lng * cosLat, by = b.lat;
      var px = lng * cosLat, py = lat;

      var dx = bx - ax;
      var dy = by - ay;
      var lenSq = dx * dx + dy * dy;
      var t = lenSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
      t = Math.max(0, Math.min(1, t));

      var projLat = a.lat + (b.lat - a.lat) * t;
      var projLng = a.lng + (b.lng - a.lng) * t;
      var d = haversineKm(lat, lng, projLat, projLng);
      if (d < bestDist) {
        bestDist = d;
        bestSeg = i;
        bestT = t;
        bestProjLat = projLat;
        bestProjLng = projLng;
      }
    }

    return {
      segIndex: bestSeg,
      t: bestT,
      perpDistKm: bestDist,
      projLat: bestProjLat,
      projLng: bestProjLng
    };
  }

  function fetchOdakyuProxy() {
    var customUrl = '';
    try {
      customUrl = (localStorage.getItem(STORAGE_ODAKYU_PROXY_KEY) || '').trim();
    } catch (e) {}

    if (customUrl) {
      return fetchJson(customUrl, 7000)
        .then(function (data) { return (data && data.ok) ? data : null; })
        .catch(function () { return null; });
    }

    // ローカルサーバー起動中はローカル中継を優先し、失敗時はデフォルトのCloudflare Workerを使用
    if (typeof location !== 'undefined' && (location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      return fetchJson('/api/odakyu-highway', 4000)
        .then(function (data) {
          if (data && data.ok) return data;
          throw new Error('local proxy invalid');
        })
        .catch(function () {
          return fetchJson(DEFAULT_ODAKYU_PROXY_URL, 7000)
            .then(function (data) { return (data && data.ok) ? data : null; })
            .catch(function () { return null; });
        });
    }

    // GitHub Pages やスマホ・ファイル直開きでもデフォルトのCloudflare Workerへ自動接続
    return fetchJson(DEFAULT_ODAKYU_PROXY_URL, 7000)
      .then(function (data) {
        if (data && data.ok) return data;
        return null;
      })
      .catch(function () {
        return null;
      });
  }

  function testOdakyuProxyUrl(url) {
    var trimmed = (url || '').trim().replace(/\/+$/, '');
    if (!trimmed) {
      return Promise.resolve({ ok: false, message: '中継APIのURLを入力してください。' });
    }
    return fetchJson(trimmed, 8000)
      .then(function (data) {
        if (data && data.ok) {
          var upCnt = Array.isArray(data.up) ? data.up.length : 0;
          var downCnt = Array.isArray(data.down) ? data.down.length : 0;
          return {
            ok: true,
            message: '接続成功！小田急高速バス実データを取得しました（上り ' + upCnt + '件 / 下り ' + downCnt + '件）'
          };
        }
        return { ok: false, message: '応答形式が不正です（ok=true のJSONが必要です）' };
      })
      .catch(function (err) {
        return { ok: false, message: '接続失敗（' + (err.message || '通信エラー / CORS未許可') + '）' };
      });
  }

  function analyzeOdakyuLiveBuses(rawList, direction, route, now, targetStopName) {
    var stopLabel = targetStopName || '東名大和';
    var stops = direction === 'up' ? ODAKYU_STOPS_UP : ODAKYU_STOPS_DOWN;
    var targetIdx = -1;
    for (var s = 0; s < stops.length; s++) {
      if (stops[s].name === stopLabel) {
        targetIdx = s;
        break;
      }
    }
    if (targetIdx === -1) return [];

    var nowMins = now.getHours() * 60 + now.getMinutes();
    var candidates = [];

    (rawList || []).forEach(function (b) {
      var binNum = parseInt(b.BinCode, 10);
      // 5000番台は箱根エリア内シャトル（東名非経由）
      if (!isNaN(binNum) && binNum >= 5000) return;

      var lat = parseFloat(b.lat);
      var lng = parseFloat(b.lng);
      if (isNaN(lat) || isNaN(lng) || lat < 34.5 || lat > 36.2) return;

      var depMins = parseHHMMToMinutes(b.time);
      var proj = projectOntoPolyline(lat, lng, stops);

      // ルートから大きく外れた車庫待機・回送車両（12km以上乖離）を除外
      if (proj.perpDistKm > 12) return;

      // すでに東名大和を通過した車両を除外（通過直後0.4km以内は停車中として許容）
      if (proj.segIndex >= targetIdx) {
        var passedKm = haversineKm(stops[targetIdx].lat, stops[targetIdx].lng, proj.projLat, proj.projLng);
        if (proj.segIndex > targetIdx || passedKm > 0.4) return;
      }

      // 発車時刻より35分以上前の始発待機便はノイズになるため除外
      var waitBeforeDepMin = 0;
      if (depMins >= 0 && depMins > nowMins) {
        waitBeforeDepMin = depMins - nowMins;
        if (waitBeforeDepMin > 35) return;
      }

      // 残距離計算（ポリライン沿い）
      var remainKm = 0;
      if (proj.segIndex < targetIdx) {
        remainKm += haversineKm(proj.projLat, proj.projLng, stops[proj.segIndex + 1].lat, stops[proj.segIndex + 1].lng);
        for (var i = proj.segIndex + 1; i < targetIdx; i++) {
          remainKm += haversineKm(stops[i].lat, stops[i].lng, stops[i + 1].lat, stops[i + 1].lng);
        }
      }
      // 道路の湾曲・ICアプローチ補正
      var roadRemainKm = remainKm * 1.12;

      var speed = parseFloat(b.Speed);
      if (isNaN(speed)) speed = 0;

      // 速度に応じた現実的な到着予測（渋滞時は低めに補正）
      var isWaitingAtOrigin = (waitBeforeDepMin > 0 && proj.segIndex === 0 && speed < 10);
      var estSpeedKmh;
      if (speed >= 20) {
        estSpeedKmh = Math.max(28, Math.min(82, speed * 0.45 + 62 * 0.55));
      } else if (speed >= 5) {
        estSpeedKmh = 38;
      } else {
        estSpeedKmh = 52;
      }

      var travelMin = Math.round((roadRemainKm / estSpeedKmh) * 60);
      var estMinutes = isWaitingAtOrigin ? (waitBeforeDepMin + Math.round((roadRemainKm / 55) * 60)) : Math.max(1, travelMin);
      if (roadRemainKm < 0.6 && !isWaitingAtOrigin) estMinutes = 0;

      var stopsAway = Math.max(0, targetIdx - proj.segIndex);
      if (roadRemainKm < 0.6 && !isWaitingAtOrigin) stopsAway = 0;
      else if (proj.segIndex === targetIdx - 1 && proj.t >= 0.75) stopsAway = 1;

      var fromStopName = stops[proj.segIndex].name;
      var toStopName = stops[Math.min(stops.length - 1, proj.segIndex + 1)].name;
      var isArriving = !isWaitingAtOrigin && (stopsAway <= 1 || estMinutes <= 6);

      // 位置詳細テキスト
      var locText;
      if (isWaitingAtOrigin) {
        locText = (b.busstop_name || fromStopName) + ' ' + b.time + '発（発車待機中・残り約' + roadRemainKm.toFixed(1) + 'km）';
      } else if (stopsAway === 0) {
        locText = stopLabel + '付近に接近・停車中（' + (b.time || '') + ' ' + (b.busstop_name || '') + '発）';
      } else {
        var spdLabel = speed >= 5 ? ('・約' + Math.round(speed) + 'km/h') : '・停車/低速';
        locText = '「' + fromStopName + '」→「' + toStopName + '」走行中（残り約' + roadRemainKm.toFixed(1) + 'km' + spdLabel + '）';
      }

      // ミニ接近レーン構築（東名大和までの手前4停＋東名大和）
      var laneStart = Math.max(0, targetIdx - 4);
      var laneSlice = stops.slice(laneStart, targetIdx + 1);
      var busStep = proj.segIndex - laneStart;
      if (busStep < 0) busStep = -1;
      if (stopsAway === 0) busStep = laneSlice.length - 1;

      var kuseki = (b.Kuseki || '').trim();
      var kusekiLabel = '';
      if (kuseki === '〇' || kuseki === '○') kusekiLabel = '空席 〇';
      else if (kuseki === '△') kusekiLabel = '残少 △';
      else if (kuseki === '×') kusekiLabel = '満席 ×';

      candidates.push({
        binCode: b.BinCode || '',
        gousya: b.Gousya || '1',
        carNum: b.CarNum || '',
        originTime: b.time || '',
        originName: b.busstop_name || '',
        kuseki: kuseki,
        kusekiLabel: kusekiLabel,
        stopsAway: stopsAway,
        isArriving: isArriving,
        estMinutes: estMinutes,
        remainKm: roadRemainKm,
        locationText: locText,
        lane: {
          stops: laneSlice.map(function (st) { return st.name; }),
          busStep: busStep,
          isBetween: busStep >= 0 && busStep < laneSlice.length - 1 && stopsAway > 0,
          isFurtherBefore: busStep === -1
        }
      });
    });

    // 東名大和に一番近い便から並べる
    candidates.sort(function (a, b) {
      if (a.estMinutes !== b.estMinutes) return a.estMinutes - b.estMinutes;
      return a.remainKm - b.remainKm;
    });

    return candidates;
  }

  function buildHighwayApproaches(routes, stopObj, destId, now, odakyuLiveData) {
    var nowMins = now.getHours() * 60 + now.getMinutes();
    var items = [];

    // ユーザーが登録した「マイ便」を最優先で表示
    var myTrips = getMyHighwayTrips().filter(function (t) {
      return !destId || destId === 'all' || t.destId === destId;
    });

    myTrips.forEach(function (trip) {
      var depMins = parseHHMMToMinutes(trip.time);
      if (depMins < 0) return;
      var delayMin = parseInt(trip.delayMin || 0, 10) || 0;
      var effectiveMins = depMins + delayMin;
      var diff = effectiveMins - nowMins;
      if (diff < -15) return;

      items.push({
        operatorId: 'highway_jr',
        routeCode: 'マイ便',
        destinationName: trip.name || '登録済みの高速バス',
        via: '定刻 ' + trip.time + (delayMin > 0 ? '（遅延メモ +' + delayMin + '分）' : '（定刻予定）'),
        poleNumber: trip.direction || '東名大和',
        mode: 'mytrip',
        modeLabel: '登録マイ便',
        isArriving: diff >= 0 && diff <= 10,
        estMinutes: Math.max(0, diff),
        locationText: diff <= 0
          ? 'まもなく発車・到着時刻です（公式バスロケで最新遅延をご確認ください）'
          : '発車予定 ' + trip.time + ' まであと約 ' + diff + ' 分',
        myTripId: trip.id,
        officialUrl: 'http://www.webbus.jp/routelist_hakone.php'
      });
    });

    routes.forEach(function (route) {
      var times = route.sampleTimes || [];
      var upcoming = [];
      times.forEach(function (t) {
        var mins = parseHHMMToMinutes(t);
        if (mins >= nowMins) {
          upcoming.push({
            time: t,
            diffMin: mins - nowMins,
            destination: route.destinationName
          });
        }
      });

      // 小田急ハイウェイバスかつ中継API実データが取れた場合
      if (route.operator === 'highway_odakyu' && route.odakyuDirection && odakyuLiveData) {
        var targetName = stopObj.odakyuStopName || stopObj.name || '東名大和';
        var rawDirList = route.odakyuDirection === 'up' ? odakyuLiveData.up : odakyuLiveData.down;
        var liveCandidates = analyzeOdakyuLiveBuses(rawDirList, route.odakyuDirection, route, now, targetName);

        if (liveCandidates.length > 0) {
          liveCandidates.slice(0, 3).forEach(function (v, idx) {
            var binInfo = v.binCode ? (v.binCode + '便 ' + v.gousya + '号車') : '';
            var originInfo = v.originTime ? (v.originTime + ' ' + v.originName + '発') : route.via;
            items.push({
              operatorId: route.operator,
              routeCode: route.routeCode,
              destinationName: route.destinationName,
              via: (binInfo ? binInfo + ' / ' : '') + originInfo,
              poleNumber: route.poleNumber,
              kuseki: v.kuseki,
              kusekiLabel: v.kusekiLabel,
              mode: 'live',
              modeLabel: 'LIVE 実データ',
              stopsAway: v.stopsAway,
              isArriving: v.isArriving,
              estMinutes: v.estMinutes,
              locationText: v.locationText,
              busNumber: v.carNum,
              lane: v.lane,
              isSecondBus: idx > 0,
              timetable: idx === 0 ? upcoming.slice(0, 4) : [],
              calendarLabel: '代表発車目安（実位置はGPS算出）',
              officialUrl: route.liveLink || global.BusRoutesData.OPERATORS[route.operator].officialUrl
            });
          });
          return;
        }

        // LIVE接続できたが東名大和に接近中の便がいま無い場合
        var nextOdakyu = upcoming.length > 0 ? upcoming[0] : null;
        items.push({
          operatorId: route.operator,
          routeCode: route.routeCode,
          destinationName: route.destinationName,
          via: route.via,
          poleNumber: route.poleNumber,
          mode: 'live',
          modeLabel: 'LIVE 実データ',
          noActiveBus: true,
          isArriving: false,
          estMinutes: nextOdakyu ? nextOdakyu.diffMin : null,
          locationText: nextOdakyu
            ? '現在、' + targetName + 'へ接近中の小田急高速バスはありません（次の目安 ' + nextOdakyu.time + ' 発）'
            : '現在、' + targetName + 'へ接近中の小田急高速バスはありません',
          timetable: upcoming.slice(0, 4),
          calendarLabel: '代表発車目安（webbus.jp 照会済）',
          officialUrl: route.liveLink || global.BusRoutesData.OPERATORS[route.operator].officialUrl
        });
        return;
      }

      var nextBus = upcoming.length > 0 ? upcoming[0] : null;
      items.push({
        operatorId: route.operator,
        routeCode: route.routeCode,
        destinationName: route.destinationName,
        via: route.via,
        poleNumber: route.poleNumber,
        mode: 'timetable',
        modeLabel: '目安ダイヤ・公式確認',
        noActiveBus: !nextBus,
        isArriving: nextBus ? nextBus.diffMin <= 10 : false,
        estMinutes: nextBus ? nextBus.diffMin : null,
        locationText: nextBus
          ? '次の目安便 ' + nextBus.time + ' 発（所要 ' + (route.estimatedDuration || '道路状況による') + '）'
          : '本日の目安ダイヤは終了しました（最新ダイヤは公式リンクをご確認ください）',
        timetable: upcoming.slice(0, 4),
        calendarLabel: '代表発車目安（渋滞遅延は公式で確認）',
        officialUrl: route.liveLink || global.BusRoutesData.OPERATORS[route.operator].officialUrl
      });
    });

    // LIVE接近中の便・到着が近い便を上位に表示
    items.sort(function (a, b) {
      if (a.mode === 'mytrip' && b.mode !== 'mytrip') return -1;
      if (b.mode === 'mytrip' && a.mode !== 'mytrip') return 1;
      var scoreA = a.noActiveBus ? 9999 : (a.estMinutes !== null && a.estMinutes !== undefined ? a.estMinutes : 500);
      var scoreB = b.noActiveBus ? 9999 : (b.estMinutes !== null && b.estMinutes !== undefined ? b.estMinutes : 500);
      if (a.mode === 'live' && b.mode !== 'live' && !a.noActiveBus) scoreA -= 10;
      if (b.mode === 'live' && a.mode !== 'live' && !b.noActiveBus) scoreB -= 10;
      return scoreA - scoreB;
    });

    return items;
  }

  // =========================================================================
  // 4. 統合フェッチ関数 & トークンテスト
  // =========================================================================

  function fetchApproaches(stopId, destId) {
    var stopObj = global.BusRoutesData.getStopById(stopId);
    var now = new Date();
    var token = getSavedToken();

    // ユーザーが任意追加した都営バス停
    if (stopObj.type === 'custom_toei') {
      return fetchDynamicToeiStop(stopObj, destId, now);
    }

    // ユーザーが任意追加した神奈中バス停
    if (stopObj.type === 'custom_kanachu') {
      return fetchKanachuStop(stopObj, destId, now);
    }

    // ユーザーが任意追加した関東バス停
    if (stopObj.type === 'custom_kanto') {
      if (!token) {
        return Promise.resolve({
          stop: stopObj,
          destId: destId,
          fetchedAt: now,
          items: [{
            operatorId: 'kanto',
            routeCode: '関東バス',
            destinationName: stopObj.name,
            via: 'ODPTトークンを設定するとリアルタイム接近情報を表示します',
            mode: 'demo',
            modeLabel: 'トークン未設定',
            noActiveBus: true,
            locationText: '右上の歯車アイコン（設定）からODPTアクセストークンを保存してください',
            officialUrl: global.BusRoutesData.OPERATORS.kanto.officialUrl
          }],
          hasToeiLive: false,
          hasPrivateLive: false,
          usingDemo: true
        });
      }
      return fetchKantoGtfsRt([], stopObj, token, now, true, destId).then(function (res) {
        return {
          stop: stopObj,
          destId: destId,
          fetchedAt: now,
          items: res.items,
          dynamicDestinations: res.dynamicDestinations || [],
          hasToeiLive: false,
          hasPrivateLive: true,
          usingDemo: false
        };
      }).catch(function (err) {
        var errRes = handlePrivateError('kanto', [{
          operator: 'kanto',
          routeCode: '関東バス',
          destinationName: stopObj.name,
          via: 'ODPT API'
        }], err, now);
        return {
          stop: stopObj,
          destId: destId,
          fetchedAt: now,
          items: errRes.items,
          hasToeiLive: false,
          hasPrivateLive: false,
          usingDemo: false
        };
      });
    }

    // 対象ルートと行き先フィルタキーワードを収集
    var selectedRoutes = [];
    var destFilterKeywords = [];
    (stopObj.destinations || []).forEach(function (d) {
      if (destId === 'all' || d.id === destId) {
        (d.routes || []).forEach(function (r) {
          selectedRoutes.push(r);
        });
        if (destId !== 'all' && Array.isArray(d.destKeywords)) {
          destFilterKeywords = destFilterKeywords.concat(d.destKeywords);
        }
      }
    });

    if (stopObj.type === 'highway' || stopObj.type === 'custom_odakyu') {
      var hasOdakyu = selectedRoutes.some(function (r) { return r.operator === 'highway_odakyu'; });
      var odakyuTask = hasOdakyu ? fetchOdakyuProxy() : Promise.resolve(null);
      return odakyuTask.then(function (odakyuLiveData) {
        var hwItems = buildHighwayApproaches(selectedRoutes, stopObj, destId, now, odakyuLiveData);
        return {
          stop: stopObj,
          destId: destId,
          fetchedAt: now,
          items: hwItems,
          hasToeiLive: false,
          hasPrivateLive: !!odakyuLiveData,
          usingDemo: false
        };
      });
    }

    var toeiRoutes = selectedRoutes.filter(function (r) { return r.operator === 'toei'; });
    var kantoRoutes = selectedRoutes.filter(function (r) { return r.operator === 'kanto'; });
    var kokusaiRoutes = selectedRoutes.filter(function (r) { return r.operator === 'kokusai'; });

    var tasks = [];

    // 都営バスは常に実データ取得
    if (toeiRoutes.length > 0) {
      tasks.push(fetchToeiApproaches(toeiRoutes, now));
    } else {
      tasks.push(Promise.resolve({ items: [], status: 'none' }));
    }

    // 関東バス
    if (kantoRoutes.length > 0) {
      if (token) {
        tasks.push(fetchPrivateOperatorLive('kanto', kantoRoutes, stopObj, token, now, destFilterKeywords));
      } else {
        tasks.push(Promise.resolve({ items: buildDemoApproaches(kantoRoutes, now), status: 'demo' }));
      }
    } else {
      tasks.push(Promise.resolve({ items: [], status: 'none' }));
    }

    // 国際興業バス
    if (kokusaiRoutes.length > 0) {
      if (token) {
        tasks.push(fetchPrivateOperatorLive('kokusai', kokusaiRoutes, stopObj, token, now));
      } else {
        tasks.push(Promise.resolve({ items: buildDemoApproaches(kokusaiRoutes, now), status: 'demo' }));
      }
    } else {
      tasks.push(Promise.resolve({ items: [], status: 'none' }));
    }

    return Promise.all(tasks).then(function (results) {
      var allItems = [];
      results.forEach(function (r) {
        if (r && Array.isArray(r.items)) {
          allItems = allItems.concat(r.items);
        }
      });

      // 到着が近い順に並べ替え（LIVE実データで接近中のものを上位に）
      allItems.sort(function (a, b) {
        var scoreA = a.noActiveBus ? 9999 : (a.estMinutes !== null && a.estMinutes !== undefined ? a.estMinutes : 500);
        var scoreB = b.noActiveBus ? 9999 : (b.estMinutes !== null && b.estMinutes !== undefined ? b.estMinutes : 500);
        if (a.mode === 'live' && b.mode !== 'live' && !a.noActiveBus) scoreA -= 0.5;
        if (b.mode === 'live' && a.mode !== 'live' && !b.noActiveBus) scoreB -= 0.5;
        return scoreA - scoreB;
      });

      return {
        stop: stopObj,
        destId: destId,
        fetchedAt: now,
        items: allItems,
        hasToeiLive: results[0].status === 'live',
        hasPrivateLive: results[1].status === 'live' || results[2].status === 'live',
        usingDemo: results[1].status === 'demo' || results[2].status === 'demo'
      };
    });
  }

  /**
   * ODPTトークンの接続検証
   */
  function testOdptToken(token) {
    var trimmed = (token || '').trim();
    if (!trimmed) {
      return Promise.resolve({ ok: false, message: 'トークンが空です。' });
    }
    var keyParam = 'acl:consumerKey=' + encodeURIComponent(trimmed);
    var opUrl = PRIVATE_API_BASE + '/odpt:Operator?' + keyParam;
    var kantoTuUrl = PRIVATE_API_BASE + '/gtfs/realtime/odpt_KantoBus_AllLines_trip_update?' + keyParam;
    var kantoVpUrl = PRIVATE_API_BASE + '/gtfs/realtime/odpt_KantoBus_AllLines_vehicle?' + keyParam;

    return fetchJson(opUrl)
      .then(function (ops) {
        var count = Array.isArray(ops) ? ops.length : 0;
        return Promise.all([
          fetchArrayBuffer(kantoTuUrl).then(function (buf) {
            return global.GtfsRtDecoder.decodeFeedMessage(buf);
          }).catch(function () { return null; }),
          fetchArrayBuffer(kantoVpUrl).then(function (buf) {
            return global.GtfsRtDecoder.decodeFeedMessage(buf);
          }).catch(function () { return null; }),
          ensureKantoGtfsLoaded(trimmed).catch(function () { return null; })
        ])
          .then(function (res) {
            var tuFeed = res[0];
            var vpFeed = res[1];
            var gtfs = res[2];
            var tuCount = tuFeed && tuFeed.entity ? tuFeed.entity.length : 0;
            var vpCount = vpFeed && vpFeed.entity ? vpFeed.entity.length : 0;
            var stopCount = gtfs && gtfs.uniqueStopNames ? gtfs.uniqueStopNames.length : 0;

            var matchedTripCnt = 0;
            var matchedRouteCnt = 0;
            var sampleInfo = '';
            if (gtfs && tuFeed && tuFeed.entity) {
              tuFeed.entity.forEach(function (e) {
                var t = e.tripUpdate && e.tripUpdate.trip;
                if (!t) return;
                if (t.tripId && gtfs.tripsById[t.tripId]) matchedTripCnt++;
                var rId = t.routeId || '';
                var pref = t.tripId && t.tripId.indexOf('_') > 0 ? t.tripId.slice(0, t.tripId.indexOf('_')) : '';
                if ((rId && gtfs.routesById[rId]) || pref) matchedRouteCnt++;
                if (!sampleInfo) {
                  var stuLen = (e.tripUpdate.stopTimeUpdate || []).length;
                  var stu0 = stuLen > 0 ? e.tripUpdate.stopTimeUpdate[0] : null;
                  sampleInfo = 'route=' + (rId || '-') + ', stu=' + stuLen + ', stu0Stop=' + ((stu0 && stu0.stopId) || '-');
                }
              });
            }
            var diag = 'TripUpdate=' + tuCount + '便 / Vehicle=' + vpCount + '台 / 停留所=' + stopCount + '件 / 便一致=' + matchedTripCnt + '件 / 系統照合=' + matchedRouteCnt + '件';
            if (matchedTripCnt === 0 && sampleInfo) {
              diag += '（特別ダイヤ自動照合対応・' + sampleInfo + '）';
            }
            return {
              ok: true,
              message: '接続成功！ODPT認証OK（' + diag + '）'
            };
          })
          .catch(function () {
            return {
              ok: true,
              message: 'ODPT API認証OK（事業者 ' + count + ' 件取得）。関東バス等のデータ取得を試行します。'
            };
          });
      })
      .catch(function (err) {
        if (err.status === 401 || err.status === 403) {
          return { ok: false, message: '認証エラー（HTTP ' + err.status + '）：トークンが正しくないか有効期限切れです。' };
        }
        return { ok: false, message: '接続失敗（' + (err.message || '通信エラー') + '）' };
      });
  }

  global.BusApiClient = {
    DEFAULT_ODAKYU_PROXY_URL: DEFAULT_ODAKYU_PROXY_URL,
    getSavedToken: getSavedToken,
    saveToken: saveToken,
    getSavedOdakyuProxyUrl: getSavedOdakyuProxyUrl,
    saveOdakyuProxyUrl: saveOdakyuProxyUrl,
    getMyHighwayTrips: getMyHighwayTrips,
    saveMyHighwayTrips: saveMyHighwayTrips,
    fetchApproaches: fetchApproaches,
    searchToeiStops: searchToeiStops,
    searchKantoStops: searchKantoStops,
    searchKanachuStops: searchKanachuStops,
    searchOdakyuStops: searchOdakyuStops,
    testOdptToken: testOdptToken,
    testOdakyuProxyUrl: testOdakyuProxyUrl
  };
})(window);
