(function () {
  'use strict';

  const Protocol = window.QRVideoProtocol;

  // --- Shared Toast ---
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  // --- Tab Switching ---
  const tabBtns = document.querySelectorAll('.tab-btn');
  const tabPanels = document.querySelectorAll('.tab-panel');
  let activeTab = 'encode-video';

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      activeTab = target;
      tabBtns.forEach((b) => {
        const isActive = b.dataset.tab === target;
        b.classList.toggle('active', isActive);
        b.setAttribute('aria-selected', String(isActive));
      });
      tabPanels.forEach((p) => {
        p.classList.toggle('active', p.id === `tab-${target}`);
      });
    });
  });

  // =========================================================================
  // TAB 1: ENCODE QR VIDEO
  // =========================================================================
  const evTextInput = document.getElementById('ev-text-input');
  const evFileInput = document.getElementById('ev-file-input');
  const evClearBtn = document.getElementById('ev-clear-btn');
  const evInputStats = document.getElementById('ev-input-stats');
  const evFpsSelect = document.getElementById('ev-fps');
  const evChunkSelect = document.getElementById('ev-chunk-size');
  const evGridSelect = document.getElementById('ev-grid');
  const evQrSizeSelect = document.getElementById('ev-qr-size');
  const evEcSelect = document.getElementById('ev-ec-level');
  const evGzipCheck = document.getElementById('ev-gzip');
  const evLoopCheck = document.getElementById('ev-loop');
  const evFooterCheck = document.getElementById('ev-footer');
  const evGenerateBtn = document.getElementById('ev-generate-btn');
  const evExportWebmBtn = document.getElementById('ev-export-webm-btn');
  const evExportStatus = document.getElementById('ev-export-status');

  const evStageCard = document.getElementById('ev-stage-card');
  const evQrStage = document.getElementById('ev-qr-stage');
  const evCanvas = document.getElementById('ev-canvas');
  const evCountdownOverlay = document.getElementById('ev-countdown-overlay');
  const evSessionBadge = document.getElementById('ev-session-badge');
  const evFullscreenBtn = document.getElementById('ev-fullscreen-btn');
  const evFrameCounter = document.getElementById('ev-frame-counter');
  const evScrubber = document.getElementById('ev-scrubber');
  const evDurationLabel = document.getElementById('ev-duration-label');
  const evPrevBtn = document.getElementById('ev-prev-btn');
  const evPlayBtn = document.getElementById('ev-play-btn');
  const evCountdownPlayBtn = document.getElementById('ev-countdown-play-btn');
  const evNextBtn = document.getElementById('ev-next-btn');

  let evState = {
    encoded: null,
    currentIndex: 0,
    isPlaying: false,
    timerId: null,
    countdownId: null
  };

  function updateEvInputStats() {
    const text = evTextInput.value;
    const bytes = new TextEncoder().encode(text).length;
    evInputStats.innerHTML = `<span>${text.length.toLocaleString('vi-VN')} ký tự</span><span>•</span><span>${formatBytes(bytes)} UTF-8</span>`;
  }

  evTextInput.addEventListener('input', updateEvInputStats);

  evFileInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const content = await file.text();
    evTextInput.value = content;
    updateEvInputStats();
    showToast(`Đã nạp file "${file.name}"`);
    evFileInput.value = '';
  });

  evClearBtn.addEventListener('click', () => {
    stopEvPlayback();
    evTextInput.value = '';
    updateEvInputStats();
    evState.encoded = null;
    evQrStage.classList.remove('has-qr');
    evSessionBadge.classList.add('hidden');
    setEvControlsEnabled(false);
    evFrameCounter.textContent = '0 / 0';
    evDurationLabel.textContent = '0.0s';
  });

  function setEvControlsEnabled(enabled) {
    evExportWebmBtn.disabled = !enabled;
    evFullscreenBtn.disabled = !enabled;
    evScrubber.disabled = !enabled;
    evPrevBtn.disabled = !enabled;
    evPlayBtn.disabled = !enabled;
    evCountdownPlayBtn.disabled = !enabled;
    evNextBtn.disabled = !enabled;
  }

  function getEvGrid() {
    const [c, r] = (evGridSelect.value || '1x1').split('x').map(Number);
    const cols = c || 1;
    const rows = r || 1;
    return { cols, rows, perSlide: cols * rows };
  }

  function getEvTotalSlides() {
    if (!evState.encoded) return 0;
    const { perSlide } = getEvGrid();
    return Math.max(1, Math.ceil(evState.encoded.total / perSlide));
  }

  function updateEvBadge() {
    if (!evState.encoded) return;
    const encoded = evState.encoded;
    const { cols, rows, perSlide } = getEvGrid();
    const totalSlides = getEvTotalSlides();
    const compText = encoded.compressed
      ? `Gzip ${formatBytes(encoded.rawByteLength)} → ${formatBytes(encoded.payloadByteLength)}`
      : `Raw ${formatBytes(encoded.rawByteLength)}`;
    const gridInfo = perSlide > 1 ? ` • Lưới ${cols}×${rows} (${totalSlides} slide)` : '';
    evSessionBadge.textContent = `ID ${encoded.sessionId} • ${encoded.total} mảnh${gridInfo} • ${compText}`;
    evSessionBadge.classList.remove('hidden');
  }

  function renderEvFrame(slideIndex) {
    if (!evState.encoded) return;
    const { cols, rows, perSlide } = getEvGrid();
    const totalSlides = getEvTotalSlides();
    const clamped = ((slideIndex % totalSlides) + totalSlides) % totalSlides;
    evState.currentIndex = clamped;

    const startIdx = clamped * perSlide;
    const endIdx = Math.min(evState.encoded.total, startIdx + perSlide);
    const sliceTexts = evState.encoded.frames.slice(startIdx, endIdx);

    const showFooter = evFooterCheck.checked;
    let footerText = '';
    if (showFooter) {
      if (perSlide === 1) {
        footerText = `FRAME ${clamped + 1} / ${totalSlides}   •   ID: ${evState.encoded.sessionId}`;
      } else {
        footerText = `SLIDE ${clamped + 1} / ${totalSlides}  (MẢNH ${startIdx + 1}–${endIdx} / ${evState.encoded.total})   •   ID: ${evState.encoded.sessionId}`;
      }
    }

    Protocol.renderQRGridToCanvas(evCanvas, sliceTexts, {
      cols,
      rows,
      size: Number(evQrSizeSelect.value) || 720,
      ecLevel: evEcSelect.value,
      quietZone: 4,
      footerText
    });

    evQrStage.classList.add('has-qr');
    evFrameCounter.textContent = `${clamped + 1} / ${totalSlides}`;
    evScrubber.max = String(totalSlides);
    evScrubber.value = String(clamped + 1);
  }

  function updateEvDuration() {
    if (!evState.encoded) return;
    const fps = Number(evFpsSelect.value) || 3;
    const secs = getEvTotalSlides() / fps;
    evDurationLabel.textContent = `${secs.toFixed(1)}s/vòng`;
  }

  function stopEvPlayback() {
    if (evState.timerId) {
      clearInterval(evState.timerId);
      evState.timerId = null;
    }
    if (evState.countdownId) {
      clearInterval(evState.countdownId);
      evState.countdownId = null;
      evCountdownOverlay.classList.add('hidden');
    }
    evState.isPlaying = false;
    evPlayBtn.textContent = '▶ Phát';
  }

  function startEvPlayback() {
    if (!evState.encoded) return;
    stopEvPlayback();
    evState.isPlaying = true;
    evPlayBtn.textContent = '⏸ Tạm dừng';

    const fps = Number(evFpsSelect.value) || 3;
    const intervalMs = Math.max(50, Math.round(1000 / fps));

    evState.timerId = setInterval(() => {
      if (!evState.encoded) return;
      const next = evState.currentIndex + 1;
      if (next >= getEvTotalSlides()) {
        if (evLoopCheck.checked) {
          renderEvFrame(0);
        } else {
          stopEvPlayback();
        }
      } else {
        renderEvFrame(next);
      }
    }, intervalMs);
  }

  evGenerateBtn.addEventListener('click', async () => {
    const text = evTextInput.value;
    if (!text) {
      showToast('Vui lòng nhập văn bản trước khi tạo QR!');
      return;
    }
    stopEvPlayback();

    try {
      const encoded = await Protocol.encodeTextToFrames(text, {
        chunkSize: Number(evChunkSelect.value),
        useGzip: evGzipCheck.checked
      });
      evState.encoded = encoded;
      evState.currentIndex = 0;

      const totalSlides = getEvTotalSlides();
      evScrubber.min = '1';
      evScrubber.max = String(totalSlides);
      evScrubber.value = '1';

      updateEvBadge();
      setEvControlsEnabled(true);
      updateEvDuration();
      renderEvFrame(0);
      showToast(`Đã tạo ${encoded.total} mảnh QR (${totalSlides} slide)!`);
    } catch (err) {
      showToast(`Lỗi tạo QR: ${err.message}`);
    }
  });

  evPlayBtn.addEventListener('click', () => {
    if (evState.isPlaying) {
      stopEvPlayback();
    } else {
      startEvPlayback();
    }
  });

  evCountdownPlayBtn.addEventListener('click', () => {
    if (!evState.encoded) return;
    stopEvPlayback();
    renderEvFrame(0);

    let count = 3;
    evCountdownOverlay.textContent = String(count);
    evCountdownOverlay.classList.remove('hidden');

    evState.countdownId = setInterval(() => {
      count -= 1;
      if (count <= 0) {
        clearInterval(evState.countdownId);
        evState.countdownId = null;
        evCountdownOverlay.classList.add('hidden');
        startEvPlayback();
      } else {
        evCountdownOverlay.textContent = String(count);
      }
    }, 1000);
  });

  evPrevBtn.addEventListener('click', () => {
    stopEvPlayback();
    renderEvFrame(evState.currentIndex - 1);
  });

  evNextBtn.addEventListener('click', () => {
    stopEvPlayback();
    renderEvFrame(evState.currentIndex + 1);
  });

  evScrubber.addEventListener('input', () => {
    stopEvPlayback();
    renderEvFrame(Number(evScrubber.value) - 1);
  });

  evFpsSelect.addEventListener('change', () => {
    updateEvDuration();
    if (evState.isPlaying) startEvPlayback();
  });

  evFooterCheck.addEventListener('change', () => {
    if (evState.encoded) renderEvFrame(evState.currentIndex);
  });

  evEcSelect.addEventListener('change', () => {
    if (evState.encoded) renderEvFrame(evState.currentIndex);
  });

  evQrSizeSelect.addEventListener('change', () => {
    if (evState.encoded) renderEvFrame(evState.currentIndex);
  });

  evGridSelect.addEventListener('change', () => {
    if (!evState.encoded) return;
    stopEvPlayback();
    updateEvBadge();
    updateEvDuration();
    renderEvFrame(0);
  });

  evFullscreenBtn.addEventListener('click', async () => {
    if (!document.fullscreenElement) {
      await evStageCard.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  });

  // Direct WebM Export via MediaRecorder
  evExportWebmBtn.addEventListener('click', async () => {
    if (!evState.encoded) return;
    if (typeof MediaRecorder === 'undefined') {
      showToast('Trình duyệt không hỗ trợ xuất video MediaRecorder.');
      return;
    }

    stopEvPlayback();
    evExportWebmBtn.disabled = true;
    evGenerateBtn.disabled = true;
    evExportStatus.className = 'status-banner';
    evExportStatus.textContent = '🎬 Đang xuất video .webm, vui lòng chờ...';
    evExportStatus.classList.remove('hidden');

    try {
      const fps = Number(evFpsSelect.value) || 3;
      const frameDurationMs = Math.round(1000 / fps);
      const totalSlides = getEvTotalSlides();
      const { cols, rows, perSlide } = getEvGrid();
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';

      // Render slide 0 first so canvas dimensions are set
      renderEvFrame(0);

      const stream = evCanvas.captureStream(Math.max(15, fps * 4));
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: perSlide > 1 ? 4_500_000 : 2_500_000
      });
      const chunks = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      const stopped = new Promise((resolve) => {
        recorder.onstop = resolve;
      });

      recorder.start();

      // Record 1 full pass
      for (let i = 0; i < totalSlides; i++) {
        renderEvFrame(i);
        evExportStatus.textContent = `🎬 Đang ghi slide ${i + 1} / ${totalSlides}...`;
        await new Promise((r) => setTimeout(r, frameDurationMs));
      }
      // Small pad at end so last slide is cleanly encoded
      await new Promise((r) => setTimeout(r, Math.min(300, frameDurationMs)));

      recorder.stop();
      await stopped;

      const blob = new Blob(chunks, { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const gridTag = perSlide > 1 ? `-${cols}x${rows}` : '';
      a.download = `qr-video-${evState.encoded.sessionId}${gridTag}-${totalSlides}s.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);

      evExportStatus.className = 'status-banner success';
      evExportStatus.textContent = `✅ Đã xuất xong video (${formatBytes(blob.size)})!`;
      showToast('Đã tải xuống video QR .webm!');
    } catch (err) {
      evExportStatus.className = 'status-banner error';
      evExportStatus.textContent = `❌ Lỗi xuất video: ${err.message}`;
    } finally {
      evExportWebmBtn.disabled = false;
      evGenerateBtn.disabled = false;
    }
  });

  // =========================================================================
  // TAB 2: DECODE QR VIDEO
  // =========================================================================
  const dvDropzone = document.getElementById('dv-dropzone');
  const dvFileInput = document.getElementById('dv-file-input');
  const dvResetBtn = document.getElementById('dv-reset-btn');
  const dvVideoInfo = document.getElementById('dv-video-info');
  const dvVideo = document.getElementById('dv-video');
  const dvVideoMeta = document.getElementById('dv-video-meta');
  const dvSampleFps = document.getElementById('dv-sample-fps');
  const dvAutoStop = document.getElementById('dv-auto-stop');
  const dvStopOnMissing = document.getElementById('dv-stop-on-missing');
  const dvStartBtn = document.getElementById('dv-start-btn');
  const dvStopBtn = document.getElementById('dv-stop-btn');
  const dvProgressWrap = document.getElementById('dv-progress-wrap');
  const dvProgressText = document.getElementById('dv-progress-text');
  const dvProgressPct = document.getElementById('dv-progress-pct');
  const dvProgressFill = document.getElementById('dv-progress-fill');

  const dvStatusBadge = document.getElementById('dv-status-badge');
  const dvChunkSection = document.getElementById('dv-chunk-section');
  const dvChunkSummary = document.getElementById('dv-chunk-summary');
  const dvSessionInfo = document.getElementById('dv-session-info');
  const dvChunkGrid = document.getElementById('dv-chunk-grid');
  const dvResultBanner = document.getElementById('dv-result-banner');
  const dvOutputText = document.getElementById('dv-output-text');
  const dvCopyBtn = document.getElementById('dv-copy-btn');
  const dvDownloadBtn = document.getElementById('dv-download-btn');

  let dvObjectUrl = null;
  let dvAbort = false;
  let dvScanning = false;

  const dvScanCanvas = document.createElement('canvas');
  const dvWorkCanvas = document.createElement('canvas');

  function loadVideoFile(file) {
    if (!file || !file.type.startsWith('video/')) {
      showToast('Vui lòng chọn đúng file video!');
      return;
    }
    if (dvObjectUrl) URL.revokeObjectURL(dvObjectUrl);
    dvObjectUrl = URL.createObjectURL(file);
    dvVideo.src = dvObjectUrl;

    dvVideo.onloadedmetadata = () => {
      dvVideoInfo.classList.remove('hidden');
      const dur = Number.isFinite(dvVideo.duration) ? `${dvVideo.duration.toFixed(1)}s` : 'N/A';
      dvVideoMeta.innerHTML = `
        <span>📄 ${file.name}</span>
        <span>•</span>
        <span>${dvVideo.videoWidth}×${dvVideo.videoHeight}</span>
        <span>•</span>
        <span>Thời lượng: ${dur}</span>
        <span>•</span>
        <span>${formatBytes(file.size)}</span>
      `;
      dvStartBtn.disabled = false;
    };
  }

  dvDropzone.addEventListener('click', () => dvFileInput.click());
  dvFileInput.addEventListener('change', (e) => {
    if (e.target.files[0]) loadVideoFile(e.target.files[0]);
    dvFileInput.value = '';
  });

  dvDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dvDropzone.classList.add('dragover');
  });
  dvDropzone.addEventListener('dragleave', () => dvDropzone.classList.remove('dragover'));
  dvDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dvDropzone.classList.remove('dragover');
    if (e.dataTransfer.files[0]) loadVideoFile(e.dataTransfer.files[0]);
  });

  dvResetBtn.addEventListener('click', () => {
    dvAbort = true;
    if (dvObjectUrl) {
      URL.revokeObjectURL(dvObjectUrl);
      dvObjectUrl = null;
    }
    dvVideo.removeAttribute('src');
    dvVideo.load();
    dvVideoInfo.classList.add('hidden');
    dvStartBtn.disabled = true;
    dvProgressWrap.classList.add('hidden');
    dvChunkSection.classList.add('hidden');
    dvStatusBadge.classList.add('hidden');
    dvResultBanner.classList.add('hidden');
    dvOutputText.value = '';
    dvCopyBtn.disabled = true;
    dvDownloadBtn.disabled = true;
  });

  function seekVideo(video, time) {
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        video.removeEventListener('seeked', done);
        resolve();
      };
      video.addEventListener('seeked', done, { once: true });
      video.currentTime = time;
      // Fallback timeout in case seeked event stalls on corrupt tail frame
      setTimeout(done, 1200);
    });
  }

  let dvChunkCells = [];
  let dvGridSessionId = null;

  function syncChunkGrid(session, markMissing) {
    const total = session.meta.total;
    if (dvGridSessionId !== session.meta.sessionId || dvChunkCells.length !== total) {
      dvGridSessionId = session.meta.sessionId;
      dvChunkGrid.innerHTML = '';
      dvChunkCells = new Array(total + 1);
      const frag = document.createDocumentFragment();
      for (let i = 1; i <= total; i++) {
        const cell = document.createElement('div');
        cell.className = 'chunk-cell';
        if (session.chunks.has(i)) cell.classList.add('captured');
        cell.textContent = String(i);
        dvChunkCells[i] = cell;
        frag.appendChild(cell);
      }
      dvChunkGrid.appendChild(frag);
    }

    if (markMissing) {
      for (let i = 1; i <= total; i++) {
        const cell = dvChunkCells[i];
        if (!cell) continue;
        if (session.chunks.has(i)) {
          cell.classList.add('captured');
          cell.classList.remove('missing');
        } else {
          cell.classList.add('missing');
        }
      }
    }
  }

  function markChunkCellCaptured(session, index) {
    if (dvGridSessionId !== session.meta.sessionId) {
      syncChunkGrid(session, false);
    }
    const cell = dvChunkCells[index];
    if (cell) {
      cell.classList.add('captured');
      cell.classList.remove('missing');
    }
  }

  dvStopBtn.addEventListener('click', () => {
    dvAbort = true;
    dvVideo.pause();
  });

  dvStartBtn.addEventListener('click', async () => {
    if (dvScanning || !dvVideo.src) return;
    dvScanning = true;
    dvAbort = false;
    dvGridSessionId = null;
    dvChunkCells = [];

    dvStartBtn.classList.add('hidden');
    dvStopBtn.classList.remove('hidden');
    dvProgressWrap.classList.remove('hidden');
    dvResultBanner.classList.add('hidden');
    dvOutputText.value = '';
    dvCopyBtn.disabled = true;
    dvDownloadBtn.disabled = true;
    dvStatusBadge.classList.add('hidden');

    const sampleFps = Number(dvSampleFps.value) || 6;
    const autoStop = dvAutoStop.checked;
    const stopOnMissing = dvStopOnMissing.checked;
    const rawDuration = dvVideo.duration;
    const hasFiniteDuration = Number.isFinite(rawDuration) && rawDuration > 0;
    const useSequentialPlayback = typeof dvVideo.requestVideoFrameCallback === 'function';

    if (!useSequentialPlayback && !hasFiniteDuration) {
      dvResultBanner.className = 'status-banner error';
      dvResultBanner.textContent = '❌ Không đọc được thời lượng video. Hãy thử định dạng MP4/WebM chuẩn.';
      dvResultBanner.classList.remove('hidden');
      dvScanning = false;
      dvStartBtn.classList.remove('hidden');
      dvStopBtn.classList.add('hidden');
      return;
    }

    const step = 1 / sampleFps;

    // Track sessions by sessionId (in case video has multiple QRV1 sessions, pick the most complete)
    const sessions = new Map(); // sessionId -> { meta, chunks: Map<idx, data>, lastSeenIndex: number | null }
    let activeSession = null;
    let stoppedOnMissing = null;
    const plainQRs = new Set();

    dvScanCanvas.width = dvVideo.videoWidth;
    dvScanCanvas.height = dvVideo.videoHeight;
    const scanCtx = dvScanCanvas.getContext('2d', { willReadFrequently: true });

    let framesDecoded = 0;

    async function processFrameAt(t) {
      scanCtx.drawImage(dvVideo, 0, 0, dvScanCanvas.width, dvScanCanvas.height);

      const rawList = await Protocol.decodeAllQRsFromCanvas(dvScanCanvas, dvWorkCanvas);
      if (rawList.length > 0) {
        framesDecoded += rawList.length;

        // Group parsed QRV1 frames by sessionId (a single video frame can contain 1..9 QR tiles)
        const bySession = new Map();
        for (const raw of rawList) {
          const parsed = Protocol.parseFrame(raw);
          if (parsed) {
            if (!bySession.has(parsed.sessionId)) bySession.set(parsed.sessionId, []);
            bySession.get(parsed.sessionId).push(parsed);
          } else {
            plainQRs.add(raw);
          }
        }

        for (const [sessionId, parsedItems] of bySession.entries()) {
          parsedItems.sort((a, b) => a.index - b.index);
          const first = parsedItems[0];

          let sess = sessions.get(sessionId);
          if (!sess) {
            sess = {
              meta: {
                sessionId: first.sessionId,
                total: first.total,
                flag: first.flag,
                crc: first.crc
              },
              chunks: new Map(),
              lastAnchorIndex: null
            };
            sessions.set(sessionId, sess);
          }

          // Store all tiles found in this video frame first
          const newlyAdded = [];
          for (const item of parsedItems) {
            if (!sess.chunks.has(item.index)) {
              sess.chunks.set(item.index, item.data);
              newlyAdded.push(item.index);
            }
          }

          // Select session with most captured chunks as active display
          const switchedSession = !activeSession || (activeSession !== sess && sess.chunks.size >= activeSession.chunks.size);
          if (switchedSession) {
            activeSession = sess;
          }

          if (newlyAdded.length > 0 || switchedSession) {
            dvChunkSection.classList.remove('hidden');
            dvChunkSummary.textContent = `Đã thu: ${activeSession.chunks.size} / ${activeSession.meta.total} mảnh`;
            dvSessionInfo.textContent = `ID: ${activeSession.meta.sessionId}`;
            if (switchedSession) {
              syncChunkGrid(activeSession, false);
            } else {
              for (const idx of newlyAdded) {
                markChunkCellCaptured(activeSession, idx);
              }
            }
          }

          // Gap detection for both 1x1 and Grid slides:
          // Check if any chunks strictly between lastAnchorIndex and current frame's min index are missing
          const frameMinIndex = parsedItems[0].index;
          if (stopOnMissing && sess.lastAnchorIndex !== null && frameMinIndex !== sess.lastAnchorIndex) {
            const skippedMissing = [];
            let cursor = (sess.lastAnchorIndex % sess.meta.total) + 1;
            while (cursor !== frameMinIndex) {
              if (!sess.chunks.has(cursor)) {
                skippedMissing.push(cursor);
              }
              cursor = (cursor % sess.meta.total) + 1;
            }
            if (skippedMissing.length > 0) {
              activeSession = sess;
              syncChunkGrid(activeSession, true);
              stoppedOnMissing = {
                from: sess.lastAnchorIndex,
                to: frameMinIndex,
                missing: skippedMissing,
                time: t
              };
              dvProgressText.textContent = `Đã dừng sớm tại ${t.toFixed(1)}s: phát hiện thiếu mảnh ${skippedMissing.join(', ')}!`;
              return true;
            }
          }

          sess.lastAnchorIndex = frameMinIndex;

          if (autoStop && activeSession.chunks.size === activeSession.meta.total) {
            dvProgressFill.style.width = '100%';
            dvProgressPct.textContent = '100%';
            dvProgressText.textContent = 'Đã thu đủ toàn bộ mảnh QR!';
            return true;
          }
        }
      }

      if (hasFiniteDuration) {
        const pct = Math.min(100, Math.round((t / rawDuration) * 100));
        dvProgressFill.style.width = `${pct}%`;
        dvProgressPct.textContent = `${pct}%`;
        dvProgressText.textContent = `Đang quét ${t.toFixed(1)}s / ${rawDuration.toFixed(1)}s (nhận diện ${framesDecoded} mã QR)...`;
      } else {
        dvProgressFill.style.width = '100%';
        dvProgressPct.textContent = `${t.toFixed(1)}s`;
        dvProgressText.textContent = `Đang quét tuần tự ${t.toFixed(1)}s (nhận diện ${framesDecoded} mã QR)...`;
      }
      return false;
    }

    if (useSequentialPlayback) {
      // Sequential forward playback: O(N) constant speed from start to end (no keyframe re-seeking!)
      await new Promise((resolve) => {
        let finished = false;
        let vfcHandle = null;
        let lastSampleTime = -Infinity;
        let busy = false;

        const finish = () => {
          if (finished) return;
          finished = true;
          if (vfcHandle !== null && typeof dvVideo.cancelVideoFrameCallback === 'function') {
            dvVideo.cancelVideoFrameCallback(vfcHandle);
          }
          dvVideo.removeEventListener('ended', onEnded);
          dvVideo.removeEventListener('error', onError);
          dvVideo.pause();
          dvVideo.playbackRate = 1;
          resolve();
        };

        const onEnded = async () => {
          if (finished) return;
          if (!busy && !dvAbort) {
            await processFrameAt(dvVideo.currentTime || 0);
          }
          finish();
        };

        const onError = () => finish();

        const onFrame = async (_now, metadata) => {
          if (finished || dvAbort) {
            finish();
            return;
          }
          const mediaTime = metadata.mediaTime;
          if (mediaTime - lastSampleTime >= step * 0.85) {
            lastSampleTime = mediaTime;
            busy = true;
            dvVideo.pause();
            const shouldStop = await processFrameAt(mediaTime);
            busy = false;
            if (shouldStop || dvAbort || dvVideo.ended) {
              finish();
              return;
            }
            try {
              await dvVideo.play();
            } catch (_) {
              finish();
              return;
            }
          }
          if (!finished && !dvAbort && !dvVideo.ended) {
            vfcHandle = dvVideo.requestVideoFrameCallback(onFrame);
          }
        };

        dvVideo.addEventListener('ended', onEnded);
        dvVideo.addEventListener('error', onError);

        // Pick fast playbackRate that won't overshoot sampleFps at 60Hz display refresh
        const safeRate = Math.max(1, Math.min(8, Number((36 / sampleFps).toFixed(2))));
        dvVideo.muted = true;
        dvVideo.currentTime = 0;
        dvVideo.playbackRate = safeRate;

        vfcHandle = dvVideo.requestVideoFrameCallback(onFrame);
        dvVideo.play().catch(() => finish());
      });
    } else {
      // Fallback seek loop for browsers without requestVideoFrameCallback
      const totalSteps = Math.max(1, Math.ceil(rawDuration * sampleFps));
      for (let s = 0; s <= totalSteps; s++) {
        if (dvAbort) break;
        const t = Math.min(rawDuration - 0.01, s * step);
        await seekVideo(dvVideo, Math.max(0, t));
        const shouldStop = await processFrameAt(t);
        if (shouldStop) break;
      }
    }

    // Finalize result
    if (activeSession) {
      const { meta, chunks } = activeSession;
      syncChunkGrid(activeSession, true);

      if (chunks.size === meta.total) {
        try {
          const result = await Protocol.reassembleFrames(chunks, meta);
          dvOutputText.value = result.text;
          dvCopyBtn.disabled = false;
          dvDownloadBtn.disabled = false;

          if (result.crcValid) {
            dvStatusBadge.className = 'badge success';
            dvStatusBadge.textContent = 'CRC32 Hợp lệ';
            dvStatusBadge.classList.remove('hidden');
            dvResultBanner.className = 'status-banner success';
            dvResultBanner.textContent = `✅ Giải mã hoàn chỉnh ${meta.total}/${meta.total} mảnh (${formatBytes(result.byteLength)}) • Kiểm tra toàn vẹn CRC32 thành công!`;
          } else {
            dvStatusBadge.className = 'badge warning';
            dvStatusBadge.textContent = 'CRC32 Lệch';
            dvStatusBadge.classList.remove('hidden');
            dvResultBanner.className = 'status-banner warning';
            dvResultBanner.textContent = `⚠️ Đã ghép đủ ${meta.total} mảnh nhưng mã kiểm tra CRC32 không khớp (${result.actualCrc} ≠ ${result.expectedCrc}).`;
          }
          dvResultBanner.classList.remove('hidden');
        } catch (err) {
          dvResultBanner.className = 'status-banner error';
          dvResultBanner.textContent = `❌ Lỗi ghép/giải nén dữ liệu: ${err.message}`;
          dvResultBanner.classList.remove('hidden');
        }
      } else if (stoppedOnMissing) {
        const missList = stoppedOnMissing.missing.slice(0, 15).join(', ') + (stoppedOnMissing.missing.length > 15 ? '...' : '');
        dvStatusBadge.className = 'badge warning';
        dvStatusBadge.textContent = `Dừng sớm • Thiếu mảnh`;
        dvStatusBadge.classList.remove('hidden');
        dvResultBanner.className = 'status-banner error';
        dvResultBanner.textContent = `⏹ Đã tự động dừng tại ${stoppedOnMissing.time.toFixed(1)}s: phát hiện nhảy từ khung ${stoppedOnMissing.from} → ${stoppedOnMissing.to} (bỏ sót mảnh: ${missList}). Hãy tăng "Tần suất quét (Sample FPS)" hoặc kiểm tra lại video tại đoạn này.`;
        dvResultBanner.classList.remove('hidden');
      } else {
        const missing = [];
        for (let i = 1; i <= meta.total; i++) {
          if (!chunks.has(i)) missing.push(i);
        }
        dvStatusBadge.className = 'badge warning';
        dvStatusBadge.textContent = `Thiếu ${missing.length} mảnh`;
        dvStatusBadge.classList.remove('hidden');
        dvResultBanner.className = 'status-banner warning';
        dvResultBanner.textContent = `⚠️ Mới thu được ${chunks.size}/${meta.total} mảnh. Còn thiếu mảnh: ${missing.slice(0, 15).join(', ')}${missing.length > 15 ? '...' : ''}. Hãy thử tăng "Tần suất quét" lên 15–20 FPS rồi quét lại.`;
        dvResultBanner.classList.remove('hidden');
      }
    } else if (plainQRs.size > 0) {
      const combined = Array.from(plainQRs).join('\n\n---\n\n');
      dvOutputText.value = combined;
      dvCopyBtn.disabled = false;
      dvDownloadBtn.disabled = false;
      dvStatusBadge.className = 'badge';
      dvStatusBadge.textContent = `${plainQRs.size} QR thường`;
      dvStatusBadge.classList.remove('hidden');
      dvResultBanner.className = 'status-banner success';
      dvResultBanner.textContent = `✅ Phát hiện ${plainQRs.size} mã QR thông thường (không thuộc chuỗi QRV1) trong video.`;
      dvResultBanner.classList.remove('hidden');
    } else {
      dvResultBanner.className = 'status-banner error';
      dvResultBanner.textContent = '❌ Không phát hiện mã QR nào trong video. Hãy đảm bảo QR rõ nét, có viền trắng xung quanh hoặc tăng Tần suất quét.';
      dvResultBanner.classList.remove('hidden');
    }

    dvScanning = false;
    dvStartBtn.classList.remove('hidden');
    dvStopBtn.classList.add('hidden');
  });

  dvCopyBtn.addEventListener('click', async () => {
    if (!dvOutputText.value) return;
    await navigator.clipboard.writeText(dvOutputText.value);
    showToast('Đã copy toàn bộ văn bản!');
  });

  dvDownloadBtn.addEventListener('click', () => {
    if (!dvOutputText.value) return;
    const blob = new Blob([dvOutputText.value], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `decoded-qr-video-${Date.now()}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  });

  // =========================================================================
  // TAB 3: STANDARD QR IMAGE (AUTO-GRID GENERATE & MULTI-QR DECODE)
  // =========================================================================
  const sqStageCard = document.getElementById('sq-stage-card');
  const sqGridBadge = document.getElementById('sq-grid-badge');
  const sqFullscreenBtn = document.getElementById('sq-fullscreen-btn');
  const sqTextInput = document.getElementById('sq-text-input');
  const sqClearBtn = document.getElementById('sq-clear-btn');
  const sqSize = document.getElementById('sq-size');
  const sqChunkSize = document.getElementById('sq-chunk-size');
  const sqEcLevel = document.getElementById('sq-ec-level');
  const sqAutoGrid = document.getElementById('sq-auto-grid');
  const sqFgColor = document.getElementById('sq-fg-color');
  const sqBgColor = document.getElementById('sq-bg-color');
  const sqCanvas = document.getElementById('sq-canvas');
  const sqStage = sqCanvas.parentElement;
  const sqGenWarning = document.getElementById('sq-gen-warning');
  const sqDownloadBtn = document.getElementById('sq-download-btn');
  const sqCopyImgBtn = document.getElementById('sq-copy-img-btn');

  let sqRenderSeq = 0;

  function pickAutoGridDims(count) {
    if (count <= 1) return { cols: 1, rows: 1 };
    if (count === 2) return { cols: 2, rows: 1 };
    if (count === 3) return { cols: 3, rows: 1 };
    if (count === 4) return { cols: 2, rows: 2 };
    if (count <= 6) return { cols: 3, rows: 2 };
    if (count <= 8) return { cols: 4, rows: 2 };
    if (count === 9) return { cols: 3, rows: 3 };
    if (count === 10) return { cols: 5, rows: 2 };
    if (count <= 12) return { cols: 4, rows: 3 };
    return { cols: 5, rows: Math.ceil(count / 5) };
  }

  async function renderStandardQR() {
    const seq = ++sqRenderSeq;
    const text = sqTextInput.value;
    sqGenWarning.classList.add('hidden');

    if (!text) {
      sqStage.classList.remove('has-qr');
      sqGridBadge.classList.add('hidden');
      sqFullscreenBtn.disabled = true;
      sqDownloadBtn.disabled = true;
      sqCopyImgBtn.disabled = true;
      return;
    }

    const baseSize = Number(sqSize.value) || 768;
    const chunkSize = Number(sqChunkSize.value) || 550;
    const ecLevel = sqEcLevel.value;
    const fgColor = sqFgColor.value;
    const bgColor = sqBgColor.value;
    const autoGrid = sqAutoGrid.checked;
    const utf8Bytes = new TextEncoder().encode(text).length;

    // Short text (or auto-grid disabled): render standard 1x1 QR readable by any phone
    if (!autoGrid || utf8Bytes <= chunkSize) {
      try {
        Protocol.renderQRToCanvas(sqCanvas, text, {
          size: baseSize,
          ecLevel,
          fgColor,
          bgColor,
          quietZone: 4
        });
        sqStage.classList.add('has-qr');
        sqGridBadge.textContent = `QR đơn • ${formatBytes(utf8Bytes)}`;
        sqGridBadge.classList.remove('hidden');
        sqFullscreenBtn.disabled = false;
        sqDownloadBtn.disabled = false;
        sqCopyImgBtn.disabled = false;
        return;
      } catch (err) {
        if (!autoGrid) {
          sqStage.classList.remove('has-qr');
          sqGridBadge.classList.add('hidden');
          sqFullscreenBtn.disabled = true;
          sqDownloadBtn.disabled = true;
          sqCopyImgBtn.disabled = true;
          sqGenWarning.textContent = '⚠️ Nội dung quá dài cho 1 mã QR đơn! Hãy bật "Tự chia lưới khi dài" hoặc dùng tab Tạo QR Video.';
          sqGenWarning.classList.remove('hidden');
          return;
        }
      }
    }

    // Long text with Auto Grid ON: encode into QRV1 chunks and render as 1 single Grid image
    try {
      const encoded = await Protocol.encodeTextToFrames(text, {
        chunkSize,
        useGzip: true
      });
      if (seq !== sqRenderSeq) return; // stale async render

      const count = encoded.total;
      const { cols, rows } = pickAutoGridDims(count);
      const gridSize = Math.max(baseSize, Math.min(1920, cols * 340));
      const footerText = count > 1
        ? `GRID ${cols}×${rows} (${count} MẢNH)   •   ID: ${encoded.sessionId}`
        : `ID: ${encoded.sessionId}`;

      Protocol.renderQRGridToCanvas(sqCanvas, encoded.frames, {
        cols,
        rows,
        size: gridSize,
        ecLevel,
        fgColor,
        bgColor,
        quietZone: 4,
        footerText
      });

      const compText = encoded.compressed
        ? `Gzip ${formatBytes(encoded.rawByteLength)} → ${formatBytes(encoded.payloadByteLength)}`
        : formatBytes(encoded.rawByteLength);
      sqGridBadge.textContent = count > 1
        ? `Lưới ${cols}×${rows} • ${count} mảnh • ${compText}`
        : `QR nén (1 mảnh) • ${compText}`;
      sqGridBadge.classList.remove('hidden');

      if (count > 15) {
        sqGenWarning.textContent = `⚠️ Nội dung tạo ra ${count} mảnh (${cols}×${rows}), ảnh sẽ khá nhiều ô — nếu quét khó bạn nên chuyển sang tab "Tạo QR Video".`;
        sqGenWarning.classList.remove('hidden');
      }

      sqStage.classList.add('has-qr');
      sqFullscreenBtn.disabled = false;
      sqDownloadBtn.disabled = false;
      sqCopyImgBtn.disabled = false;
    } catch (err) {
      sqStage.classList.remove('has-qr');
      sqGridBadge.classList.add('hidden');
      sqFullscreenBtn.disabled = true;
      sqDownloadBtn.disabled = true;
      sqCopyImgBtn.disabled = true;
      sqGenWarning.textContent = `❌ Lỗi tạo QR lưới: ${err.message}`;
      sqGenWarning.classList.remove('hidden');
    }
  }

  [sqTextInput, sqSize, sqChunkSize, sqEcLevel, sqAutoGrid, sqFgColor, sqBgColor].forEach((el) => {
    el.addEventListener('input', renderStandardQR);
    el.addEventListener('change', renderStandardQR);
  });

  sqFullscreenBtn.addEventListener('click', async () => {
    if (!document.fullscreenElement) {
      await sqStageCard.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  });

  sqClearBtn.addEventListener('click', () => {
    sqTextInput.value = '';
    renderStandardQR();
  });

  sqDownloadBtn.addEventListener('click', () => {
    const link = document.createElement('a');
    link.download = `qr-code-${Date.now()}.png`;
    link.href = sqCanvas.toDataURL('image/png');
    link.click();
    showToast('Đã tải ảnh QR PNG!');
  });

  sqCopyImgBtn.addEventListener('click', () => {
    sqCanvas.toBlob(async (blob) => {
      if (!blob) return;
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        showToast('Đã copy ảnh QR vào Clipboard!');
      } catch (err) {
        showToast('Không thể copy ảnh (hãy dùng nút Tải ảnh PNG).');
      }
    }, 'image/png');
  });

  // Decode Standard QR Image (supports both single QR and multi-QR Grid images!)
  const sqDropzone = document.getElementById('sq-dropzone');
  const sqFileInput = document.getElementById('sq-file-input');
  const sqDecodeClearBtn = document.getElementById('sq-decode-clear-btn');
  const sqPreviewWrap = document.getElementById('sq-preview-wrap');
  const sqPreviewImg = document.getElementById('sq-preview-img');
  const sqDecodeStatus = document.getElementById('sq-decode-status');
  const sqDecodeOutput = document.getElementById('sq-decode-output');
  const sqDecodeCopyBtn = document.getElementById('sq-decode-copy-btn');
  const sqDecodeDownloadBtn = document.getElementById('sq-decode-download-btn');
  const sqOpenUrlBtn = document.getElementById('sq-open-url-btn');

  const sqImgCanvas = document.createElement('canvas');
  const sqImgWorkCanvas = document.createElement('canvas');

  async function decodeImageFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      showToast('Vui lòng chọn file ảnh hợp lệ!');
      return;
    }

    const url = URL.createObjectURL(file);
    sqPreviewImg.src = url;
    sqPreviewWrap.classList.remove('hidden');
    sqOpenUrlBtn.classList.add('hidden');
    sqDecodeStatus.className = 'status-banner';
    sqDecodeStatus.textContent = '🔍 Đang giải mã ảnh QR...';
    sqDecodeStatus.classList.remove('hidden');

    const img = new Image();
    img.onload = async () => {
      sqImgCanvas.width = img.naturalWidth;
      sqImgCanvas.height = img.naturalHeight;
      const ctx = sqImgCanvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);

      const rawList = await Protocol.decodeAllQRsFromCanvas(sqImgCanvas, sqImgWorkCanvas);
      URL.revokeObjectURL(url);

      if (rawList.length === 0) {
        sqDecodeOutput.value = '';
        sqDecodeCopyBtn.disabled = true;
        sqDecodeDownloadBtn.disabled = true;
        sqDecodeStatus.className = 'status-banner error';
        sqDecodeStatus.textContent = '❌ Không tìm thấy mã QR hợp lệ trong ảnh này.';
        return;
      }

      // Check if image contains QRV1 grid frames
      const sessions = new Map();
      const plainQRs = [];
      for (const raw of rawList) {
        const parsed = Protocol.parseFrame(raw);
        if (parsed) {
          let sess = sessions.get(parsed.sessionId);
          if (!sess) {
            sess = {
              meta: {
                sessionId: parsed.sessionId,
                total: parsed.total,
                flag: parsed.flag,
                crc: parsed.crc
              },
              chunks: new Map()
            };
            sessions.set(parsed.sessionId, sess);
          }
          sess.chunks.set(parsed.index, parsed.data);
        } else {
          plainQRs.push(raw);
        }
      }

      if (sessions.size > 0) {
        // Pick the most complete QRV1 session in the image
        let bestSess = null;
        for (const sess of sessions.values()) {
          if (!bestSess || sess.chunks.size > bestSess.chunks.size) bestSess = sess;
        }
        const { meta, chunks } = bestSess;
        if (chunks.size === meta.total) {
          try {
            const result = await Protocol.reassembleFrames(chunks, meta);
            sqDecodeOutput.value = result.text;
            sqDecodeCopyBtn.disabled = false;
            sqDecodeDownloadBtn.disabled = false;
            sqDecodeStatus.className = result.crcValid ? 'status-banner success' : 'status-banner warning';
            sqDecodeStatus.textContent = result.crcValid
              ? `✅ Giải mã lưới QR hoàn chỉnh (${meta.total}/${meta.total} mảnh • ${formatBytes(result.byteLength)} • CRC32 hợp lệ)!`
              : `⚠️ Đã ghép đủ ${meta.total}/${meta.total} mảnh nhưng CRC32 không khớp.`;
          } catch (err) {
            sqDecodeOutput.value = '';
            sqDecodeCopyBtn.disabled = true;
            sqDecodeDownloadBtn.disabled = true;
            sqDecodeStatus.className = 'status-banner error';
            sqDecodeStatus.textContent = `❌ Lỗi ghép dữ liệu lưới QR: ${err.message}`;
          }
        } else {
          const missing = [];
          for (let i = 1; i <= meta.total; i++) {
            if (!chunks.has(i)) missing.push(i);
          }
          sqDecodeOutput.value = '';
          sqDecodeCopyBtn.disabled = true;
          sqDecodeDownloadBtn.disabled = true;
          sqDecodeStatus.className = 'status-banner warning';
          sqDecodeStatus.textContent = `⚠️ Mới đọc được ${chunks.size}/${meta.total} mảnh QR (thiếu mảnh: ${missing.join(', ')}). Hãy chụp ảnh rõ nét hơn hoặc bật Toàn màn hình trước khi chụp.`;
        }
        return;
      }

      // Standard plain QR(s)
      const combined = plainQRs.join('\n\n---\n\n');
      sqDecodeOutput.value = combined;
      sqDecodeCopyBtn.disabled = false;
      sqDecodeDownloadBtn.disabled = false;
      sqDecodeStatus.className = 'status-banner success';
      sqDecodeStatus.textContent = plainQRs.length > 1
        ? `✅ Giải mã thành công ${plainQRs.length} mã QR trong ảnh!`
        : '✅ Giải mã ảnh QR thành công!';

      if (plainQRs.length === 1 && /^https?:\/\/\S+$/i.test(combined.trim())) {
        sqOpenUrlBtn.href = combined.trim();
        sqOpenUrlBtn.classList.remove('hidden');
      }
    };
    img.src = url;
  }

  sqDropzone.addEventListener('click', () => sqFileInput.click());
  sqFileInput.addEventListener('change', (e) => {
    if (e.target.files[0]) decodeImageFile(e.target.files[0]);
    sqFileInput.value = '';
  });

  sqDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    sqDropzone.classList.add('dragover');
  });
  sqDropzone.addEventListener('dragleave', () => sqDropzone.classList.remove('dragover'));
  sqDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    sqDropzone.classList.remove('dragover');
    if (e.dataTransfer.files[0]) decodeImageFile(e.dataTransfer.files[0]);
  });

  // Paste image from Clipboard (Ctrl+V) when on Standard QR tab
  window.addEventListener('paste', (e) => {
    if (activeTab !== 'standard-qr') return;
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          decodeImageFile(file);
          showToast('Đã nhận ảnh từ Clipboard!');
          break;
        }
      }
    }
  });

  sqDecodeClearBtn.addEventListener('click', () => {
    sqPreviewWrap.classList.add('hidden');
    sqPreviewImg.removeAttribute('src');
    sqDecodeStatus.classList.add('hidden');
    sqDecodeOutput.value = '';
    sqDecodeCopyBtn.disabled = true;
    sqDecodeDownloadBtn.disabled = true;
    sqOpenUrlBtn.classList.add('hidden');
  });

  sqDecodeCopyBtn.addEventListener('click', async () => {
    if (!sqDecodeOutput.value) return;
    await navigator.clipboard.writeText(sqDecodeOutput.value);
    showToast('Đã copy nội dung QR!');
  });

  sqDecodeDownloadBtn.addEventListener('click', () => {
    if (!sqDecodeOutput.value) return;
    const blob = new Blob([sqDecodeOutput.value], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `decoded-qr-${Date.now()}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  });
})();
