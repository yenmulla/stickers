// GifSticker Pro — Firebase Auth + Paystack Checkout & Subscriptions
(function () {
  const PRO_HINT_KEY = 'twitsticker_is_pro_v1';
  const MIN_NEW_PASSWORD_LENGTH = 8;

  const DEFAULT_PLANS = [
    { id: 'monthly', label: '1 Month', price: '$1.49' },
    { id: '6months', label: '6 Months', price: '$6' },
    { id: 'yearly', label: '1 Year', price: '$10' }
  ];

  const proState = {
    config: null,
    firebaseInitialized: false,
    user: null,
    isPro: localStorage.getItem(PRO_HINT_KEY) === '1',
    plan: 'free',
    hasSubscriptionManage: false,
    selectedPlanId: 'yearly',
    nativeGoogleAction: null, // what to do with the next Google login from the Android app, when it isn't a sign-in
    quota: { isPro: false, limit: 4, used: 0, remaining: 4 },
    listeners: []
  };

  function applyAdFreeMode(isPro) {
    try {
      localStorage.setItem(PRO_HINT_KEY, isPro ? '1' : '0');
    } catch (e) {}

    document.documentElement.classList.toggle('twit-pro-active', isPro);
    document.querySelectorAll('.ad-slot-wrapper').forEach(el => {
      if (isPro) {
        el.classList.add('hidden');
        el.style.display = 'none';
      } else {
        el.classList.remove('hidden');
        el.style.display = '';
      }
    });
  }

  function notifyListeners() {
    applyAdFreeMode(proState.isPro);
    renderProUi();
    renderQuotaBar();
    proState.listeners.forEach(fn => {
      try { fn(proState); } catch (e) {}
    });
  }

  async function getIdToken(forceRefresh = false) {
    if (!proState.user) return null;
    try {
      return await proState.user.getIdToken(forceRefresh);
    } catch (e) {
      return null;
    }
  }

  async function getAuthHeaders() {
    const token = await getIdToken(false);
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  async function fetchQuota() {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/quota', { headers });
      if (res.ok) {
        proState.quota = await res.json();
      }
    } catch (e) {}
    renderQuotaBar();
  }

  function updateQuota(quota) {
    if (!quota) return;
    proState.quota = quota;
    renderQuotaBar();
  }

  function renderQuotaBar() {
    const bar = document.getElementById('dailyQuotaBar');
    const text = document.getElementById('dailyQuotaText');
    const btn = document.getElementById('quotaUpgradeBtn');
    if (!bar || !text) return;

    const q = proState.quota || { isPro: proState.isPro, limit: 4, used: 0, remaining: 4 };
    if (proState.isPro || q.isPro) {
      bar.className = 'px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-2 text-xs';
      text.innerHTML = '<span class="text-amber-300 font-semibold">PRO Plan: Unlimited stickers every day</span>';
      if (btn) btn.classList.add('hidden');
      return;
    }

    if (btn) btn.classList.remove('hidden');
    const limit = q.limit || 4;
    const remaining = typeof q.remaining === 'number' ? q.remaining : limit;

    if (remaining <= 0) {
      bar.className = 'px-3.5 py-2.5 rounded-xl bg-red-950/60 border border-red-500/40 flex items-center justify-between gap-2 text-xs';
      text.innerHTML = `<span class="text-red-300">Daily limit reached (<strong>0 / ${limit}</strong> free stickers left today)</span>`;
    } else if (remaining === 1) {
      bar.className = 'px-3.5 py-2.5 rounded-xl bg-amber-950/40 border border-amber-500/30 flex items-center justify-between gap-2 text-xs';
      text.innerHTML = `<span class="text-amber-200">Free Plan: <strong>1 / ${limit}</strong> sticker left today</span>`;
    } else {
      bar.className = 'px-3.5 py-2.5 rounded-xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-2 text-xs';
      text.innerHTML = `Free Plan: <strong class="text-emerald-400">${remaining} / ${limit}</strong> stickers left today`;
    }
  }

  async function syncAccountStatus(forceTokenRefresh = false) {
    if (!proState.user) {
      proState.isPro = false;
      proState.plan = 'free';
      proState.hasSubscriptionManage = false;
      await fetchQuota();
      notifyListeners();
      return;
    }

    try {
      const token = await getIdToken(forceTokenRefresh);
      if (!token) return;
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        const prevPro = proState.isPro;
        proState.isPro = Boolean(data.isPro);
        proState.plan = data.plan || 'free';
        proState.hasSubscriptionManage = Boolean(data.hasSubscriptionManage);
        if (proState.isPro !== prevPro && !forceTokenRefresh) {
          await getIdToken(true);
        }
      }
    } catch (err) {
      console.warn('[TwitPro] Could not sync account status:', err);
    }
    await fetchQuota();
    notifyListeners();
  }

  let welcomeAnimRaf = null;

  function formatPlanDisplayName(planCode) {
    if (!planCode) return 'GifSticker Pro · Active';
    const p = String(planCode).toLowerCase();
    if (p.includes('year')) return '1 Year Pro · Active';
    if (p.includes('6month')) return '6 Months Pro · Active';
    if (p.includes('month')) return '1 Month Pro · Active';
    return 'GifSticker Pro · Active';
  }

  function startWelcomeConfetti() {
    const canvas = document.getElementById('proWelcomeCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const colors = ['#fbbf24', '#fde68a', '#25D366', '#34d399', '#38bdf8', '#ffffff'];
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight * 0.42;

    const particles = Array.from({ length: 95 }, (_, idx) => {
      const angle = (Math.PI * 2 * (idx / 95)) + (Math.random() - 0.5) * 0.45;
      const speed = 3.2 + Math.random() * 8.5;
      return {
        x: cx + (Math.random() - 0.5) * 40,
        y: cy + (Math.random() - 0.5) * 30,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (2.2 + Math.random() * 3.5),
        size: 5 + Math.random() * 6,
        color: colors[idx % colors.length],
        rotation: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.22,
        opacity: 1,
        shape: idx % 3 === 0 ? 'circle' : 'ribbon'
      };
    });

    const startTime = performance.now();
    const durationMs = 3800;

    if (welcomeAnimRaf) cancelAnimationFrame(welcomeAnimRaf);

    function frame(now) {
      const elapsed = now - startTime;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      let alive = 0;
      for (const p of particles) {
        p.vx *= 0.985;
        p.vy = p.vy * 0.985 + 0.14; // gentle gravity
        p.x += p.vx;
        p.y += p.vy;
        p.rotation += p.rotSpeed;

        if (elapsed > 1800) {
          p.opacity = Math.max(0, 1 - (elapsed - 1800) / (durationMs - 1800));
        }

        if (p.opacity > 0.01 && p.y < window.innerHeight + 30) {
          alive++;
          ctx.save();
          ctx.globalAlpha = p.opacity;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rotation);
          ctx.fillStyle = p.color;
          if (p.shape === 'circle') {
            ctx.beginPath();
            ctx.arc(0, 0, p.size * 0.45, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.fillRect(-p.size / 2, -p.size * 0.3, p.size, p.size * 0.55);
          }
          ctx.restore();
        }
      }

      if (alive > 0 && elapsed < durationMs) {
        welcomeAnimRaf = requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
        welcomeAnimRaf = null;
      }
    }

    welcomeAnimRaf = requestAnimationFrame(frame);
  }

  function showWelcomeAnimation(planName) {
    const overlay = document.getElementById('proWelcomeOverlay');
    if (!overlay) return;
    const planLabel = document.getElementById('proWelcomePlanLabel');
    if (planLabel) {
      planLabel.textContent = formatPlanDisplayName(planName || proState.plan);
    }

    // Re-trigger staggered perk animations cleanly
    overlay.querySelectorAll('.pro-welcome-perk').forEach(el => {
      el.style.animation = 'none';
      void el.offsetWidth;
      el.style.animation = '';
    });

    closeModal('proUpgradeModal');
    overlay.classList.remove('hidden');
    if (window.lucide) window.lucide.createIcons();
    startWelcomeConfetti();
  }

  function closeWelcomeAnimation() {
    if (welcomeAnimRaf) {
      cancelAnimationFrame(welcomeAnimRaf);
      welcomeAnimRaf = null;
    }
    closeModal('proWelcomeOverlay');
  }

  // Handle redirect back from Paystack (?pro=paystack&reference=...)
  async function handlePaystackReturnParams() {
    const params = new URLSearchParams(window.location.search);
    const proFlag = params.get('pro');
    const reference = params.get('reference') || params.get('trxref');
    if (proFlag !== 'paystack' || !reference) return;

    // Clean URL params so reload doesn't re-verify
    window.history.replaceState({}, '', window.location.pathname);

    if (!proState.user) return;
    try {
      showToast('Verifying your Paystack payment...');
      const headers = {
        'Content-Type': 'application/json',
        ...(await getAuthHeaders())
      };
      const res = await fetch('/api/billing/paystack/verify', {
        method: 'POST',
        headers,
        body: JSON.stringify({ reference })
      });
      const data = await res.json();
      if (res.ok && data.isPro) {
        await syncAccountStatus(true);
        showWelcomeAnimation(data.plan);
      } else {
        showToast(data.error || 'Could not confirm Paystack payment yet. Try Refresh Status.', true);
      }
    } catch (err) {
      console.warn('[TwitPro] Paystack verify error:', err);
      showToast('Error verifying Paystack payment.', true);
    }
  }

  function getSelectedPlan() {
    const plans = (proState.config && Array.isArray(proState.config.plans) && proState.config.plans.length)
      ? proState.config.plans
      : DEFAULT_PLANS;
    return plans.find(p => p.id === proState.selectedPlanId) || plans[plans.length - 1];
  }

  function showToast(msg, isError = false) {
    let toast = document.getElementById('twitProToast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'twitProToast';
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.className = `fixed bottom-5 right-5 z-[100] px-4 py-3 rounded-xl text-xs font-semibold shadow-2xl border transition-all duration-300 ${
      isError
        ? 'bg-red-950/95 border-red-500/40 text-red-200'
        : 'bg-emerald-950/95 border-emerald-500/40 text-emerald-200'
    }`;
    toast.classList.remove('hidden');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.add('hidden'), 4500);
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) {
      el.classList.remove('hidden');
      if (window.lucide) window.lucide.createIcons();
    }
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  /** Shows a message in one of the pop-ups' message boxes, or hides the box when there is none. */
  function setBoxText(id, text) {
    const box = document.getElementById(id);
    if (!box) return;
    box.textContent = text || '';
    box.classList.toggle('hidden', !text);
  }

  function openAuthModal() {
    setBoxText('authModalError', '');
    setBoxText('authModalNotice', '');
    openModal('authModal');
  }

  function auth() {
    return window.firebase.auth();
  }

  /** Plain wording for login problems. Never says whether an email address has an account here. */
  function describeAuthError(err, fallback) {
    switch (err && err.code) {
      case 'auth/invalid-credential':
      case 'auth/invalid-login-credentials':
      case 'auth/wrong-password':
      case 'auth/user-not-found':
        return 'Wrong email or password. If you usually sign in with Google, use the Google button.';
      case 'auth/invalid-email':
        return 'Enter a valid email address.';
      case 'auth/email-already-in-use':
        return 'Could not create an account with this email. Try signing in or resetting your password.';
      case 'auth/weak-password':
      case 'auth/password-does-not-meet-requirements':
        return 'Choose a stronger password with at least 8 characters.';
      case 'auth/too-many-requests':
        return 'Too many attempts. Please wait a few minutes and try again.';
      case 'auth/network-request-failed':
        return 'Could not reach the login service. Check your connection and try again.';
      case 'auth/user-disabled':
        return 'This account is disabled. Please email support@gifsticker.site.';
      case 'auth/user-mismatch':
        return 'Please choose the same Google account you are signed in with.';
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
        return '';
      case 'auth/popup-blocked':
        return 'Your browser blocked the Google window. Allow pop-ups for this site and try again.';
      default:
        console.warn('[TwitPro] Auth error:', err);
        return fallback;
    }
  }

  function isNativeAndroid() {
    return Boolean(window.TwitStickerNative) || /TwitStickerApp/i.test(navigator.userAgent || '');
  }

  function usesPassword(user) {
    return user.providerData.some(p => p && p.providerId === 'password');
  }

  async function signOut() {
    if (!proState.firebaseInitialized) return;
    await auth().signOut();
    try { window.TwitStickerNative?.signOutGoogle?.(); } catch (e) {}
  }

  // ---------- Account pop-up: email confirmation and account deletion ----------

  function renderAccountModal() {
    const user = proState.user;
    if (!user) return closeModal('accountModal');
    setBoxText('accountEmail', user.email || user.displayName || '');
    setBoxText('accountPlan', proState.isPro
      ? formatPlanDisplayName(proState.plan)
      : `Free plan · ${proState.quota?.limit || 4} stickers a day`);
    document.getElementById('accountVerifyBox')?.classList.toggle('hidden', user.emailVerified || !user.email);
    document.getElementById('accountDeletePassword')?.classList.toggle('hidden', !usesPassword(user));
    document.getElementById('accountDeleteGoogleNote')?.classList.toggle('hidden', usesPassword(user));
  }

  function toggleDeleteForm(isOpen) {
    document.getElementById('accountDeleteForm')?.classList.toggle('hidden', !isOpen);
    document.getElementById('accountDeleteOpenBtn')?.classList.toggle('hidden', isOpen);
    const passwordInput = document.getElementById('accountDeletePassword');
    if (passwordInput) passwordInput.value = '';
    setBoxText('accountDeleteError', '');
    proState.nativeGoogleAction = null;
  }

  function openAccountModal() {
    if (!proState.user) return openAuthModal();
    toggleDeleteForm(false);
    renderAccountModal();
    openModal('accountModal');
  }

  /** For visitors whose network has used up its free stickers: a confirmed account has its own allowance. */
  function openSignInOrVerify() {
    if (proState.user) openAccountModal();
    else openAuthModal();
  }

  async function sendVerificationEmail() {
    try {
      await proState.user.sendEmailVerification();
      showToast('Confirmation link sent. Check your inbox and spam folder.');
    } catch (err) {
      showToast(describeAuthError(err, 'Could not send the confirmation email. Please try again later.'), true);
    }
  }

  // The confirmation link opens in another tab or app, so check again when the visitor comes back
  async function checkEmailConfirmed() {
    const user = proState.user;
    if (document.hidden || !user || user.emailVerified || !user.email) return;
    try {
      await user.reload();
      if (!user.emailVerified) return;
      await syncAccountStatus(true);
      showToast('Email address confirmed. Thank you!');
    } catch (e) {}
  }

  async function requestAccountDeletion() {
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${await proState.user.getIdToken(true)}` };
    const res = await fetch('/api/auth/delete-account', {
      method: 'POST',
      headers,
      body: JSON.stringify({ confirm: true })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Could not delete your account. Please try again.'), { isServerMessage: true });
    await signOut();
    closeModal('accountModal');
    showToast('Your account has been deleted.');
  }

  function showDeletionError(err) {
    setBoxText('accountDeleteError', err.isServerMessage
      ? err.message
      : describeAuthError(err, 'Could not delete your account. Please try again.').replace(/^Wrong email or password.*/, 'Wrong password.'));
  }

  function setDeleting(isDeleting) {
    const btn = document.getElementById('accountDeleteBtn');
    if (!btn) return;
    btn.disabled = isDeleting;
    btn.textContent = isDeleting ? 'Deleting...' : 'Delete account';
  }

  /** Asks who it is once more, then deletes. The server also refuses unless the login is recent. */
  async function deleteAccount() {
    const user = proState.user;
    if (!user) return;
    setBoxText('accountDeleteError', '');
    if (!usesPassword(user) && isNativeAndroid()) {
      if (typeof window.TwitStickerNative?.signInWithGoogle !== 'function') {
        return setBoxText('accountDeleteError', 'Please update the TwitSticker app, or delete your account at gifsticker.site.');
      }
      proState.nativeGoogleAction = async credential => {
        setDeleting(true);
        try {
          await user.reauthenticateWithCredential(credential);
          await requestAccountDeletion();
        } catch (err) {
          showDeletionError(err);
        } finally {
          setDeleting(false);
        }
      };
      window.TwitStickerNative.signInWithGoogle();
      return;
    }
    setDeleting(true);
    try {
      if (usesPassword(user)) {
        const password = document.getElementById('accountDeletePassword')?.value || '';
        if (!password) return setBoxText('accountDeleteError', 'Enter your password to confirm.');
        await user.reauthenticateWithCredential(window.firebase.auth.EmailAuthProvider.credential(user.email, password));
      } else {
        await user.reauthenticateWithPopup(new window.firebase.auth.GoogleAuthProvider());
      }
      await requestAccountDeletion();
    } catch (err) {
      showDeletionError(err);
    } finally {
      setDeleting(false);
    }
  }

  function openUpgradeModal(reason) {
    const reasonEl = document.getElementById('proUpgradeReason');
    if (reasonEl) {
      if (reason) {
        reasonEl.textContent = reason;
        reasonEl.classList.remove('hidden');
      } else {
        reasonEl.classList.add('hidden');
      }
    }
    const errBox = document.getElementById('paystackCheckoutError');
    if (errBox) errBox.classList.add('hidden');
    renderProUi();
    openModal('proUpgradeModal');
  }

  function renderProUi() {
    const navSignInBtn = document.getElementById('navSignInBtn');
    const navUserMenu = document.getElementById('navUserMenu');
    const navUserEmail = document.getElementById('navUserEmail');
    const navProBadge = document.getElementById('navProBadge');
    const navUpgradeBtn = document.getElementById('navUpgradeBtn');

    if (proState.user) {
      if (navSignInBtn) navSignInBtn.classList.add('hidden');
      if (navUserMenu) navUserMenu.classList.remove('hidden');
      if (navUserEmail) {
        navUserEmail.textContent = proState.user.displayName || proState.user.email || 'Account';
      }
      if (navProBadge) navProBadge.classList.toggle('hidden', !proState.isPro);
      if (navUpgradeBtn) navUpgradeBtn.classList.toggle('hidden', proState.isPro);
    } else {
      if (navSignInBtn) navSignInBtn.classList.remove('hidden');
      if (navUserMenu) navUserMenu.classList.add('hidden');
      if (navUpgradeBtn) navUpgradeBtn.classList.remove('hidden');
    }

    // Mobile navbar & drawer sync
    const mobileNavUpgradeBtn = document.getElementById('mobileNavUpgradeBtn');
    const mobileNavProPill = document.getElementById('mobileNavProPill');
    const mobileAccountLoggedOut = document.getElementById('mobileAccountLoggedOut');
    const mobileAccountLoggedIn = document.getElementById('mobileAccountLoggedIn');
    const mobileUserEmail = document.getElementById('mobileUserEmail');
    const mobileMenuProBadge = document.getElementById('mobileMenuProBadge');
    const mobileAccountPlanText = document.getElementById('mobileAccountPlanText');

    if (mobileNavUpgradeBtn) mobileNavUpgradeBtn.classList.toggle('hidden', proState.isPro);
    if (mobileNavProPill) mobileNavProPill.classList.toggle('hidden', !proState.isPro);
    if (mobileAccountLoggedOut) mobileAccountLoggedOut.classList.toggle('hidden', Boolean(proState.user));
    if (mobileAccountLoggedIn) mobileAccountLoggedIn.classList.toggle('hidden', !proState.user);
    renderAccountModal();
    if (proState.user) {
      if (mobileUserEmail) mobileUserEmail.textContent = proState.user.displayName || proState.user.email || 'Account';
      if (mobileMenuProBadge) mobileMenuProBadge.classList.toggle('hidden', !proState.isPro);
      if (mobileAccountPlanText) {
        mobileAccountPlanText.textContent = proState.isPro
          ? 'Pro Member · Unlimited stickers'
          : `Free Plan · ${proState.quota?.limit || 4} stickers/day`;
      }
    }

    const selectedPlan = getSelectedPlan();
    const checkoutBtnLabel = document.getElementById('paystackCheckoutBtnLabel');
    if (checkoutBtnLabel && selectedPlan) {
      checkoutBtnLabel.textContent = `Get ${selectedPlan.label} Pro — ${selectedPlan.price}`;
    }

    document.querySelectorAll('.pro-plan-card').forEach(card => {
      const isSelected = card.dataset.planId === proState.selectedPlanId;
      card.classList.toggle('border-2', isSelected);
      card.classList.toggle('border-amber-400', isSelected);
      card.classList.toggle('bg-amber-400/10', isSelected);
      card.classList.toggle('shadow-lg', isSelected);
      card.classList.toggle('shadow-amber-500/10', isSelected);
      card.classList.toggle('border-slate-800', !isSelected);
      card.classList.toggle('bg-slate-950/80', !isSelected);
    });

    const proSignInPrompt = document.getElementById('proSignInPrompt');
    const proActiveBanner = document.getElementById('proActiveBanner');
    const proCheckoutActions = document.getElementById('proCheckoutActions');
    const proPlanSelector = document.getElementById('proPlanSelector');
    const paystackManageBtn = document.getElementById('paystackManageBtn');

    if (proActiveBanner) proActiveBanner.classList.toggle('hidden', !proState.isPro);
    if (proSignInPrompt) proSignInPrompt.classList.toggle('hidden', Boolean(proState.user));
    if (proCheckoutActions) proCheckoutActions.classList.toggle('hidden', proState.isPro);
    if (proPlanSelector) proPlanSelector.classList.toggle('hidden', proState.isPro);
    if (paystackManageBtn) paystackManageBtn.classList.toggle('hidden', !proState.hasSubscriptionManage);

    const metaPackName = document.getElementById('metaPackName');
    const metaAuthor = document.getElementById('metaAuthor');
    const metaProLockNote = document.getElementById('metaProLockNote');
    if (metaPackName && metaAuthor) {
      metaPackName.readOnly = !proState.isPro;
      metaAuthor.readOnly = !proState.isPro;
      metaPackName.classList.toggle('opacity-60', !proState.isPro);
      metaAuthor.classList.toggle('opacity-60', !proState.isPro);
      metaPackName.classList.toggle('cursor-not-allowed', !proState.isPro);
      metaAuthor.classList.toggle('cursor-not-allowed', !proState.isPro);
      if (!proState.isPro) {
        metaPackName.value = 'TwitSticker';
        metaAuthor.value = 'gifsticker.site';
      }
    }
    if (metaProLockNote) {
      metaProLockNote.classList.toggle('hidden', proState.isPro);
    }

    const trimDurationSlider = document.getElementById('trimDurationSlider');
    if (trimDurationSlider) {
      const maxDur = proState.isPro ? 6.0 : 3.5;
      trimDurationSlider.dataset.tierMax = String(maxDur);
      if (parseFloat(trimDurationSlider.max) > maxDur || (proState.isPro && parseFloat(trimDurationSlider.max) === 3.5)) {
        trimDurationSlider.max = String(maxDur);
      }
      if (!proState.isPro && parseFloat(trimDurationSlider.value) > 3.5) {
        trimDurationSlider.value = '3.5';
        trimDurationSlider.dispatchEvent(new Event('input'));
      }
    }

    document.querySelectorAll('.pro-lock-pill').forEach(el => {
      el.classList.toggle('hidden', proState.isPro);
    });

    const proTextInput = document.getElementById('proOverlayText');
    if (proTextInput) {
      proTextInput.disabled = !proState.isPro;
      proTextInput.placeholder = proState.isPro
        ? 'e.g. WHEN IT WORKS FIRST TRY'
        : 'Upgrade to Pro to add meme captions...';
    }

    const proSoundFileInput = document.getElementById('proSoundFileInput');
    if (proSoundFileInput) {
      proSoundFileInput.disabled = !proState.isPro;
    }

    if (!proState.isPro) {
      const soundOptions = document.getElementById('proSoundOptions');
      if (soundOptions) soundOptions.classList.add('hidden');
      document.querySelectorAll('.sound-mode-btn').forEach(btn => {
        const isOff = btn.dataset.sound === 'off';
        btn.classList.toggle('bg-slate-800', isOff);
        btn.classList.toggle('text-white', isOff);
        btn.classList.toggle('font-semibold', isOff);
        btn.classList.toggle('text-slate-400', !isOff);
      });
    }
  }

  function wireUiHandlers() {
    document.getElementById('navSignInBtn')?.addEventListener('click', openAuthModal);
    document.getElementById('navUpgradeBtn')?.addEventListener('click', () => openUpgradeModal());
    document.getElementById('navAccountBtn')?.addEventListener('click', openAccountModal);
    document.getElementById('navSignOutBtn')?.addEventListener('click', async () => {
      await signOut();
      showToast('Signed out.');
    });

    // Mobile navbar & drawer handlers
    const mobileDrawer = document.getElementById('mobileNavDrawer');
    const closeMobileDrawer = () => mobileDrawer?.classList.add('hidden');

    document.getElementById('mobileMenuToggleBtn')?.addEventListener('click', () => {
      if (!mobileDrawer) return;
      mobileDrawer.classList.toggle('hidden');
      if (window.lucide) window.lucide.createIcons();
    });
    document.getElementById('mobileNavUpgradeBtn')?.addEventListener('click', () => {
      closeMobileDrawer();
      openUpgradeModal();
    });
    document.getElementById('mobileNavProPill')?.addEventListener('click', () => {
      closeMobileDrawer();
      openUpgradeModal();
    });
    document.getElementById('mobileSignInBtn')?.addEventListener('click', () => {
      closeMobileDrawer();
      openAuthModal();
    });
    document.getElementById('mobileSignOutBtn')?.addEventListener('click', async () => {
      closeMobileDrawer();
      await signOut();
      showToast('Signed out.');
    });
    document.getElementById('mobileAccountBtn')?.addEventListener('click', () => {
      closeMobileDrawer();
      openAccountModal();
    });
    document.getElementById('mobileHistoryBtn')?.addEventListener('click', () => {
      closeMobileDrawer();
      document.getElementById('viewHistoryBtn')?.click();
    });

    document.getElementById('closeAuthModalBtn')?.addEventListener('click', () => closeModal('authModal'));
    document.getElementById('closeProModalBtn')?.addEventListener('click', () => closeModal('proUpgradeModal'));
    document.getElementById('authModalBackdrop')?.addEventListener('click', () => closeModal('authModal'));
    document.getElementById('proModalBackdrop')?.addEventListener('click', () => closeModal('proUpgradeModal'));
    document.getElementById('closeAccountModalBtn')?.addEventListener('click', () => closeModal('accountModal'));
    document.getElementById('accountModalBackdrop')?.addEventListener('click', () => closeModal('accountModal'));
    document.getElementById('accountResendBtn')?.addEventListener('click', sendVerificationEmail);
    document.getElementById('accountDeleteOpenBtn')?.addEventListener('click', () => toggleDeleteForm(true));
    document.getElementById('accountDeleteCancelBtn')?.addEventListener('click', () => toggleDeleteForm(false));
    document.getElementById('accountDeleteForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      deleteAccount();
    });
    document.addEventListener('visibilitychange', checkEmailConfirmed);
    document.getElementById('proWelcomeContinueBtn')?.addEventListener('click', closeWelcomeAnimation);
    document.getElementById('proWelcomeBackdrop')?.addEventListener('click', closeWelcomeAnimation);

    let authMode = 'signin';
    const tabSignIn = document.getElementById('authTabSignIn');
    const tabSignUp = document.getElementById('authTabSignUp');
    const authSubmitBtn = document.getElementById('authEmailSubmitBtn');
    const authPasswordInput = document.getElementById('authPasswordInput');
    const authForgotBtn = document.getElementById('authForgotBtn');
    const LOGIN_UNAVAILABLE = 'Signing in is not available right now. Please try again later.';

    function setAuthError(msg) {
      setBoxText('authModalNotice', '');
      setBoxText('authModalError', msg);
    }

    function switchAuthTab(mode) {
      authMode = mode;
      setAuthError('');
      if (tabSignIn && tabSignUp && authSubmitBtn) {
        if (mode === 'signin') {
          tabSignIn.className = 'flex-1 py-2 text-xs font-bold rounded-lg bg-slate-800 text-white';
          tabSignUp.className = 'flex-1 py-2 text-xs font-medium rounded-lg text-slate-400 hover:text-white';
          authSubmitBtn.textContent = 'Sign In with Email';
        } else {
          tabSignUp.className = 'flex-1 py-2 text-xs font-bold rounded-lg bg-slate-800 text-white';
          tabSignIn.className = 'flex-1 py-2 text-xs font-medium rounded-lg text-slate-400 hover:text-white';
          authSubmitBtn.textContent = 'Create Free Account';
        }
      }
      const isSignUp = mode === 'signup';
      if (authPasswordInput) {
        authPasswordInput.placeholder = isSignUp ? `Password (at least ${MIN_NEW_PASSWORD_LENGTH} characters)` : 'Password';
        authPasswordInput.autocomplete = isSignUp ? 'new-password' : 'current-password';
      }
      authForgotBtn?.classList.toggle('hidden', isSignUp);
    }

    tabSignIn?.addEventListener('click', () => switchAuthTab('signin'));
    tabSignUp?.addEventListener('click', () => switchAuthTab('signup'));

    document.getElementById('authGoogleBtn')?.addEventListener('click', async () => {
      setAuthError('');
      if (!proState.firebaseInitialized) return setAuthError(LOGIN_UNAVAILABLE);
      // Inside the native Android app: ALWAYS use the native 1-tap Google Account Picker (never WebView popup!)
      if (isNativeAndroid()) {
        if (window.TwitStickerNative && typeof window.TwitStickerNative.signInWithGoogle === 'function') {
          try {
            proState.nativeGoogleAction = null;
            window.TwitStickerNative.signInWithGoogle();
            return;
          } catch (nativeErr) {
            return setAuthError('Native Google Sign-In error: ' + (nativeErr.message || nativeErr));
          }
        }
        return setAuthError('Please install the latest TwitSticker app update (v1.0.4+) for 1-tap Google Sign-In, or sign in with Email below.');
      }
      try {
        const provider = new window.firebase.auth.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        await window.firebase.auth().signInWithPopup(provider);
        closeModal('authModal');
        showToast('Signed in with Google!');
      } catch (err) {
        setAuthError(describeAuthError(err, 'Google sign-in failed. Please try again.'));
      }
    });

    document.getElementById('authEmailForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      setAuthError('');
      if (!proState.firebaseInitialized) return setAuthError(LOGIN_UNAVAILABLE);
      const email = (document.getElementById('authEmailInput')?.value || '').trim();
      const password = authPasswordInput?.value || '';
      if (!email || !password) return setAuthError('Enter your email and password.');
      // Only for new passwords: older accounts may have shorter ones and must still be able to sign in
      if (authMode === 'signup' && password.length < MIN_NEW_PASSWORD_LENGTH) {
        return setAuthError(`Choose a password with at least ${MIN_NEW_PASSWORD_LENGTH} characters.`);
      }
      if (authSubmitBtn) authSubmitBtn.disabled = true;
      try {
        if (authMode === 'signup') {
          const { user } = await auth().createUserWithEmailAndPassword(email, password);
          proState.user = user;
          await sendVerificationEmail();
        } else {
          await auth().signInWithEmailAndPassword(email, password);
          showToast('Welcome back!');
        }
        authPasswordInput.value = '';
        closeModal('authModal');
      } catch (err) {
        setAuthError(describeAuthError(err, 'Could not sign you in. Please try again.'));
      } finally {
        if (authSubmitBtn) authSubmitBtn.disabled = false;
      }
    });

    authForgotBtn?.addEventListener('click', async () => {
      setAuthError('');
      if (!proState.firebaseInitialized) return setAuthError(LOGIN_UNAVAILABLE);
      const email = (document.getElementById('authEmailInput')?.value || '').trim();
      if (!email) return setAuthError('Type your email address above first, then tap "Forgot your password?" again.');
      authForgotBtn.disabled = true;
      try {
        await auth().sendPasswordResetEmail(email);
      } catch (err) {
        if (err.code !== 'auth/user-not-found') {
          return setAuthError(describeAuthError(err, 'Could not send the reset email. Please try again.'));
        }
      } finally {
        authForgotBtn.disabled = false;
      }
      // The same answer whether or not the address has an account, so this can't be used to look people up
      setBoxText('authModalNotice', `If ${email} has an account with a password, a reset link is on its way. Check your spam folder too.`);
    });

    document.getElementById('proSignInFirstBtn')?.addEventListener('click', () => {
      closeModal('proUpgradeModal');
      openAuthModal();
    });

    // Plan selector cards (1 Month / 6 Months / 1 Year)
    document.querySelectorAll('.pro-plan-card').forEach(card => {
      card.addEventListener('click', () => {
        proState.selectedPlanId = card.dataset.planId || 'yearly';
        renderProUi();
      });
    });

    // Paystack Checkout button
    document.getElementById('paystackCheckoutBtn')?.addEventListener('click', async () => {
      const errBox = document.getElementById('paystackCheckoutError');
      const btn = document.getElementById('paystackCheckoutBtn');
      const labelEl = document.getElementById('paystackCheckoutBtnLabel');
      if (errBox) errBox.classList.add('hidden');

      if (!proState.user) {
        closeModal('proUpgradeModal');
        openAuthModal();
        showToast('Please sign in first to subscribe with Paystack.');
        return;
      }

      const prevLabel = labelEl ? labelEl.textContent : '';
      try {
        if (btn) btn.disabled = true;
        if (labelEl) labelEl.textContent = 'Opening Paystack...';

        const headers = {
          'Content-Type': 'application/json',
          ...(await getAuthHeaders())
        };
        const res = await fetch('/api/billing/paystack/initialize', {
          method: 'POST',
          headers,
          body: JSON.stringify({ planId: proState.selectedPlanId })
        });
        const data = await res.json();
        if (!res.ok || !data.authorization_url) {
          throw new Error(data.error || 'Could not start Paystack checkout.');
        }
        window.location.href = data.authorization_url;
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message;
          errBox.classList.remove('hidden');
        }
        if (btn) btn.disabled = false;
        if (labelEl) labelEl.textContent = prevLabel;
      }
    });

    // Paystack Manage Subscription link
    document.getElementById('paystackManageBtn')?.addEventListener('click', async () => {
      const btn = document.getElementById('paystackManageBtn');
      try {
        if (btn) {
          btn.disabled = true;
          btn.textContent = 'Opening Paystack...';
        }
        const res = await fetch('/api/billing/paystack/manage-link', {
          method: 'POST',
          headers: await getAuthHeaders()
        });
        const data = await res.json();
        if (!res.ok || !data.url) {
          throw new Error(data.error || 'Could not open subscription management.');
        }
        window.location.href = data.url;
      } catch (err) {
        showToast(err.message, true);
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Manage Subscription on Paystack';
        }
      }
    });

    // Refresh Pro Status button
    document.getElementById('refreshProStatusBtn')?.addEventListener('click', async () => {
      if (!proState.user) return openAuthModal();
      const wasPro = proState.isPro;
      await syncAccountStatus(true);
      if (proState.isPro) {
        if (!wasPro) {
          showWelcomeAnimation(proState.plan);
        } else {
          showToast('Pro status verified!');
          closeModal('proUpgradeModal');
        }
      } else {
        showToast('No active Paystack Pro subscription found yet.', true);
      }
    });

    ['metaPackName', 'metaAuthor'].forEach(id => {
      document.getElementById(id)?.addEventListener('click', () => {
        if (!proState.isPro) {
          openUpgradeModal('Custom WhatsApp EXIF pack name & author branding is a Pro feature.');
        }
      });
    });

    document.getElementById('quotaUpgradeBtn')?.addEventListener('click', () => {
      openUpgradeModal('Free users can generate up to 4 stickers per day. Upgrade to Pro for unlimited stickers!');
    });
  }

  async function init() {
    applyAdFreeMode(proState.isPro);
    wireUiHandlers();

    try {
      const res = await fetch('/api/config/public');
      if (res.ok) {
        proState.config = await res.json();
      }
    } catch (e) {
      console.warn('[TwitPro] Failed to load public config:', e);
    }

    if (proState.config && proState.config.firebaseConfigured && window.firebase) {
      try {
        if (!window.firebase.apps.length) {
          window.firebase.initializeApp(proState.config.firebase);
        }
        proState.firebaseInitialized = true;
        window.firebase.auth().onAuthStateChanged(async (user) => {
          proState.user = user;
          await syncAccountStatus(false);
          if (user) {
            await handlePaystackReturnParams();
          }
          // Links from the "delete account" page open the account screen directly
          if (window.location.hash === '#account') {
            window.history.replaceState({}, '', window.location.pathname);
            openAccountModal();
          }
        });
      } catch (err) {
        console.warn('[TwitPro] Firebase Web SDK init error:', err);
      }
    } else {
      proState.isPro = false;
      notifyListeners();
    }

    await fetchQuota();
    renderProUi();
    renderQuotaBar();
  }

  async function onNativeGoogleIdToken(idToken) {
    setBoxText('authModalError', '');
    if (!idToken || !proState.firebaseInitialized || !window.firebase) return;
    const credential = window.firebase.auth.GoogleAuthProvider.credential(idToken);
    const action = proState.nativeGoogleAction;
    proState.nativeGoogleAction = null;
    if (action) return action(credential);
    try {
      await auth().signInWithCredential(credential);
      closeModal('authModal');
      showToast('Signed in with Google!');
    } catch (err) {
      setBoxText('authModalError', describeAuthError(err, 'Could not complete Google sign-in. Please try again.'));
    }
  }

  function onNativeGoogleSignInError(message) {
    const wasDeleting = Boolean(proState.nativeGoogleAction);
    proState.nativeGoogleAction = null;
    if (!message) return; // User dismissed account picker
    setBoxText(wasDeleting ? 'accountDeleteError' : 'authModalError', message);
  }

  window.TwitPro = {
    isPro: () => Boolean(proState.isPro),
    getUser: () => proState.user,
    getConfig: () => proState.config,
    getAuthHeaders,
    showToast,
    openAuthModal,
    openAccountModal,
    openSignInOrVerify,
    openUpgradeModal,
    showWelcomeAnimation,
    onNativeGoogleIdToken,
    onNativeGoogleSignInError,
    updateQuota,
    fetchQuota,
    onChange: (cb) => {
      if (typeof cb === 'function') proState.listeners.push(cb);
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
