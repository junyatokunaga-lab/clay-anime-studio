import { CLAY_PRESETS, ClaymationEngine, ProceduralDemoSource } from './clay-engine.js';
import { Mp4Muxer, pickVideoEncoderConfig, encodeAudioIntoMuxer } from './mp4-muxer.js';
import { VideoStabilizer } from './stabilizer.js';

const $ = (id) => document.getElementById(id);

const els = {
  uploadPanel: $('upload-panel'),
  previewPanel: $('preview-panel'),
  resultPanel: $('result-panel'),
  dropzone: $('dropzone'),
  fileInput: $('file-input'),
  btnPickFile: $('btn-pick-file'),
  btnLoadDemo: $('btn-load-demo'),
  btnLoadShakyDemo: $('btn-load-shaky-demo'),
  uploadError: $('upload-error'),

  sourceVideo: $('source-video'),
  previewCanvas: $('preview-canvas'),
  canvasViewport: $('canvas-viewport'),
  splitHandle: $('split-handle'),
  pillLeft: $('pill-left'),
  pillRight: $('pill-right'),
  btnPlayPause: $('btn-play-pause'),
  iconPlay: $('icon-play'),
  iconPause: $('icon-pause'),
  timelineSlider: $('timeline-slider'),
  timecodeLabel: $('timecode-label'),
  sourceChips: $('source-chips'),
  liveFpsChip: $('live-fps-chip'),
  btnChangeVideo: $('btn-change-video'),

  convertProgressBox: $('convert-progress-box'),
  progressStage: $('progress-stage'),
  progressPercent: $('progress-percent'),
  progressFill: $('progress-fill'),
  progressDetail: $('progress-detail'),
  btnCancelConvert: $('btn-cancel-convert'),
  convertError: $('convert-error'),

  resultVideo: $('result-video'),
  resultMeta: $('result-meta'),
  deletedSummary: $('deleted-summary'),
  btnDownloadMp4: $('btn-download-mp4'),
  btnWipeAll: $('btn-wipe-all'),

  levelList: $('level-list'),
  activeLevelBadge: $('active-level-badge'),
  activeStyleBadge: $('active-style-badge'),
  btnResetLevel: $('btn-reset-level'),

  cardStabilize: $('card-stabilize'),
  chkStabilize: $('chk-stabilize'),
  sliderStabilize: $('slider-stabilize'),
  valStabilize: $('val-stabilize'),
  selectStabilizeMode: $('select-stabilize-mode'),
  chkStabilizeZoom: $('chk-stabilize-zoom'),
  chkStabilizeSuppressJitter: $('chk-stabilize-suppress-jitter'),
  btnAnalyzeStabilize: $('btn-analyze-stabilize'),
  stabilizeStats: $('stabilize-stats'),

  cardGrayscale: $('card-grayscale'),
  chkGrayscale: $('chk-grayscale'),
  sliderGrayscale: $('slider-grayscale'),
  valGrayscale: $('val-grayscale'),

  cardLineArt: $('card-lineart'),
  chkLineArt: $('chk-lineart'),
  sliderLineArt: $('slider-lineart'),
  valLineArt: $('val-lineart'),

  sliders: {
    fps: $('slider-fps'),
    sculpt: $('slider-sculpt'),
    texture: $('slider-texture'),
    relief: $('slider-relief'),
    color: $('slider-color'),
    jitter: $('slider-jitter'),
    miniature: $('slider-miniature'),
  },
  vals: {
    fps: $('val-fps'),
    sculpt: $('val-sculpt'),
    texture: $('val-texture'),
    relief: $('val-relief'),
    color: $('val-color'),
    jitter: $('val-jitter'),
    miniature: $('val-miniature'),
  },

  selectResolution: $('select-resolution'),
  chkAudio: $('chk-audio'),
  chkWipeAfterDownload: $('chk-wipe-after-download'),
  btnConvert: $('btn-convert'),
  auditLog: $('audit-log'),
};

const state = {
  sourceType: null, // 'file' | 'demo' | null
  sourceFile: null,
  sourceObjectUrl: null,
  sourceName: '',
  sourceWidth: 0,
  sourceHeight: 0,
  sourceDuration: 0,
  demoSource: null,

  selectedLevelId: 3,
  isCustomTuned: false,
  params: {
    ...CLAY_PRESETS[2].params,
    stabilizeEnabled: false,
    stabilizeLevel: 90,
    stabilizeMode: 'smooth',
    stabilizeAutoZoom: true,
    stabilizeSuppressJitter: true,
    grayscaleEnabled: false,
    grayscaleLevel: 100,
    lineArtEnabled: false,
    lineArtLevel: 75,
  },

  stabilizeTransforms: [],
  stabilizeAnalyzedFps: 0,
  stabilizeStats: null,
  isAnalyzingStab: false,

  compareMode: 1, // 1=split, 0=clay, 2=orig
  splitPos: 0.5,
  isPlaying: false,
  demoTime: 0,
  lastRafMs: 0,
  rafId: null,
  lastRenderedStopFrame: -1,

  isConverting: false,
  cancelRequested: false,

  outputBlob: null,
  outputObjectUrl: null,
  outputFilename: 'clay-anime.mp4',
};

const previewEngine = new ClaymationEngine(els.previewCanvas);
const stabilizer = new VideoStabilizer();

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function addAudit(message, kind = 'normal') {
  const now = new Date();
  const ts = now.toTimeString().slice(0, 8);
  const row = document.createElement('div');
  row.className = `audit-item${kind === 'deleted' ? ' is-deleted' : kind === 'warn' ? ' is-warn' : ''}`;
  row.innerHTML = `<span class="audit-time">[${ts}]</span><span></span>`;
  row.lastChild.textContent = message;
  els.auditLog.prepend(row);
}

function showError(targetEl, msg) {
  if (!msg) {
    targetEl.classList.add('hidden');
    targetEl.textContent = '';
  } else {
    targetEl.textContent = msg;
    targetEl.classList.remove('hidden');
  }
}

/* ---------- Level Presets & Sliders ---------- */
function renderLevelCards() {
  els.levelList.innerHTML = '';
  for (const preset of CLAY_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `level-card${preset.id === state.selectedLevelId ? ' is-selected' : ''}`;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(preset.id === state.selectedLevelId));
    btn.dataset.levelId = String(preset.id);

    const dots = Array.from({ length: 5 }, (_, i) => `<span class="${i < preset.id ? 'on' : ''}"></span>`).join('');
    btn.innerHTML = `
      <div class="level-dots" aria-hidden="true">${dots}</div>
      <div>
        <div class="level-title">
          ${preset.name}
          ${preset.recommended ? '<span class="level-tag">おすすめ</span>' : ''}
        </div>
        <div class="level-desc">${preset.subtitle}</div>
      </div>
      <div class="level-fps">${preset.params.fps} fps</div>
    `;
    btn.addEventListener('click', () => selectLevel(preset.id));
    els.levelList.appendChild(btn);
  }
}

function getLineArtStageLabel(level) {
  if (level <= 35) return `輪郭強調 ${level}%`;
  if (level <= 75) return `淡彩スケッチ ${level}%`;
  return `本格線画 ${level}%`;
}

function getGrayscaleStageLabel(level) {
  if (level === 0) return '0%';
  if (level <= 40) return `淡いモノクロ ${level}%`;
  if (level <= 80) return `ヴィンテージ ${level}%`;
  return `完全モノクロ ${level}%`;
}

function getStabilizeStageLabel(level, mode) {
  if (mode === 'lock') return `三脚ロック ${level}%`;
  if (level <= 40) return `軽め補正 ${level}%`;
  if (level <= 75) return `強力補正 ${level}%`;
  return `超強力補正 ${level}%`;
}

function recomputeStabilizeTransforms() {
  if (!stabilizer.analyzed || !state.params.stabilizeEnabled || state.params.stabilizeLevel <= 0) {
    state.stabilizeTransforms = [];
    state.stabilizeStats = null;
    els.stabilizeStats.classList.add('hidden');
    return;
  }
  const solved = stabilizer.solveTransforms({
    strength: state.params.stabilizeLevel,
    mode: state.params.stabilizeMode,
    autoZoom: state.params.stabilizeAutoZoom,
  });
  state.stabilizeTransforms = solved.transforms;
  state.stabilizeStats = solved.stats;

  const st = solved.stats;
  els.stabilizeStats.textContent =
    `ブレ低減: ${st.reductionPct}%（平均 ${st.avgBeforePx}px → ${st.residualPx}px / 最大ブレ ${st.maxShakePx}px）・自動ズーム ${st.autoZoom}x`;
  els.stabilizeStats.classList.remove('hidden');
}

function getPreviewStabilizeTransform(t) {
  if (!state.params.stabilizeEnabled || !stabilizer.analyzed || state.stabilizeTransforms.length === 0) {
    return null;
  }
  const fps = state.stabilizeAnalyzedFps || state.params.fps;
  const idx = Math.min(state.stabilizeTransforms.length - 1, Math.max(0, Math.floor(t * fps)));
  return state.stabilizeTransforms[idx];
}

function syncStyleOptionsUI() {
  const sOn = Boolean(state.params.stabilizeEnabled);
  const sLv = state.params.stabilizeLevel;
  const sMode = state.params.stabilizeMode;
  els.chkStabilize.checked = sOn;
  els.sliderStabilize.value = String(sLv);
  els.selectStabilizeMode.value = sMode;
  els.chkStabilizeZoom.checked = state.params.stabilizeAutoZoom;
  els.chkStabilizeSuppressJitter.checked = state.params.stabilizeSuppressJitter;
  els.cardStabilize.classList.toggle('is-enabled', sOn);
  els.valStabilize.textContent = sOn ? getStabilizeStageLabel(sLv, sMode) : 'OFF';
  els.btnAnalyzeStabilize.disabled = !state.sourceType || state.isConverting || state.isAnalyzingStab;
  if (!state.isAnalyzingStab) {
    els.btnAnalyzeStabilize.textContent = stabilizer.analyzed
      ? '手振れを再解析してプレビュー更新'
      : '手振れを事前解析してプレビュー反映';
  }

  const gOn = Boolean(state.params.grayscaleEnabled);
  const gLv = state.params.grayscaleLevel;
  els.chkGrayscale.checked = gOn;
  els.sliderGrayscale.value = String(gLv);
  els.cardGrayscale.classList.toggle('is-enabled', gOn);
  els.valGrayscale.textContent = gOn ? getGrayscaleStageLabel(gLv) : 'OFF';

  const lOn = Boolean(state.params.lineArtEnabled);
  const lLv = state.params.lineArtLevel;
  els.chkLineArt.checked = lOn;
  els.sliderLineArt.value = String(lLv);
  els.cardLineArt.classList.toggle('is-enabled', lOn);
  els.valLineArt.textContent = lOn ? getLineArtStageLabel(lLv) : 'OFF';

  const activeLabels = [];
  if (sOn) activeLabels.push(sMode === 'lock' ? `三脚ロック${sLv}%` : `手振れ補正${sLv}%`);
  if (gOn) activeLabels.push(`モノクロ${gLv}%`);
  if (lOn) activeLabels.push(`線画${lLv}%`);
  els.activeStyleBadge.textContent = activeLabels.length > 0 ? activeLabels.join(' + ') : '通常カラー';

  if (state.compareMode !== 2) {
    els.pillRight.textContent = activeLabels.length > 0 ? `クレイ（${activeLabels.join('・')}）` : 'クレイアニメ調';
  }
}

function syncSlidersUI() {
  for (const key of Object.keys(els.sliders)) {
    const v = state.params[key];
    els.sliders[key].value = String(v);
    els.vals[key].textContent = key === 'fps' ? `${v} fps` : `${v}%`;
  }
  els.liveFpsChip.textContent = `コマ撮り: ${state.params.fps} fps`;
  const preset = CLAY_PRESETS.find((p) => p.id === state.selectedLevelId);
  els.activeLevelBadge.textContent = state.isCustomTuned
    ? `${preset ? preset.shortName : 'カスタム'}（調整済）`
    : (preset ? preset.name : 'カスタム');
  syncStyleOptionsUI();
}

function selectLevel(levelId) {
  const preset = CLAY_PRESETS.find((p) => p.id === levelId);
  if (!preset) return;
  state.selectedLevelId = levelId;
  state.isCustomTuned = false;
  state.params = {
    ...preset.params,
    stabilizeEnabled: state.params.stabilizeEnabled,
    stabilizeLevel: state.params.stabilizeLevel,
    stabilizeMode: state.params.stabilizeMode,
    stabilizeAutoZoom: state.params.stabilizeAutoZoom,
    stabilizeSuppressJitter: state.params.stabilizeSuppressJitter,
    grayscaleEnabled: state.params.grayscaleEnabled,
    grayscaleLevel: state.params.grayscaleLevel,
    lineArtEnabled: state.params.lineArtEnabled,
    lineArtLevel: state.params.lineArtLevel,
  };
  renderLevelCards();
  syncSlidersUI();
  renderCurrentPreviewFrame(true);
}

for (const [key, slider] of Object.entries(els.sliders)) {
  slider.addEventListener('input', () => {
    state.params[key] = Number(slider.value);
    state.isCustomTuned = true;
    syncSlidersUI();
    renderCurrentPreviewFrame(true);
  });
}

els.chkStabilize.addEventListener('change', () => {
  state.params.stabilizeEnabled = els.chkStabilize.checked;
  recomputeStabilizeTransforms();
  syncStyleOptionsUI();
  renderCurrentPreviewFrame(true);
});

els.sliderStabilize.addEventListener('input', () => {
  const v = Number(els.sliderStabilize.value);
  state.params.stabilizeLevel = v;
  if (!state.params.stabilizeEnabled && v > 0) {
    state.params.stabilizeEnabled = true;
  }
  recomputeStabilizeTransforms();
  syncStyleOptionsUI();
  renderCurrentPreviewFrame(true);
});

els.selectStabilizeMode.addEventListener('change', () => {
  state.params.stabilizeMode = els.selectStabilizeMode.value;
  if (!state.params.stabilizeEnabled) state.params.stabilizeEnabled = true;
  recomputeStabilizeTransforms();
  syncStyleOptionsUI();
  renderCurrentPreviewFrame(true);
});

els.chkStabilizeZoom.addEventListener('change', () => {
  state.params.stabilizeAutoZoom = els.chkStabilizeZoom.checked;
  recomputeStabilizeTransforms();
  renderCurrentPreviewFrame(true);
});

els.chkStabilizeSuppressJitter.addEventListener('change', () => {
  state.params.stabilizeSuppressJitter = els.chkStabilizeSuppressJitter.checked;
  renderCurrentPreviewFrame(true);
});

els.chkGrayscale.addEventListener('change', () => {
  state.params.grayscaleEnabled = els.chkGrayscale.checked;
  syncStyleOptionsUI();
  renderCurrentPreviewFrame(true);
});

els.sliderGrayscale.addEventListener('input', () => {
  const v = Number(els.sliderGrayscale.value);
  state.params.grayscaleLevel = v;
  if (!state.params.grayscaleEnabled && v > 0) {
    state.params.grayscaleEnabled = true;
  }
  syncStyleOptionsUI();
  renderCurrentPreviewFrame(true);
});

els.chkLineArt.addEventListener('change', () => {
  state.params.lineArtEnabled = els.chkLineArt.checked;
  syncStyleOptionsUI();
  renderCurrentPreviewFrame(true);
});

els.sliderLineArt.addEventListener('input', () => {
  const v = Number(els.sliderLineArt.value);
  state.params.lineArtLevel = v;
  if (!state.params.lineArtEnabled && v > 0) {
    state.params.lineArtEnabled = true;
  }
  syncStyleOptionsUI();
  renderCurrentPreviewFrame(true);
});

els.btnResetLevel.addEventListener('click', () => selectLevel(state.selectedLevelId));

/* ---------- Compare Mode & Split Handle ---------- */
function updateCompareMode(mode) {
  state.compareMode = mode;
  document.querySelectorAll('.segmented button').forEach((b) => {
    b.classList.toggle('is-active', Number(b.dataset.mode) === mode);
  });
  const isSplit = mode === 1;
  els.splitHandle.classList.toggle('hidden', !isSplit);
  els.pillLeft.classList.toggle('hidden', mode === 0);
  els.pillRight.classList.toggle('hidden', mode === 2);
  if (mode === 1) {
    els.pillLeft.textContent = '元動画';
  } else if (mode === 2) {
    els.pillLeft.textContent = '元動画';
  }
  syncStyleOptionsUI();
  renderCurrentPreviewFrame(true);
}

document.querySelectorAll('.segmented button').forEach((btn) => {
  btn.addEventListener('click', () => updateCompareMode(Number(btn.dataset.mode)));
});

let draggingSplit = false;
function setSplitFromPointer(clientX) {
  const rect = els.canvasViewport.getBoundingClientRect();
  if (rect.width <= 0) return;
  const ratio = Math.min(0.95, Math.max(0.05, (clientX - rect.left) / rect.width));
  state.splitPos = ratio;
  els.splitHandle.style.left = `${ratio * 100}%`;
  els.splitHandle.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  renderCurrentPreviewFrame(true);
}

els.splitHandle.addEventListener('pointerdown', (e) => {
  draggingSplit = true;
  els.splitHandle.setPointerCapture(e.pointerId);
  setSplitFromPointer(e.clientX);
});

window.addEventListener('pointermove', (e) => {
  if (!draggingSplit) return;
  setSplitFromPointer(e.clientX);
});

window.addEventListener('pointerup', () => {
  draggingSplit = false;
});

/* ---------- Video Loading & Preview Loop ---------- */
function stopPreviewLoop() {
  state.isPlaying = false;
  if (state.rafId != null) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  if (state.sourceType === 'file') {
    els.sourceVideo.pause();
  }
  els.iconPlay.classList.remove('hidden');
  els.iconPause.classList.add('hidden');
}

function getCurrentTime() {
  if (state.sourceType === 'file') return els.sourceVideo.currentTime || 0;
  if (state.sourceType === 'demo') return state.demoTime;
  return 0;
}

function renderCurrentPreviewFrame(force = false) {
  if (!state.sourceType) return;
  const t = getCurrentTime();
  const stopFrame = Math.floor(t * state.params.fps);

  // Stop-motion cadence: during playback only re-render when stepping to next stop-motion frame
  if (!force && state.isPlaying && stopFrame === state.lastRenderedStopFrame) {
    return;
  }
  state.lastRenderedStopFrame = stopFrame;

  const targetT = Math.min(state.sourceDuration, stopFrame / state.params.fps);
  let frameSource = null;

  if (state.sourceType === 'demo' && state.demoSource) {
    frameSource = state.demoSource.renderAt(state.isPlaying ? targetT : t);
  } else if (state.sourceType === 'file' && els.sourceVideo.readyState >= 2) {
    frameSource = els.sourceVideo;
  }

  if (frameSource) {
    previewEngine.render(frameSource, state.params, stopFrame, {
      compareMode: state.compareMode,
      splitPos: state.splitPos,
      stabilizeTransform: getPreviewStabilizeTransform(state.isPlaying ? targetT : t),
    });
  }

  const ratio = state.sourceDuration > 0 ? Math.min(1, t / state.sourceDuration) : 0;
  els.timelineSlider.value = String(Math.round(ratio * 1000));
  els.timecodeLabel.textContent = `${formatTime(t)} / ${formatTime(state.sourceDuration)}`;
}

function previewTick(nowMs) {
  if (!state.isPlaying) return;
  const dt = Math.min(0.1, Math.max(0, (nowMs - state.lastRafMs) / 1000));
  state.lastRafMs = nowMs;

  if (state.sourceType === 'demo') {
    state.demoTime = (state.demoTime + dt) % state.sourceDuration;
    renderCurrentPreviewFrame(false);
  } else if (state.sourceType === 'file') {
    if (els.sourceVideo.ended) {
      els.sourceVideo.currentTime = 0;
      els.sourceVideo.play().catch(() => {});
    }
    renderCurrentPreviewFrame(false);
  }

  state.rafId = requestAnimationFrame(previewTick);
}

function togglePlay() {
  if (!state.sourceType || state.isConverting) return;
  if (state.isPlaying) {
    stopPreviewLoop();
    renderCurrentPreviewFrame(true);
    return;
  }
  state.isPlaying = true;
  state.lastRafMs = performance.now();
  els.iconPlay.classList.add('hidden');
  els.iconPause.classList.remove('hidden');
  if (state.sourceType === 'file') {
    els.sourceVideo.play().catch(() => {});
  }
  state.rafId = requestAnimationFrame(previewTick);
}

els.btnPlayPause.addEventListener('click', togglePlay);

els.timelineSlider.addEventListener('input', () => {
  if (!state.sourceType || state.isConverting) return;
  const target = (Number(els.timelineSlider.value) / 1000) * state.sourceDuration;
  if (state.sourceType === 'demo') {
    state.demoTime = target;
    renderCurrentPreviewFrame(true);
  } else if (state.sourceType === 'file') {
    els.sourceVideo.currentTime = target;
  }
});

els.sourceVideo.addEventListener('seeked', () => {
  if (!state.isConverting && state.sourceType === 'file') {
    renderCurrentPreviewFrame(true);
  }
});

function computePreviewSize(srcW, srcH) {
  const maxDim = 960;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  return [Math.max(2, Math.round(srcW * scale) & ~1), Math.max(2, Math.round(srcH * scale) & ~1)];
}

function computeExportSize(srcW, srcH) {
  const maxShortOrLong = Number(els.selectResolution.value) || 720;
  // Cap longest edge to 16:9 equivalent (e.g. 720p -> 1280, 1080p -> 1920, 480p -> 854)
  const maxLong = maxShortOrLong === 1080 ? 1920 : maxShortOrLong === 480 ? 854 : 1280;
  const scale = Math.min(1, maxLong / Math.max(srcW, srcH), maxShortOrLong / Math.min(srcW, srcH));
  return [Math.max(2, Math.round(srcW * scale) & ~1), Math.max(2, Math.round(srcH * scale) & ~1)];
}

function updateSourceChips(items) {
  els.sourceChips.innerHTML = '';
  for (const text of items) {
    const span = document.createElement('span');
    span.className = 'chip';
    span.textContent = text;
    els.sourceChips.appendChild(span);
  }
}

async function loadVideoFile(file) {
  showError(els.uploadError, '');
  showError(els.convertError, '');
  if (!file || !file.type.startsWith('video/')) {
    showError(els.uploadError, '動画ファイル（MP4 / MOV / WebM 等）を選択してください。');
    return;
  }

  // Clear any prior source or output cleanly
  purgeUploadedVideo('新しい動画読み込みのため前の元データを破棄しました', true);
  purgeOutputData(true);

  const objectUrl = URL.createObjectURL(file);
  const v = els.sourceVideo;
  v.src = objectUrl;
  v.load();

  try {
    await new Promise((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error('この動画形式はお使いのブラウザで読み込めませんでした。MP4(H.264)またはWebM形式をお試しください。'));
      };
      const cleanup = () => {
        v.removeEventListener('loadeddata', onLoaded);
        v.removeEventListener('error', onErr);
      };
      v.addEventListener('loadeddata', onLoaded, { once: true });
      v.addEventListener('error', onErr, { once: true });
    });
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    v.removeAttribute('src');
    v.load();
    showError(els.uploadError, err.message);
    return;
  }

  state.sourceType = 'file';
  state.sourceFile = file;
  state.sourceObjectUrl = objectUrl;
  state.sourceName = file.name;
  state.sourceWidth = v.videoWidth || 640;
  state.sourceHeight = v.videoHeight || 360;
  state.sourceDuration = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 1;

  const [pw, ph] = computePreviewSize(state.sourceWidth, state.sourceHeight);
  previewEngine.resize(pw, ph);
  els.canvasViewport.style.aspectRatio = `${state.sourceWidth} / ${state.sourceHeight}`;

  updateSourceChips([
    file.name,
    `${state.sourceWidth}×${state.sourceHeight}`,
    `${state.sourceDuration.toFixed(1)}秒`,
    formatBytes(file.size),
  ]);

  els.uploadPanel.classList.add('hidden');
  els.resultPanel.classList.add('hidden');
  els.previewPanel.classList.remove('hidden');
  els.btnConvert.disabled = false;
  syncStyleOptionsUI();

  addAudit(`ローカルメモリに動画「${file.name}」(${formatBytes(file.size)})を読み込みました（外部送信なし）`);
  renderCurrentPreviewFrame(true);
  togglePlay();
}

async function runStabilizationPreviewAnalysis() {
  if (!state.sourceType || state.isConverting || state.isAnalyzingStab) return;
  const wasPlaying = state.isPlaying;
  stopPreviewLoop();

  state.isAnalyzingStab = true;
  state.params.stabilizeEnabled = true;
  els.btnConvert.disabled = true;
  els.btnChangeVideo.disabled = true;
  els.btnAnalyzeStabilize.disabled = true;
  els.btnAnalyzeStabilize.textContent = '手振れを解析中... 0%';
  syncStyleOptionsUI();

  const fps = state.params.fps;
  const totalFrames = Math.max(1, Math.floor(state.sourceDuration * fps));

  try {
    await stabilizer.analyze({
      frameCount: totalFrames,
      fps,
      width: state.sourceWidth,
      height: state.sourceHeight,
      getFrameAt: async (idx) => {
        const t = idx / fps;
        if (state.sourceType === 'demo' && state.demoSource) {
          return state.demoSource.renderAt(t);
        }
        await seekVideoSafe(els.sourceVideo, t);
        return els.sourceVideo;
      },
      onProgress: (p) => {
        els.btnAnalyzeStabilize.textContent = `手振れを解析中... ${Math.round(p * 100)}%`;
      },
    });
    state.stabilizeAnalyzedFps = fps;
    recomputeStabilizeTransforms();
    if (state.stabilizeStats) {
      addAudit(
        `手振れ事前解析が完了（ブレ低減 ${state.stabilizeStats.reductionPct}% / 平均 ${state.stabilizeStats.avgBeforePx}px → ${state.stabilizeStats.residualPx}px / 自動ズーム ${state.stabilizeStats.autoZoom}x）`,
      );
    }
  } catch (err) {
    if (err?.message !== '__CANCELLED__') {
      showError(els.convertError, `手振れ解析エラー: ${err?.message || String(err)}`);
    }
  } finally {
    state.isAnalyzingStab = false;
    els.btnConvert.disabled = !state.sourceType;
    els.btnChangeVideo.disabled = false;
    syncStyleOptionsUI();
    renderCurrentPreviewFrame(true);
    if (wasPlaying && state.sourceType) togglePlay();
  }
}

function loadDemoVideo({ shaky = false } = {}) {
  showError(els.uploadError, '');
  showError(els.convertError, '');
  purgeUploadedVideo(null, true);
  purgeOutputData(true);

  const demo = new ProceduralDemoSource(720, 406, 4.0, { shaky });
  state.sourceType = 'demo';
  state.demoSource = demo;
  state.sourceName = shaky ? 'demo_shaky_scene.mp4' : 'demo_clay_scene.mp4';
  state.sourceWidth = demo.width;
  state.sourceHeight = demo.height;
  state.sourceDuration = demo.duration;
  state.demoTime = 0;

  previewEngine.resize(demo.width, demo.height);
  els.canvasViewport.style.aspectRatio = `${demo.width} / ${demo.height}`;

  updateSourceChips([
    shaky ? '手振れデモ映像（強いブレ付き）' : 'デモ映像（プロシージャル）',
    `${demo.width}×${demo.height}`,
    `${demo.duration.toFixed(1)}秒`,
    'BGM付き',
  ]);

  els.uploadPanel.classList.add('hidden');
  els.resultPanel.classList.add('hidden');
  els.previewPanel.classList.remove('hidden');
  els.btnConvert.disabled = false;

  if (shaky) {
    state.params.stabilizeEnabled = true;
    state.params.stabilizeLevel = 90;
    syncStyleOptionsUI();
    addAudit('強い手振れ付きのデモ映像を生成しました。手振れ解析を自動実行してBefore/After比較します。');
    renderCurrentPreviewFrame(true);
    runStabilizationPreviewAnalysis().then(() => {
      if (state.sourceType && !state.isPlaying) togglePlay();
    });
  } else {
    syncStyleOptionsUI();
    addAudit('デモ映像（4秒・BGM付き）を生成しました。レベル変更でクレイ調の変化を比較できます。');
    renderCurrentPreviewFrame(true);
    togglePlay();
  }
}

/* ---------- Strict Automatic Data Deletion ---------- */
function purgeUploadedVideo(reason = '処理終了に伴いアップロード元動画を完全削除しました', silent = false) {
  const hadSource = Boolean(state.sourceType || state.sourceFile || state.sourceObjectUrl || state.demoSource);
  stopPreviewLoop();

  // 1. Detach HTMLVideoElement and flush decoded media buffers
  const v = els.sourceVideo;
  v.pause();
  v.removeAttribute('src');
  v.srcObject = null;
  v.load();

  // 2. Revoke Object URL immediately so browser can reclaim blob storage
  if (state.sourceObjectUrl) {
    URL.revokeObjectURL(state.sourceObjectUrl);
    state.sourceObjectUrl = null;
  }

  // 3. Clear file input and drop File object reference
  els.fileInput.value = '';
  const deletedName = state.sourceName;
  state.sourceFile = null;
  state.sourceName = '';
  state.sourceWidth = 0;
  state.sourceHeight = 0;
  state.sourceDuration = 0;

  // 4. Dispose demo canvas if active
  if (state.demoSource) {
    state.demoSource.dispose();
    state.demoSource = null;
  }

  // 5. Wipe stabilization motion trajectories & stats
  stabilizer.wipe();
  state.stabilizeTransforms = [];
  state.stabilizeAnalyzedFps = 0;
  state.stabilizeStats = null;
  els.stabilizeStats.classList.add('hidden');
  els.stabilizeStats.textContent = '';

  // 6. Purge GPU VRAM textures and clear preview canvas
  previewEngine.purgeGPUMemory();

  state.sourceType = null;
  els.btnConvert.disabled = true;
  syncStyleOptionsUI();

  if (hadSource && !silent) {
    const label = deletedName ? `「${deletedName}」` : '元動画';
    addAudit(`${reason}（${label}: File参照・ObjectURL・手振れ解析データ・GPUテクスチャ・デコードバッファを完全消去）`, 'deleted');
  }
}

function purgeOutputData(silent = false) {
  const hadOutput = Boolean(state.outputBlob || state.outputObjectUrl);
  els.resultVideo.pause();
  els.resultVideo.removeAttribute('src');
  els.resultVideo.load();

  if (state.outputObjectUrl) {
    URL.revokeObjectURL(state.outputObjectUrl);
    state.outputObjectUrl = null;
  }
  state.outputBlob = null;

  if (hadOutput && !silent) {
    addAudit('変換済みMP4の出力データもメモリから完全消去しました。', 'deleted');
  }
}

/* ---------- MP4 Conversion Pipeline ---------- */
function seekVideoSafe(video, timeSec) {
  return new Promise((resolve) => {
    const maxT = Math.max(0, (video.duration || 0) - 0.005);
    const clamped = Math.max(0, Math.min(timeSec, maxT));
    if (Math.abs(video.currentTime - clamped) < 0.0008 && video.readyState >= 2) {
      resolve();
      return;
    }
    let doneFlag = false;
    const finish = () => {
      if (doneFlag) return;
      doneFlag = true;
      clearTimeout(timer);
      video.removeEventListener('seeked', finish);
      video.removeEventListener('error', finish);
      resolve();
    };
    const timer = setTimeout(finish, 1800);
    video.addEventListener('seeked', finish, { once: true });
    video.addEventListener('error', finish, { once: true });
    video.currentTime = clamped;
  });
}

async function decodeSourceAudio() {
  if (!els.chkAudio.checked) return null;
  if (state.sourceType === 'demo' && state.demoSource) {
    return state.demoSource.createDemoAudioBuffer();
  }
  if (state.sourceType === 'file' && state.sourceFile) {
    let rawBuf = null;
    let audioCtx = null;
    try {
      rawBuf = await state.sourceFile.arrayBuffer();
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      audioCtx = new AudioCtx();
      const decoded = await audioCtx.decodeAudioData(rawBuf.slice(0));
      return decoded;
    } catch {
      return null;
    } finally {
      // Zero-fill raw uploaded file bytes immediately after decoding
      if (rawBuf) {
        new Uint8Array(rawBuf).fill(0);
        rawBuf = null;
      }
      if (audioCtx) {
        audioCtx.close().catch(() => {});
      }
    }
  }
  return null;
}

function setProgress(pct, stage, detail) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  els.progressPercent.textContent = `${clamped}%`;
  els.progressFill.style.width = `${clamped}%`;
  if (stage) els.progressStage.textContent = stage;
  if (detail) els.progressDetail.textContent = detail;
}

async function convertToClayMp4() {
  if (!state.sourceType || state.isConverting) return;

  showError(els.convertError, '');
  stopPreviewLoop();

  state.isConverting = true;
  state.cancelRequested = false;
  els.btnConvert.disabled = true;
  els.btnChangeVideo.disabled = true;
  els.convertProgressBox.classList.remove('hidden');
  setProgress(2, 'エンコーダを初期化中...', 'H.264 (MP4) 設定を確認しています');

  const fps = state.params.fps;
  const duration = state.sourceDuration;
  const [exportW, exportH] = computeExportSize(state.sourceWidth, state.sourceHeight);
  const totalFrames = Math.max(1, Math.floor(duration * fps));
  const frameDurationUs = Math.round(1_000_000 / fps);
  const baseName = (state.sourceName || 'video').replace(/\.[^.]+$/, '');
  const presetTag = `lv${state.selectedLevelId}`;
  const styleTags = [];
  const styleDesc = [];
  const useStab = Boolean(state.params.stabilizeEnabled && state.params.stabilizeLevel > 0);
  if (useStab) {
    const mTag = state.params.stabilizeMode === 'lock' ? 'lock' : 'stab';
    styleTags.push(`${mTag}${state.params.stabilizeLevel}`);
    styleDesc.push(state.params.stabilizeMode === 'lock'
      ? `三脚ロック手振れ補正${state.params.stabilizeLevel}%`
      : `強力手振れ補正${state.params.stabilizeLevel}%`);
  }
  if (state.params.grayscaleEnabled && state.params.grayscaleLevel > 0) {
    styleTags.push(`gray${state.params.grayscaleLevel}`);
    styleDesc.push(`グレースケール${state.params.grayscaleLevel}%`);
  }
  if (state.params.lineArtEnabled && state.params.lineArtLevel > 0) {
    styleTags.push(`line${state.params.lineArtLevel}`);
    styleDesc.push(`線画${state.params.lineArtLevel}%`);
  }
  const styleSuffix = styleTags.length > 0 ? `_${styleTags.join('_')}` : '';
  const outFilename = `${baseName}_clay_${presetTag}${styleSuffix}.mp4`;

  // Dedicated offscreen canvas & WebGL2 engine for export so split UI never leaks into output
  const exportCanvas = document.createElement('canvas');
  const exportEngine = new ClaymationEngine(exportCanvas);
  exportEngine.resize(exportW, exportH);

  let muxer = null;
  let videoEncoder = null;
  let decodedAudio = null;
  let encoderError = null;
  let conversionSucceeded = false;
  let audioIncluded = false;
  let exportStabTransforms = null;

  try {
    const videoConfig = await pickVideoEncoderConfig(exportW, exportH, fps);
    if (!videoConfig) {
      throw new Error('このブラウザではWebCodecs H.264 MP4エンコードがサポートされていません。最新のChrome / Edge / Safariをご利用ください。');
    }

    const styleNote = styleDesc.length > 0 ? ` / ${styleDesc.join('・')}` : '';
    addAudit(`クレイアニメ変換を開始（Lv.${state.selectedLevelId}${styleNote} / ${exportW}×${exportH} / ${fps}fps / 全${totalFrames}フレーム）`);

    // Pass 1 (Optional): Motion analysis for Strong Video Stabilization
    if (useStab) {
      const needAnalyze = !stabilizer.analyzed || state.stabilizeAnalyzedFps !== fps || stabilizer.frameCount !== totalFrames;
      if (needAnalyze) {
        setProgress(4, '手振れ軌道を解析中...', '全フレームのカメラ動きを推定しています');
        await stabilizer.analyze({
          frameCount: totalFrames,
          fps,
          width: state.sourceWidth,
          height: state.sourceHeight,
          getFrameAt: async (idx) => {
            const t = idx / fps;
            if (state.sourceType === 'demo' && state.demoSource) {
              return state.demoSource.renderAt(t);
            }
            await seekVideoSafe(els.sourceVideo, t);
            return els.sourceVideo;
          },
          onProgress: (p) => {
            setProgress(4 + p * 18, `手振れ軌道を解析中... (${Math.round(p * 100)}%)`, 'マルチパッチ動き推定でカメラブレを検出しています');
          },
          shouldCancel: () => state.cancelRequested,
        });
        state.stabilizeAnalyzedFps = fps;
      }
      const solved = stabilizer.solveTransforms({
        strength: state.params.stabilizeLevel,
        mode: state.params.stabilizeMode,
        autoZoom: state.params.stabilizeAutoZoom,
      });
      exportStabTransforms = solved.transforms;
      addAudit(
        `手振れ補正を適用（ブレ低減 ${solved.stats.reductionPct}% / 平均 ${solved.stats.avgBeforePx}px → ${solved.stats.residualPx}px / 自動ズーム ${solved.stats.autoZoom}x）`,
      );
    }

    muxer = new Mp4Muxer({ width: exportW, height: exportH, fps });

    // Optional audio decode & encode before deleting source
    if (els.chkAudio.checked) {
      setProgress(useStab ? 24 : 5, '音声トラックを準備中...', '元動画から音声を抽出しています');
      decodedAudio = await decodeSourceAudio();
    }

    videoEncoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (err) => {
        encoderError = err;
      },
    });
    videoEncoder.configure(videoConfig);

    const keyInterval = Math.max(1, Math.round(fps * 2));
    const startedAt = performance.now();
    const renderStartPct = useStab ? 26 : 8;
    const renderSpanPct = 86 - renderStartPct;

    for (let i = 0; i < totalFrames; i++) {
      if (state.cancelRequested) {
        throw new Error('__CANCELLED__');
      }
      if (encoderError) {
        throw encoderError;
      }

      const t = i / fps;
      let frameSource = null;

      if (state.sourceType === 'demo' && state.demoSource) {
        frameSource = state.demoSource.renderAt(t);
      } else {
        await seekVideoSafe(els.sourceVideo, t);
        frameSource = els.sourceVideo;
      }

      const stabTransform = exportStabTransforms ? exportStabTransforms[i] : null;
      // Render pure full-frame claymation (compareMode: 0)
      exportEngine.render(frameSource, state.params, i, { compareMode: 0, stabilizeTransform: stabTransform });
      // Also mirror progress frame onto preview canvas
      previewEngine.render(frameSource, state.params, i, { compareMode: 0, stabilizeTransform: stabTransform });

      // Backpressure wait so encoder queue stays bounded
      while (videoEncoder.encodeQueueSize > 6 && !encoderError && !state.cancelRequested) {
        await new Promise((r) => setTimeout(r, 8));
      }

      const vf = new VideoFrame(exportCanvas, {
        timestamp: i * frameDurationUs,
        duration: frameDurationUs,
      });
      videoEncoder.encode(vf, { keyFrame: i % keyInterval === 0 });
      vf.close();

      const progressPct = renderStartPct + ((i + 1) / totalFrames) * renderSpanPct;
      const elapsedSec = (performance.now() - startedAt) / 1000;
      const etaSec = i > 0 ? Math.max(0, (elapsedSec / (i + 1)) * (totalFrames - i - 1)) : 0;
      setProgress(
        progressPct,
        `クレイアニメ変換中... (${i + 1} / ${totalFrames} コマ)`,
        `残り目安: 約${Math.ceil(etaSec)}秒 ・ ${exportW}×${exportH} / ${fps}fps`,
      );

      // Yield periodically so UI stays responsive
      if (i % 3 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    setProgress(88, '映像エンコードを仕上げ中...', 'H.264ストリームを確定しています');
    await videoEncoder.flush();
    videoEncoder.close();
    videoEncoder = null;

    if (encoderError) throw encoderError;

    if (decodedAudio) {
      setProgress(93, '音声をAACエンコード中...', 'MP4に音声トラックを結合しています');
      try {
        audioIncluded = await encodeAudioIntoMuxer(muxer, decodedAudio, duration);
      } catch {
        audioIncluded = false;
      }
    }

    setProgress(97, 'MP4ファイルを構築中...', 'Fast-Start MP4コンテナを生成しています');
    const mp4Blob = muxer.finalize();

    // Store output MP4
    purgeOutputData(true);
    state.outputBlob = mp4Blob;
    state.outputObjectUrl = URL.createObjectURL(mp4Blob);
    state.outputFilename = outFilename;
    conversionSucceeded = true;

    setProgress(100, '変換完了・元動画を自動削除中...', 'プライバシー保護のため元データを完全消去しています');
    addAudit(`MP4生成完了：${outFilename}（${formatBytes(mp4Blob.size)} / ${exportW}×${exportH} / ${fps}fps${audioIncluded ? ' / 音声あり' : ' / 音声なし'}）`);
  } catch (err) {
    if (err && err.message === '__CANCELLED__') {
      addAudit('変換をキャンセルしました。', 'warn');
    } else {
      console.error(err);
      showError(els.convertError, `変換エラー: ${err?.message || String(err)}`);
      addAudit(`変換エラーが発生しました: ${err?.message || String(err)}`, 'warn');
    }
  } finally {
    // Always wipe temporary encoder/GPU/audio memory
    if (videoEncoder) {
      try {
        if (videoEncoder.state !== 'closed') videoEncoder.close();
      } catch {}
    }
    if (decodedAudio) {
      if (typeof decodedAudio.wipe === 'function') {
        decodedAudio.wipe();
      } else if (typeof decodedAudio.getChannelData === 'function') {
        for (let c = 0; c < (decodedAudio.numberOfChannels || 0); c++) {
          try { decodedAudio.getChannelData(c).fill(0); } catch {}
        }
      }
      decodedAudio = null;
    }
    exportEngine.purgeGPUMemory();
    if (muxer) {
      muxer.wipe();
      muxer = null;
    }

    state.isConverting = false;
    els.btnChangeVideo.disabled = false;
    els.convertProgressBox.classList.add('hidden');

    if (conversionSucceeded) {
      // Strictly delete uploaded source video immediately upon processing completion
      purgeUploadedVideo('変換処理終了に伴いアップロード元動画を自動削除しました');

      // Show Result Panel
      els.previewPanel.classList.add('hidden');
      els.uploadPanel.classList.add('hidden');
      els.resultPanel.classList.remove('hidden');

      els.resultVideo.src = state.outputObjectUrl;
      els.resultMeta.textContent = `${exportW}×${exportH} ・ ${fps}fps ・ ${formatBytes(state.outputBlob.size)}${audioIncluded ? ' ・ 音声あり' : ''}`;
      els.deletedSummary.textContent = `変換終了と同時に、アップロードされた元動画のファイル参照・Object URL・GPU VRAMテクスチャ・一時音声バッファをすべて破棄しました。元動画データは一切残っていません。`;
    } else {
      els.btnConvert.disabled = !state.sourceType;
    }
  }
}

/* ---------- Wire Events ---------- */
els.btnPickFile.addEventListener('click', (e) => {
  e.stopPropagation();
  els.fileInput.click();
});

els.btnLoadDemo.addEventListener('click', (e) => {
  e.stopPropagation();
  loadDemoVideo({ shaky: false });
});

els.btnLoadShakyDemo.addEventListener('click', (e) => {
  e.stopPropagation();
  loadDemoVideo({ shaky: true });
});

els.btnAnalyzeStabilize.addEventListener('click', () => {
  runStabilizationPreviewAnalysis();
});

els.dropzone.addEventListener('click', () => els.fileInput.click());
els.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    els.fileInput.click();
  }
});

els.dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  els.dropzone.classList.add('is-dragover');
});
els.dropzone.addEventListener('dragleave', () => {
  els.dropzone.classList.remove('is-dragover');
});
els.dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  els.dropzone.classList.remove('is-dragover');
  const file = e.dataTransfer?.files?.[0];
  if (file) loadVideoFile(file);
});

els.fileInput.addEventListener('change', () => {
  const file = els.fileInput.files?.[0];
  if (file) loadVideoFile(file);
});

els.btnChangeVideo.addEventListener('click', () => {
  purgeUploadedVideo('ユーザー操作により元動画を破棄しました');
  els.previewPanel.classList.add('hidden');
  els.resultPanel.classList.add('hidden');
  els.uploadPanel.classList.remove('hidden');
});

els.btnConvert.addEventListener('click', convertToClayMp4);

els.btnCancelConvert.addEventListener('click', () => {
  state.cancelRequested = true;
});

els.btnDownloadMp4.addEventListener('click', () => {
  if (!state.outputObjectUrl || !state.outputBlob) return;
  const a = document.createElement('a');
  a.href = state.outputObjectUrl;
  a.download = state.outputFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  addAudit(`MP4ファイル「${state.outputFilename}」をダウンロードしました。`);

  if (els.chkWipeAfterDownload.checked) {
    setTimeout(() => {
      purgeOutputData();
      els.resultPanel.classList.add('hidden');
      els.uploadPanel.classList.remove('hidden');
    }, 800);
  }
});

els.btnWipeAll.addEventListener('click', () => {
  purgeUploadedVideo(null, true);
  purgeOutputData();
  els.resultPanel.classList.add('hidden');
  els.previewPanel.classList.add('hidden');
  els.uploadPanel.classList.remove('hidden');
});

window.addEventListener('beforeunload', () => {
  purgeUploadedVideo(null, true);
  purgeOutputData(true);
});

/* ---------- Init ---------- */
renderLevelCards();
syncSlidersUI();
updateCompareMode(1);
addAudit('クレイアニメ・スタジオを起動しました（全処理はブラウザ内完結・サーバー保存なし）。');
