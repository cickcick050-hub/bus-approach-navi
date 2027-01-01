/**
 * 依存ライブラリ不要の軽量 ZIP 解凍 & GTFS CSV パーサー
 * ブラウザ標準の DecompressionStream('deflate-raw') を使用して、
 * ODPT の GTFS ZIP (例: KantoBus/AllLines.zip) から stops.txt / routes.txt / trips.txt を抽出します。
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

      // Local File Header からデータ先頭位置を計算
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

  /**
   * 高速・軽量な CSV パーサー（ダブルクォート対応）
   */
  function parseCsv(text, onRow) {
    if (!text) return;
    // BOM 除去
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

    var lines = text.split(/\r?\n/);
    if (lines.length < 2) return;

    var headers = parseCsvLine(lines[0]);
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

  /**
   * GTFS ZIP の ArrayBuffer から高速参照用の辞書オブジェクトを構築する
   */
  function parseGtfsZip(arrayBuffer) {
    return extractZipFiles(arrayBuffer, ['stops.txt', 'routes.txt', 'trips.txt']).then(function (files) {
      var stopsById = {};
      var stopsByName = {}; // stop_name -> [stop_id, ...]
      var uniqueStopNames = []; // 検索候補一覧 [{ name, lat, lng, poleCount }]

      parseCsv(files['stops.txt'] || '', function (r) {
        var id = (r.stop_id || '').trim();
        var name = (r.stop_name || '').trim();
        if (!id || !name) return;
        var lat = parseFloat(r.stop_lat);
        var lng = parseFloat(r.stop_lon);
        stopsById[id] = {
          id: id,
          name: name,
          lat: isNaN(lat) ? null : lat,
          lng: isNaN(lng) ? null : lng,
          platform: (r.platform_code || '').trim(),
          desc: (r.stop_desc || '').trim()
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
          headsign: (r.trip_headsign || '').trim(),
          directionId: (r.direction_id || '').trim()
        };
      });

      return {
        stopsById: stopsById,
        stopsByName: stopsByName,
        uniqueStopNames: uniqueStopNames,
        routesById: routesById,
        tripsById: tripsById,
        loadedAt: Date.now()
      };
    });
  }

  global.GtfsZipLoader = {
    extractZipFiles: extractZipFiles,
    parseGtfsZip: parseGtfsZip
  };
})(window);
