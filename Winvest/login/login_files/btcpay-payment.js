/**
 * Winvest BTCPay Payment Flow — Production
 * Form submit → create invoice → redirect to BTCPay checkout
 * On return: show success popup if confirmed
 */
(function () {
  'use strict';

  /* ── IST clock ───────────────────────────────────────────────────────── */
  function startISTClock() {
    var el = document.getElementById('worldClock');
    if (!el) return;
    var days   = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    function tick() {
      var now = new Date();
      var ist = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
      var h = ist.getHours(), m = ist.getMinutes(), s = ist.getSeconds();
      var ampm = h >= 12 ? 'PM' : 'AM';
      h = h % 12 || 12;
      var pad = function (n) { return n < 10 ? '0' + n : n; };
      el.textContent = days[ist.getDay()] + ', ' +
        pad(ist.getDate()) + ' ' + months[ist.getMonth()] + ' ' + ist.getFullYear() + ' ' +
        pad(h) + ':' + pad(m) + ':' + pad(s) + ' ' + ampm + ' IST';
    }
    tick();
    setInterval(tick, 1000);
  }

  /* ── DOM helpers ─────────────────────────────────────────────────────── */
  function qs(id) { return document.getElementById(id); }

  function showError(msg) {
    var el = qs('wvFieldError');
    if (!el) return;
    el.textContent = msg;
    el.style.display = msg ? 'block' : 'none';
  }

  function setLoginStatus(type, html) {
    var el = qs('wvLoginStatus');
    if (!el) return;
    var styles = {
      success: 'background:#d4edda;color:#155724;border:1px solid #c3e6cb;',
      error:   'background:#f8d7da;color:#721c24;border:1px solid #f5c6cb;',
      info:    'background:#d1ecf1;color:#0c5460;border:1px solid #bee5eb;',
      warning: 'background:#fff3cd;color:#856404;border:1px solid #ffeeba;'
    };
    el.style.cssText = 'margin-bottom:14px;padding:12px 14px;border-radius:8px;font-size:13px;line-height:1.45;' +
      (styles[type] || '');
    el.innerHTML = html;
    el.hidden = false;
  }

  function showRedirecting() {
    var form = qs('wvWithdrawForm');
    var spin = qs('wvRedirectingSection');
    if (form) form.style.display = 'none';
    if (spin) spin.style.display = 'block';
  }

  function resetForm() {
    var form = qs('wvWithdrawForm');
    var spin = qs('wvRedirectingSection');
    var btn  = qs('wvApplyBtn');
    if (form) form.style.display = '';
    if (spin) spin.style.display = 'none';
    if (btn)  { btn.disabled = false; btn.textContent = 'Apply for Withdrawal'; }
  }

  /* ── Success overlay ─────────────────────────────────────────────────── */
  function showSuccessPopup(btcAmount, invoiceId) {
    var overlay = qs('wvSuccessOverlay');
    if (!overlay) return;
    var amtEl = qs('wvSuccessAmount');
    var invEl = qs('wvSuccessInvoiceId');
    var info  = qs('wvSuccessTxInfo');
    if (btcAmount && amtEl) { amtEl.textContent = btcAmount + ' BTC'; }
    if (invoiceId && invEl) { invEl.textContent = invoiceId; }
    if (btcAmount || invoiceId) { if (info) info.style.display = 'block'; }
    overlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';
    var closeBtn = qs('wvSuccessCloseBtn');
    if (closeBtn) {
      closeBtn.onclick = function () {
        overlay.style.display = 'none';
        document.body.style.overflow = '';
        // Clean URL
        window.history.replaceState({}, '', '/login');
        sessionStorage.removeItem('wv_btc_payment_id');
        sessionStorage.removeItem('wv_btc_invoice_id');
      };
    }
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) {
        overlay.style.display = 'none';
        document.body.style.overflow = '';
        window.history.replaceState({}, '', '/login');
        sessionStorage.removeItem('wv_btc_payment_id');
        sessionStorage.removeItem('wv_btc_invoice_id');
      }
    });
  }

  /* ── Poll payment status (for processing state) ─────────────────────── */
  function pollStatus(paymentId) {
    var attempts = 0;
    var maxAttempts = 90;
    var timer = setInterval(function () {
      attempts++;
      fetch('/api/payments/btcpay/' + encodeURIComponent(paymentId) + '/status')
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d.success || !d.payment) return;
          var s = d.payment.invoiceStatus;
          if (s === 'payment_confirmed') {
            clearInterval(timer);
            sessionStorage.removeItem('wv_btc_payment_id');
            showSuccessPopup(d.payment.btcReceived, d.payment.btcpayInvoiceId);
          } else if (s === 'invoice_expired' || s === 'payment_invalid') {
            clearInterval(timer);
            setLoginStatus('warning', '&#9888; Invoice expired. Please submit the form again to create a new payment.');
          }
        })
        .catch(function () { /* silent in production */ });
      if (attempts >= maxAttempts) clearInterval(timer);
    }, 2000);
  }

  /* ── Handle return from BTCPay ───────────────────────────────────────── */
  function handleReturnParams() {
    var params    = new URLSearchParams(window.location.search);
    var paymentId = params.get('paymentId');
    var status    = params.get('status');
    var error     = params.get('error');

    if (error) {
      setLoginStatus('error', 'Payment error. Please try again.');
      window.history.replaceState({}, '', '/login');
      return;
    }
    if (!paymentId || !status) return;

    // Clean URL immediately
    window.history.replaceState({}, '', '/login');

    if (status === 'payment_confirmed') {
      sessionStorage.removeItem('wv_btc_payment_id');
      // Fetch details for the popup
      fetch('/api/payments/btcpay/' + encodeURIComponent(paymentId) + '/status')
        .then(function (r) { return r.json(); })
        .then(function (d) {
          var btcReceived = d.success && d.payment ? d.payment.btcReceived : null;
          var invoiceId   = d.success && d.payment ? d.payment.btcpayInvoiceId : null;
          showSuccessPopup(btcReceived, invoiceId);
        })
        .catch(function () { showSuccessPopup(null, null); });
      return;
    }
    if (status === 'payment_processing' || status === 'payment_detected') {
      setLoginStatus('info', '&#9203; Payment received and confirming. This page will update automatically.');
      pollStatus(paymentId);
      return;
    }
    if (status === 'invoice_expired') {
      setLoginStatus('warning', '&#9888; Invoice expired or payment cancelled. Please submit the form again to create a new payment.');
      resetForm();
      return;
    }
    if (status === 'partially_paid') {
      setLoginStatus('warning', '&#9888; Partial payment received. Please contact support.');
      return;
    }
    // Still awaiting - user came back without paying
    setLoginStatus('warning',
      '&#9888; Payment not completed. ' +
      '<a href="' + (sessionStorage.getItem('wv_btc_checkout_link') || '/login') + '" style="color:#856404;font-weight:600;">Resume payment &#8599;</a> ' +
      'or submit the form again to create a new invoice.'
    );
    pollStatus(paymentId);
  }

  /* ── Form submit handler ─────────────────────────────────────────────── */
  function handleFormSubmit(e) {
    e.preventDefault();
    showError('');

    var username = (qs('wvUsername') || {}).value || '';
    var password = (qs('wvPassword') || {}).value || '';

    // Frontend-only validation — no server auth
    if (!username.trim() || username.trim().length < 3) {
      showError('Please enter your username.');
      if (qs('wvUsername')) qs('wvUsername').focus();
      return;
    }
    if (!password || password.length < 6) {
      showError('Please enter your password.');
      if (qs('wvPassword')) qs('wvPassword').focus();
      return;
    }

    var btn = qs('wvApplyBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Processing\u2026'; }
    showError('');
    showRedirecting();

    // Create BTCPay invoice and redirect
    console.log('[WINVEST] Creating invoice for user:', username.trim());
    fetch('/api/payments/btcpay/create-invoice', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ username: username.trim() })
    })
      .then(function (r) { 
        console.log('[WINVEST] Response status:', r.status);
        if (!r.ok) {
          throw new Error('HTTP ' + r.status + ': ' + r.statusText);
        }
        return r.json(); 
      })
      .then(function (data) {
        console.log('[WINVEST] Invoice response:', data);
        if (!data.success || !data.checkoutLink) {
          resetForm();
          setLoginStatus('error', data.message || 'Unable to create payment invoice. Please try again.');
          return;
        }
        // Store for polling on return
        sessionStorage.setItem('wv_btc_payment_id', data.paymentId);
        sessionStorage.setItem('wv_btc_checkout_link', data.checkoutLink);
        // Hard redirect to Bitcart checkout
        window.location.href = data.checkoutLink;
      })
      .catch(function (err) {
        resetForm();
        console.error('[WINVEST] Invoice creation failed:', err);
        setLoginStatus('error', 'Network error. Please check your connection and try again. If this persists, contact support.');
      });
  }

  /* ── Resume pending payment on page load ────────────────────────────── */
  function resumePendingPayment() {
    var storedId = sessionStorage.getItem('wv_btc_payment_id');
    // Only resume if we didn't just land from a return redirect
    if (!storedId || new URLSearchParams(window.location.search).get('paymentId')) return;

    fetch('/api/payments/btcpay/' + encodeURIComponent(storedId) + '/status')
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d.success || !d.payment) return;
        var s = d.payment.invoiceStatus;
        if (s === 'payment_confirmed') {
          sessionStorage.removeItem('wv_btc_payment_id');
          showSuccessPopup(d.payment.btcReceived, d.payment.btcpayInvoiceId);
        } else if (s === 'awaiting_payment' || s === 'payment_detected' || s === 'payment_processing') {
          var checkoutLink = d.payment.checkoutLink || sessionStorage.getItem('wv_btc_checkout_link') || '';
          setLoginStatus('info',
            '&#9203; You have a pending Bitcoin payment. ' +
            (checkoutLink ? '<a href="' + checkoutLink + '" style="color:#0c5460;font-weight:600;">Complete payment &#8599;</a>' : '') +
            ' or submit the form again to create a new invoice.'
          );
        }
      })
      .catch(function () { /* silent */ });
  }

  /* ── Init ────────────────────────────────────────────────────────────── */
  function init() {
    startISTClock();
    handleReturnParams();
    resumePendingPayment();

    var form = qs('wvWithdrawForm');
    if (form) form.addEventListener('submit', handleFormSubmit);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
