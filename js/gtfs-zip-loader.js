/**
 * 依存ライブラリ不要の軽量 ZIP 解凍 & GTFS CSV パーサー
 * ブラウザ標準の DecompressionStream('deflate-raw') を使用して、
 * ODPT の GTFS ZIP (例: KantoBus/AllLines.zip) から
 * stops.txt / routes.txt / trips.txt / stop_times.txt / calendar.txt / calendar_dates.txt を抽出・照合します。
 */
(function (global) {
  'use strict';

  function readUint16LE(view, offset) {
    return view.getUint16(offset, true);
  }

  function readUint32LE(view, offset) {
    return view.getUint32(offset, true);
  }

  function decodeUtf8(uint8) {
    return new TextDecoder('utf-8').decode(uint8);
  }

  function inflateRaw(compressedBytes) {
    if (typeof DecompressionStream === 'undefined') {
      return Promise.reject(new Error('このブラウザはZIP解凍（DecompressionStream）に未対応です'));
    }
    var ds = new DecompressionStream('deflate-raw');
    var writer = ds.writable.getWriter();
    writer.write(compressedBytes);
    writer.close();
    return new Response(ds.readable).arrayBuffer().then(function (buf) {
      return new Uint8Array(buf);
    });
  }

  /**
   * ZIP の ArrayBuffer から指定ファイル群だけをテキストとして抽出する
   */
  function extractZipFiles(arrayBuffer, targetFileNames) {
    var bytes = new Uint8Array(arrayBuffer);
    var view = new DataView(arrayBuffer);
    var wanted = {};
    (targetFileNames || []).forEach(function (n) { wanted[n.toLowerCase()] = true; });

    // End of Central Directory (EOCD) を末尾から探索 (0x06054b50)
    var eocdOffset = -1;
    var minPos = Math.max(0, bytes.length - 65557);
    for (var i = bytes.length - 22; i >= minPos; i--) {
      if (readUint32LE(view, i) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) {
      return Promise.reject(new Error('ZIP形式の読み取りに失敗しました（EOCD未検出）'));
    }

    var totalEntries = readUint16LE(view, eocdOffset + 10);
    var cdOffset = readUint32LE(view, eocdOffset + 16);

    var tasks = [];
    var pos = cdOffset;

    for (var e = 0; e < totalEntries; e++) {
      if (pos + 46 > bytes.length || readUint32LE(view, pos) !== 0x02014b50) break;

      var method = readUint16LE(view, pos + 10);
      var compSize = readUint32LE(view, pos + 20);
      var nameLen = readUint16LE(view, pos + 28);
      var extraLen = readUint16LE(view, pos + 30);
      var commentLen = readUint16LE(view, pos + 32);
      var localHeaderOffset = readUint32LE(view, pos + 42);

      var nameStr = decodeUtf8(bytes.subarray(pos + 46, pos + 46 + nameLen));
      var baseName = nameStr.split('/').pop().toLowerCase();

      pos += 46 + nameLen + extraLen + commentLen;

      if (!wanted[baseName]) continue;

      if (localHeaderOffset + 30 > bytes.length || readUint32LE(view, localHeaderOffset) !== 0x04034b50) {
        continue;
      }
      var lNameLen = readUint16LE(view, localHeaderOffset + 26);
      var lExtraLen = readUint16LE(view, localHeaderOffset + 28);
      var dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      var compSlice = bytes.subarray(dataStart, dataStart + compSize);

      (function (fileKey, m, slice) {
        if (m === 0) {
          tasks.push(Promise.resolve({ name: fileKey, text: decodeUtf8(slice) }));
        } else if (m === 8) {
          tasks.push(inflateRaw(slice).then(function (outBytes) {
            return { name: fileKey, text: decodeUtf8(outBytes) };
          }));
        }
      })(baseName, method, compSlice);
    }

    return Promise.all(tasks).then(function (results) {
      var map = {};
      results.forEach(function (r) { map[r.name] = r.text; });
      return map;
    });
  }

  function parseCsvLine(line) {
    if (line.indexOf('"') === -1) {
      return line.split(',');
    }
    var out = [];
    var cur = '';
    var inQuote = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (inQuote) {
        if (ch === '"') {
          if (i + 1 < line.length && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuote = false;
          }
        } else {
          cur += ch;
        }
      } else {
        if (ch === '"') {
          inQuote = true;
        } else if (ch === ',') {
          out.push(cur);
          cur = '';
        } else {
          cur += ch;
        }
      }
    }
    out.push(cur);
    return out;
  }

  function parseCsv(text, onRow) {
    if (!text) return;
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

    var lines = text.split(/\r?\n/);
    if (lines.length < 2) return;

    var headers = parseCsvLine(lines[0]).map(function (h) { return h.trim(); });
    for (var i = 1; i < lines.length; i++) {
      var line = lines[i];
      if (!line) continue;
      var cols = parseCsvLine(line);
      var row = {};
      for (var c = 0; c < headers.length; c++) {
        row[headers[c]] = cols[c] !== undefined ? cols[c] : '';
      }
      onRow(row);
    }
  }

  /**
   * 本日有効な service_id 集合を calendar.txt / calendar_dates.txt から判定する
   */
  function getActiveServiceIds(gtfs, now) {
    var y = now.getFullYear();
    var m = ('0' + (now.getMonth() + 1)).slice(-2);
    var d = ('0' + now.getDate()).slice(-2);
    var yyyymmdd = '' + y + m + d;
    var dayKeys = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    var todayKey = dayKeys[now.getDay()];

    var active = {};
    (gtfs.calendars || []).forEach(function (cal) {
      if (cal.startDate && yyyymmdd < cal.startDate) return;
      if (cal.endDate && yyyymmdd > cal.endDate) return;
      if (cal[todayKey] === '1') {
        active[cal.serviceId] = true;
      }
    });

    (gtfs.calendarDates || []).forEach(function (cd) {
      if (cd.date !== yyyymmdd) return;
      if (cd.exceptionType === '1') {
        active[cd.serviceId] = true;
      } else if (cd.exceptionType === '2') {
        delete active[cd.serviceId];
      }
    });

    return active;
  }

  /**
   * stop_times.txt を高速スキャンし、指定した stop_id 集合から乗車できる便のマップを返す
   * 戻り値: { tripId -> { stopId, stopSeq, arrivalTime, departureTime, stopHeadsign } }
   * 降車専用（pickup_type==='1' または その便の最終 stop_sequence）を厳密に除外します。
   */
  function getBoardingTripsForStopIds(gtfs, targetStopIdSet) {
    var cacheKey = Object.keys(targetStopIdSet).sort().join('|');
    if (gtfs._boardingCache && gtfs._boardingCache[cacheKey]) {
      return gtfs._boardingCache[cacheKey];
    }

    var text = gtfs.stopTimesRaw || '';
    if (!text) return {};
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

    var nl = text.indexOf('\n');
    if (nl === -1) return {};
    var headerLine = text.slice(0, nl).replace(/\r$/, '');
    var headers = parseCsvLine(headerLine).map(function (h) { return h.trim(); });

    var idxTrip = headers.indexOf('trip_id');
    var idxArr = headers.indexOf('arrival_time');
    var idxDep = headers.indexOf('departure_time');
    var idxStop = headers.indexOf('stop_id');
    var idxSeq = headers.indexOf('stop_sequence');
    var idxHead = headers.indexOf('stop_headsign');
    var idxPickup = headers.indexOf('pickup_type');

    if (idxTrip === -1 || idxStop === -1 || idxSeq === -1) return {};

    var maxSeqByTrip = {};
    var minSeqByTrip = {};
    var firstDepByTrip = {};
    var matchedRows = [];

    var start = nl + 1;
    var len = text.length;
    while (start < len) {
      var end = text.indexOf('\n', start);
      if (end === -1) end = len;
      var line = text.slice(start, end);
      if (line.charCodeAt(line.length - 1) === 13) {
        line = line.slice(0, -1);
      }
      start = end + 1;
      if (!line) continue;

      var cols = parseCsvLine(line);
      var tripId = (cols[idxTrip] || '').trim();
      var stopId = (cols[idxStop] || '').trim();
      var seq = parseInt(cols[idxSeq], 10);
      if (!tripId || isNaN(seq)) continue;

      if (maxSeqByTrip[tripId] === undefined || seq > maxSeqByTrip[tripId]) {
        maxSeqByTrip[tripId] = seq;
      }
      if (minSeqByTrip[tripId] === undefined || seq < minSeqByTrip[tripId]) {
        minSeqByTrip[tripId] = seq;
        var fDep = idxDep !== -1 ? (cols[idxDep] || '').trim() : (idxArr !== -1 ? (cols[idxArr] || '').trim() : '');
        firstDepByTrip[tripId] = fDep;
      }

      if (targetStopIdSet[stopId]) {
        var pickup = idxPickup !== -1 ? (cols[idxPickup] || '').trim() : '0';
        if (pickup === '1') continue; // 降車専用は除外
        matchedRows.push({
          tripId: tripId,
          stopId: stopId,
          stopSeq: seq,
          arrivalTime: idxArr !== -1 ? (cols[idxArr] || '').trim() : '',
          departureTime: idxDep !== -1 ? (cols[idxDep] || '').trim() : '',
          stopHeadsign: idxHead !== -1 ? (cols[idxHead] || '').trim() : ''
        });
      }
    }

    var result = {};
    for (var i = 0; i < matchedRows.length; i++) {
      var r = matchedRows[i];
      // その便の最終停留所（終点＝降車専用）を除外
      if (maxSeqByTrip[r.tripId] !== undefined && r.stopSeq >= maxSeqByTrip[r.tripId]) {
        continue;
      }
      r.firstDepTime = firstDepByTrip[r.tripId] || '';
      // 同一便で複数回通る場合は早い方（最初に乗れる方）を採用
      if (!result[r.tripId] || r.stopSeq < result[r.tripId].stopSeq) {
        result[r.tripId] = r;
      }
    }

    if (!gtfs._boardingCache) gtfs._boardingCache = {};
    gtfs._boardingCache[cacheKey] = result;
    return result;
  }

  /**
   * GTFS ZIP の ArrayBuffer から高速参照用の辞書オブジェクトを構築する
   */
  function parseGtfsZip(arrayBuffer) {
    return extractZipFiles(arrayBuffer, [
      'stops.txt',
      'routes.txt',
      'trips.txt',
      'stop_times.txt',
      'calendar.txt',
      'calendar_dates.txt'
    ]).then(function (files) {
      var stopsById = {};
      var stopsByName = {};
      var uniqueStopNames = [];

      parseCsv(files['stops.txt'] || '', function (r) {
        var id = (r.stop_id || '').trim();
        var name = (r.stop_name || '').trim();
        if (!id || !name) return;
        // location_type === '1' は親駅グループ（実際の標柱ではない）なので stop_id 登録しつつ検索対象に
        var lat = parseFloat(r.stop_lat);
        var lng = parseFloat(r.stop_lon);
        stopsById[id] = {
          id: id,
          name: name,
          lat: isNaN(lat) ? null : lat,
          lng: isNaN(lng) ? null : lng,
          platform: (r.platform_code || '').trim(),
          desc: (r.stop_desc || '').trim(),
          locationType: (r.location_type || '').trim()
        };
        if (!stopsByName[name]) {
          stopsByName[name] = [];
          uniqueStopNames.push({
            name: name,
            lat: isNaN(lat) ? null : lat,
            lng: isNaN(lng) ? null : lng,
            stopIds: stopsByName[name]
          });
        }
        stopsByName[name].push(id);
      });

      var routesById = {};
      parseCsv(files['routes.txt'] || '', function (r) {
        var id = (r.route_id || '').trim();
        if (!id) return;
        routesById[id] = {
          id: id,
          shortName: (r.route_short_name || '').trim(),
          longName: (r.route_long_name || '').trim(),
          desc: (r.route_desc || '').trim()
        };
      });

      var tripsById = {};
      parseCsv(files['trips.txt'] || '', function (r) {
        var id = (r.trip_id || '').trim();
        if (!id) return;
        tripsById[id] = {
          id: id,
          routeId: (r.route_id || '').trim(),
          serviceId: (r.service_id || '').trim(),
          headsign: (r.trip_headsign || '').trim(),
          directionId: (r.direction_id || '').trim()
        };
      });

      var calendars = [];
      parseCsv(files['calendar.txt'] || '', function (r) {
        if (!r.service_id) return;
        calendars.push({
          serviceId: r.service_id.trim(),
          monday: (r.monday || '').trim(),
          tuesday: (r.tuesday || '').trim(),
          wednesday: (r.wednesday || '').trim(),
          thursday: (r.thursday || '').trim(),
          friday: (r.friday || '').trim(),
          saturday: (r.saturday || '').trim(),
          sunday: (r.sunday || '').trim(),
          startDate: (r.start_date || '').trim(),
          endDate: (r.end_date || '').trim()
        });
      });

      var calendarDates = [];
      parseCsv(files['calendar_dates.txt'] || '', function (r) {
        if (!r.service_id) return;
        calendarDates.push({
          serviceId: r.service_id.trim(),
          date: (r.date || '').trim(),
          exceptionType: (r.exception_type || '').trim()
        });
      });

      return {
        stopsById: stopsById,
        stopsByName: stopsByName,
        uniqueStopNames: uniqueStopNames,
        routesById: routesById,
        tripsById: tripsById,
        calendars: calendars,
        calendarDates: calendarDates,
        stopTimesRaw: files['stop_times.txt'] || '',
        _boardingCache: {},
        loadedAt: Date.now()
      };
    });
  }

  /**
   * 対象停留所から乗車可能な各 route_id ごとの「代表停留所列（方向別）」を構築する。
   * 年末年始・特別ダイヤ等で trip_id が trips.txt と完全一致しない場合でも、
   * route_id + stop_id / stop_sequence / GPS座標 から方向と残り停数を厳密判定するために使用します。
   */
  function getRoutePatternsForStopIds(gtfs, targetStopIdSet) {
    var cacheKey = 'rp_' + Object.keys(targetStopIdSet).sort().join('|');
    if (gtfs._routePatternCache && gtfs._routePatternCache[cacheKey]) {
      return gtfs._routePatternCache[cacheKey];
    }

    var boardingTrips = getBoardingTripsForStopIds(gtfs, targetStopIdSet);
    // routeId + directionId + targetStopId ごとに代表 trip_id を1本選ぶ
    var repTripByKey = {};
    var wantedTripIds = {};

    Object.keys(boardingTrips).forEach(function (tid) {
      var b = boardingTrips[tid];
      var tMeta = gtfs.tripsById[tid];
      if (!tMeta || !tMeta.routeId) return;
      var hs = b.stopHeadsign || tMeta.headsign || '';
      var key = tMeta.routeId + '|' + (tMeta.directionId || '') + '|' + b.stopId + '|' + hs;
      if (!repTripByKey[key]) {
        repTripByKey[key] = {
          tripId: tid,
          routeId: tMeta.routeId,
          directionId: tMeta.directionId || '',
          headsign: hs,
          targetStopId: b.stopId,
          targetSeq: b.stopSeq
        };
        wantedTripIds[tid] = true;
      }
    });

    // 選ばれた代表 trip_id の全停留所列だけを stop_times.txt から高速抽出
    var tripStopsMap = {};
    var text = gtfs.stopTimesRaw || '';
    if (text && Object.keys(wantedTripIds).length > 0) {
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      var nl = text.indexOf('\n');
      if (nl !== -1) {
        var headers = parseCsvLine(text.slice(0, nl).replace(/\r$/, '')).map(function (h) { return h.trim(); });
        var idxTrip = headers.indexOf('trip_id');
        var idxStop = headers.indexOf('stop_id');
        var idxSeq = headers.indexOf('stop_sequence');

        if (idxTrip !== -1 && idxStop !== -1 && idxSeq !== -1) {
          var start = nl + 1;
          var len = text.length;
          while (start < len) {
            var end = text.indexOf('\n', start);
            if (end === -1) end = len;
            var line = text.slice(start, end);
            if (line.charCodeAt(line.length - 1) === 13) line = line.slice(0, -1);
            start = end + 1;
            if (!line) continue;

            // 先頭高速チェックのため parseCsvLine 前に trip_id を取得
            var cols = parseCsvLine(line);
            var tid = (cols[idxTrip] || '').trim();
            if (!wantedTripIds[tid]) continue;
            var sid = (cols[idxStop] || '').trim();
            var seq = parseInt(cols[idxSeq], 10);
            if (!sid || isNaN(seq)) continue;
            var sMeta = gtfs.stopsById[sid] || {};
            if (!tripStopsMap[tid]) tripStopsMap[tid] = [];
            tripStopsMap[tid].push({
              seq: seq,
              stopId: sid,
              name: sMeta.name || sid,
              lat: sMeta.lat !== undefined ? sMeta.lat : null,
              lng: sMeta.lng !== undefined ? sMeta.lng : null
            });
          }
        }
      }
    }

    var byRouteId = {};
    Object.keys(repTripByKey).forEach(function (k) {
      var rep = repTripByKey[k];
      var stops = (tripStopsMap[rep.tripId] || []).sort(function (a, b) { return a.seq - b.seq; });
      if (stops.length < 2) return;
      var targetIdx = -1;
      for (var i = 0; i < stops.length - 1; i++) {
        if (stops[i].stopId === rep.targetStopId && stops[i].seq === rep.targetSeq) {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx === -1) {
        for (var j = 0; j < stops.length - 1; j++) {
          if (stops[j].stopId === rep.targetStopId) {
            targetIdx = j;
            break;
          }
        }
      }
      if (targetIdx === -1) return;

      var stopIdIndexMap = {};
      var seqIndexMap = {};
      stops.forEach(function (st, idx) {
        if (stopIdIndexMap[st.stopId] === undefined) stopIdIndexMap[st.stopId] = idx;
        seqIndexMap[st.seq] = idx;
      });

      var patObj = {
        routeId: rep.routeId,
        directionId: rep.directionId,
        headsign: rep.headsign || (stops[stops.length - 1] ? stops[stops.length - 1].name : ''),
        targetStopId: rep.targetStopId,
        targetSeq: rep.targetSeq,
        targetIdx: targetIdx,
        stops: stops,
        stopIdIndexMap: stopIdIndexMap,
        seqIndexMap: seqIndexMap
      };
      if (!byRouteId[rep.routeId]) byRouteId[rep.routeId] = [];
      byRouteId[rep.routeId].push(patObj);
    });

    if (!gtfs._routePatternCache) gtfs._routePatternCache = {};
    gtfs._routePatternCache[cacheKey] = byRouteId;
    return byRouteId;
  }

  global.GtfsZipLoader = {
    extractZipFiles: extractZipFiles,
    parseGtfsZip: parseGtfsZip,
    getActiveServiceIds: getActiveServiceIds,
    getBoardingTripsForStopIds: getBoardingTripsForStopIds,
    getRoutePatternsForStopIds: getRoutePatternsForStopIds
  };
})(window);
