// TwitSticker Client Application

document.addEventListener('DOMContentLoaded', () => {
  // Lucide Icons initialization
  if (window.lucide) {
    window.lucide.createIcons();
  }

  // App State
  const state = {
    currentSourceType: null, // 'url' | 'file' | 'sample'
    videoUrl: null,
    localFile: null,
    mediaMetadata: null,
    duration: 3.0,
    startTime: 0.0,
    trimDuration: 3.0,
    fps: 14,
    speed: 1.0,
    fitMode: 'fit', // 'fit' | 'crop'
    loopMode: 'normal', // 'normal' | 'reverse' | 'boomerang'
    borderStyle: 'none', // 'none' | 'white' | 'rounded' | 'circle'
    includeSound: false, // Pro WhatsApp sticker sound (.opus)
    customSoundFile: null,
    lastResult: null,
    currentStickerBlob: null
  };

  // Google Analytics & Google Tag Manager Event Tracking Helper
  function trackEvent(eventName, params = {}) {
    try {
      if (typeof window.gtag === 'function') {
        window.gtag('event', eventName, params);
      }
      if (window.dataLayer && Array.isArray(window.dataLayer)) {
        window.dataLayer.push({
          event: eventName,
          ...params
        });
      }
    } catch (e) {
      console.debug('Analytics error:', e);
    }
  }

  // Local Storage Key & Helpers (Declared upfront to prevent TDZ ReferenceError)
  const STORAGE_KEY = 'twit_stickers_history_v1';

  function getHistory() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
    } catch (e) {
      return [];
    }
  }

  function saveToHistory(item) {
    try {
      const list = getHistory();
      const entry = {
        id: item.stickerId,
        url: item.url,
        downloadUrl: item.downloadUrl,
        packUrl: item.packUrl,
        sizeKb: item.sizeKb,
        packName: item.metadata?.packName || 'Twitter Sticker',
        timestamp: Date.now()
      };
      list.unshift(entry);
      const trimmed = list.slice(0, 20);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
      updateHistoryBadge();
    } catch (e) {
      console.warn('Failed to save to history:', e);
    }
  }

  function updateHistoryBadge() {
    try {
      const list = getHistory();
      if (historyCountBadge) {
        if (list.length > 0) {
          historyCountBadge.textContent = list.length;
          historyCountBadge.classList.remove('hidden');
        } else {
          historyCountBadge.classList.add('hidden');
        }
      }
    } catch (e) {}
  }

  // DOM Elements
  const tabLinkBtn = document.getElementById('tabLinkBtn');
  const tabDownloadBtn = document.getElementById('tabDownloadBtn');
  const tabUploadBtn = document.getElementById('tabUploadBtn');
  const tabPresetBtn = document.getElementById('tabPresetBtn');
  const tabLinkContent = document.getElementById('tabLinkContent');
  const tabDownloadContent = document.getElementById('tabDownloadContent');
  const tabUploadContent = document.getElementById('tabUploadContent');
  const tabPresetContent = document.getElementById('tabPresetContent');

  const downloadMediaForm = document.getElementById('downloadMediaForm');
  const downloadUrlInput = document.getElementById('downloadUrlInput');
  const downloadPasteBtn = document.getElementById('downloadPasteBtn');
  const downloadFetchBtn = document.getElementById('downloadFetchBtn');
  const downloadResultCard = document.getElementById('downloadResultCard');
  const downloadThumbImg = document.getElementById('downloadThumbImg');
  const downloadThumbPlaceholder = document.getElementById('downloadThumbPlaceholder');
  const downloadPlatformBadge = document.getElementById('downloadPlatformBadge');
  const downloadTitle = document.getElementById('downloadTitle');
  const downloadMeta = document.getElementById('downloadMeta');
  const downloadToStickerBtn = document.getElementById('downloadToStickerBtn');
  const downloadFormatsList = document.getElementById('downloadFormatsList');
  const studioDownloadOriginalBtn = document.getElementById('studioDownloadOriginalBtn');

  const urlForm = document.getElementById('urlForm');
  const tweetUrlInput = document.getElementById('tweetUrlInput');
  const pasteBtn = document.getElementById('pasteBtn');
  const fetchBtn = document.getElementById('fetchBtn');
  const quickTryBtn = document.getElementById('quickTryBtn');

  const dropZone = document.getElementById('dropZone');
  const fileInput = document.getElementById('fileInput');

  const sampleCardsContainer = document.getElementById('sampleCardsContainer');

  const errorAlert = document.getElementById('errorAlert');
  const errorTitle = document.getElementById('errorTitle');
  const errorMessage = document.getElementById('errorMessage');
  const closeErrorBtn = document.getElementById('closeErrorBtn');

  const studioSection = document.getElementById('studioSection');
  const mediaTitleDisplay = document.getElementById('mediaTitleDisplay');
  const mediaAuthorDisplay = document.getElementById('mediaAuthorDisplay');
  const durationDisplay = document.getElementById('durationDisplay');
  const resetMediaBtn = document.getElementById('resetMediaBtn');

  // Preview elements
  const previewContainer = document.getElementById('previewContainer');
  const directVideoWrapper = document.getElementById('directVideoWrapper');
  const directStickerWrapper = document.getElementById('directStickerWrapper');
  const chatBubble = document.getElementById('chatBubble');
  const sourceVideoDirect = document.getElementById('sourceVideoDirect');
  const sourceVideoBubble = document.getElementById('sourceVideoBubble');
  const sourceImgDirect = document.getElementById('sourceImgDirect');
  const sourceImgBubble = document.getElementById('sourceImgBubble');
  const finalStickerBubbleImg = document.getElementById('finalStickerBubbleImg');

  const videoPreviewBox = document.getElementById('videoPreviewBox');
  const videoPlayPauseOverlay = document.getElementById('videoPlayPauseOverlay');
  const playPauseIcon = document.getElementById('playPauseIcon');

  function updatePlayPauseUI(isPlaying) {
    if (!videoPlayPauseOverlay) return;
    if (isPlaying) {
      videoPlayPauseOverlay.classList.add('opacity-0', 'pointer-events-none');
      videoPlayPauseOverlay.classList.remove('opacity-90', 'pointer-events-auto');
    } else {
      videoPlayPauseOverlay.classList.remove('opacity-0', 'pointer-events-none');
      videoPlayPauseOverlay.classList.add('opacity-90', 'pointer-events-auto');
    }
  }

  function toggleVideoPlayback() {
    if (!sourceVideoDirect) return;
    if (sourceVideoDirect.paused) {
      sourceVideoDirect.play().then(() => updatePlayPauseUI(true)).catch(e => console.log('Play handled:', e));
    } else {
      sourceVideoDirect.pause();
      updatePlayPauseUI(false);
    }
  }

  if (sourceVideoDirect) {
    sourceVideoDirect.addEventListener('play', () => updatePlayPauseUI(true));
    sourceVideoDirect.addEventListener('pause', () => updatePlayPauseUI(false));
    sourceVideoDirect.addEventListener('ended', () => updatePlayPauseUI(false));
  }

  if (videoPlayPauseOverlay) {
    videoPlayPauseOverlay.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleVideoPlayback();
    });
  }

  if (videoPreviewBox) {
    videoPreviewBox.addEventListener('click', toggleVideoPlayback);
  }

  const bgCheckerBtn = document.getElementById('bgCheckerBtn');
  const bgDarkChatBtn = document.getElementById('bgDarkChatBtn');
  const bgLightChatBtn = document.getElementById('bgLightChatBtn');

  // Sliders & Controls
  const trimStartSlider = document.getElementById('trimStartSlider');
  const trimDurationSlider = document.getElementById('trimDurationSlider');
  const trimStartVal = document.getElementById('trimStartVal');
  const trimDurationVal = document.getElementById('trimDurationVal');
  const trimStartLabel = document.getElementById('trimStartLabel');
  const trimEndLabel = document.getElementById('trimEndLabel');
  const trimDurationLabel = document.getElementById('trimDurationLabel');

  const fitModePad = document.getElementById('fitModePad');
  const fitModeCrop = document.getElementById('fitModeCrop');

  const toggleMetaBtn = document.getElementById('toggleMetaBtn');
  const metaChevron = document.getElementById('metaChevron');
  const metaFields = document.getElementById('metaFields');
  const metaPackName = document.getElementById('metaPackName');
  const metaAuthor = document.getElementById('metaAuthor');
  const metaEmojis = document.getElementById('metaEmojis');

  const convertBtn = document.getElementById('convertBtn');
  const conversionProgress = document.getElementById('conversionProgress');
  const progressStatusText = document.getElementById('progressStatusText');

  // Result Section Elements
  const resultSection = document.getElementById('resultSection');
  const finalStickerImg = document.getElementById('finalStickerImg');
  const finalSizeBadge = document.getElementById('finalSizeBadge');
  const downloadStickerBtn = document.getElementById('downloadStickerBtn');
  const downloadPackBtn = document.getElementById('downloadPackBtn');
  const copyStickerClipboardBtn = document.getElementById('copyStickerClipboardBtn');
  const copyBtnText = document.getElementById('copyBtnText');
  const tabSendWeb = document.getElementById('tabSendWeb');
  const tabSendMobile = document.getElementById('tabSendMobile');
  const panelSendWeb = document.getElementById('panelSendWeb');
  const panelSendMobile = document.getElementById('panelSendMobile');
  const showQrBtn = document.getElementById('showQrBtn');

  // Switch between Web and Mobile tabs in result section
  if (tabSendWeb && tabSendMobile) {
    tabSendWeb.addEventListener('click', () => {
      tabSendWeb.classList.add('bg-slate-800', 'text-white');
      tabSendWeb.classList.remove('text-slate-400');
      tabSendMobile.classList.remove('bg-slate-800', 'text-white');
      tabSendMobile.classList.add('text-slate-400');
      panelSendWeb.classList.remove('hidden');
      panelSendMobile.classList.add('hidden');
    });

    tabSendMobile.addEventListener('click', () => {
      tabSendMobile.classList.add('bg-slate-800', 'text-white');
      tabSendMobile.classList.remove('text-slate-400');
      tabSendWeb.classList.remove('bg-slate-800', 'text-white');
      tabSendWeb.classList.add('text-slate-400');
      panelSendMobile.classList.remove('hidden');
      panelSendWeb.classList.add('hidden');
    });
  }

  // Copy Sticker to Clipboard for WhatsApp Web (Ctrl+V)
  if (copyStickerClipboardBtn) {
    copyStickerClipboardBtn.addEventListener('click', async () => {
      if (!state.lastResult) return;
      
      const originalText = copyBtnText ? copyBtnText.textContent : 'Copy WebP to Clipboard';
      if (copyBtnText) copyBtnText.textContent = 'Copying...';

      try {
        // Fetch raw animated WebP sticker
        const res = await fetch(state.lastResult.url);
        const webpBlob = await res.blob();

        let copied = false;
        // Attempt 1: Modern Chromium clipboard image/webp
        // IMPORTANT: Do NOT fall back to image/png on a canvas, because pasting image/png into WhatsApp sends a static PHOTO!
        if (typeof ClipboardItem !== 'undefined') {
          try {
            await navigator.clipboard.write([
              new ClipboardItem({ 'image/webp': webpBlob })
            ]);
            copied = true;
          } catch (webpErr) {
            console.log('Browser Clipboard API does not allow image/webp; triggering direct .webp download instead so it sends as a true sticker:', webpErr);
          }
        }

        if (copied) {
          if (copyBtnText) copyBtnText.textContent = 'WebP Copied! Paste in WhatsApp Web';
        } else {
          // Trigger direct .webp file download so the user can drag-and-drop the real .webp sticker (avoiding PNG photo conversion)
          const a = document.createElement('a');
          a.href = state.lastResult.downloadUrl || state.lastResult.url;
          a.download = `whatsapp-sticker-${state.lastResult.stickerId.slice(0, 8)}.webp`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          if (copyBtnText) copyBtnText.textContent = 'Downloaded .webp! Drag file into WhatsApp Web chat';
        }

        copyStickerClipboardBtn.classList.add('ring-2', 'ring-emerald-400');

        setTimeout(() => {
          if (copyBtnText) copyBtnText.textContent = originalText;
          copyStickerClipboardBtn.classList.remove('ring-2', 'ring-emerald-400');
        }, 4000);

      } catch (err) {
        console.error('Clipboard copy error:', err);
        if (copyBtnText) copyBtnText.textContent = 'Drag downloaded .webp file into WhatsApp Web';
        setTimeout(() => {
          if (copyBtnText) copyBtnText.textContent = originalText;
        }, 3000);
      }
    });
  }

  // Network Access Modal Elements
  const networkAccessBtn = document.getElementById('networkAccessBtn');
  const networkModal = document.getElementById('networkModal');
  const networkQrBox = document.getElementById('networkQrBox');
  const networkAddressesList = document.getElementById('networkAddressesList');
  const closeNetworkModal = document.getElementById('closeNetworkModal');
  const doneNetworkBtn = document.getElementById('doneNetworkBtn');

  // Load and show Network Access
  async function openNetworkModal() {
    try {
      const res = await fetch('/api/network-info');
      const data = await res.json();
      const primaryUrl = data.primaryUrl || window.location.href;

      // Render QR Code
      networkQrBox.innerHTML = '';
      new QRCode(networkQrBox, {
        text: primaryUrl,
        width: 170,
        height: 170,
        colorDark: '#000000',
        colorLight: '#ffffff',
        correctLevel: QRCode.CorrectLevel.M
      });

      // Render Addresses List
      networkAddressesList.innerHTML = '';

      const addresses = data.networkAddresses || [];
      if (addresses.length === 0) {
        addresses.push({ interface: 'Local', ip: window.location.hostname, url: window.location.href });
      }

      addresses.forEach(addr => {
        const item = document.createElement('div');
        item.className = 'p-2.5 bg-slate-950 rounded-xl border border-slate-800 flex items-center justify-between gap-2';
        item.innerHTML = `
          <div class="truncate">
            <span class="text-[10px] text-slate-500 uppercase font-bold tracking-wider block">${addr.interface}</span>
            <span class="text-xs font-mono font-medium text-emerald-400 select-all">${addr.url}</span>
          </div>
          <button type="button" class="copy-url-btn px-2.5 py-1 text-xs rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition flex items-center gap-1 shrink-0">
            <i data-lucide="copy" class="w-3.5 h-3.5"></i>
            <span>Copy</span>
          </button>
        `;

        const copyBtn = item.querySelector('.copy-url-btn');
        copyBtn.addEventListener('click', () => {
          navigator.clipboard.writeText(addr.url);
          copyBtn.innerHTML = `<span>Copied!</span>`;
          setTimeout(() => {
            copyBtn.innerHTML = `<i data-lucide="copy" class="w-3.5 h-3.5"></i><span>Copy</span>`;
            if (window.lucide) window.lucide.createIcons();
          }, 2000);
        });

        networkAddressesList.appendChild(item);
      });

      networkModal.classList.remove('hidden');
      if (window.lucide) window.lucide.createIcons();
    } catch (e) {
      console.error('Failed to load network info:', e);
    }
  }

  if (networkAccessBtn) {
    networkAccessBtn.addEventListener('click', openNetworkModal);
  }
  if (closeNetworkModal) {
    closeNetworkModal.addEventListener('click', () => networkModal.classList.add('hidden'));
  }
  if (doneNetworkBtn) {
    doneNetworkBtn.addEventListener('click', () => networkModal.classList.add('hidden'));
  }

  // QR Modal
  const qrModal = document.getElementById('qrModal');
  const qrcodeBox = document.getElementById('qrcodeBox');
  const closeQrModal = document.getElementById('closeQrModal');
  const doneQrBtn = document.getElementById('doneQrBtn');

  // Closed Alpha Modal & Banner
  const alphaNoticeBanner = document.getElementById('alphaNoticeBanner');
  const closeAlphaBannerBtn = document.getElementById('closeAlphaBannerBtn');
  const openAlphaBannerCtaBtn = document.getElementById('openAlphaBannerCtaBtn');
  const openAlphaModalBtn = document.getElementById('openAlphaModalBtn');
  const openAlphaNavBtn = document.getElementById('openAlphaNavBtn');
  const alphaTesterModal = document.getElementById('alphaTesterModal');
  const closeAlphaModal = document.getElementById('closeAlphaModal');
  const alphaSignupForm = document.getElementById('alphaSignupForm');
  const alphaEmailInput = document.getElementById('alphaEmailInput');
  const alphaSubmitBtn = document.getElementById('alphaSubmitBtn');
  const alphaSubmitBtnText = document.getElementById('alphaSubmitBtnText');
  const alphaFeedbackBox = document.getElementById('alphaFeedbackBox');
  const alphaFeedbackTitle = document.getElementById('alphaFeedbackTitle');
  const alphaFeedbackMsg = document.getElementById('alphaFeedbackMsg');

  // History Modal
  const viewHistoryBtn = document.getElementById('viewHistoryBtn');
  const historyCountBadge = document.getElementById('historyCountBadge');
  const historyModal = document.getElementById('historyModal');
  const historyList = document.getElementById('historyList');
  const closeHistoryModal = document.getElementById('closeHistoryModal');
  const closeHistoryBtn2 = document.getElementById('closeHistoryBtn2');
  const clearHistoryBtn = document.getElementById('clearHistoryBtn');

  // ================= TAB MANAGEMENT =================
  function switchTab(activeTab) {
    document.querySelectorAll("#maker .tab-btn").forEach(btn => btn.setAttribute("aria-pressed", String(btn.id.toLowerCase() === "tab" + activeTab + "btn")));
    [tabLinkBtn, tabDownloadBtn, tabUploadBtn, tabPresetBtn].forEach(btn => {
      if (!btn) return;
      btn.setAttribute('aria-pressed', String(btn.id.toLowerCase() === 'tab' + activeTab + 'btn'));
      btn.classList.remove('bg-slate-800', 'text-[#25D366]', 'text-sky-400');
      btn.classList.add('text-slate-400');
    });

    tabLinkContent.classList.add('hidden');
    if (tabDownloadContent) tabDownloadContent.classList.add('hidden');
    tabUploadContent.classList.add('hidden');
    if (tabPresetContent) tabPresetContent.classList.add('hidden');

    if (activeTab === 'link') {
      tabLinkBtn.classList.add('bg-slate-800', 'text-[#25D366]');
      tabLinkBtn.classList.remove('text-slate-400');
      tabLinkContent.classList.remove('hidden');
    } else if (activeTab === 'download' && tabDownloadBtn && tabDownloadContent) {
      tabDownloadBtn.classList.add('bg-slate-800', 'text-sky-400');
      tabDownloadBtn.classList.remove('text-slate-400');
      tabDownloadContent.classList.remove('hidden');
    } else if (activeTab === 'upload') {
      tabUploadBtn.classList.add('bg-slate-800', 'text-[#25D366]');
      tabUploadBtn.classList.remove('text-slate-400');
      tabUploadContent.classList.remove('hidden');
    } else if (activeTab === 'preset' && tabPresetBtn && tabPresetContent) {
      tabPresetBtn.classList.add('bg-slate-800', 'text-[#25D366]');
      tabPresetBtn.classList.remove('text-slate-400');
      tabPresetContent.classList.remove('hidden');
      loadSamplePresets();
    }
  }

  tabLinkBtn.addEventListener('click', () => switchTab('link'));
  if (tabDownloadBtn) tabDownloadBtn.addEventListener('click', () => switchTab('download'));
  tabUploadBtn.addEventListener('click', () => switchTab('upload'));
  if (tabPresetBtn) tabPresetBtn.addEventListener('click', () => switchTab('preset'));
  if (quickTryBtn) quickTryBtn.addEventListener('click', () => switchTab('preset'));

  // Auto-select Download Media tab when landing on a *-downloader SEO route or ?tab=download
  if (
    tabDownloadBtn &&
    (window.location.pathname.toLowerCase().includes('downloader') ||
      new URLSearchParams(window.location.search).get('tab') === 'download')
  ) {
    switchTab('download');
  }

  // ================= SOCIAL MEDIA DOWNLOADER =================
  let lastInspectedDownload = null;

  function formatBytesCompact(bytes) {
    if (!bytes || !Number.isFinite(bytes)) return '';
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${bytes} B`;
  }

  function formatDurationCompact(sec) {
    if (!sec || !Number.isFinite(sec)) return '';
    const total = Math.round(sec);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  if (downloadPasteBtn && downloadUrlInput) {
    downloadPasteBtn.addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          downloadUrlInput.value = text.trim();
          downloadUrlInput.focus();
        }
      } catch (err) {
        downloadUrlInput.focus();
      }
    });
  }

  if (downloadToStickerBtn) {
    downloadToStickerBtn.addEventListener('click', () => {
      if (!lastInspectedDownload || !lastInspectedDownload.bestUrl) return;
      state.currentSourceType = 'url';
      state.videoUrl = lastInspectedDownload.bestUrl;
      state.localFile = null;
      state.mediaMetadata = {
        videoUrl: lastInspectedDownload.bestUrl,
        title: lastInspectedDownload.title,
        author: lastInspectedDownload.author,
        mediaType: lastInspectedDownload.mediaType,
        source: lastInspectedDownload.source
      };
      loadMediaIntoStudio(
        lastInspectedDownload.bestUrl,
        lastInspectedDownload.title,
        lastInspectedDownload.author,
        lastInspectedDownload.mediaType
      );
    });
  }

  if (downloadMediaForm && downloadUrlInput && downloadFetchBtn) {
    downloadMediaForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideError();
      const url = downloadUrlInput.value.trim();
      if (!url) return;

      downloadFetchBtn.disabled = true;
      downloadFetchBtn.innerHTML = `
        <div class="w-4 h-4 border-2 border-slate-950 border-t-transparent rounded-full animate-spin"></div>
        <span>Fetching...</span>
      `;
      if (downloadResultCard) downloadResultCard.classList.add('hidden');

      trackEvent('media_download_inspect', { status: 'start' });

      try {
        const authHeaders = window.TwitPro ? await window.TwitPro.getAuthHeaders() : {};
        const res = await fetch('/api/media/inspect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ url })
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Could not extract downloadable media from this link');
        }

        lastInspectedDownload = data;
        trackEvent('media_download_inspect', { status: 'success', platform: data.platform || 'unknown' });

        if (downloadPlatformBadge) downloadPlatformBadge.textContent = data.platform || 'Social Media';
        if (downloadTitle) downloadTitle.textContent = data.title || 'Media Ready to Download';

        const durStr = formatDurationCompact(data.duration);
        if (downloadMeta) {
          downloadMeta.textContent = [data.author || data.platform, durStr ? `Duration: ${durStr}` : '']
            .filter(Boolean)
            .join(' • ');
        }

        if (downloadThumbImg && downloadThumbPlaceholder) {
          if (data.thumbnail) {
            const thumbSrc = (data.thumbnail.startsWith('http://') || data.thumbnail.startsWith('https://'))
              ? `/api/proxy-media?url=${encodeURIComponent(data.thumbnail)}`
              : data.thumbnail;
            downloadThumbImg.src = thumbSrc;
            downloadThumbImg.classList.remove('hidden');
            downloadThumbPlaceholder.classList.add('hidden');
            downloadThumbImg.onerror = () => {
              downloadThumbImg.classList.add('hidden');
              downloadThumbPlaceholder.classList.remove('hidden');
            };
          } else {
            downloadThumbImg.classList.add('hidden');
            downloadThumbPlaceholder.classList.remove('hidden');
          }
        }

        if (downloadToStickerBtn) {
          if (data.bestUrl) {
            downloadToStickerBtn.classList.remove('hidden');
          } else {
            downloadToStickerBtn.classList.add('hidden');
          }
        }

        if (downloadFormatsList) {
          downloadFormatsList.innerHTML = '';
          const formats = Array.isArray(data.formats) ? data.formats : [];
          formats.forEach((fmt, idx) => {
            const params = new URLSearchParams();
            if (fmt.url) params.set('url', fmt.url);
            if (data.sourceUrl) params.set('sourceUrl', data.sourceUrl);
            if (fmt.formatId) params.set('formatId', fmt.formatId);
            if (fmt.needsMerge) params.set('needsMerge', '1');
            if (fmt.mode) params.set('mode', fmt.mode);
            params.set('ext', fmt.ext || 'mp4');
            params.set('filename', (data.title || data.platform || 'twitsticker-media').slice(0, 60));

            const downloadHref = `/api/media/download?${params.toString()}`;
            const sizeText = formatBytesCompact(fmt.filesize);
            const isAudio = fmt.type === 'audio';
            const isImage = fmt.type === 'image';
            const isBest = idx === 0 && !isAudio;

            const a = document.createElement('a');
            a.href = downloadHref;
            a.download = '';
            a.className = isBest
              ? 'flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-semibold text-xs transition shadow-md shadow-sky-400/15'
              : 'flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-100 font-medium text-xs transition';

            const iconName = isAudio ? 'music' : (isImage ? 'image' : 'download');
            const badgeClass = isBest
              ? 'px-1.5 py-0.5 rounded bg-slate-950/15 text-slate-950 font-bold uppercase text-[10px]'
              : 'px-1.5 py-0.5 rounded bg-slate-800 text-sky-300 font-semibold uppercase text-[10px] border border-slate-700';

            a.innerHTML = `
              <span class="flex items-center gap-2 min-w-0">
                <i data-lucide="${iconName}" class="w-4 h-4 shrink-0"></i>
                <span class="truncate">${fmt.label || 'Download'}</span>
                ${sizeText ? `<span class="opacity-70 text-[10px] shrink-0">(${sizeText})</span>` : ''}
              </span>
              <span class="${badgeClass}">${(fmt.ext || 'mp4').toUpperCase()}</span>
            `;

            a.addEventListener('click', () => {
              trackEvent('media_download_click', { platform: data.platform || 'unknown', ext: fmt.ext || 'mp4' });
              if (fmt.needsMerge) {
                showToast('Preparing HD/audio file on server... download will start shortly.');
              }
            });

            downloadFormatsList.appendChild(a);
          });
        }

        if (downloadResultCard) downloadResultCard.classList.remove('hidden');
        if (window.lucide) lucide.createIcons();
      } catch (err) {
        trackEvent('media_download_inspect', { status: 'error', error_message: err.message });
        showError('Media Download Error', err.message);
      } finally {
        downloadFetchBtn.disabled = false;
        downloadFetchBtn.innerHTML = `
          <i data-lucide="search" class="w-4 h-4"></i>
          <span>Get Downloads</span>
        `;
        if (window.lucide) lucide.createIcons();
      }
    });
  }

  // Paste from clipboard helper
  pasteBtn.addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        tweetUrlInput.value = text.trim();
        tweetUrlInput.focus();
      }
    } catch (err) {
      tweetUrlInput.focus();
    }
  });

  // ================= ERROR HANDLING =================
  function showError(title, msg) {
    errorTitle.textContent = title;
    errorMessage.textContent = msg;
    errorAlert.classList.remove('hidden');
    errorAlert.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function hideError() {
    errorAlert.classList.add('hidden');
  }

  closeErrorBtn.addEventListener('click', hideError);

  // ================= URL FORM SUBMISSION =================
  urlForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError();
    const url = tweetUrlInput.value.trim();
    if (!url) return;

    fetchBtn.disabled = true;
    fetchBtn.innerHTML = `
      <div class="w-4 h-4 border-2 border-slate-950 border-t-transparent rounded-full animate-spin"></div>
      <span>Extracting...</span>
    `;

    trackEvent('extract_tweet', { status: 'start' });

    try {
      const authHeaders = window.TwitPro ? await window.TwitPro.getAuthHeaders() : {};
      const res = await fetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ url })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to extract video/GIF from link');
      }

      state.currentSourceType = 'url';
      state.videoUrl = data.videoUrl;
      state.localFile = null;
      state.mediaMetadata = data;

      trackEvent('extract_tweet', { 
        status: 'success', 
        title: (data.title || '').slice(0, 50) 
      });

      loadMediaIntoStudio(data.videoUrl, data.title, data.author, data.mediaType);
    } catch (err) {
      trackEvent('extract_tweet', { 
        status: 'error', 
        error_message: err.message 
      });
      showError('Media Link Extraction Error', err.message);
    } finally {
      fetchBtn.disabled = false;
      fetchBtn.innerHTML = `
        <i data-lucide="arrow-right" class="w-4 h-4"></i>
        <span>Load Media</span>
      `;
      if (window.lucide) window.lucide.createIcons();
    }
  });

  // ================= FILE UPLOAD =================
  dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });
  dropZone.addEventListener('click', () => fileInput.click());
  
  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('border-[#25D366]', 'bg-[#25D366]/5');
  });

  dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('border-[#25D366]', 'bg-[#25D366]/5');
  });

  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('border-[#25D366]', 'bg-[#25D366]/5');
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFileSelected(e.dataTransfer.files[0]);
    }
  });

  fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) {
      const picked = e.target.files[0];
      fileInput.value = '';
      handleFileSelected(picked);
    }
  });

  function handleFileSelected(file) {
    hideError();
    const mime = (file.type || '').toLowerCase();
    const hasAllowedExt = /\.(mp4|webm|mov|m4v|mkv|avi|gif|webp|apng|png|jpe?g)$/i.test(file.name || '');
    if (!mime.startsWith('video/') && !mime.startsWith('image/') && !hasAllowedExt) {
      return showError('Unsupported File', 'Please upload a video (.mp4, .webm, .mov) or animated GIF/photo.');
    }

    trackEvent('upload_media_file', { 
      file_type: file.type, 
      file_size_kb: Math.round(file.size / 1024) 
    });

    state.currentSourceType = 'file';
    state.localFile = file;
    state.videoUrl = URL.createObjectURL(file);
    state.mediaMetadata = {
      title: file.name,
      author: 'Local File'
    };

    loadMediaIntoStudio(state.videoUrl, file.name, 'Uploaded File');
  }

  // ================= SAMPLE PRESETS =================
  async function loadSamplePresets() {
    if (sampleCardsContainer.children.length > 0) return; // already loaded
    try {
      const res = await fetch('/api/samples');
      const { samples } = await res.json();

      sampleCardsContainer.innerHTML = '';
      samples.forEach(sample => {
        const isGif = sample.url.toLowerCase().endsWith('.gif');
        const mediaHtml = isGif
          ? `<img src="${sample.url}" class="w-full h-full object-cover group-hover:scale-105 transition duration-300" alt="${sample.title}">`
          : `<video src="${sample.url}" class="w-full h-full object-cover group-hover:scale-105 transition duration-300" muted loop playsinline></video>`;

        const card = document.createElement('div');
        card.className = 'bg-slate-950 p-2.5 rounded-xl border border-slate-800 hover:border-[#25D366] transition cursor-pointer group flex flex-col justify-between';
        card.innerHTML = `
          <div class="w-full aspect-video rounded-lg overflow-hidden bg-slate-900 mb-2 relative flex items-center justify-center">
            ${mediaHtml}
            <span class="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-bold text-emerald-400">
              ${sample.badge}
            </span>
          </div>
          <div>
            <h4 class="text-xs font-semibold text-slate-200 group-hover:text-[#25D366] transition truncate">${sample.title}</h4>
            <span class="text-[10px] text-slate-500">${sample.author}</span>
          </div>
        `;

        // Video hover preview (if video)
        const vid = card.querySelector('video');
        if (vid) {
          card.addEventListener('mouseenter', () => vid.play().catch(() => {}));
          card.addEventListener('mouseleave', () => vid.pause());
        }

        // Card click to load
        card.addEventListener('click', () => {
          hideError();
          trackEvent('select_sample_preset', { sample_title: sample.title });
          state.currentSourceType = 'sample';
          state.videoUrl = sample.url;
          state.localFile = null;
          state.mediaMetadata = {
            title: sample.title,
            author: sample.author
          };
          loadMediaIntoStudio(sample.url, sample.title, sample.author);
        });

        sampleCardsContainer.appendChild(card);
      });
    } catch (err) {
      console.error('Failed to load samples:', err);
    }
  }

  // ================= STUDIO & VIDEO CONTROLS =================
  function loadMediaIntoStudio(url, title, author, mediaType) {
    mediaTitleDisplay.textContent = title || 'Animated Media';
    mediaAuthorDisplay.textContent = `${author || 'Media Source'} • 512x512 Ready`;

    const isGifOrImg =
      mediaType === 'gif' ||
      (state.mediaMetadata && (state.mediaMetadata.mediaType === 'gif' || state.mediaMetadata.isGif)) ||
      /\.(gif|webp|apng|png|jpe?g)(\?.*)?$/i.test(url) ||
      (state.localFile && state.localFile.type.startsWith('image/'));

    // Route external HTTP/HTTPS media through proxy to bypass CDN 403 hotlink blocks
    const isRemoteHttp = url.startsWith('http://') || url.startsWith('https://');
    const streamUrl = isRemoteHttp ? `/api/proxy-media?url=${encodeURIComponent(url)}` : url;

    // Show "Download Video / Original" button in Studio header for remote links
    if (studioDownloadOriginalBtn) {
      if (isRemoteHttp) {
        const extMatch = url.match(/\.(mp4|gif|webm|mov|webp|png|jpe?g)(\?|$)/i);
        const dlExt = extMatch ? extMatch[1].toLowerCase().replace('jpeg', 'jpg') : (isGifOrImg ? 'gif' : 'mp4');
        const dlParams = new URLSearchParams({
          url,
          ext: dlExt,
          filename: (title || 'twitsticker-media').slice(0, 60)
        });
        studioDownloadOriginalBtn.href = `/api/media/download?${dlParams.toString()}`;
        studioDownloadOriginalBtn.classList.remove('hidden');
      } else {
        studioDownloadOriginalBtn.classList.add('hidden');
      }
    }

    function showAsGifImage(imgSrc) {
      sourceVideoDirect.classList.add('hidden');
      try { sourceVideoDirect.pause(); } catch (e) {}
      if (sourceVideoBubble) sourceVideoBubble.classList.add('hidden');
      if (videoPlayPauseOverlay) {
        videoPlayPauseOverlay.classList.add('opacity-0', 'pointer-events-none');
        videoPlayPauseOverlay.classList.remove('opacity-90', 'pointer-events-auto');
      }
      sourceImgDirect.classList.remove('hidden');
      if (sourceImgBubble) sourceImgBubble.classList.remove('hidden');

      sourceImgDirect.onerror = () => {
        if (sourceImgDirect.src !== url) {
          sourceImgDirect.src = url;
        }
      };
      sourceImgDirect.src = imgSrc;
      if (sourceImgBubble) sourceImgBubble.src = imgSrc;

      state.startTime = 0;
      state.trimDuration = 3.5;
      trimStartSlider.value = 0;
      trimDurationSlider.value = 3.5;

      durationDisplay.textContent = 'Animated GIF Loop';
      trimStartSlider.disabled = true;
      trimDurationSlider.disabled = true;
      trimStartSlider.classList.add('opacity-40');
      trimDurationSlider.classList.add('opacity-40');
      trimStartVal.textContent = '0.0s';
      trimDurationVal.textContent = 'Full';
      trimStartLabel.textContent = '0.0s';
      trimEndLabel.textContent = 'End';
      trimDurationLabel.textContent = 'Full Loop';
    }

    if (isGifOrImg) {
      showAsGifImage(streamUrl);
    } else {
      // Show video preview elements, hide image preview elements
      sourceImgDirect.classList.add('hidden');
      if (sourceImgBubble) sourceImgBubble.classList.add('hidden');
      sourceVideoDirect.classList.remove('hidden');
      if (sourceVideoBubble) sourceVideoBubble.classList.remove('hidden');

      trimStartSlider.disabled = false;
      trimDurationSlider.disabled = false;
      trimStartSlider.classList.remove('opacity-40');
      trimDurationSlider.classList.remove('opacity-40');

      // Crucial for mobile Chrome autoplay: set defaultMuted & attributes
      sourceVideoDirect.defaultMuted = true;
      sourceVideoDirect.muted = true;
      sourceVideoDirect.playsInline = true;
      sourceVideoDirect.setAttribute('muted', '');
      sourceVideoDirect.setAttribute('playsinline', '');
      sourceVideoDirect.setAttribute('webkit-playsinline', '');
      
      if (sourceVideoBubble) {
        sourceVideoBubble.defaultMuted = true;
        sourceVideoBubble.muted = true;
        sourceVideoBubble.playsInline = true;
        sourceVideoBubble.setAttribute('muted', '');
        sourceVideoBubble.setAttribute('playsinline', '');
        sourceVideoBubble.setAttribute('webkit-playsinline', '');
      }

      // Set thumbnail poster so mobile browsers show the actual frame instead of a grey placeholder
      const posterThumb = (state.mediaMetadata && state.mediaMetadata.thumbnail) || '';
      if (posterThumb) {
        sourceVideoDirect.poster = posterThumb;
        if (sourceVideoBubble) sourceVideoBubble.poster = posterThumb;
      }

      // Handle video error with graceful direct fallback, then GIF <img> fallback if stream is actually an image/GIF
      let triedDirectVideo = false;
      sourceVideoDirect.onerror = () => {
        if (!triedDirectVideo && sourceVideoDirect.src !== url) {
          triedDirectVideo = true;
          console.warn('Video proxy stream error, falling back to direct:', sourceVideoDirect.error);
          sourceVideoDirect.src = url;
        } else {
          console.warn('URL is not a video stream, falling back to GIF/Image preview');
          showAsGifImage(streamUrl);
        }
      };

      // Load into preview videos
      sourceVideoDirect.src = streamUrl;
      if (sourceVideoBubble) sourceVideoBubble.src = streamUrl;

      sourceVideoDirect.playbackRate = state.speed;
      if (sourceVideoBubble) sourceVideoBubble.playbackRate = state.speed;

      sourceVideoDirect.play().catch(e => {
        console.log('Mobile autoplay paused/restricted, showing tap-to-play button:', e);
        updatePlayPauseUI(false);
      });
      if (sourceVideoBubble) sourceVideoBubble.play().catch(() => {});

      // Wait for video metadata
      const onMeta = () => {
        const dur = sourceVideoDirect.duration || 3.0;
        state.duration = dur;
        
        durationDisplay.textContent = `${dur.toFixed(1)}s`;

        // Set sliders
        trimStartSlider.max = Math.max(0, dur - 0.5).toFixed(1);
        trimStartSlider.value = 0;
        state.startTime = 0;

        const tierMaxDur = (window.TwitPro && window.TwitPro.isPro()) ? 6.0 : 3.5;
        const safeDur = Math.min(3.5, dur);
        trimDurationSlider.max = Math.min(tierMaxDur, dur).toFixed(1);
        trimDurationSlider.value = safeDur.toFixed(1);
        state.trimDuration = safeDur;

        updateTrimLabels();

        sourceVideoDirect.removeEventListener('loadedmetadata', onMeta);
      };

      sourceVideoDirect.addEventListener('loadedmetadata', onMeta);
    }

    if (typeof resultStickerAudio !== 'undefined' && resultStickerAudio) {
      try { resultStickerAudio.pause(); } catch (e) {}
    }

    // Sync Studio preview audio button visibility & mute state
    if (typeof updateStudioSoundPreviewUI === 'function') {
      if (state.includeSound && !state.customSoundFile && window.TwitPro && window.TwitPro.isPro() && !isGifOrImg) {
        sourceVideoDirect.muted = false;
      }
      updateStudioSoundPreviewUI();
    }

    // Show Studio Section
    studioSection.classList.remove('hidden');
    resultSection.classList.add('hidden');
    studioSection.scrollIntoView({ behavior: 'smooth', block: 'start' });

    if (window.lucide) window.lucide.createIcons();
  }

  // Synchronized Trimmer Looper
  function enforceLoop(video) {
    if (!video) return;
    video.addEventListener('timeupdate', () => {
      const loopEnd = state.startTime + state.trimDuration;
      if (video.currentTime >= loopEnd || video.currentTime < state.startTime) {
        video.currentTime = state.startTime;
      }
    });
  }
  if (sourceVideoDirect) enforceLoop(sourceVideoDirect);
  if (sourceVideoBubble) enforceLoop(sourceVideoBubble);

  // Update Trim Labels
  function updateTrimLabels() {
    const start = parseFloat(trimStartSlider.value);
    const len = parseFloat(trimDurationSlider.value);
    const end = (start + len).toFixed(1);

    state.startTime = start;
    state.trimDuration = len;

    trimStartVal.textContent = `${start.toFixed(1)}s`;
    trimDurationVal.textContent = `${len.toFixed(1)}s`;

    trimStartLabel.textContent = `${start.toFixed(1)}s`;
    trimEndLabel.textContent = `${end}s`;
    trimDurationLabel.textContent = `${len.toFixed(1)}s`;

    sourceVideoDirect.currentTime = start;
    if (sourceVideoBubble) sourceVideoBubble.currentTime = start;
  }

  trimStartSlider.addEventListener('input', updateTrimLabels);
  trimDurationSlider.addEventListener('input', updateTrimLabels);

  // Fit Mode Toggle
  fitModePad.addEventListener('click', () => {
    state.fitMode = 'fit';
    fitModePad.classList.add('border-[#25D366]', 'bg-emerald-500/10');
    fitModePad.classList.remove('border-slate-800', 'bg-slate-950');

    fitModeCrop.classList.remove('border-[#25D366]', 'bg-emerald-500/10');
    fitModeCrop.classList.add('border-slate-800', 'bg-slate-950');

    [sourceVideoDirect, sourceVideoBubble, sourceImgDirect, sourceImgBubble].forEach(el => {
      if (el) el.style.objectFit = 'contain';
    });
  });

  fitModeCrop.addEventListener('click', () => {
    state.fitMode = 'crop';
    fitModeCrop.classList.add('border-[#25D366]', 'bg-emerald-500/10');
    fitModeCrop.classList.remove('border-slate-800', 'bg-slate-950');

    fitModePad.classList.remove('border-[#25D366]', 'bg-emerald-500/10');
    fitModePad.classList.add('border-slate-800', 'bg-slate-950');

    [sourceVideoDirect, sourceVideoBubble, sourceImgDirect, sourceImgBubble].forEach(el => {
      if (el) el.style.objectFit = 'cover';
    });
  });

  // Speed selection
  document.querySelectorAll('.speed-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.speed-btn').forEach(b => {
        b.classList.remove('bg-slate-800', 'text-white', 'font-semibold');
        b.classList.add('text-slate-400');
      });
      btn.classList.add('bg-slate-800', 'text-white', 'font-semibold');
      btn.classList.remove('text-slate-400');

      const spd = parseFloat(btn.dataset.speed);
      state.speed = spd;
      if (sourceVideoDirect) sourceVideoDirect.playbackRate = spd;
      if (sourceVideoBubble) sourceVideoBubble.playbackRate = spd;
    });
  });

  // FPS selection (16/20 fps gated for Pro)
  document.querySelectorAll('.fps-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetFps = parseInt(btn.dataset.fps, 10);
      if (btn.dataset.proFeature === 'true' && !(window.TwitPro && window.TwitPro.isPro())) {
        if (window.TwitPro) {
          window.TwitPro.openUpgradeModal(`${targetFps} FPS smooth playback & clips up to 6s require TwitSticker Pro.`);
        }
        return;
      }
      document.querySelectorAll('.fps-btn').forEach(b => {
        b.classList.remove('bg-emerald-500/20', 'border', 'border-emerald-500/30', 'text-emerald-300', 'font-semibold');
        b.classList.add('text-slate-400');
      });
      btn.classList.add('bg-emerald-500/20', 'border', 'border-emerald-500/30', 'text-emerald-300', 'font-semibold');
      btn.classList.remove('text-slate-400');

      state.fps = targetFps;
    });
  });

  // Pro Loop Mode selection (Normal / Reverse / Boomerang)
  document.querySelectorAll('.loop-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.proFeature === 'true' && !(window.TwitPro && window.TwitPro.isPro())) {
        if (window.TwitPro) {
          window.TwitPro.openUpgradeModal('Reverse & Boomerang loops are TwitSticker Pro creative effects.');
        }
        return;
      }
      document.querySelectorAll('.loop-btn').forEach(b => {
        b.classList.remove('bg-slate-800', 'text-white', 'font-semibold');
        b.classList.add('text-slate-400');
      });
      btn.classList.add('bg-slate-800', 'text-white', 'font-semibold');
      btn.classList.remove('text-slate-400');
      state.loopMode = btn.dataset.loop || 'normal';
    });
  });

  // Pro Sticker Border / Shape selection
  document.querySelectorAll('.border-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.proFeature === 'true' && !(window.TwitPro && window.TwitPro.isPro())) {
        if (window.TwitPro) {
          window.TwitPro.openUpgradeModal('Sticker borders & shapes (Outline, Rounded, Circle) require TwitSticker Pro.');
        }
        return;
      }
      document.querySelectorAll('.border-btn').forEach(b => {
        b.classList.remove('bg-slate-800', 'text-white', 'font-semibold');
        b.classList.add('text-slate-400');
      });
      btn.classList.add('bg-slate-800', 'text-white', 'font-semibold');
      btn.classList.remove('text-slate-400');
      state.borderStyle = btn.dataset.border || 'none';
    });
  });

  // Clicking disabled Pro caption overlay opens upgrade modal
  const proOverlayTextInput = document.getElementById('proOverlayText');
  if (proOverlayTextInput && proOverlayTextInput.parentElement) {
    proOverlayTextInput.parentElement.addEventListener('click', (e) => {
      if (e.target === proOverlayTextInput && proOverlayTextInput.disabled && window.TwitPro) {
        window.TwitPro.openUpgradeModal('Meme text overlays require TwitSticker Pro.');
      }
    });
  }

  // Pro Sticker Sound Controls (WhatsApp Audio Stickers)
  const proSoundOptions = document.getElementById('proSoundOptions');
  const proSoundFileInput = document.getElementById('proSoundFileInput');
  const proSoundSourceLabel = document.getElementById('proSoundSourceLabel');
  const proClearSoundFileBtn = document.getElementById('proClearSoundFileBtn');
  const studioSoundPreviewBtn = document.getElementById('studioSoundPreviewBtn');
  const studioSoundPreviewLabel = document.getElementById('studioSoundPreviewLabel');

  function updateStudioSoundPreviewUI() {
    if (!studioSoundPreviewBtn || !sourceVideoDirect) return;
    const isVideoVisible = !sourceVideoDirect.classList.contains('hidden');
    if (!isVideoVisible) {
      studioSoundPreviewBtn.classList.add('hidden');
      return;
    }
    studioSoundPreviewBtn.classList.remove('hidden');
    const isMuted = sourceVideoDirect.muted;
    if (studioSoundPreviewLabel) {
      studioSoundPreviewLabel.textContent = isMuted ? 'Muted' : 'Sound On';
    }
    const iconEl = document.getElementById('studioSoundPreviewIcon');
    if (iconEl) {
      iconEl.setAttribute('data-lucide', isMuted ? 'volume-x' : 'volume-2');
      if (window.lucide) window.lucide.createIcons();
    }
  }

  function resetSoundSelection() {
    state.includeSound = false;
    state.customSoundFile = null;
    if (proSoundFileInput) proSoundFileInput.value = '';
    if (proSoundOptions) proSoundOptions.classList.add('hidden');
    if (proClearSoundFileBtn) proClearSoundFileBtn.classList.add('hidden');
    if (proSoundSourceLabel) proSoundSourceLabel.textContent = 'Using original video audio (trimmed to clip)';
    document.querySelectorAll('.sound-mode-btn').forEach(b => {
      const isOff = b.dataset.sound === 'off';
      b.classList.toggle('bg-slate-800', isOff);
      b.classList.toggle('text-white', isOff);
      b.classList.toggle('font-semibold', isOff);
      b.classList.toggle('text-slate-400', !isOff);
    });
    if (sourceVideoDirect) {
      sourceVideoDirect.muted = true;
      updateStudioSoundPreviewUI();
    }
  }

  if (window.TwitPro && typeof window.TwitPro.onChange === 'function') {
    window.TwitPro.onChange((pState) => {
      if (!pState.isPro && state.includeSound) {
        resetSoundSelection();
      }
    });
  }

  if (studioSoundPreviewBtn && sourceVideoDirect) {
    studioSoundPreviewBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!(window.TwitPro && window.TwitPro.isPro()) && sourceVideoDirect.muted) {
        if (window.TwitPro) {
          window.TwitPro.openUpgradeModal('Stickers with sound require TwitSticker Pro.');
        }
        return;
      }
      sourceVideoDirect.muted = !sourceVideoDirect.muted;
      if (!sourceVideoDirect.muted && sourceVideoDirect.paused) {
        sourceVideoDirect.play().catch(() => {});
      }
      updateStudioSoundPreviewUI();
    });
  }

  document.querySelectorAll('.sound-mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.proFeature === 'true' && !(window.TwitPro && window.TwitPro.isPro())) {
        if (window.TwitPro) {
          window.TwitPro.openUpgradeModal('Stickers with sound (WhatsApp audio stickers) require TwitSticker Pro.');
        }
        return;
      }
      document.querySelectorAll('.sound-mode-btn').forEach(b => {
        b.classList.remove('bg-slate-800', 'text-white', 'font-semibold');
        b.classList.add('text-slate-400');
      });
      btn.classList.add('bg-slate-800', 'text-white', 'font-semibold');
      btn.classList.remove('text-slate-400');

      const enabled = btn.dataset.sound === 'on';
      state.includeSound = enabled;
      if (proSoundOptions) {
        proSoundOptions.classList.toggle('hidden', !enabled);
      }
      if (sourceVideoDirect && !sourceVideoDirect.classList.contains('hidden')) {
        sourceVideoDirect.muted = !enabled || Boolean(state.customSoundFile);
        updateStudioSoundPreviewUI();
      }
    });
  });

  if (proSoundFileInput) {
    proSoundFileInput.addEventListener('change', (e) => {
      if (!(window.TwitPro && window.TwitPro.isPro())) {
        e.target.value = '';
        if (window.TwitPro) {
          window.TwitPro.openUpgradeModal('Custom audio for stickers requires TwitSticker Pro.');
        }
        return;
      }
      const picked = e.target.files && e.target.files[0];
      if (!picked) return;
      state.customSoundFile = picked;
      if (proSoundSourceLabel) {
        proSoundSourceLabel.textContent = `Custom audio: ${picked.name}`;
      }
      if (proClearSoundFileBtn) {
        proClearSoundFileBtn.classList.remove('hidden');
      }
      if (sourceVideoDirect) {
        sourceVideoDirect.muted = true;
        updateStudioSoundPreviewUI();
      }
    });
  }

  if (proClearSoundFileBtn) {
    proClearSoundFileBtn.addEventListener('click', () => {
      state.customSoundFile = null;
      if (proSoundFileInput) proSoundFileInput.value = '';
      if (proSoundSourceLabel) {
        proSoundSourceLabel.textContent = 'Using original video audio (trimmed to clip)';
      }
      proClearSoundFileBtn.classList.add('hidden');
      if (sourceVideoDirect && state.includeSound && !sourceVideoDirect.classList.contains('hidden')) {
        sourceVideoDirect.muted = false;
        updateStudioSoundPreviewUI();
      }
    });
  }

  // Background Theme Switcher for Generated Sticker Preview in Result Section
  if (bgCheckerBtn) {
    bgCheckerBtn.addEventListener('click', () => {
      setActiveBgBtn(bgCheckerBtn);
      if (previewContainer) {
        previewContainer.className = 'preview-box w-full max-w-[340px] aspect-square rounded-2xl flex items-center justify-center relative overflow-hidden shadow-2xl checkerboard-bg';
      }
      if (directStickerWrapper) directStickerWrapper.classList.remove('hidden');
      if (chatBubble) chatBubble.classList.add('hidden');
    });
  }

  if (bgDarkChatBtn) {
    bgDarkChatBtn.addEventListener('click', () => {
      setActiveBgBtn(bgDarkChatBtn);
      if (previewContainer) {
        previewContainer.className = 'preview-box w-full max-w-[340px] aspect-square rounded-2xl flex items-center justify-center relative overflow-hidden shadow-2xl wa-dark-theme';
      }
      if (directStickerWrapper) directStickerWrapper.classList.add('hidden');
      if (chatBubble) chatBubble.classList.remove('hidden');
    });
  }

  if (bgLightChatBtn) {
    bgLightChatBtn.addEventListener('click', () => {
      setActiveBgBtn(bgLightChatBtn);
      if (previewContainer) {
        previewContainer.className = 'preview-box w-full max-w-[340px] aspect-square rounded-2xl flex items-center justify-center relative overflow-hidden shadow-2xl wa-light-theme';
      }
      if (directStickerWrapper) directStickerWrapper.classList.add('hidden');
      if (chatBubble) chatBubble.classList.remove('hidden');
    });
  }

  function setActiveBgBtn(activeBtn) {
    [bgCheckerBtn, bgDarkChatBtn, bgLightChatBtn].forEach(b => {
      if (b) {
        b.classList.remove('bg-slate-800', 'text-white', 'font-medium');
        b.classList.add('text-slate-400');
      }
    });
    if (activeBtn) {
      activeBtn.classList.add('bg-slate-800', 'text-white', 'font-medium');
      activeBtn.classList.remove('text-slate-400');
    }
  }

  // Metadata Toggle
  toggleMetaBtn.addEventListener('click', () => {
    const isHidden = metaFields.classList.contains('hidden');
    if (isHidden) {
      metaFields.classList.remove('hidden');
      metaChevron.classList.add('rotate-180');
    } else {
      metaFields.classList.add('hidden');
      metaChevron.classList.remove('rotate-180');
    }
  });

  resetMediaBtn.addEventListener('click', () => {
    if (resultStickerAudio) {
      try { resultStickerAudio.pause(); } catch (e) {}
    }
    if (sourceVideoDirect) {
      try { sourceVideoDirect.pause(); } catch (e) {}
    }
    studioSection.classList.add('hidden');
    resultSection.classList.add('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // Pre-trim large local video files (> 40 MB) in the browser before uploading
  // so camera files like 100MB-500MB MP4/MOV upload in ~1MB and never hit server/proxy size limits
  const CLIENT_PRETRIM_THRESHOLD_BYTES = 40 * 1024 * 1024;

  async function preTrimLargeVideoInBrowser(file, startTime, duration) {
    if (
      !file ||
      !file.type.startsWith('video/') ||
      typeof MediaRecorder === 'undefined' ||
      !HTMLCanvasElement.prototype.captureStream
    ) {
      return null;
    }

    const mimeCandidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
      'video/mp4'
    ];
    const mimeType = mimeCandidates.find(m => {
      try { return MediaRecorder.isTypeSupported(m); } catch (e) { return false; }
    });
    if (!mimeType) return null;

    return new Promise((resolve) => {
      const tempVideo = document.createElement('video');
      const objUrl = URL.createObjectURL(file);
      let settled = false;
      let recorder = null;
      let rafId = null;

      const finish = (resultFile) => {
        if (settled) return;
        settled = true;
        if (rafId) cancelAnimationFrame(rafId);
        try { tempVideo.pause(); } catch (e) {}
        tempVideo.removeAttribute('src');
        try { URL.revokeObjectURL(objUrl); } catch (e) {}
        resolve(resultFile);
      };

      const timeoutId = setTimeout(() => finish(null), Math.max(15000, (duration + 6) * 1000));

      tempVideo.muted = true;
      tempVideo.defaultMuted = true;
      tempVideo.playsInline = true;
      tempVideo.preload = 'auto';
      tempVideo.src = objUrl;

      tempVideo.onerror = () => {
        clearTimeout(timeoutId);
        finish(null);
      };

      tempVideo.onloadedmetadata = () => {
        const vw = tempVideo.videoWidth || 512;
        const vh = tempVideo.videoHeight || 512;
        const scale = Math.min(1, 640 / Math.max(vw, vh));
        const cw = Math.max(64, Math.round((vw * scale) / 2) * 2);
        const ch = Math.max(64, Math.round((vh * scale) / 2) * 2);

        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');

        const safeStart = Math.max(0, Math.min(startTime || 0, Math.max(0, (tempVideo.duration || duration) - 0.2)));
        const safeDur = Math.max(0.5, Math.min(duration || 3.0, 6.5));
        const endTime = Math.min(tempVideo.duration || (safeStart + safeDur), safeStart + safeDur);

        tempVideo.currentTime = safeStart;

        tempVideo.onseeked = () => {
          tempVideo.onseeked = null;
          try {
            const stream = canvas.captureStream(24);
            const chunks = [];
            recorder = new MediaRecorder(stream, {
              mimeType,
              videoBitsPerSecond: 2500000
            });

            recorder.ondataavailable = (ev) => {
              if (ev.data && ev.data.size > 0) chunks.push(ev.data);
            };

            recorder.onstop = () => {
              clearTimeout(timeoutId);
              if (!chunks.length) return finish(null);
              const ext = mimeType.includes('mp4') ? '.mp4' : '.webm';
              const blob = new Blob(chunks, { type: mimeType.split(';')[0] });
              if (blob.size < 1000 || blob.size >= file.size) return finish(null);
              const trimmedFile = new File([blob], `trimmed-clip${ext}`, { type: blob.type });
              finish(trimmedFile);
            };

            recorder.onerror = () => {
              clearTimeout(timeoutId);
              finish(null);
            };

            const drawFrame = () => {
              if (settled) return;
              ctx.drawImage(tempVideo, 0, 0, cw, ch);
              if (tempVideo.currentTime >= endTime || tempVideo.ended) {
                try {
                  if (recorder && recorder.state === 'recording') recorder.stop();
                } catch (e) {
                  finish(null);
                }
                return;
              }
              rafId = requestAnimationFrame(drawFrame);
            };

            ctx.drawImage(tempVideo, 0, 0, cw, ch);
            recorder.start(200);
            tempVideo.play().then(() => {
              rafId = requestAnimationFrame(drawFrame);
            }).catch(() => {
              clearTimeout(timeoutId);
              finish(null);
            });
          } catch (e) {
            clearTimeout(timeoutId);
            finish(null);
          }
        };
      };
    });
  }

  // ================= CONVERT PROCESS =================
  if (convertBtn) {
    convertBtn.addEventListener('click', async () => {
      hideError();

      // Guard: Ensure media is present. If URL input has text, trigger fetch first.
      if (!state.videoUrl && !state.localFile) {
        const enteredUrl = tweetUrlInput ? tweetUrlInput.value.trim() : '';
        if (enteredUrl && fetchBtn) {
          fetchBtn.click();
          return;
        }
        showError('No Media Loaded', 'Please enter a Twitter/X link, upload a video, or select a sample first.');
        return;
      }

      convertBtn.disabled = true;
      convertBtn.classList.add('opacity-50', 'pointer-events-none');
      if (conversionProgress) conversionProgress.classList.remove('hidden');

      let uploadFileToSend = state.localFile;
      let effectiveStartTime = state.startTime || 0;

      if (
        state.currentSourceType === 'file' &&
        state.localFile &&
        state.localFile.type.startsWith('video/') &&
        state.localFile.size > CLIENT_PRETRIM_THRESHOLD_BYTES &&
        !(state.includeSound && !state.customSoundFile)
      ) {
        const sizeMb = (state.localFile.size / (1024 * 1024)).toFixed(1);
        if (progressStatusText) {
          progressStatusText.textContent = `Extracting ${(state.trimDuration || 3.0).toFixed(1)}s clip from ${sizeMb} MB video...`;
        }
        const trimmedClip = await preTrimLargeVideoInBrowser(
          state.localFile,
          state.startTime || 0,
          state.trimDuration || 3.0
        );
        if (trimmedClip) {
          uploadFileToSend = trimmedClip;
          effectiveStartTime = 0;
        }
      }

      if (progressStatusText) {
        progressStatusText.textContent = 'Formatting to 512x512 WebP & compressing...';
      }

      const formData = new FormData();
      formData.append('startTime', effectiveStartTime);
      formData.append('duration', state.trimDuration || 3.0);
      formData.append('fps', state.fps || 14);
      formData.append('fitMode', state.fitMode || 'fit');
      formData.append('speed', state.speed || 1.0);
      formData.append('loopMode', state.loopMode || 'normal');
      formData.append('borderStyle', state.borderStyle || 'none');
      formData.append('includeSound', state.includeSound ? 'true' : 'false');
      if (state.includeSound && state.customSoundFile) {
        formData.append('soundFile', state.customSoundFile);
      }

      const overlayTextEl = document.getElementById('proOverlayText');
      const textPosEl = document.getElementById('proTextPosition');
      const textColorEl = document.getElementById('proTextColor');
      if (overlayTextEl && overlayTextEl.value.trim()) {
        formData.append('overlayText', overlayTextEl.value.trim());
        formData.append('textPosition', textPosEl ? textPosEl.value : 'bottom');
        formData.append('textColor', textColorEl ? textColorEl.value : 'white');
      }

      formData.append('packName', (metaPackName && metaPackName.value.trim()) || 'TwitSticker');
      formData.append('author', (metaAuthor && metaAuthor.value.trim()) || 'gifsticker.site');
      formData.append('emojis', (metaEmojis && metaEmojis.value.trim()) || '😂, 🔥');

      if (state.currentSourceType === 'file' && uploadFileToSend) {
        formData.append('mediaFile', uploadFileToSend);
      } else {
        formData.append('videoUrl', state.videoUrl);
      }

      trackEvent('convert_sticker', {
        status: 'start',
        source_type: state.currentSourceType,
        duration: state.trimDuration || 3.0,
        fps: state.fps || 14,
        fit_mode: state.fitMode || 'fit'
      });

      try {
        const authHeaders = window.TwitPro ? await window.TwitPro.getAuthHeaders() : {};
        const res = await fetch('/api/convert', {
          method: 'POST',
          headers: authHeaders,
          body: formData
        });

        let data = {};
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          data = await res.json();
        } else {
          const rawText = await res.text();
          if (res.status === 413 || /File too large|LIMIT_FILE_SIZE/i.test(rawText)) {
            throw new Error('Video file is too large to upload directly. Please trim or use a file under 200 MB.');
          }
          throw new Error(`Server error (${res.status}). Please try again.`);
        }
        if (!res.ok) {
          if (data.quota && window.TwitPro) {
            window.TwitPro.updateQuota(data.quota);
          }
          if (
            ((res.status === 403 && data.code === 'PRO_REQUIRED') ||
             (res.status === 429 && data.code === 'DAILY_LIMIT_REACHED')) &&
            window.TwitPro
          ) {
            window.TwitPro.openUpgradeModal(data.error);
          }
          throw new Error(data.error || 'Failed to convert media to WhatsApp sticker');
        }

        if (data.quota && window.TwitPro) {
          window.TwitPro.updateQuota(data.quota);
        }

        trackEvent('convert_sticker', {
          status: 'success',
          size_kb: data.sizeKb,
          sticker_id: data.stickerId
        });

        state.lastResult = data;
        displayResult(data);
        saveToHistory(data);
      } catch (err) {
        trackEvent('convert_sticker', {
          status: 'error',
          error_message: err.message
        });
        showError('Conversion Failed', err.message);
      } finally {
        convertBtn.disabled = false;
        convertBtn.classList.remove('opacity-50', 'pointer-events-none');
        if (conversionProgress) conversionProgress.classList.add('hidden');
      }
    });
  }

  const downloadStickerBtnMobile = document.getElementById('downloadStickerBtnMobile');
  const resultStickerAudio = document.getElementById('resultStickerAudio');
  const resultSoundToggleBtn = document.getElementById('resultSoundToggleBtn');
  const resultSoundToggleText = document.getElementById('resultSoundToggleText');
  const resultSoundBadge = document.getElementById('resultSoundBadge');
  const resultSoundBadgeText = document.getElementById('resultSoundBadgeText');
  const downloadSoundBtn = document.getElementById('downloadSoundBtn');

  function updateResultSoundUI(isPlaying) {
    if (!resultSoundToggleBtn) return;
    if (resultSoundToggleText) {
      resultSoundToggleText.textContent = isPlaying ? 'Playing Sound' : 'Tap for Sound';
    }
    const iconEl = document.getElementById('resultSoundToggleIcon');
    if (iconEl) {
      iconEl.setAttribute('data-lucide', isPlaying ? 'volume-2' : 'volume-x');
      if (window.lucide) window.lucide.createIcons();
    }
    resultSoundToggleBtn.classList.toggle('bg-amber-500', isPlaying);
    resultSoundToggleBtn.classList.toggle('text-slate-950', isPlaying);
    resultSoundToggleBtn.classList.toggle('bg-black/75', !isPlaying);
    resultSoundToggleBtn.classList.toggle('text-amber-300', !isPlaying);
  }

  function toggleResultStickerSound() {
    if (!resultStickerAudio || !state.lastResult || !state.lastResult.hasSound) return;
    if (resultStickerAudio.paused) {
      resultStickerAudio.currentTime = 0;
      resultStickerAudio.play().then(() => updateResultSoundUI(true)).catch(err => {
        console.warn('Audio playback notice:', err);
      });
    } else {
      resultStickerAudio.pause();
      updateResultSoundUI(false);
    }
  }

  if (resultSoundToggleBtn) {
    resultSoundToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleResultStickerSound();
    });
  }
  if (previewContainer) {
    previewContainer.addEventListener('click', () => {
      if (state.lastResult && state.lastResult.hasSound) {
        toggleResultStickerSound();
      }
    });
  }

  function displayResult(result) {
    if (!result) return;

    // Reset previous sound playback
    if (resultStickerAudio) {
      try { resultStickerAudio.pause(); } catch (e) {}
      resultStickerAudio.removeAttribute('src');
    }
    updateResultSoundUI(false);

    if (result.hasSound && result.soundUrl) {
      if (resultStickerAudio) {
        resultStickerAudio.src = `${result.soundUrl}?t=${Date.now()}`;
      }
      if (resultSoundToggleBtn) resultSoundToggleBtn.classList.remove('hidden');
      if (resultSoundBadge) resultSoundBadge.classList.remove('hidden');
      if (resultSoundBadgeText) {
        resultSoundBadgeText.textContent = result.soundSizeKb
          ? `Sound Sticker Ready (${result.soundSizeKb} KB .opus)`
          : 'Sound Sticker Ready (.opus)';
      }
      if (downloadSoundBtn) {
        downloadSoundBtn.href = result.soundDownloadUrl || result.soundUrl;
        downloadSoundBtn.setAttribute('download', `sticker-sound-${result.stickerId.slice(0, 8)}.opus`);
      }
    } else {
      if (resultSoundToggleBtn) resultSoundToggleBtn.classList.add('hidden');
      if (resultSoundBadge) resultSoundBadge.classList.add('hidden');
      if (result.soundSkippedReason && window.TwitPro && window.TwitPro.isPro()) {
        // Non-blocking feedback when Pro user enabled sound on silent media
        console.info('[TwitSticker Sound]', result.soundSkippedReason);
      }
    }

    // Prefetch WebP blob into memory so mobile user gestures never time out on share
    state.currentStickerBlob = null;
    fetch(result.url)
      .then(r => r.blob())
      .then(b => { state.currentStickerBlob = b; })
      .catch(e => console.warn('Blob prefetch:', e));

    // Add cache buster so animated WebP always restarts freshly
    if (finalStickerImg) {
      finalStickerImg.src = `${result.url}?t=${Date.now()}`;
    }
    if (finalStickerBubbleImg) {
      finalStickerBubbleImg.src = `${result.url}?t=${Date.now()}`;
    }
    if (finalSizeBadge) {
      if (result.cached) {
        finalSizeBadge.innerHTML = `${result.sizeKb} KB <span class="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">⚡ Instant Cache</span>`;
      } else {
        finalSizeBadge.textContent = `${result.sizeKb} KB`;
      }
    }

    if (downloadStickerBtn) {
      downloadStickerBtn.href = result.downloadUrl;
      downloadStickerBtn.setAttribute('download', `whatsapp-sticker-${result.stickerId.slice(0, 8)}.webp`);
    }

    if (downloadStickerBtnMobile) {
      downloadStickerBtnMobile.href = result.downloadUrl;
      downloadStickerBtnMobile.setAttribute('download', `whatsapp-sticker-${result.stickerId.slice(0, 8)}.webp`);
    }

    if (downloadPackBtn && result.packUrl) {
      downloadPackBtn.href = result.packUrl;
      downloadPackBtn.setAttribute('download', `whatsapp-sticker-pack-${result.stickerId.slice(0, 8)}.wastickers`);
    }

  // Canonical Public Domain for Share Links
  const DEFAULT_PUBLIC_DOMAIN = 'https://gifsticker.site';

  function getShareUrl(stickerId) {
    if (!stickerId) return DEFAULT_PUBLIC_DOMAIN;
    if (window.location.hostname && (window.location.hostname.includes('gifsticker') || window.location.hostname.includes('gifstickers'))) {
      return `${window.location.origin}/sticker/${stickerId}`;
    }
    return `${DEFAULT_PUBLIC_DOMAIN}/sticker/${stickerId}`;
  }

  // Populate Share as Link input and WhatsApp share link
  const shareUrl = result.shareUrl || getShareUrl(result.stickerId);
  if (shareLinkInput) {
    shareLinkInput.value = shareUrl;
  }
  if (shareWaLinkBtn) {
    shareWaLinkBtn.href = `https://wa.me/?text=${encodeURIComponent(`Check out this animated WhatsApp sticker: ${shareUrl}`)}`;
  }

    // Auto-sync into Android native pack in background so it's instantly available in the pack
    if (window.TwitStickerNative) {
      const fullImg = resolveFullStickerUrl(result.url);
      const emojisJson = JSON.stringify(result.metadata?.emojis || ['🔥', '✨']);
      const fullSnd = (result.hasSound && result.soundUrl) ? resolveFullStickerUrl(result.soundUrl) : '';
      if (fullSnd && window.TwitStickerNative.importStickerToPackWithSound) {
        window.TwitStickerNative.importStickerToPackWithSound(
          result.stickerId,
          result.metadata?.packName || 'TwitSticker',
          result.metadata?.author || 'gifsticker.site',
          fullImg,
          emojisJson,
          fullSnd
        );
      } else if (window.TwitStickerNative.importStickerToPack) {
        window.TwitStickerNative.importStickerToPack(
          result.stickerId,
          result.metadata?.packName || 'TwitSticker',
          result.metadata?.author || 'gifsticker.site',
          fullImg,
          emojisJson
        );
      }
    }

    // Auto-select Mobile tab if on Android or mobile device, or Web tab on Desktop
    const isMobile = /Android|iPhone|iPad|iPod|TwitStickerApp/i.test(navigator.userAgent);
    if (isMobile && tabSendMobile) {
      tabSendMobile.click();
    } else if (!isMobile && tabSendWeb) {
      tabSendWeb.click();
    }

    if (resultSection) {
      resultSection.classList.remove('hidden');
      const primaryBtn = document.getElementById('primarySaveActionBox') || resultSection;
      primaryBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    if (window.lucide) window.lucide.createIcons();
  }

  // ================= WHATSAPP INTEGRATION & QR =================
  if (showQrBtn) {
    showQrBtn.addEventListener('click', () => {
      if (!state.lastResult) return;
      const fullStickerUrl = `${window.location.origin}${state.lastResult.url}`;
      
      if (qrcodeBox) {
        qrcodeBox.innerHTML = '';
        new QRCode(qrcodeBox, {
          text: fullStickerUrl,
          width: 190,
          height: 190,
          colorDark: '#000000',
          colorLight: '#ffffff',
          correctLevel: QRCode.CorrectLevel.M
        });
      }

      if (qrModal) qrModal.classList.remove('hidden');
      if (window.lucide) window.lucide.createIcons();
    });
  }

  if (closeQrModal) closeQrModal.addEventListener('click', () => qrModal && qrModal.classList.add('hidden'));
  if (doneQrBtn) doneQrBtn.addEventListener('click', () => qrModal && qrModal.classList.add('hidden'));

  // ================= CLOSED ALPHA MODAL & BANNER =================
  function getFirestoreConfig() {
    const fb = window.TwitPro && window.TwitPro.getConfig && window.TwitPro.getConfig()?.firebase;
    return {
      projectId: (fb && fb.projectId) || '',
      apiKey: (fb && fb.apiKey) || ''
    };
  }

  function openAlphaModal(trigger = 'click') {
    if (alphaTesterModal) {
      alphaTesterModal.classList.remove('hidden');
      trackEvent('open_alpha_modal', { trigger });
      try {
        const prevEmail = localStorage.getItem('twit_alpha_submitted_email_v1');
        if (prevEmail && alphaEmailInput && !alphaEmailInput.value) {
          alphaEmailInput.value = prevEmail;
        }
      } catch (e) {}
      if (window.lucide) window.lucide.createIcons();
    }
  }

  function hideAlphaModal() {
    if (alphaTesterModal) alphaTesterModal.classList.add('hidden');
    try {
      localStorage.setItem('twit_alpha_popup_seen_v1', 'true');
    } catch (e) {}
  }

  if (openAlphaModalBtn) openAlphaModalBtn.addEventListener('click', () => openAlphaModal('button'));
  if (openAlphaNavBtn) openAlphaNavBtn.addEventListener('click', () => openAlphaModal('nav'));
  if (openAlphaBannerCtaBtn) openAlphaBannerCtaBtn.addEventListener('click', () => openAlphaModal('banner'));
  if (closeAlphaModal) closeAlphaModal.addEventListener('click', hideAlphaModal);
  if (alphaTesterModal) {
    alphaTesterModal.addEventListener('click', (e) => {
      if (e.target === alphaTesterModal) hideAlphaModal();
    });
  }

  // Show popup automatically when users open the site for the first time
  const isRunningInNativeApp = typeof window.TwitStickerNative !== 'undefined' || /TwitStickerApp/i.test(navigator.userAgent);
  if (!isRunningInNativeApp) {
    try {
      const seenPopup = localStorage.getItem('twit_alpha_popup_seen_v1');
      const submittedEmail = localStorage.getItem('twit_alpha_submitted_email_v1');
      if (!seenPopup && !submittedEmail) {
        setTimeout(() => {
          openAlphaModal('first_visit_auto');
          try {
            localStorage.setItem('twit_alpha_popup_seen_v1', 'true');
          } catch (e) {}
        }, 650);
      }
    } catch (e) {}
  }

  async function saveAlphaEmailToFirestoreClient(email) {
    const docId = email.replace(/[^a-z0-9@._-]/gi, '_').slice(0, 120);
    const { projectId: FIRESTORE_PROJECT_ID, apiKey: FIRESTORE_API_KEY } = getFirestoreConfig();
    if (!FIRESTORE_PROJECT_ID || !FIRESTORE_API_KEY) return false;
    const firestoreUrl = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/alpha_testers/${encodeURIComponent(docId)}?key=${FIRESTORE_API_KEY}`;
    const res = await fetch(firestoreUrl, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          email: { stringValue: email },
          status: { stringValue: 'pending' },
          source: { stringValue: window.location.hostname || 'website_popup' },
          userAgent: { stringValue: (navigator.userAgent || '').slice(0, 200) },
          createdAt: { timestampValue: new Date().toISOString() }
        }
      })
    });
    return res.ok;
  }

  if (alphaSignupForm) {
    alphaSignupForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!alphaEmailInput) return;

      const email = alphaEmailInput.value.trim().toLowerCase();
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!email || !emailRegex.test(email)) {
        showToast('Please enter a valid Google Play Store email address.', 'error');
        alphaEmailInput.focus();
        return;
      }

      if (alphaSubmitBtn) alphaSubmitBtn.disabled = true;
      if (alphaSubmitBtnText) alphaSubmitBtnText.textContent = 'Submitting to Play Store Alpha List...';

      let savedBackend = false;
      let savedClientFirestore = false;

      // 1. Try direct Firestore write from client
      try {
        savedClientFirestore = await saveAlphaEmailToFirestoreClient(email);
      } catch (err) {}

      // 2. Also submit to backend endpoint (/api/alpha-signup) which writes to Firestore & local backup
      try {
        const res = await fetch('/api/alpha-signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email,
            source: window.location.hostname || 'website_popup',
            clientFirestoreSaved: savedClientFirestore
          })
        });
        if (res.ok) savedBackend = true;
      } catch (err) {}

      try {
        localStorage.setItem('twit_alpha_submitted_email_v1', email);
        localStorage.setItem('twit_alpha_popup_seen_v1', 'true');
      } catch (err) {}

      trackEvent('alpha_email_submitted', {
        firestore: savedClientFirestore,
        backend: savedBackend
      });

      if (alphaFeedbackBox) {
        alphaFeedbackBox.className = 'rounded-xl p-3.5 text-xs border border-emerald-500/40 bg-emerald-500/10 text-emerald-200 block';
      }
      if (alphaFeedbackTitle) {
        alphaFeedbackTitle.textContent = '✓ Play Store Email Registered!';
      }
      if (alphaFeedbackMsg) {
        alphaFeedbackMsg.innerHTML = `We received <strong class="text-white">${email}</strong>. Once approved on Google Play Console, you will receive an official email from <strong class="text-amber-300 font-mono">updates@gifsticker.site</strong>. Please <strong>only trust emails from updates@gifsticker.site</strong>.`;
      }

      if (alphaSubmitBtnText) alphaSubmitBtnText.textContent = 'Email Submitted for Alpha Approval ✓';
      showToast('Play Store email submitted! Watch for updates@gifsticker.site', 'success');
    });
  }

  if (closeAlphaBannerBtn) {
    closeAlphaBannerBtn.addEventListener('click', () => {
      if (alphaNoticeBanner) alphaNoticeBanner.classList.add('hidden');
      try {
        localStorage.setItem('twit_alpha_banner_dismissed', 'true');
      } catch (e) {}
    });
  }

  try {
    if (localStorage.getItem('twit_alpha_banner_dismissed') === 'true') {
      if (alphaNoticeBanner) alphaNoticeBanner.classList.add('hidden');
    }
  } catch (e) {}

  const shareWaBtn = document.getElementById('shareWaBtn');
  if (shareWaBtn) {
    shareWaBtn.addEventListener('click', async () => {
      if (!state.lastResult) return;
      const fullStickerUrl = state.lastResult.shareUrl || getShareUrl(state.lastResult.stickerId);

      // If mobile Web Share API is available with files support
      if (navigator.share) {
        try {
          const response = await fetch(state.lastResult.url);
          const blob = await response.blob();
          const file = new File([blob], 'sticker.webp', { type: 'image/webp' });

          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({
              files: [file],
              title: 'WhatsApp Sticker',
              text: 'Here is your custom Twitter sticker!'
            });
            return;
          }
        } catch (e) {
          console.log('Native file share skipped or cancelled');
        }
      }

      // Fallback: Open WhatsApp with sticker download link
      const waUrl = `https://wa.me/?text=${encodeURIComponent(`Check out my custom sticker: ${fullStickerUrl}`)}`;
      window.open(waUrl, '_blank');
    });
  }

  // ================= SHARE AS LINK HANDLER =================
  const shareLinkInput = document.getElementById('shareLinkInput');
  const copyShareLinkBtn = document.getElementById('copyShareLinkBtn');
  const copyShareLinkText = document.getElementById('copyShareLinkText');
  const shareWaLinkBtn = document.getElementById('shareWaLinkBtn');
  const sharedStickerNotice = document.getElementById('sharedStickerNotice');
  const createOwnFromSharedBtn = document.getElementById('createOwnFromSharedBtn');

  if (copyShareLinkBtn) {
    copyShareLinkBtn.addEventListener('click', async () => {
      if (!state.lastResult) return;
      const shareUrl = state.lastResult.shareUrl || getShareUrl(state.lastResult.stickerId);

      const triggerCopied = () => {
        if (copyShareLinkText) copyShareLinkText.textContent = 'Copied!';
        if (copyShareLinkBtn) {
          copyShareLinkBtn.classList.remove('bg-emerald-500', 'hover:bg-emerald-400');
          copyShareLinkBtn.classList.add('bg-white', 'text-slate-950');
        }
        setTimeout(() => {
          if (copyShareLinkText) copyShareLinkText.textContent = 'Copy Link';
          if (copyShareLinkBtn) {
            copyShareLinkBtn.classList.remove('bg-white', 'text-slate-950');
            copyShareLinkBtn.classList.add('bg-emerald-500', 'hover:bg-emerald-400');
          }
        }, 2200);
      };

      if (navigator.share) {
        try {
          await navigator.share({
            title: 'WhatsApp Animated Sticker',
            text: 'Check out this animated WhatsApp sticker!',
            url: shareUrl
          });
          return;
        } catch (e) {
          // Native share cancelled or failed, copy to clipboard instead
        }
      }

      try {
        await navigator.clipboard.writeText(shareUrl);
        triggerCopied();
      } catch (err) {
        if (shareLinkInput) {
          shareLinkInput.select();
          document.execCommand('copy');
          triggerCopied();
        }
      }
    });
  }

  if (createOwnFromSharedBtn) {
    createOwnFromSharedBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      if (tweetUrlInput) {
        tweetUrlInput.value = '';
        tweetUrlInput.focus();
      }
    });
  }

  // ================= SHARED STICKER AUTO-LOAD ON PAGE LOAD =================
  const pathParts = window.location.pathname.split('/').filter(Boolean);
  const searchParams = new URLSearchParams(window.location.search);
  let sharedStickerId = null;

  if ((pathParts[0] === 'sticker' || pathParts[0] === 's') && pathParts[1]) {
    sharedStickerId = pathParts[1];
  } else if (searchParams.get('sticker') || searchParams.get('s')) {
    sharedStickerId = searchParams.get('sticker') || searchParams.get('s');
  }

  if (sharedStickerId) {
    loadSharedSticker(sharedStickerId);
  }

  async function loadSharedSticker(id) {
    try {
      const res = await fetch(`/api/stickers/${id}/info`);
      if (!res.ok) throw new Error('Sticker not found');
      const data = await res.json();
      state.lastResult = data;
      displayResult(data);
      if (sharedStickerNotice) sharedStickerNotice.classList.remove('hidden');
    } catch (e) {
      console.warn('Could not load shared sticker from server, trying fallback:', e);
      const fallbackData = {
        stickerId: id,
        url: `/stickers/${id}.webp`,
        downloadUrl: `/api/stickers/${id}/download`,
        packUrl: `/api/stickers/${id}/pack`,
        sizeKb: '120.0',
        metadata: { packName: 'Twitter Sticker', author: 'TwitSticker' }
      };
      state.lastResult = fallbackData;
      displayResult(fallbackData);
      if (sharedStickerNotice) sharedStickerNotice.classList.remove('hidden');
    }
  }

  // ================= STICKER HISTORY MODAL HANDLERS =================
  viewHistoryBtn.addEventListener('click', () => {
    renderHistoryModal();
    historyModal.classList.remove('hidden');
    if (window.lucide) window.lucide.createIcons();
  });

  closeHistoryModal.addEventListener('click', () => historyModal.classList.add('hidden'));
  closeHistoryBtn2.addEventListener('click', () => historyModal.classList.add('hidden'));

  clearHistoryBtn.addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEY);
    renderHistoryModal();
    updateHistoryBadge();
  });

  function renderHistoryModal() {
    const list = getHistory();
    if (list.length === 0) {
      historyList.innerHTML = `
        <div class="text-center py-8 text-slate-500 text-xs">
          <i data-lucide="inbox" class="w-8 h-8 mx-auto mb-2 text-slate-600"></i>
          <p>No converted stickers yet. Create your first one!</p>
        </div>
      `;
      return;
    }

    historyList.innerHTML = '';
    list.forEach(item => {
      const row = document.createElement('div');
      row.className = 'p-3 bg-slate-950 rounded-xl border border-slate-800 flex items-center justify-between gap-3';
      row.innerHTML = `
        <div class="flex items-center gap-3">
          <div class="w-12 h-12 rounded-lg bg-slate-900 border border-slate-700 checkerboard-bg p-1 flex items-center justify-center shrink-0">
            <img src="${item.url}" class="w-full h-full object-contain">
          </div>
          <div>
            <h4 class="text-xs font-semibold text-white truncate max-w-[200px]">${item.packName}</h4>
            <span class="text-[10px] text-emerald-400 font-mono">${item.sizeKb} KB • 512x512 WebP</span>
          </div>
        </div>
        <a href="${item.downloadUrl}" download class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-[#25D366] hover:text-slate-950 text-slate-200 text-xs font-medium transition flex items-center gap-1.5">
          <i data-lucide="download" class="w-3.5 h-3.5"></i>
          <span>Save</span>
        </a>
      `;
      historyList.appendChild(row);
    });
  }

  // Initial setup
  updateHistoryBadge();

  // ----------------------------------------------------
  // Native TwitSticker Android App & Platform Adaptations
  // ----------------------------------------------------
  const isNative = typeof window.TwitStickerNative !== 'undefined' || /TwitStickerApp/i.test(navigator.userAgent);

  if (isNative) {
    // 1. In native app: completely hide WhatsApp Web / Desktop option and tabs
    const platformTabsContainer = document.getElementById('platformTabsContainer');
    if (platformTabsContainer) platformTabsContainer.classList.add('hidden');
    if (tabSendWeb) tabSendWeb.classList.add('hidden');
    if (panelSendWeb) panelSendWeb.classList.add('hidden');
    if (panelSendMobile) panelSendMobile.classList.remove('hidden');

    const actionHubHeader = document.getElementById('actionHubHeader');
    if (actionHubHeader) actionHubHeader.classList.add('hidden');

    const saveActionHeading = document.getElementById('saveActionHeading');
    if (saveActionHeading) saveActionHeading.textContent = '1-Tap Add to WhatsApp';

    const saveActionSubtext = document.getElementById('saveActionSubtext');
    if (saveActionSubtext) saveActionSubtext.textContent = 'Adds this animated sticker directly to your WhatsApp sticker pack and opens WhatsApp.';

    const playStoreBtn = document.getElementById('playStoreBtn');
    if (playStoreBtn) playStoreBtn.classList.add('hidden');

    // Ensure zero top padding on body inside native app
    document.body.style.paddingTop = '0px';

    // Remove redundant "Get TwitSticker App" link and alpha banner from header inside native app
    const getAppBtn = document.querySelector('header a[href*="twitsticker.apk"]');
    if (getAppBtn) getAppBtn.remove();
    if (openAlphaNavBtn) openAlphaNavBtn.remove();
    if (alphaNoticeBanner) alphaNoticeBanner.remove();
    if (alphaTesterModal) alphaTesterModal.remove();

    // 2. In native app: completely remove all ad spaces from DOM
    document.querySelectorAll('.ad-slot-wrapper').forEach(el => el.remove());
  } else {
    // 3. On web: Only show ad container when Google AdSense actually fills an ad
    function checkAdSlots() {
      document.querySelectorAll('.ad-slot-wrapper').forEach(wrapper => {
        const ins = wrapper.querySelector('ins.adsbygoogle');
        if (!ins) {
          wrapper.classList.add('hidden');
          return;
        }
        const status = ins.getAttribute('data-ad-status');
        const hasIframe = ins.querySelector('iframe');
        if (status === 'filled' || (hasIframe && ins.offsetHeight > 20)) {
          wrapper.classList.remove('hidden');
        } else {
          wrapper.classList.add('hidden');
        }
      });
    }

    setTimeout(checkAdSlots, 1000);
    setTimeout(checkAdSlots, 3000);
    setTimeout(checkAdSlots, 6000);

    const adObserver = new MutationObserver(checkAdSlots);
    document.querySelectorAll('.ad-slot-wrapper ins.adsbygoogle').forEach(ins => {
      adObserver.observe(ins, { attributes: true, attributeFilter: ['data-ad-status'] });
    });
  }

  // Resolve accessible origin (replaces localhost with LAN IP so mobile app / QR can fetch local stickers)
  let primaryLanOrigin = window.location.origin;
  if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
    fetch('/api/network-info')
      .then(r => r.json())
      .then(info => {
        if (info && info.primaryUrl) {
          primaryLanOrigin = info.primaryUrl;
        }
      })
      .catch(() => {});
  }

  function resolveFullStickerUrl(relativeOrAbsUrl) {
    if (!relativeOrAbsUrl) return '';
    if (relativeOrAbsUrl.startsWith('http://') || relativeOrAbsUrl.startsWith('https://')) {
      if ( (relativeOrAbsUrl.includes('localhost') || relativeOrAbsUrl.includes('127.0.0.1')) && primaryLanOrigin ) {
        try {
          const u = new URL(relativeOrAbsUrl);
          return `${primaryLanOrigin}${u.pathname}${u.search}`;
        } catch (e) {}
      }
      return relativeOrAbsUrl;
    }
    const base = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
      ? primaryLanOrigin
      : window.location.origin;
    return `${base}${relativeOrAbsUrl.startsWith('/') ? '' : '/'}${relativeOrAbsUrl}`;
  }

  // Sticker Bridge Modal Elements
  const stickerBridgeModal = document.getElementById('stickerBridgeModal');
  const closeStickerBridgeModal = document.getElementById('closeStickerBridgeModal');
  const doneStickerBridgeBtn = document.getElementById('doneStickerBridgeBtn');
  const bridgeMobileView = document.getElementById('bridgeMobileView');
  const bridgeDesktopView = document.getElementById('bridgeDesktopView');
  const bridgeDownloadPackBtn = document.getElementById('bridgeDownloadPackBtn');
  const bridgeQrBox = document.getElementById('bridgeQrBox');

  function hideStickerBridgeModal() {
    if (stickerBridgeModal) stickerBridgeModal.classList.add('hidden');
    document.body.style.overflow = '';
    window.scrollTo({ left: 0, top: window.scrollY });
  }
  if (closeStickerBridgeModal) closeStickerBridgeModal.addEventListener('click', hideStickerBridgeModal);
  if (doneStickerBridgeBtn) doneStickerBridgeBtn.addEventListener('click', hideStickerBridgeModal);
  if (stickerBridgeModal) {
    stickerBridgeModal.addEventListener('click', (e) => {
      if (e.target === stickerBridgeModal) hideStickerBridgeModal();
    });
  }

  function openStickerBridgeModal(mode, result) {
    if (!stickerBridgeModal) return;
    window.scrollTo({ left: 0, top: window.scrollY });
    document.body.style.overflow = 'hidden';
    if (bridgeDownloadPackBtn && result && result.packUrl) {
      bridgeDownloadPackBtn.href = result.packUrl;
      bridgeDownloadPackBtn.setAttribute('download', `whatsapp-sticker-pack-${result.stickerId.slice(0, 8)}.wastickers`);
    }

    if (mode === 'mobile') {
      if (bridgeMobileView) bridgeMobileView.classList.remove('hidden');
      if (bridgeDesktopView) bridgeDesktopView.classList.add('hidden');
    } else {
      if (bridgeMobileView) bridgeMobileView.classList.add('hidden');
      if (bridgeDesktopView) bridgeDesktopView.classList.remove('hidden');

      if (bridgeQrBox && result) {
        const mobileAddUrl = `${primaryLanOrigin}/sticker/${result.stickerId}?autoadd=1`;
        bridgeQrBox.innerHTML = '';
        new QRCode(bridgeQrBox, {
          text: mobileAddUrl,
          width: 150,
          height: 150,
          colorDark: '#000000',
          colorLight: '#ffffff',
          correctLevel: QRCode.CorrectLevel.M
        });
      }
    }

    stickerBridgeModal.classList.remove('hidden');
    if (window.lucide) window.lucide.createIcons();
  }

  // Universal handler for all "SAVE STICKER & OPEN WHATSAPP" buttons
  async function handleSaveStickerToWhatsApp() {
    if (!state.lastResult) return;
    const stickerId = state.lastResult.stickerId;
    const packName = state.lastResult.metadata?.packName || 'TwitSticker';
    const author = state.lastResult.metadata?.author || 'gifsticker.site';
    const stickerUrl = state.lastResult.url;
    const fullStickerUrl = resolveFullStickerUrl(stickerUrl);
    const fullSoundUrl = (state.lastResult.hasSound && state.lastResult.soundUrl)
      ? resolveFullStickerUrl(state.lastResult.soundUrl)
      : '';
    const emojis = state.lastResult.metadata?.emojis || ['🔥', '✨'];

    const isNative = !!(window.TwitStickerNative && window.TwitStickerNative.addStickerToWhatsApp);
    const isAndroidBrowser = /Android/i.test(navigator.userAgent) && !isNative;
    const isIosBrowser = /iPhone|iPad|iPod/i.test(navigator.userAgent) && !isNative;

    trackEvent('add_to_whatsapp', {
      method: isNative ? 'native_android' : (isAndroidBrowser ? 'android_browser_bridge' : 'desktop_or_ios_browser'),
      sticker_id: stickerId,
      has_sound: Boolean(fullSoundUrl)
    });

    const allButtons = document.querySelectorAll('.save-open-wa-btn');
    const allBtnTexts = document.querySelectorAll('.save-open-wa-text');
    const originalText = 'SAVE STICKER & OPEN WHATSAPP';

    // 1. If running inside native Android App wrapper with Java ContentProvider
    if (isNative) {
      allBtnTexts.forEach(t => { t.textContent = 'Adding to WhatsApp...'; });
      allButtons.forEach(b => b.classList.add('opacity-80', 'pointer-events-none'));

      if (fullSoundUrl && window.TwitStickerNative.addStickerToWhatsAppWithSound) {
        window.TwitStickerNative.addStickerToWhatsAppWithSound(
          stickerId,
          packName,
          author,
          fullStickerUrl,
          JSON.stringify(emojis),
          fullSoundUrl
        );
      } else {
        window.TwitStickerNative.addStickerToWhatsApp(
          stickerId,
          packName,
          author,
          fullStickerUrl,
          JSON.stringify(emojis)
        );
      }

      setTimeout(() => {
        allBtnTexts.forEach(t => { t.textContent = 'Added to WhatsApp!'; });
        allButtons.forEach(b => b.classList.remove('opacity-80', 'pointer-events-none'));
      }, 1500);

      setTimeout(() => {
        allBtnTexts.forEach(t => { t.textContent = originalText; });
      }, 5000);
      return;
    }

    // 2. If running in Android Mobile Browser (Chrome, Samsung Internet, Brave, etc.):
    // Invoke the TwitSticker app's StickerContentProvider via twitsticker://add deep link so WhatsApp adds it as a real sticker pack (NOT a photo!)
    if (isAndroidBrowser) {
      allBtnTexts.forEach(t => { t.textContent = 'Adding Sticker Pack to WhatsApp...'; });
      allButtons.forEach(b => b.classList.add('opacity-80', 'pointer-events-none'));

      let deepLink = `twitsticker://add?stickerId=${encodeURIComponent(stickerId)}&url=${encodeURIComponent(fullStickerUrl)}&packName=${encodeURIComponent(packName)}&author=${encodeURIComponent(author)}&emojis=${encodeURIComponent(JSON.stringify(emojis))}`;
      if (fullSoundUrl) {
        deepLink += `&soundUrl=${encodeURIComponent(fullSoundUrl)}`;
      }

      let appLaunched = false;
      const onVisChange = () => {
        if (document.hidden) appLaunched = true;
      };
      document.addEventListener('visibilitychange', onVisChange);

      window.location.href = deepLink;

      setTimeout(() => {
        document.removeEventListener('visibilitychange', onVisChange);
        allButtons.forEach(b => b.classList.remove('opacity-80', 'pointer-events-none'));
        allBtnTexts.forEach(t => { t.textContent = originalText; });

        // If browser did not switch to TwitSticker app, prompt 1-time bridge install or .wastickers pack import (never send as photo)
        if (!appLaunched && !document.hidden) {
          openStickerBridgeModal('mobile', state.lastResult);
        }
      }, 1800);
      return;
    }

    // 3. If running on iOS Browser: download .wastickers pack (for Sticker Maker) + show mobile pack modal
    if (isIosBrowser) {
      const a = document.createElement('a');
      a.href = state.lastResult.packUrl || state.lastResult.downloadUrl || stickerUrl;
      a.download = `whatsapp-sticker-pack-${stickerId.slice(0, 8)}.wastickers`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      openStickerBridgeModal('mobile', state.lastResult);
      return;
    }

    // 4. Desktop Browser (Windows / Mac / Linux):
    // Download the .webp sticker and open the True Sticker modal (WhatsApp Web Drag & Drop + 1-Scan Phone Sync QR)
    // Do NOT launch whatsapp:// Windows Desktop app or instruct "+ Create", as both convert animated WebPs into static photos!
    try {
      const fileName = `whatsapp-sticker-${stickerId.slice(0, 8)}.webp`;
      const a = document.createElement('a');
      a.href = state.lastResult.downloadUrl || stickerUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      openStickerBridgeModal('desktop', state.lastResult);
    } catch (err) {
      console.warn('Desktop sticker save handled:', err);
    }
  }

  document.querySelectorAll('.save-open-wa-btn').forEach(btn => {
    btn.addEventListener('click', handleSaveStickerToWhatsApp);
  });

  // Track Downloads & APK clicks
  if (downloadStickerBtn) {
    downloadStickerBtn.addEventListener('click', () => {
      trackEvent('download_webp', { source: 'desktop_button' });
    });
  }
  if (downloadStickerBtnMobile) {
    downloadStickerBtnMobile.addEventListener('click', () => {
      trackEvent('download_webp', { source: 'mobile_button' });
    });
  }
  if (downloadPackBtn) {
    downloadPackBtn.addEventListener('click', () => {
      trackEvent('download_pack', { format: 'wastickers' });
    });
  }
  const downloadApkNavBtn = document.getElementById('downloadApkNavBtn');
  if (downloadApkNavBtn) {
    downloadApkNavBtn.addEventListener('click', () => {
      trackEvent('download_android_apk', { source: 'nav_header' });
    });
  }

  // Handle Shared URL or twitsticker://add deep link from Android Browser / System Share Sheet
  window.handleSharedUrl = function(sharedUrl) {
    if (!sharedUrl) return;

    // If invoked via twitsticker://add?... from mobile browser, immediately add to WhatsApp Sticker Pack!
    if (sharedUrl.startsWith('twitsticker://add')) {
      try {
        const qIndex = sharedUrl.indexOf('?');
        const params = new URLSearchParams(qIndex !== -1 ? sharedUrl.slice(qIndex) : '');
        const sId = params.get('stickerId') || ('sticker_' + Date.now());
        const sUrl = params.get('url');
        const sSoundUrl = params.get('soundUrl');
        const pName = params.get('packName') || 'TwitSticker';
        const pAuthor = params.get('author') || 'gifsticker.site';
        const pEmojis = params.get('emojis') || '["🔥","✨"]';

        if (sUrl && window.TwitStickerNative) {
          if (sSoundUrl && window.TwitStickerNative.addStickerToWhatsAppWithSound) {
            window.TwitStickerNative.addStickerToWhatsAppWithSound(sId, pName, pAuthor, sUrl, pEmojis, sSoundUrl);
            return;
          }
          if (window.TwitStickerNative.addStickerToWhatsApp) {
            window.TwitStickerNative.addStickerToWhatsApp(sId, pName, pAuthor, sUrl, pEmojis);
            return;
          }
        }
      } catch (e) {
        console.error('Failed to handle twitsticker://add deep link:', e);
      }
    }

    if (tweetUrlInput) {
      tweetUrlInput.value = sharedUrl;
      if (tabLinkBtn) tabLinkBtn.click();
      if (fetchBtn) fetchBtn.click();
    }
  };

  // Handle Shared Image/GIF/Video from Android Gallery / Photos via ACTION_SEND
  window.handleSharedMedia = async function(mediaUrl, fileName, mimeType) {
    if (!mediaUrl) return;
    try {
      const res = await fetch(mediaUrl);
      if (!res.ok) throw new Error('Could not read shared media');
      const blob = await res.blob();
      const file = new File([blob], fileName || 'shared_media', {
        type: mimeType || blob.type || 'application/octet-stream'
      });
      if (tabUploadBtn) tabUploadBtn.click();
      handleFileSelected(file);
    } catch (e) {
      console.error('Failed to handle shared media from Android:', e);
      showError('Share Failed', 'Could not load the shared media file. Try uploading it manually.');
    }
  };

  // If page was opened with ?autoadd=1 (e.g. from Desktop QR code scan on phone), automatically trigger sticker add once loaded
  if (searchParams.get('autoadd') === '1') {
    setTimeout(() => {
      if (state.lastResult) {
        handleSaveStickerToWhatsApp();
      }
    }, 900);
  }
});

