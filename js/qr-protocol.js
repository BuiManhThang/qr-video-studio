/**
 * QR Video Studio - Protocol, Codec & QR Render/Decode Utilities
 * Frame format: QRV1|<sessionId>|<index>|<total>|<flag>|<crc32>|<base64Chunk>
 */

(function (root) {
  'use strict';

  // Ensure qrcode-generator encodes UTF-8 properly (Vietnamese, emojis, etc.)
  if (typeof root.qrcode === 'function') {
    root.qrcode.stringToBytes = function (s) {
      return Array.from(new TextEncoder().encode(s));
    };
  }

  // --- CRC32 ---
  const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32Hex(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
  }

  // --- Base64 (safe for large Uint8Array) ---
  function bytesToBase64(bytes) {
    const chunkSize = 0x8000;
    const parts = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
    }
    return btoa(parts.join(''));
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  // --- Gzip via native CompressionStream / DecompressionStream ---
  async function gzipCompress(bytes) {
    if (typeof CompressionStream === 'undefined') return null;
    const cs = new CompressionStream('gzip');
    const writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function gzipDecompress(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Trình duyệt không hỗ trợ giải nén Gzip (DecompressionStream).');
    }
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  function randomSessionId() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    const arr = new Uint8Array(4);
    crypto.getRandomValues(arr);
    for (let i = 0; i < 4; i++) {
      out += chars[arr[i] % chars.length];
    }
    return out;
  }

  /**
   * Encode text into QRV1 protocol frames.
   */
  async function encodeTextToFrames(text, options = {}) {
    const chunkSize = Math.max(80, Math.min(1800, Number(options.chunkSize) || 350));
    const useGzip = options.useGzip !== false;

    const rawBytes = new TextEncoder().encode(text);
    const crc = crc32Hex(rawBytes);

    let payloadBytes = rawBytes;
    let flag = 'R';

    if (useGzip && rawBytes.length > 64) {
      try {
        const compressed = await gzipCompress(rawBytes);
        if (compressed && compressed.length < rawBytes.length) {
          payloadBytes = compressed;
          flag = 'G';
        }
      } catch (_) {
        // Fallback to raw
      }
    }

    const b64 = bytesToBase64(payloadBytes);
    const sessionId = randomSessionId();
    const chunks = [];

    if (b64.length === 0) {
      chunks.push('');
    } else {
      for (let i = 0; i < b64.length; i += chunkSize) {
        chunks.push(b64.slice(i, i + chunkSize));
      }
    }

    const total = chunks.length;
    const frames = chunks.map((chunk, idx) =>
      `QRV1|${sessionId}|${idx + 1}|${total}|${flag}|${crc}|${chunk}`
    );

    return {
      sessionId,
      total,
      flag,
      crc,
      rawByteLength: rawBytes.length,
      payloadByteLength: payloadBytes.length,
      compressed: flag === 'G',
      frames
    };
  }

  /**
   * Parse a decoded QR string as a QRV1 frame. Returns null if not QRV1.
   */
  function parseFrame(rawText) {
    if (typeof rawText !== 'string' || !rawText.startsWith('QRV1|')) {
      return null;
    }
    // Split into first 6 pipes; the 7th part is base64 data (no pipes)
    const parts = rawText.split('|');
    if (parts.length < 7) return null;

    const [magic, sessionId, indexStr, totalStr, flag, crc, ...rest] = parts;
    if (magic !== 'QRV1') return null;

    const index = parseInt(indexStr, 10);
    const total = parseInt(totalStr, 10);
    if (!Number.isInteger(index) || !Number.isInteger(total) || index < 1 || total < 1 || index > total) {
      return null;
    }
    if (flag !== 'G' && flag !== 'R') return null;
    if (!/^[0-9a-f]{8}$/i.test(crc)) return null;

    return {
      sessionId,
      index,
      total,
      flag,
      crc: crc.toLowerCase(),
      data: rest.join('|')
    };
  }

  /**
   * Reassemble collected frames (Map<index, data>) back into original text.
   */
  async function reassembleFrames(chunksMap, meta) {
    const parts = [];
    for (let i = 1; i <= meta.total; i++) {
      if (!chunksMap.has(i)) {
        throw new Error(`Thiếu mảnh dữ liệu số ${i}/${meta.total}`);
      }
      parts.push(chunksMap.get(i));
    }

    const b64 = parts.join('');
    const payloadBytes = base64ToBytes(b64);
    const rawBytes = meta.flag === 'G' ? await gzipDecompress(payloadBytes) : payloadBytes;
    const actualCrc = crc32Hex(rawBytes);
    const crcValid = actualCrc === meta.crc;
    const text = new TextDecoder('utf-8').decode(rawBytes);

    return {
      text,
      crcValid,
      expectedCrc: meta.crc,
      actualCrc,
      byteLength: rawBytes.length
    };
  }

  /**
   * Render a QR code cleanly onto a <canvas> element.
   */
  function renderQRToCanvas(canvas, text, options = {}) {
    const size = Number(options.size) || 480;
    const ecLevel = options.ecLevel || 'M';
    const fgColor = options.fgColor || '#000000';
    const bgColor = options.bgColor || '#ffffff';
    const quietZone = options.quietZone !== undefined ? Number(options.quietZone) : 4;
    const footerText = options.footerText || '';

    const qr = root.qrcode(0, ecLevel);
    qr.addData(text, 'Byte');
    qr.make();

    const moduleCount = qr.getModuleCount();
    const totalModules = moduleCount + quietZone * 2;
    const footerHeight = footerText ? Math.round(size * 0.085) : 0;

    canvas.width = size;
    canvas.height = size + footerHeight;

    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    // Background
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Compute exact integer cell size & center offset for razor-sharp edges
    const cellSize = Math.floor(size / totalModules);
    const qrPixelSize = cellSize * moduleCount;
    const offset = Math.floor((size - qrPixelSize) / 2);

    ctx.fillStyle = fgColor;
    for (let row = 0; row < moduleCount; row++) {
      for (let col = 0; col < moduleCount; col++) {
        if (qr.isDark(row, col)) {
          ctx.fillRect(offset + col * cellSize, offset + row * cellSize, cellSize, cellSize);
        }
      }
    }

    if (footerText) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, size, size, footerHeight);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = `600 ${Math.max(12, Math.round(footerHeight * 0.48))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(footerText, size / 2, size + footerHeight / 2);
    }

    return { moduleCount, cellSize };
  }

  /**
   * Render a grid (cols x rows) of QR codes cleanly onto a single <canvas>.
   */
  function renderQRGridToCanvas(canvas, texts, options = {}) {
    const cols = Math.max(1, Number(options.cols) || 1);
    const rows = Math.max(1, Number(options.rows) || 1);
    if (cols === 1 && rows === 1) {
      return renderQRToCanvas(canvas, texts[0] || '', options);
    }

    const totalSize = Number(options.size) || 720;
    const ecLevel = options.ecLevel || 'M';
    const fgColor = options.fgColor || '#000000';
    const bgColor = options.bgColor || '#ffffff';
    const quietZone = options.quietZone !== undefined ? Number(options.quietZone) : 4;
    const footerText = options.footerText || '';

    // Compute per-tile pixel size so the whole grid stays crisp and well-proportioned
    const maxGridDim = Math.max(cols, rows);
    const tileSize = Math.max(220, Math.floor(totalSize / maxGridDim));
    const gap = Math.max(10, Math.round(tileSize * 0.04));
    const gridW = cols * tileSize + (cols + 1) * gap;
    const gridH = rows * tileSize + (rows + 1) * gap;
    const footerHeight = footerText ? Math.max(34, Math.round(gridH * 0.065)) : 0;

    canvas.width = gridW;
    canvas.height = gridH + footerHeight;

    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    // Dark outer frame & gaps between tiles for clear separation
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const maxTiles = cols * rows;
    for (let i = 0; i < Math.min(texts.length, maxTiles); i++) {
      const text = texts[i];
      if (!text) continue;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const tx = gap + col * (tileSize + gap);
      const ty = gap + row * (tileSize + gap);

      // White tile background (quiet zone)
      ctx.fillStyle = bgColor;
      ctx.fillRect(tx, ty, tileSize, tileSize);

      const qr = root.qrcode(0, ecLevel);
      qr.addData(text, 'Byte');
      qr.make();

      const moduleCount = qr.getModuleCount();
      const totalModules = moduleCount + quietZone * 2;
      const cellSize = Math.max(1, Math.floor(tileSize / totalModules));
      const qrPixelSize = cellSize * moduleCount;
      const ox = tx + Math.floor((tileSize - qrPixelSize) / 2);
      const oy = ty + Math.floor((tileSize - qrPixelSize) / 2);

      ctx.fillStyle = fgColor;
      for (let r = 0; r < moduleCount; r++) {
        for (let c = 0; c < moduleCount; c++) {
          if (qr.isDark(r, c)) {
            ctx.fillRect(ox + c * cellSize, oy + r * cellSize, cellSize, cellSize);
          }
        }
      }
    }

    if (footerText) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, gridH, gridW, footerHeight);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = `600 ${Math.max(13, Math.round(footerHeight * 0.46))}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(footerText, gridW / 2, gridH + footerHeight / 2);
    }

    return { cols, rows, tileSize };
  }

  /**
   * Decode ALL QR codes from a canvas (native BarcodeDetector first, then iterative jsQR masking).
   */
  let sharedDetector = null;
  function getBarcodeDetector() {
    if (sharedDetector !== null) return sharedDetector;
    if (typeof root.BarcodeDetector === 'function') {
      try {
        sharedDetector = new root.BarcodeDetector({ formats: ['qr_code'] });
      } catch (_) {
        sharedDetector = false;
      }
    } else {
      sharedDetector = false;
    }
    return sharedDetector;
  }

  let lastJsQRGridHint = null;
  let lastJsQRFullBounds = null;
  let lastJsQRCanvasDims = null;

  function findBrightBounds(ctx, w, h) {
    const imgData = ctx.getImageData(0, 0, w, h).data;
    const step = 6;
    let minX = w, minY = h, maxX = 0, maxY = 0;
    for (let y = 0; y < h; y += step) {
      const rowOff = y * w * 4;
      for (let x = 0; x < w; x += step) {
        const i = rowOff + x * 4;
        if (imgData[i] > 180 && imgData[i + 1] > 180 && imgData[i + 2] > 180) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX <= minX || maxY <= minY) {
      return { x: 0, y: 0, w, h };
    }
    const pad = 8;
    const x0 = Math.max(0, minX - pad);
    const y0 = Math.max(0, minY - pad);
    const x1 = Math.min(w, maxX + pad);
    const y1 = Math.min(h, maxY + pad);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function scanSubGridWithJsQR(ctx, bounds, cols, rows, fullW, fullH) {
    const found = [];
    const seen = new Set();
    const cellW = bounds.w / cols;
    const cellH = bounds.h / rows;
    const padX = Math.round(cellW * 0.04);
    const padY = Math.round(cellH * 0.04);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const sx = Math.max(0, Math.floor(bounds.x + c * cellW) - padX);
        const sy = Math.max(0, Math.floor(bounds.y + r * cellH) - padY);
        const ex = Math.min(fullW, Math.ceil(bounds.x + (c + 1) * cellW) + padX);
        const ey = Math.min(fullH, Math.ceil(bounds.y + (r + 1) * cellH) + padY);
        const cw = ex - sx;
        const ch = ey - sy;
        if (cw < 24 || ch < 24) continue;

        const imgData = ctx.getImageData(sx, sy, cw, ch);
        const res = root.jsQR(imgData.data, cw, ch, { inversionAttempts: 'attemptBoth' });
        if (res && res.data && !seen.has(res.data)) {
          seen.add(res.data);
          found.push(res.data);
        }
      }
    }
    return found;
  }

  function decodeAllWithJsQR(sourceCanvas, workCanvas) {
    if (typeof root.jsQR !== 'function') return [];

    const maxDim = Math.max(sourceCanvas.width, sourceCanvas.height);
    const scale = maxDim > 1920 ? 1920 / maxDim : 1;
    const w = Math.round(sourceCanvas.width * scale);
    const h = Math.round(sourceCanvas.height * scale);

    const targetCanvas = workCanvas || sourceCanvas;
    targetCanvas.width = w;
    targetCanvas.height = h;
    const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
    if (targetCanvas !== sourceCanvas) {
      ctx.drawImage(sourceCanvas, 0, 0, w, h);
    }

    const bounds = findBrightBounds(ctx, w, h);
    const ratio = bounds.w / Math.max(1, bounds.h);
    const dimsMatch = lastJsQRCanvasDims && lastJsQRCanvasDims.w === w && lastJsQRCanvasDims.h === h;
    let best = [];

    // Fast path: if a grid layout succeeded on a previous frame, try it when aspect ratio / bounds match
    if (lastJsQRGridHint) {
      const fullCap = lastJsQRGridHint.cols * lastJsQRGridHint.rows;
      const hintRatio = lastJsQRGridHint.cols / lastJsQRGridHint.rows;
      if (Math.abs(hintRatio - ratio) < 0.45) {
        const hintRes = scanSubGridWithJsQR(ctx, bounds, lastJsQRGridHint.cols, lastJsQRGridHint.rows, w, h);
        if (hintRes.length >= fullCap) return hintRes;
        if (hintRes.length > best.length) best = hintRes;
      }

      // Partial last slide (e.g. only top row filled in 3x2 / 3x3): reuse full-grid bounds only if current bounds fit inside it
      if (dimsMatch && lastJsQRFullBounds && bounds.h <= lastJsQRFullBounds.h * 1.15 && bounds.w <= lastJsQRFullBounds.w * 1.15) {
        const fullBoundsRes = scanSubGridWithJsQR(ctx, lastJsQRFullBounds, lastJsQRGridHint.cols, lastJsQRGridHint.rows, w, h);
        if (fullBoundsRes.length >= fullCap) return fullBoundsRes;
        if (fullBoundsRes.length > best.length) best = fullBoundsRes;
      }
    }

    // Try full-frame jsQR (handles 1x1 quickly)
    const fullImg = ctx.getImageData(0, 0, w, h);
    const single = root.jsQR(fullImg.data, w, h, { inversionAttempts: 'attemptBoth' });
    if (single && single.data) {
      if (best.length === 0) best = [single.data];
      const loc = single.location;
      if (loc) {
        const xs = [loc.topLeftCorner.x, loc.topRightCorner.x, loc.bottomRightCorner.x, loc.bottomLeftCorner.x];
        const ys = [loc.topLeftCorner.y, loc.topRightCorner.y, loc.bottomRightCorner.y, loc.bottomLeftCorner.y];
        const boxArea = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
        const boundsArea = Math.max(1, bounds.w * bounds.h);
        // Single QR fills most of the bright area -> 1x1 frame (or last slide with 1 QR left)
        if (boxArea / boundsArea >= 0.45 && best.length <= 1) {
          return [single.data];
        }
      } else if (best.length <= 1) {
        return [single.data];
      }
    }

    // Order grid candidates by closest aspect ratio to the bright QR region
    const candidates = [
      { cols: 2, rows: 2 },
      { cols: 3, rows: 2 },
      { cols: 4, rows: 2 },
      { cols: 5, rows: 2 },
      { cols: 2, rows: 1 },
      { cols: 3, rows: 1 },
      { cols: 4, rows: 1 },
      { cols: 5, rows: 1 },
      { cols: 3, rows: 3 },
      { cols: 4, rows: 3 },
      { cols: 5, rows: 3 }
    ].sort((a, b) => Math.abs((a.cols / a.rows) - ratio) - Math.abs((b.cols / b.rows) - ratio));

    for (const grid of candidates) {
      const res = scanSubGridWithJsQR(ctx, bounds, grid.cols, grid.rows, w, h);
      if (res.length > best.length) {
        best = res;
        // Full grid capacity decoded -> exact match, remember layout & full bounds
        if (res.length >= grid.cols * grid.rows) {
          // Only overwrite full-grid hint if this is a multi-row grid or no larger grid hint exists
          if (!lastJsQRGridHint || !dimsMatch || grid.cols * grid.rows >= lastJsQRGridHint.cols * lastJsQRGridHint.rows) {
            lastJsQRGridHint = grid;
            lastJsQRFullBounds = bounds;
            lastJsQRCanvasDims = { w, h };
          }
          return best;
        }
      }
    }

    return best;
  }

  async function decodeAllQRsFromCanvas(canvas, workCanvas) {
    const detector = getBarcodeDetector();
    if (detector) {
      try {
        const codes = await detector.detect(canvas);
        if (codes && codes.length > 0) {
          const vals = [];
          const seen = new Set();
          for (const c of codes) {
            if (c.rawValue && !seen.has(c.rawValue)) {
              seen.add(c.rawValue);
              vals.push(c.rawValue);
            }
          }
          if (vals.length > 0) return vals;
        }
      } catch (_) {
        // Fallback to jsQR
      }
    }

    return decodeAllWithJsQR(canvas, workCanvas);
  }

  async function decodeQRFromCanvas(canvas, workCanvas) {
    const all = await decodeAllQRsFromCanvas(canvas, workCanvas);
    return all.length > 0 ? all[0] : null;
  }

  const api = {
    crc32Hex,
    bytesToBase64,
    base64ToBytes,
    encodeTextToFrames,
    parseFrame,
    reassembleFrames,
    renderQRToCanvas,
    renderQRGridToCanvas,
    decodeAllQRsFromCanvas,
    decodeQRFromCanvas
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.QRVideoProtocol = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
