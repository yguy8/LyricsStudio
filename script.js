
/**
     * Estado global de la aplicación LyricStudio
     */
    const state = {
      duration: 30, // segundos por defecto hasta cargar audio
      currentTime: 0,
      isPlaying: false,
      pxPerSec: 70, // zoom horizontal de la línea de tiempo
      syncMode: 'energy', // 'energy' | 'uniform'
      clips: [], // { id, start, end, textEs, textEn }
      selectedClipId: null,
      tapIndex: 0,
      bgImage: null,
      bgImageName: '',
      audioLoaded: false,
      waveformPeaks: [],
      isExporting: false,
      cancelExportRequested: false,
      style: {
        langMode: 'es-only',
        fontSize: 44,
        posYPercent: 80,
        dimPercent: 35,
        textColor: '#FFFFFF',
        bgBox: false,
      }
    };

    // Referencias DOM
    const audioInput = document.getElementById('audioInput');
    const imageInput = document.getElementById('imageInput');
    const audioFileName = document.getElementById('audioFileName');
    const imageFileName = document.getElementById('imageFileName');
    const lyricsInput = document.getElementById('lyricsInput');
    const audioElement = document.getElementById('audioElement');

    const previewCanvas = document.getElementById('previewCanvas');
    const ctx = previewCanvas.getContext('2d');

    const timelineScrollContainer = document.getElementById('timelineScrollContainer');
    const timelineTracksWrapper = document.getElementById('timelineTracksWrapper');
    const rulerCanvas = document.getElementById('rulerCanvas');
    const rulerCtx = rulerCanvas.getContext('2d');
    const waveformCanvas = document.getElementById('waveformCanvas');
    const waveformCtx = waveformCanvas.getContext('2d');
    const subtitleTrack = document.getElementById('subtitleTrack');
    const playhead = document.getElementById('playhead');

    const currentTimeDisplay = document.getElementById('currentTimeDisplay');
    const durationDisplay = document.getElementById('durationDisplay');
    const selectedClipTextInput = document.getElementById('selectedClipTextInput');

    // Web Audio API para forma de onda y captura limpia en exportación
    let audioCtx = null;
    let mediaElementSource = null;
    let exportDestNode = null;

    function initAudioGraph() {
      if (!audioCtx) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AudioContextClass();
        mediaElementSource = audioCtx.createMediaElementSource(audioElement);
        exportDestNode = audioCtx.createMediaStreamDestination();
        mediaElementSource.connect(audioCtx.destination);
        mediaElementSource.connect(exportDestNode);
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume();
      }
    }

    // Utilidades de notificación y tiempo
    function showToast(msg) {
      const banner = document.getElementById('toastBanner');
      document.getElementById('toastText').textContent = msg;
      banner.classList.remove('hidden');
    }

    function hideToast() {
      document.getElementById('toastBanner').classList.add('hidden');
    }

    function formatTime(sec) {
      if (!isFinite(sec) || sec < 0) sec = 0;
      const mins = Math.floor(sec / 60);
      const secs = Math.floor(sec % 60);
      const tenths = Math.floor((sec % 1) * 10);
      return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
    }

    function formatSrtTime(sec) {
      const hrs = Math.floor(sec / 3600);
      const mins = Math.floor((sec % 3600) / 60);
      const secs = Math.floor(sec % 60);
      const ms = Math.floor((sec % 1) * 1000);
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
    }

    /**
     * Carga de archivo de Audio y decodificación de forma de onda
     */
    async function handleAudioFile(file) {
  if (!file) return;
  const audioInputEl = document.getElementById('audioInput');
  const audioNameEl = document.getElementById('audioFileName');
  const audioEl = document.getElementById('audioElement');
  const lyricsEl = document.getElementById('lyricsInput') || document.querySelector('textarea');

  if (audioNameEl) audioNameEl.textContent = file.name;
  const url = URL.createObjectURL(file);
  audioEl.src = url;
  state.audioLoaded = true;

  audioEl.onloadedmetadata = () => {
    state.duration = Math.max(5, audioEl.duration || 30);
    if (durationDisplay) durationDisplay.textContent = formatTime(state.duration);
    updateTimelineDimensions();
    if (state.clips.length === 0 && lyricsEl && lyricsEl.value.trim()) {
      autoPlaceLyrics();
    }
  };

  try {
    const arrayBuffer = await file.arrayBuffer();
    const tempCtx = new (window.AudioContext || window.webkitAudioContext)();
    const audioBuffer = await tempCtx.decodeAudioData(arrayBuffer);
    const rawData = audioBuffer.getChannelData(0);
    const totalSamples = 1200;
    const blockSize = Math.floor(rawData.length / totalSamples) || 1;
    const peaks = [];
    for (let i = 0; i < totalSamples; i++) {
      let sum = 0;
      const start = i * blockSize;
      for (let j = 0; j < blockSize; j++) {
        const val = Math.abs(rawData[start + j] || 0);
        if (val > sum) sum = val;
      }
      peaks.push(sum);
    }
    state.waveformPeaks = peaks;
    drawWaveform();
    tempCtx.close();
    showToast(`Audio cargado: "${file.name}" (${formatTime(audioBuffer.duration)})`);
  } catch (err) {
    console.warn('No se pudo dibujar la onda completa, usando onda simulada:', err);
    state.waveformPeaks = Array.from({ length: 600 }, (_, i) => 0.25 + 0.55 * Math.abs(Math.sin(i * 0.15)));
    drawWaveform();
  }

  // Permitir volver a seleccionar el mismo archivo si el usuario quiere recargarlo
  if (audioInputEl) audioInputEl.value = '';
}

    /**
     * Carga de Imagen de Fondo
     */
    function handleImageFile(file) {
      if (!file) return;
      imageFileName.textContent = file.name;
      state.bgImageName = file.name;
      document.getElementById('bgTrackLabel').textContent = `Fondo: ${file.name} (100% duración)`;

      const img = new Image();
      img.onload = () => {
        state.bgImage = img;
        renderPreviewFrame();
        showToast(`Imagen de fondo aplicada: "${file.name}"`);
      };
      img.src = URL.createObjectURL(file);
    }

    audioInput.addEventListener('change', (e) => handleAudioFile(e.target.files[0]));
    imageInput.addEventListener('change', (e) => handleImageFile(e.target.files[0]));

    // Drag & Drop en las zonas
    function setupDropzone(el, callback) {
      el.addEventListener('dragover', (e) => {
        e.preventDefault();
        el.classList.add('border-cyan-400', 'bg-[#131B29]');
      });
      el.addEventListener('dragleave', () => {
        el.classList.remove('border-cyan-400', 'bg-[#131B29]');
      });
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.classList.remove('border-cyan-400', 'bg-[#131B29]');
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
          callback(e.dataTransfer.files[0]);
        }
      });
    }
    setupDropzone(document.getElementById('audioDropzone'), handleAudioFile);
    setupDropzone(document.getElementById('imageDropzone'), handleImageFile);

    //Ajusta el formato de la oración 

    function formatSentenceCase(text) {
      if (!text) return '';
      const lower = text.trim().toLowerCase();
      return lower.replace(/[a-záéíóúüñ]/i, (letra) => letra.toUpperCase());
    }
    /**
     * Parsear letra y acomodar automáticamente en la línea de tiempo
     * Soporta distribución uniforme o análisis inteligente de energía/silencios (Web Audio API)
     */
    
    function parseLyricsLines() {
  const rawLines = lyricsInput.value
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  return rawLines.map((line, index) => {
    if (line.includes('|')) {
      const [part1, part2] = line.split('|').map((s) => formatSentenceCase(s));
      return {
        id: `clip_${Date.now()}_${index}`,
        textEn: part1 || '',
        textEs: part2 || part1 || '',
      };
    }
    const formatted = formatSentenceCase(line);
    return {
      id: `clip_${Date.now()}_${index}`,
      textEn: formatted,
      textEs: formatted,
    };
  });
}

    function computeEnergyWeights(numSegments, totalDur) {
      const peaks = state.waveformPeaks;
      if (!peaks || peaks.length === 0) {
        return Array.from({ length: numSegments }, () => 1);
      }

      // Calcular umbral de silencio/ruido de fondo usando promedio y picos
      let sumAll = 0;
      for (let i = 0; i < peaks.length; i++) sumAll += peaks[i];
      const avgAmp = sumAll / peaks.length;
      const silenceThreshold = Math.max(0.04, avgAmp * 0.42);

      // Construir envolvente de energía activa suavizada
      const activeEnergy = peaks.map((p) => {
        if (p <= silenceThreshold) return 0.08; // pausa o silencio: peso muy bajo para evitar caer ahí
        const normalized = Math.min(1.5, (p - silenceThreshold) / Math.max(0.15, 1 - silenceThreshold));
        return 0.35 + normalized;
      });

      const segSpan = activeEnergy.length / numSegments;
      const weights = [];

      for (let s = 0; s < numSegments; s++) {
        const startIdx = Math.floor(s * segSpan);
        const endIdx = Math.max(startIdx + 1, Math.floor((s + 1) * segSpan));
        let segSum = 0;
        for (let k = startIdx; k < endIdx && k < activeEnergy.length; k++) {
          segSum += activeEnergy[k];
        }
        const meanWeight = segSum / (endIdx - startIdx);
        weights.push(Math.max(0.25, meanWeight));
      }

      return weights;
    }

    function findNearestActivePeakTime(targetSec, totalDur) {
      const peaks = state.waveformPeaks;
      if (!peaks || peaks.length === 0) return targetSec;

      const searchRadiusSec = Math.min(1.2, totalDur * 0.04);
      const minSec = Math.max(0, targetSec - searchRadiusSec);
      const maxSec = Math.min(totalDur, targetSec + searchRadiusSec);

      const startIdx = Math.floor((minSec / totalDur) * peaks.length);
      const endIdx = Math.min(peaks.length - 1, Math.ceil((maxSec / totalDur) * peaks.length));

      let bestIdx = Math.floor((targetSec / totalDur) * peaks.length);
      let bestScore = -1;

      for (let i = startIdx; i <= endIdx; i++) {
        const candidateSec = (i / peaks.length) * totalDur;
        // Preferir picos energéticos cercanos al tiempo estimado
        const distPenalty = Math.abs(candidateSec - targetSec) * 0.35;
        const score = peaks[i] - distPenalty;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }

      return (bestIdx / peaks.length) * totalDur;
    }

    function autoPlaceLyrics() {
      const parsed = parseLyricsLines();
      if (parsed.length === 0) {
        showToast('Escribe o pega primero la letra de la canción en el cuadro izquierdo.');
        return;
      }

      const totalDur = state.duration || 30;
      const marginStart = Math.min(0.4, totalDur * 0.015);
      const usableDur = Math.max(2, totalDur - marginStart - 0.4);
      const n = parsed.length;

      if (state.syncMode === 'energy' && state.waveformPeaks.length > 0) {
        // Ponderar duración de cada frase por longitud de texto + energía activa de la onda
        const textLengths = parsed.map((item) => Math.max(6, (item.textEs || item.textEn || '').length));
        const energyWeights = computeEnergyWeights(n, totalDur);

        const combinedWeights = textLengths.map((len, idx) => {
          const normLen = len / 28; // longitud base de referencia
          return Math.max(0.35, normLen * 0.55 + energyWeights[idx] * 0.45);
        });

        const totalWeight = combinedWeights.reduce((acc, w) => acc + w, 0);
        let cursor = marginStart;

        state.clips = parsed.map((item, idx) => {
          const sliceDur = (combinedWeights[idx] / totalWeight) * usableDur;
          let start = idx === 0 ? cursor : findNearestActivePeakTime(cursor, totalDur);
          start = Math.max(marginStart, Math.min(totalDur - 0.5, start));

          const rawEnd = cursor + sliceDur - 0.08;
          let end = idx === n - 1 ? Math.min(totalDur, cursor + sliceDur) : rawEnd;
          end = Math.max(start + 0.45, Math.min(totalDur, end));

          // Avanzar cursor asegurando que la siguiente frase no se encime
          cursor = Math.max(end + 0.05, cursor + sliceDur);

          return {
            ...item,
            start: +start.toFixed(2),
            end: +end.toFixed(2),
          };
        });

        // Evitar solapamientos posteriores tras ajustar a picos de energía
        for (let i = 1; i < state.clips.length; i++) {
          if (state.clips[i].start < state.clips[i - 1].end + 0.04) {
            const shiftedStart = Math.min(totalDur - 0.45, +(state.clips[i - 1].end + 0.04).toFixed(2));
            const dur = Math.max(0.45, state.clips[i].end - state.clips[i].start);
            state.clips[i].start = shiftedStart;
            state.clips[i].end = +Math.min(totalDur, shiftedStart + dur).toFixed(2);
          }
        }

        state.tapIndex = 0;
        selectClip(state.clips[0].id);
        renderTimelineClips();
        renderPreviewFrame();
        showToast(`Sincronización inteligente (Energía/Voz) aplicada a ${n} frases.`);
        return;
      }

      // Reparto uniforme clásico
      const step = usableDur / n;
      state.clips = parsed.map((item, idx) => {
        const start = +(marginStart + idx * step).toFixed(2);
        const end = +(marginStart + (idx + 1) * step - 0.06).toFixed(2);
        return {
          ...item,
          start,
          end: Math.max(start + 0.4, end),
        };
      });

      state.tapIndex = 0;
      selectClip(state.clips[0].id);
      renderTimelineClips();
      renderPreviewFrame();
      showToast(`Se repartieron ${n} frases de forma uniforme en ${formatTime(totalDur)}.`);
    }

    function setSyncMode(mode) {
      state.syncMode = mode;
      const btnEnergy = document.getElementById('btnModeEnergy');
      const btnUniform = document.getElementById('btnModeUniform');

      if (mode === 'energy') {
        btnEnergy.className = 'flex-1 py-1.5 px-2 rounded-lg bg-cyan-500/20 text-cyan-300 font-semibold border border-cyan-500/40 transition';
        btnUniform.className = 'flex-1 py-1.5 px-2 rounded-lg text-slate-400 hover:text-slate-200 font-medium transition';
      } else {
        btnUniform.className = 'flex-1 py-1.5 px-2 rounded-lg bg-cyan-500/20 text-cyan-300 font-semibold border border-cyan-500/40 transition';
        btnEnergy.className = 'flex-1 py-1.5 px-2 rounded-lg text-slate-400 hover:text-slate-200 font-medium transition';
      }
    }

    document.getElementById('btnModeEnergy').addEventListener('click', () => {
      setSyncMode('energy');
      if (state.clips.length > 0) autoPlaceLyrics();
    });

    document.getElementById('btnModeUniform').addEventListener('click', () => {
      setSyncMode('uniform');
      if (state.clips.length > 0) autoPlaceLyrics();
    });

    /**
     * Sincronización en vivo (Tap Sync) al ritmo de la música
     */
    function tapSyncCurrentLine() {
      if (state.clips.length === 0) {
        autoPlaceLyrics();
        if (state.clips.length === 0) return;
      }

      const now = +(audioElement.currentTime || state.currentTime).toFixed(2);
      const idx = state.tapIndex;

      if (idx >= state.clips.length) {
        state.tapIndex = 0;
        showToast('Ya marcaste todas las frases. Reiniciando marcador a la frase 1.');
        return;
      }

      // Cerrar la frase anterior justo antes de la nueva para evitar solapamientos
      if (idx > 0 && state.clips[idx - 1].start < now) {
        state.clips[idx - 1].end = Math.max(state.clips[idx - 1].start + 0.3, +(now - 0.05).toFixed(2));
      }

      const currentClip = state.clips[idx];
      const oldDur = Math.max(1.2, currentClip.end - currentClip.start);
      currentClip.start = now;
      currentClip.end = Math.min(state.duration, +(now + oldDur).toFixed(2));

      selectClip(currentClip.id);
      state.tapIndex = idx + 1;
      renderTimelineClips();
      renderPreviewFrame();
      showToast(`Frase ${idx + 1}/${state.clips.length} marcada en ${formatTime(now)}`);
    }

    document.getElementById('btnAutoPlace').addEventListener('click', autoPlaceLyrics);
    document.getElementById('btnTapSync').addEventListener('click', tapSyncCurrentLine);

    window.addEventListener('keydown', (e) => {
      if (['TEXTAREA', 'INPUT'].includes(document.activeElement.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key.toLowerCase() === 'm' || e.key === 'Enter') {
        e.preventDefault();
        tapSyncCurrentLine();
      }
    });

    /**
     * Renderizado del Canvas de Vista Previa (1280x720)
     */
    function renderPreviewFrame() {
      const W = previewCanvas.width;
      const H = previewCanvas.height;

      ctx.clearRect(0, 0, W, H);

      // 1. Fondo (Imagen con ajuste cover o degradado elegante)
      if (state.bgImage) {
        const imgRatio = state.bgImage.width / state.bgImage.height;
        const canvasRatio = W / H;
        let drawW, drawH, offsetX, offsetY;

        if (imgRatio > canvasRatio) {
          drawH = H;
          drawW = H * imgRatio;
          offsetX = (W - drawW) / 2;
          offsetY = 0;
        } else {
          drawW = W;
          drawH = W / imgRatio;
          offsetX = 0;
          offsetY = (H - drawH) / 2;
        }
        ctx.drawImage(state.bgImage, offsetX, offsetY, drawW, drawH);
      } else {
        const grad = ctx.createLinearGradient(0, 0, W, H);
        grad.addColorStop(0, '#0B1324');
        grad.addColorStop(0.5, '#131C31');
        grad.addColorStop(1, '#090D16');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      }

      // 2. Oscurecimiento para legibilidad de letra
      const dimAlpha = state.style.dimPercent / 100;
      if (dimAlpha > 0) {
        ctx.fillStyle = `rgba(0, 0, 0, ${dimAlpha})`;
        ctx.fillRect(0, 0, W, H);
      }

      // 3. Buscar clip activo en el segundo actual
      const t = state.currentTime;
      const activeClip = state.clips.find((c) => t >= c.start && t <= c.end);

      if (!activeClip) return;

      const mode = state.style.langMode;
      const baseSize = state.style.fontSize;
      const centerX = W / 2;
      const baseY = (state.style.posYPercent / 100) * H;

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      let primaryText = '';
      let secondaryText = '';

      if (mode === 'es-only') {
        primaryText = activeClip.textEs;
      } else if (mode === 'en-es') {
        primaryText = activeClip.textEn;
        secondaryText = activeClip.textEs;
      } else {
        primaryText = activeClip.textEs;
        secondaryText = activeClip.textEn;
      }

      const wrappedPrimary = wrapCanvasText(ctx, primaryText, W * 0.84, `700 ${baseSize}px Inter, sans-serif`);
      const secondarySize = Math.round(baseSize * 0.76);
      const wrappedSecondary = secondaryText
        ? wrapCanvasText(ctx, secondaryText, W * 0.84, `500 ${secondarySize}px Inter, sans-serif`)
        : [];

      const lineHeightPrimary = baseSize * 1.24;
      const lineHeightSecondary = secondarySize * 1.24;
      const totalBlockHeight =
        wrappedPrimary.length * lineHeightPrimary +
        (wrappedSecondary.length > 0 ? wrappedSecondary.length * lineHeightSecondary + 10 : 0);

      let cursorY = baseY - totalBlockHeight / 2 + lineHeightPrimary / 2;

      // Caja semitransparente opcional detrás del subtítulo
      if (state.style.bgBox) {
        const padX = 28;
        const padY = 16;
        const boxW = Math.min(W * 0.9, 980);
        const boxH = totalBlockHeight + padY * 2;
        ctx.fillStyle = 'rgba(7, 9, 13, 0.72)';
        roundRect(ctx, centerX - boxW / 2, baseY - totalBlockHeight / 2 - padY, boxW, boxH, 16);
        ctx.fill();
      }

      // Dibujar línea(s) principal(es)
      ctx.font = `700 ${baseSize}px Inter, sans-serif`;
      wrappedPrimary.forEach((line) => {
        drawStyledLine(ctx, line, centerX, cursorY, state.style.textColor);
        cursorY += lineHeightPrimary;
      });

      // Dibujar línea(s) secundaria(s) si es bilingüe
      if (wrappedSecondary.length > 0) {
        cursorY += 6;
        ctx.font = `500 ${secondarySize}px Inter, sans-serif`;
        wrappedSecondary.forEach((line) => {
          drawStyledLine(ctx, line, centerX, cursorY, '#CBD5E1');
          cursorY += lineHeightSecondary;
        });
      }
    }

    function drawStyledLine(context, text, x, y, fillColor) {
      context.save();
      context.shadowColor = 'rgba(0, 0, 0, 0.9)';
      context.shadowBlur = 12;
      context.shadowOffsetX = 0;
      context.shadowOffsetY = 3;
      context.lineWidth = 6;
      context.strokeStyle = 'rgba(0, 0, 0, 0.85)';
      context.strokeText(text, x, y);
      context.fillStyle = fillColor;
      context.fillText(text, x, y);
      context.restore();
    }

    function wrapCanvasText(context, text, maxWidth, fontStr) {
      if (!text) return [];
      context.font = fontStr;
      const words = text.split(' ');
      const lines = [];
      let current = '';

      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (context.measureText(test).width > maxWidth && current) {
          lines.push(current);
          current = word;
        } else {
          current = test;
        }
      }
      if (current) lines.push(current);
      return lines;
    }

    function roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    /**
     * Línea de Tiempo: Regla, Onda de Audio y Clips Arrastrables
     */
    function updateTimelineDimensions() {
      const totalWidth = Math.max(timelineScrollContainer.clientWidth, Math.ceil(state.duration * state.pxPerSec) + 80);
      timelineTracksWrapper.style.width = `${totalWidth}px`;
      rulerCanvas.width = totalWidth;
      waveformCanvas.width = totalWidth;
      drawRuler();
      drawWaveform();
      renderTimelineClips();
      updatePlayheadPosition();
    }

    function drawRuler() {
      const w = rulerCanvas.width;
      const h = rulerCanvas.height;
      rulerCtx.clearRect(0, 0, w, h);
      rulerCtx.fillStyle = '#0D121B';
      rulerCtx.fillRect(0, 0, w, h);

      rulerCtx.strokeStyle = '#263347';
      rulerCtx.fillStyle = '#94A3B8';
      rulerCtx.font = '10px Inter, monospace';

      const stepSec = state.pxPerSec < 50 ? 2 : 1;
      for (let s = 0; s <= state.duration + 1; s += stepSec) {
        const x = s * state.pxPerSec;
        rulerCtx.beginPath();
        rulerCtx.moveTo(x, h - 10);
        rulerCtx.lineTo(x, h);
        rulerCtx.stroke();

        const mins = Math.floor(s / 60);
        const secs = s % 60;
        rulerCtx.fillText(`${mins}:${String(secs).padStart(2, '0')}`, x + 3, 12);
      }
    }

    function drawWaveform() {
      const w = waveformCanvas.width;
      const h = waveformCanvas.height;
      waveformCtx.clearRect(0, 0, w, h);

      const peaks = state.waveformPeaks;
      if (!peaks || peaks.length === 0) {
        waveformCtx.fillStyle = '#1E293B';
        waveformCtx.fillRect(0, h / 2 - 1, state.duration * state.pxPerSec, 2);
        return;
      }

      const audioWidth = state.duration * state.pxPerSec;
      const barWidth = Math.max(2, audioWidth / peaks.length);
      const centerY = h / 2;

      waveformCtx.fillStyle = '#10B981';
      for (let i = 0; i < peaks.length; i++) {
        const x = (i / peaks.length) * audioWidth;
        const amp = Math.max(2, peaks[i] * (h * 0.78));
        waveformCtx.fillRect(x, centerY - amp / 2, Math.max(1.5, barWidth - 0.8), amp);
      }
    }

    function renderTimelineClips() {
      // Limpiar bloques existentes manteniendo la etiqueta de pista
      const label = subtitleTrack.firstElementChild;
      subtitleTrack.innerHTML = '';
      if (label) subtitleTrack.appendChild(label);

      state.clips.forEach((clip) => {
        const leftPx = clip.start * state.pxPerSec;
        const widthPx = Math.max(24, (clip.end - clip.start) * state.pxPerSec);

        const el = document.createElement('div');
        el.className = `timeline-clip absolute top-5 bottom-1.5 rounded-lg bg-[#152238] border border-cyan-500/50 flex items-center justify-between overflow-hidden cursor-grab ${
          clip.id === state.selectedClipId ? 'selected bg-[#1B2D4A]' : ''
        }`;
        el.style.left = `${leftPx}px`;
        el.style.width = `${widthPx}px`;

        const leftHandle = document.createElement('div');
        leftHandle.className = 'resize-handle h-full bg-cyan-400/20 flex-shrink-0';

        const textSpan = document.createElement('span');
        textSpan.className = 'px-1.5 text-[11px] font-medium text-slate-100 truncate pointer-events-none';
        textSpan.textContent = state.style.langMode === 'en-es' ? clip.textEn : clip.textEs;

        const rightHandle = document.createElement('div');
        rightHandle.className = 'resize-handle h-full bg-cyan-400/20 flex-shrink-0';

        el.appendChild(leftHandle);
        el.appendChild(textSpan);
        el.appendChild(rightHandle);

        // Interacción de selección, arrastre y redimensionado
        el.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          selectClip(clip.id);

          const startX = e.clientX;
          const origStart = clip.start;
          const origEnd = clip.end;
          let mode = 'move';
          if (e.target === leftHandle) mode = 'resize-left';
          else if (e.target === rightHandle) mode = 'resize-right';

          const onPointerMove = (moveEvt) => {
            const deltaSec = (moveEvt.clientX - startX) / state.pxPerSec;
            if (mode === 'move') {
              const dur = origEnd - origStart;
              const newStart = Math.max(0, Math.min(state.duration - dur, origStart + deltaSec));
              clip.start = +newStart.toFixed(2);
              clip.end = +(newStart + dur).toFixed(2);
            } else if (mode === 'resize-left') {
              clip.start = +Math.max(0, Math.min(origEnd - 0.25, origStart + deltaSec)).toFixed(2);
            } else if (mode === 'resize-right') {
              clip.end = +Math.min(state.duration, Math.max(origStart + 0.25, origEnd + deltaSec)).toFixed(2);
            }
            el.style.left = `${clip.start * state.pxPerSec}px`;
            el.style.width = `${Math.max(24, (clip.end - clip.start) * state.pxPerSec)}px`;
            renderPreviewFrame();
          };

          const onPointerUp = () => {
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
          };

          window.addEventListener('pointermove', onPointerMove);
          window.addEventListener('pointerup', onPointerUp);
        });

        subtitleTrack.appendChild(el);
      });
    }

    function selectClip(clipId) {
      state.selectedClipId = clipId;
      const clip = state.clips.find((c) => c.id === clipId);
      if (clip) {
        selectedClipTextInput.value =
          state.style.langMode === 'es-only'
            ? clip.textEs
            : `${clip.textEn} | ${clip.textEs}`;
      } else {
        selectedClipTextInput.value = '';
      }
      renderTimelineClips();
    }

    selectedClipTextInput.addEventListener('input', (e) => {
  const clip = state.clips.find((c) => c.id === state.selectedClipId);
  if (!clip) return;
  const val = e.target.value;
  if (val.includes('|')) {
    const [p1, p2] = val.split('|').map((s) => formatSentenceCase(s));
    clip.textEn = p1 || '';
    clip.textEs = p2 || '';
  } else {
    const formatted = formatSentenceCase(val);
    clip.textEs = formatted;
    if (state.style.langMode === 'es-only') {
      clip.textEn = formatted;
    }
  }
  renderTimelineClips();
  renderPreviewFrame();
});

    // Saltar tiempo al hacer clic en regla u onda de audio
    function seekFromTimelineEvent(e) {
      const rect = timelineTracksWrapper.getBoundingClientRect();
      const clickX = Math.max(0, e.clientX - rect.left);
      const newTime = Math.min(state.duration, clickX / state.pxPerSec);
      seekTo(newTime);
    }

    rulerCanvas.addEventListener('pointerdown', seekFromTimelineEvent);
    document.getElementById('audioTrack').addEventListener('pointerdown', seekFromTimelineEvent);

    function seekTo(sec) {
      state.currentTime = Math.max(0, Math.min(state.duration, sec));
      if (state.audioLoaded) {
        audioElement.currentTime = state.currentTime;
      }
      currentTimeDisplay.textContent = formatTime(state.currentTime);
      updatePlayheadPosition();
      renderPreviewFrame();
    }

    function updatePlayheadPosition() {
      const x = state.currentTime * state.pxPerSec;
      playhead.style.left = `${x}px`;
    }

    /**
     * Reproducción y Bucle de Animación
     */
    let lastAnimTimestamp = null;

    function togglePlayPause() {
      if (state.isPlaying) {
        pausePlayback();
      } else {
        startPlayback();
      }
    }

    function startPlayback() {
      if (state.audioLoaded) {
        initAudioGraph();
        audioElement.play();
      }
      state.isPlaying = true;
      lastAnimTimestamp = performance.now();
      document.getElementById('iconPlay').classList.add('hidden');
      document.getElementById('iconPause').classList.remove('hidden');
      requestAnimationFrame(playbackLoop);
    }

    function pausePlayback() {
      if (state.audioLoaded) {
        audioElement.pause();
      }
      state.isPlaying = false;
      document.getElementById('iconPlay').classList.remove('hidden');
      document.getElementById('iconPause').classList.add('hidden');
    }

    function stopPlayback() {
      pausePlayback();
      seekTo(0);
    }

    function playbackLoop(timestamp) {
      if (!state.isPlaying) return;

      if (state.audioLoaded) {
        state.currentTime = audioElement.currentTime;
        if (audioElement.ended) {
          pausePlayback();
          return;
        }
      } else {
        const dt = (timestamp - lastAnimTimestamp) / 1000;
        lastAnimTimestamp = timestamp;
        state.currentTime += dt;
        if (state.currentTime >= state.duration) {
          state.currentTime = state.duration;
          pausePlayback();
        }
      }

      currentTimeDisplay.textContent = formatTime(state.currentTime);
      updatePlayheadPosition();
      renderPreviewFrame();

      // Auto-scroll suave si el playhead sale de vista
      const playheadX = state.currentTime * state.pxPerSec;
      const viewLeft = timelineScrollContainer.scrollLeft;
      const viewRight = viewLeft + timelineScrollContainer.clientWidth;
      if (playheadX > viewRight - 60) {
        timelineScrollContainer.scrollLeft = playheadX - 100;
      }

      if (state.isPlaying) {
        requestAnimationFrame(playbackLoop);
      }
    }

    document.getElementById('btnPlayPause').addEventListener('click', togglePlayPause);
    document.getElementById('btnStop').addEventListener('click', stopPlayback);

    // Controles de estilo y línea de tiempo
    document.getElementById('langModeSelect').addEventListener('change', (e) => {
      state.style.langMode = e.target.value;
      renderTimelineClips();
      renderPreviewFrame();
    });

    document.getElementById('fontSizeRange').addEventListener('input', (e) => {
      state.style.fontSize = Number(e.target.value);
      document.getElementById('fontSizeVal').textContent = `${state.style.fontSize}px`;
      renderPreviewFrame();
    });

    document.getElementById('posYRange').addEventListener('input', (e) => {
      state.style.posYPercent = Number(e.target.value);
      renderPreviewFrame();
    });

    document.getElementById('dimRange').addEventListener('input', (e) => {
      state.style.dimPercent = Number(e.target.value);
      renderPreviewFrame();
    });

    document.getElementById('textColorPicker').addEventListener('input', (e) => {
      state.style.textColor = e.target.value;
      renderPreviewFrame();
    });

    document.getElementById('bgBoxCheck').addEventListener('change', (e) => {
      state.style.bgBox = e.target.checked;
      renderPreviewFrame();
    });

    document.getElementById('zoomRange').addEventListener('input', (e) => {
      state.pxPerSec = Number(e.target.value);
      updateTimelineDimensions();
    });

    // Desplazar todos los bloques
    function shiftAllClips(delta) {
      if (state.clips.length === 0) return;
      state.clips.forEach((c) => {
        const dur = c.end - c.start;
        c.start = +Math.max(0, Math.min(state.duration - dur, c.start + delta)).toFixed(2);
        c.end = +(c.start + dur).toFixed(2);
      });
      renderTimelineClips();
      renderPreviewFrame();
      showToast(`Todos los subtítulos se desplazaron ${delta > 0 ? '+' : ''}${delta}s`);
    }

    document.getElementById('btnShiftBack').addEventListener('click', () => shiftAllClips(-0.5));
    document.getElementById('btnShiftForward').addEventListener('click', () => shiftAllClips(0.5));
    document.getElementById('btnPanelShiftBack').addEventListener('click', () => shiftAllClips(-0.5));
    document.getElementById('btnPanelShiftForward').addEventListener('click', () => shiftAllClips(0.5));

    // Añadir y eliminar bloque individual
    document.getElementById('btnAddClip').addEventListener('click', () => {
      const start = +state.currentTime.toFixed(2);
      const end = +Math.min(state.duration, start + 2.5).toFixed(2);
      const newClip = {
        id: `clip_${Date.now()}`,
        start,
        end: Math.max(start + 0.5, end),
        textEn: 'Nueva frase',
        textEs: 'Nueva frase',
      };
      state.clips.push(newClip);
      selectClip(newClip.id);
      renderTimelineClips();
      renderPreviewFrame();
    });

    document.getElementById('btnDeleteClip').addEventListener('click', () => {
      if (!state.selectedClipId) return;
      state.clips = state.clips.filter((c) => c.id !== state.selectedClipId);
      state.selectedClipId = null;
      selectedClipTextInput.value = '';
      renderTimelineClips();
      renderPreviewFrame();
    });

    /**
     * Descarga de subtítulos en formato .SRT
     */
    document.getElementById('btnDownloadSrt').addEventListener('click', () => {
      if (state.clips.length === 0) {
        showToast('No hay subtítulos en la línea de tiempo para exportar.');
        return;
      }
      const sorted = [...state.clips].sort((a, b) => a.start - b.start);
      const srtContent = sorted
        .map((c, idx) => {
          const text =
            state.style.langMode === 'es-only'
              ? c.textEs
              : state.style.langMode === 'en-es'
              ? `${c.textEn}\n${c.textEs}`
              : `${c.textEs}\n${c.textEn}`;
          return `${idx + 1}\n${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}\n${text}\n`;
        })
        .join('\n');

      const blob = new Blob([srtContent], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'subtitulos_cancion.srt';
      a.click();
      showToast('Archivo .SRT descargado.');
    });

    /**
     * Exportación / Descarga del Video con Audio y Subtítulos Quemados
     */
    document.getElementById('btnExportVideo').addEventListener('click', async () => {
      if (state.isExporting) return;
      if (state.clips.length === 0) {
        showToast('Acomoda primero la letra en la línea de tiempo antes de descargar el video.');
        return;
      }

      if (!window.MediaRecorder) {
        showToast('Tu navegador no soporta grabación directa de video (MediaRecorder).');
        return;
      }

      state.isExporting = true;
      state.cancelExportRequested = false;
      pausePlayback();

      const overlay = document.getElementById('exportOverlay');
      const progressBar = document.getElementById('exportProgressBar');
      const percentText = document.getElementById('exportPercentText');
      overlay.classList.remove('hidden');
      progressBar.style.width = '0%';
      percentText.textContent = '0%';

      try {
        // Capturar video del canvas a 30 fps
        const canvasStream = previewCanvas.captureStream(30);
        const combinedTracks = [...canvasStream.getVideoTracks()];

        // Capturar audio si hay canción cargada
        if (state.audioLoaded) {
          initAudioGraph();
          const audioTracks = exportDestNode.stream.getAudioTracks();
          combinedTracks.push(...audioTracks);
        }

        const combinedStream = new MediaStream(combinedTracks);

        // Elegir el mejor formato soportado (MP4 si está disponible, o WebM VP9/VP8)
        const mimeCandidates = [
          'video/mp4;codecs=avc1,mp4a.40.2',
          'video/mp4',
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm',
        ];
        const selectedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
        const isMp4 = selectedMime.includes('mp4');

        const recorder = new MediaRecorder(
          combinedStream,
          selectedMime ? { mimeType: selectedMime, videoBitsPerSecond: 5_000_000 } : undefined
        );

        const chunks = [];
        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) chunks.push(e.data);
        };

        const recordingFinished = new Promise((resolve) => {
          recorder.onstop = resolve;
        });

        // Iniciar desde el segundo 0
        seekTo(0);
        recorder.start(250);

        if (state.audioLoaded) {
          audioElement.currentTime = 0;
          await audioElement.play();
        }

        const startPerf = performance.now();
        const totalDuration = state.duration;

        // Bucle de renderizado cuadro a cuadro durante la grabación
        await new Promise((resolve) => {
          function recordStep(now) {
            if (state.cancelExportRequested) {
              resolve();
              return;
            }

            const current = state.audioLoaded
              ? audioElement.currentTime
              : (now - startPerf) / 1000;

            state.currentTime = Math.min(totalDuration, current);
            renderPreviewFrame();

            const pct = Math.min(100, Math.round((state.currentTime / totalDuration) * 100));
            progressBar.style.width = `${pct}%`;
            percentText.textContent = `${pct}% (${formatTime(state.currentTime)} / ${formatTime(totalDuration)})`;

            const finished = state.audioLoaded
              ? audioElement.ended || current >= totalDuration
              : current >= totalDuration;

            if (finished) {
              resolve();
            } else {
              requestAnimationFrame(recordStep);
            }
          }
          requestAnimationFrame(recordStep);
        });

        if (state.audioLoaded) {
          audioElement.pause();
        }
        recorder.stop();
        await recordingFinished;

        if (!state.cancelExportRequested && chunks.length > 0) {
          const blob = new Blob(chunks, { type: selectedMime || 'video/webm' });
          const downloadUrl = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = downloadUrl;
          link.download = `lyric_video.${isMp4 ? 'mp4' : 'webm'}`;
          link.click();
          showToast(`¡Video descargado con éxito! (${isMp4 ? 'MP4' : 'WebM'})`);
        } else if (state.cancelExportRequested) {
          showToast('Exportación cancelada.');
        }
      } catch (err) {
        console.error(err);
        showToast(`Error al exportar el video: ${err.message}`);
      } finally {
        state.isExporting = false;
        overlay.classList.add('hidden');
        seekTo(0);
      }
    });

    document.getElementById('btnCancelExport').addEventListener('click', () => {
      state.cancelExportRequested = true;
    });

    /**
     * Ejemplo rápido precargado para probar sin archivos
     */
    document.getElementById('btnLoadDemo').addEventListener('click', () => {
      lyricsInput.value = [
        'Tu futuro depende de tu imaginación',
        'Tira tus miedos, podemos hacerlo de todos modos',
        'Deja de preocuparte ahora',
        'El tiempo pasa, incluso ahora',
        'Con la melodía que fluye a través de los auriculares',
      ].join('\n');

      if (!state.audioLoaded) {
        state.duration = 18;
        durationDisplay.textContent = formatTime(state.duration);
        state.waveformPeaks = Array.from({ length: 400 }, (_, i) => 0.2 + 0.65 * Math.abs(Math.sin(i * 0.12) * Math.cos(i * 0.04)));
      }
      autoPlaceLyrics();
      updateTimelineDimensions();
      showToast('Ejemplo cargado. Sube tu MP3 e imagen para crear tu video real.');
    });

    // Inicialización al cargar la página
    window.addEventListener('resize', updateTimelineDimensions);
    window.onload = () => {
      durationDisplay.textContent = formatTime(state.duration);
      updateTimelineDimensions();
      renderPreviewFrame();
    };


    //modo claro y oscuro

let manualThemeOverride = null; // null = automático por hora | 'light' | 'dark'

function getThemeByCurrentHour() {
  const hour = new Date().getHours(); // 0 a 23
  // De 7:00 AM (7) a 5:59 PM (17) -> Light Mode; de 6:00 PM (18) a 6:59 AM (6) -> Dark Mode
  return hour >= 7 && hour < 18 ? 'light' : 'dark';
}

function applyTheme(theme, isAuto = false) {
  const isLight = theme === 'light';
  document.body.classList.toggle('light-theme', isLight);

  const iconEl = document.getElementById('themeIcon');
  const labelEl = document.getElementById('themeLabel');
  if (iconEl) iconEl.textContent = isLight ? '☀️' : '🌙';
  if (labelEl) {
    labelEl.textContent = (isLight ? 'Claro' : 'Oscuro') + (isAuto ? ' (Auto)' : '');
  }

  if (typeof drawRuler === 'function') drawRuler();
  if (typeof drawWaveform === 'function') drawWaveform();
}

document.getElementById('btnToggleTheme')?.addEventListener('click', () => {
  const currentlyLight = document.body.classList.contains('light-theme');
  manualThemeOverride = currentlyLight ? 'dark' : 'light';
  applyTheme(manualThemeOverride, false);
});

// Aplicar al abrir la app y revisar cada minuto si cambia la franja horaria
applyTheme(getThemeByCurrentHour(), true);
setInterval(() => {
  if (!manualThemeOverride) applyTheme(getThemeByCurrentHour(), true);
}, 60000);

