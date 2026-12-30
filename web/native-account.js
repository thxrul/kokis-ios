// Account tokens and the publisher's OAuth registration never enter the web UI.
(() => {
  const invoke = window.__TAURI__.core.invoke;
  const $ = (id) => document.getElementById(id);
  let available = false;
  let hasSession = false;
  let verified = false;
  let guest = false;
  let busy = false;
  let signingIn = false;
  let loginPending = false;
  let queuedAutoFinish = false;
  let publishedState = null;
  let transientRestoreError = null;
  const status = (message) => { $('account-state').textContent = message; };
  function isAuthRejection(error) {
    const message = String(error || '');
    return /revoked|expired|rejected authorization|Sign in with Google first|did not verify this account|invalid_grant|unauthorized|\b401\b/i.test(message);
  }
  function render() {
    const showRetryBanner = Boolean(hasSession && !verified && transientRestoreError);
    $('google-sign-in').disabled = busy || !available;
    $('google-sign-in').hidden = verified || showRetryBanner;
    const guestBtn = $('continue-guest');
    if (guestBtn) {
      guestBtn.hidden = verified || guest;
      guestBtn.disabled = busy;
    }
    const retryBanner = $('session-retry-banner');
    const retryMsg = $('session-retry-msg');
    const retryBtn = $('session-retry-btn');
    if (retryBanner) retryBanner.hidden = !showRetryBanner;
    if (retryMsg && transientRestoreError) {
      retryMsg.textContent = `${transientRestoreError} Your sign-in is still saved — retry when back online.`;
    }
    if (retryBtn) retryBtn.disabled = busy;
    $('cancel-sign-in').hidden = $('finish-sign-in').hidden;
    $('cancel-sign-in').disabled = busy;
    $('disconnect-google').hidden = !hasSession;
    $('disconnect-google').disabled = busy;
    $('retry-account').disabled = busy;
    $('finish-sign-in').disabled = busy;
    if (verified) {
      $('welcome-heading').textContent = 'You’re signed in.';
      $('account-intro').textContent = 'Search for something you love.';
    } else if (guest) {
      $('welcome-heading').textContent = 'Browsing as Guest.';
      $('account-intro').textContent = 'Browse, search, and play right away, or sign in to sync your YouTube Music library.';
    } else if (showRetryBanner) {
      $('welcome-heading').textContent = 'Saved session paused.';
      $('account-intro').textContent = 'Your Google sign-in is still saved. Retry connecting, or continue without signing in.';
    } else {
      $('welcome-heading').textContent = 'Your music. Your space.';
      $('account-intro').textContent = 'Sign in with Google to connect your account.';
    }
    const welcomeEl = $('welcome-section');
    if (welcomeEl) welcomeEl.hidden = verified || guest;
    document.documentElement.dataset.accountVerified = String(verified);
    document.documentElement.dataset.guestMode = String(guest);
    const nextKey = `${verified}:${guest}`;
    if (publishedState !== nextKey) {
      publishedState = nextKey;
      window.dispatchEvent(new CustomEvent('kyuutube-account', { detail: { connected: verified, guest } }));
    }
  }
  function messageFor(error) {
    const message = String(error);
    if (message.includes('did not verify this account')) return 'YouTube Music did not verify this account. Try finishing sign-in again.';
    if (message.includes('Complete sign-in on YouTube Music') || message.includes('Finish signing in')) return 'Finish signing in in the login window, then tap Done.';
    if (message.includes('not available in this build')) return 'Sign-in isn’t available in this build.';
    if (/-34018/.test(message)) return 'Keychain access isn’t available in this unsigned build (OSStatus -34018). Sign the app with your Apple ID to sign in.';
    if (/iOS Keychain|OSStatus|credential store|credentials|securely save/i.test(message) && !message.includes('Local credentials removed')) return 'Unlock your device’s Keychain, then try again.';
    if (/revoked|expired|rejected authorization|Sign in with Google first/.test(message)) return 'Please sign in again.';
    if (message.includes('declined')) return 'Sign-in wasn’t completed.';
    if (message.includes('cancelled')) return 'Sign-in cancelled.';
    if (message.includes('timed out')) return 'Sign-in timed out. Try again.';
    if (message.includes('system browser')) return 'Couldn’t open your browser. Please try again.';
    if (/Could not reach|connection/.test(message)) return 'Couldn’t connect. Check your internet connection.';
    if (message.includes('Local credentials removed')) return 'Signed out on this device. Remove app access in your Google Account if needed.';
    return 'Couldn’t connect your account. Please try again.';
  }
  async function inspectSession() {
    const state = await invoke('account_status');
    available = true;
    hasSession = Boolean(state && state.has_session);
  }
  async function run(task, signIn = false) {
    if (busy) return;
    busy = true;
    signingIn = signIn;
    $('retry-account').hidden = true;
    render();
    try { await task(); }
    catch (error) {
      // Reconcile persisted state after cancellation, expiry, and remote sign-out
      // failures. A saved grant alone never sets the verified UI state.
      try { await inspectSession(); } catch (_) { /* Keep the last known state. */ }
      status(messageFor(error));
      $('retry-account').hidden = false;
    } finally {
      busy = false;
      signingIn = false;
      render();
      if (queuedAutoFinish && loginPending && !verified) {
        queuedAutoFinish = false;
        finishLogin();
      }
    }
  }
  const restore = () => run(async () => {
    verified = false;
    transientRestoreError = null;
    render();
    status('Connecting…');
    await inspectSession();
    if (!available) { status('Sign-in isn’t available in this build.'); return; }
    if (hasSession) {
      try {
        await invoke('restore_google_session');
        verified = true;
        guest = false;
        transientRestoreError = null;
      } catch (error) {
        try { await inspectSession(); } catch (_) { /* Keep last known hasSession state. */ }
        if (hasSession && !isAuthRejection(error)) {
          transientRestoreError = messageFor(error);
          status(transientRestoreError);
          $('retry-account').hidden = false;
          return;
        }
        transientRestoreError = null;
        throw error;
      }
    }
    status('');
  });
  const startSignIn = () => run(async () => {
    transientRestoreError = null;
    await invoke('begin_music_login');
    loginPending = true;
    $('finish-sign-in').hidden = false;
    $('cancel-sign-in').hidden = false;
    status('Sign in in the login window. Sign-in will complete automatically, or choose Finish sign-in.');
  });
  const finishLogin = () => run(async () => {
    transientRestoreError = null;
    status('Connecting…');
    await invoke('finish_music_login');
    hasSession = true;
    verified = true;
    guest = false;
    loginPending = false;
    $('finish-sign-in').hidden = true;
    status('');
  });
  const enterGuestMode = () => {
    if (busy || verified) return;
    guest = true;
    status('');
    render();
  };
  const leaveGuestMode = () => {
    if (busy || verified) return;
    guest = false;
    status('');
    render();
  };
  $('google-sign-in').onclick = startSignIn;
  $('finish-sign-in').onclick = finishLogin;
  const guestBtn = $('continue-guest');
  if (guestBtn) guestBtn.onclick = enterGuestMode;
  $('cancel-sign-in').onclick = async () => {
    loginPending = false;
    await invoke('cancel_music_login');
    $('finish-sign-in').hidden = true; $('cancel-sign-in').hidden = true;
    status('Sign-in cancelled.');
  };
  const signOut = () => run(async () => {
    verified = false;
    guest = false;
    loginPending = false;
    transientRestoreError = null;
    render();
    status('Signing out…');
    await invoke('disconnect_google');
    hasSession = false;
    status('');
  });
  $('disconnect-google').onclick = signOut;
  $('retry-account').onclick = restore;
  const sessionRetryBtn = $('session-retry-btn');
  if (sessionRetryBtn) sessionRetryBtn.onclick = restore;
  $('about-open').onclick = () => $('about-dialog').showModal();
  $('about-close').onclick = () => $('about-dialog').close();

  const listen = window.__TAURI__?.event?.listen;
  if (typeof listen === 'function') {
    Promise.resolve(listen('music-login-ready', () => {
      if (!loginPending || verified) return;
      if (busy) {
        queuedAutoFinish = true;
      } else {
        finishLogin();
      }
    })).catch(() => {});
  }

  window.__KYUUTUBE_ACCOUNT__ = {
    enterGuestMode,
    leaveGuestMode,
    startSignIn,
    signOut,
    restore,
    getState: () => ({ verified, guest, hasSession, available, transientRestoreError }),
  };

  restore();
})();
