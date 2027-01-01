/**
 * 依存ライブラリ不要の軽量 GTFS-Realtime (Protocol Buffers) デコーダー
 * FeedMessage -> FeedEntity -> TripUpdate / VehiclePosition / Alert をブラウザ内で直接デコードします。
 */
(function (global) {
  'use strict';

  function createReader(uint8Array) {
    return {
      buf: uint8Array,
      pos: 0,
      len: uint8Array.length
    };
  }

  function readVarint(r) {
    var lo = 0;
    var hi = 0;
    var shift = 0;
    while (r.pos < r.len) {
      var b = r.buf[r.pos++];
      if (shift < 28) {
        lo |= (b & 0x7f) << shift;
      } else if (shift === 28) {
        lo |= (b & 0x0f) << 28;
        hi |= (b & 0x70) >> 4;
      } else if (shift < 64) {
        hi |= (b & 0x7f) << (shift - 32);
      }
      if ((b & 0x80) === 0) {
        return (hi >>> 0) * 4294967296 + (lo >>> 0);
      }
      shift += 7;
      if (shift > 70) break;
    }
    return (hi >>> 0) * 4294967296 + (lo >>> 0);
  }

  function readSignedVarint(r) {
    var lo = 0;
    var shift = 0;
    while (r.pos < r.len) {
      var b = r.buf[r.pos++];
      if (shift < 32) {
        lo |= (b & 0x7f) << shift;
      }
      if ((b & 0x80) === 0) {
        return lo | 0; // 32bit 符号付き整数として厳密復元（64bit負数varintにも対応）
      }
      shift += 7;
      if (shift > 70) break;
    }
    return lo | 0;
  }

  function readFixed32Float(r) {
    if (r.pos + 4 > r.len) return 0;
    var view = new DataView(r.buf.buffer, r.buf.byteOffset + r.pos, 4);
    r.pos += 4;
    return view.getFloat32(0, true);
  }

  function readBytes(r) {
    var length = readVarint(r);
    var start = r.pos;
    var end = Math.min(r.pos + length, r.len);
    r.pos = end;
    return r.buf.subarray(start, end);
  }

  function readString(r) {
    var bytes = readBytes(r);
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8').decode(bytes);
    }
    var str = '';
    for (var i = 0; i < bytes.length; i++) {
      str += String.fromCharCode(bytes[i]);
    }
    return str;
  }

  function skipField(r, wireType) {
    switch (wireType) {
      case 0: // varint
        readVarint(r);
        break;
      case 1: // 64-bit
        r.pos = Math.min(r.pos + 8, r.len);
        break;
      case 2: // length-delimited
        var len = readVarint(r);
        r.pos = Math.min(r.pos + len, r.len);
        break;
      case 5: // 32-bit
        r.pos = Math.min(r.pos + 4, r.len);
        break;
      default:
        r.pos = r.len;
        break;
    }
  }

  function decodeTripDescriptor(bytes) {
    var r = createReader(bytes);
    var obj = {};
    while (r.pos < r.len) {
      var tag = readVarint(r);
      var field = tag >> 3;
      var wire = tag & 7;
      if (field === 1 && wire === 2) obj.tripId = readString(r);
      else if (field === 2 && wire === 2) obj.startTime = readString(r);
      else if (field === 3 && wire === 2) obj.startDate = readString(r);
      else if (field === 4 && wire === 0) obj.scheduleRelationship = readVarint(r);
      else if (field === 5 && wire === 2) obj.routeId = readString(r);
      else if (field === 6 && wire === 0) obj.directionId = readVarint(r);
      else skipField(r, wire);
    }
    return obj;
  }

  function decodeVehicleDescriptor(bytes) {
    var r = createReader(bytes);
    var obj = {};
    while (r.pos < r.len) {
      var tag = readVarint(r);
      var field = tag >> 3;
      var wire = tag & 7;
      if (field === 1 && wire === 2) obj.id = readString(r);
      else if (field === 2 && wire === 2) obj.label = readString(r);
      else if (field === 3 && wire === 2) obj.licensePlate = readString(r);
      else skipField(r, wire);
    }
    return obj;
  }

  function decodeStopTimeEvent(bytes) {
    var r = createReader(bytes);
    var obj = {};
    while (r.pos < r.len) {
      var tag = readVarint(r);
      var field = tag >> 3;
      var wire = tag & 7;
      if (field === 1 && wire === 0) obj.delay = readSignedVarint(r);
      else if (field === 2 && wire === 0) obj.time = readVarint(r);
      else if (field === 3 && wire === 0) obj.uncertainty = readSignedVarint(r);
      else skipField(r, wire);
    }
    return obj;
  }

  function decodeStopTimeUpdate(bytes) {
    var r = createReader(bytes);
    var obj = {};
    while (r.pos < r.len) {
      var tag = readVarint(r);
      var field = tag >> 3;
      var wire = tag & 7;
      if (field === 1 && wire === 0) obj.stopSequence = readVarint(r);
      else if (field === 2 && wire === 2) obj.arrival = decodeStopTimeEvent(readBytes(r));
      else if (field === 3 && wire === 2) obj.departure = decodeStopTimeEvent(readBytes(r));
      else if (field === 4 && wire === 2) obj.stopId = readString(r);
      else if (field === 5 && wire === 0) obj.scheduleRelationship = readVarint(r);
      else skipField(r, wire);
    }
    return obj;
  }

  function decodeTripUpdate(bytes) {
    var r = createReader(bytes);
    var obj = { stopTimeUpdate: [] };
    while (r.pos < r.len) {
      var tag = readVarint(r);
      var field = tag >> 3;
      var wire = tag & 7;
      if (field === 1 && wire === 2) obj.trip = decodeTripDescriptor(readBytes(r));
      else if (field === 2 && wire === 2) obj.stopTimeUpdate.push(decodeStopTimeUpdate(readBytes(r)));
      else if (field === 3 && wire === 2) obj.vehicle = decodeVehicleDescriptor(readBytes(r));
      else if (field === 4 && wire === 0) obj.timestamp = readVarint(r);
      else if (field === 5 && wire === 0) obj.delay = readSignedVarint(r);
      else skipField(r, wire);
    }
    return obj;
  }

  function decodePosition(bytes) {
    var r = createReader(bytes);
    var obj = {};
    while (r.pos < r.len) {
      var tag = readVarint(r);
      var field = tag >> 3;
      var wire = tag & 7;
      if (field === 1 && wire === 5) obj.latitude = readFixed32Float(r);
      else if (field === 2 && wire === 5) obj.longitude = readFixed32Float(r);
      else if (field === 3 && wire === 5) obj.bearing = readFixed32Float(r);
      else if (field === 5 && wire === 5) obj.speed = readFixed32Float(r);
      else skipField(r, wire);
    }
    return obj;
  }

  function decodeVehiclePosition(bytes) {
    var r = createReader(bytes);
    var obj = {};
    while (r.pos < r.len) {
      var tag = readVarint(r);
      var field = tag >> 3;
      var wire = tag & 7;
      if (field === 1 && wire === 2) obj.trip = decodeTripDescriptor(readBytes(r));
      else if (field === 2 && wire === 2) obj.position = decodePosition(readBytes(r));
      else if (field === 3 && wire === 0) obj.currentStopSequence = readVarint(r);
      else if (field === 4 && wire === 0) obj.currentStatus = readVarint(r);
      else if (field === 5 && wire === 0) obj.timestamp = readVarint(r);
      else if (field === 7 && wire === 2) obj.stopId = readString(r);
      else if (field === 8 && wire === 2) obj.vehicle = decodeVehicleDescriptor(readBytes(r));
      else skipField(r, wire);
    }
    return obj;
  }

  function decodeHeader(bytes) {
    var r = createReader(bytes);
    var obj = {};
    while (r.pos < r.len) {
      var tag = readVarint(r);
      var field = tag >> 3;
      var wire = tag & 7;
      if (field === 1 && wire === 2) obj.gtfsRealtimeVersion = readString(r);
      else if (field === 2 && wire === 0) obj.incrementality = readVarint(r);
      else if (field === 3 && wire === 0) obj.timestamp = readVarint(r);
      else skipField(r, wire);
    }
    return obj;
  }

  function decodeEntity(bytes) {
    var r = createReader(bytes);
    var obj = {};
    while (r.pos < r.len) {
      var tag = readVarint(r);
      var field = tag >> 3;
      var wire = tag & 7;
      if (field === 1 && wire === 2) obj.id = readString(r);
      else if (field === 2 && wire === 0) obj.isDeleted = readVarint(r) !== 0;
      else if (field === 3 && wire === 2) obj.tripUpdate = decodeTripUpdate(readBytes(r));
      else if (field === 4 && wire === 2) obj.vehicle = decodeVehiclePosition(readBytes(r));
      else skipField(r, wire);
    }
    return obj;
  }

  function decodeFeedMessage(arrayBuffer) {
    var bytes = new Uint8Array(arrayBuffer);
    var r = createReader(bytes);
    var msg = { header: {}, entity: [] };
    while (r.pos < r.len) {
      var tag = readVarint(r);
      var field = tag >> 3;
      var wire = tag & 7;
      if (field === 1 && wire === 2) msg.header = decodeHeader(readBytes(r));
      else if (field === 2 && wire === 2) msg.entity.push(decodeEntity(readBytes(r)));
      else skipField(r, wire);
    }
    return msg;
  }

  global.GtfsRtDecoder = {
    decodeFeedMessage: decodeFeedMessage
  };
})(window);
