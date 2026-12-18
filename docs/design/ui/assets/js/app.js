/* ============================================================
   辰光 Agent — Prototype interactions
   纯静态演示：无构建步骤，直接由各 HTML 页面引入
   ============================================================ */
(function () {
  'use strict';

  /* ---------- Toast ---------- */
  function toast(message, tone) {
    var wrap = document.querySelector('.toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'toast-wrap';
      document.body.appendChild(wrap);
    }
    var el = document.createElement('div');
    el.className = 'toast' + (tone ? ' toast--' + tone : '');
    var icon = tone === 'warn' ? 'i-lock' : tone === 'ok' ? 'i-check' : 'i-sparkle';
    el.innerHTML = '<span class="i ' + icon + '"></span><span>' + message + '</span>';
    wrap.appendChild(el);
    window.setTimeout(function () {
      el.style.transition = 'opacity 180ms ease, transform 180ms ease';
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      window.setTimeout(function () { el.remove(); }, 200);
    }, 2600);
  }

  function bindToasts() {
    document.querySelectorAll('[data-toast]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        if (btn.tagName === 'A' && btn.getAttribute('href') === '#') e.preventDefault();
        toast(btn.getAttribute('data-toast'), btn.getAttribute('data-toast-tone') || '');
      });
    });
  }

  /* ---------- Sidebar submenu ---------- */
  function bindNav() {
    document.querySelectorAll('.nav-toggle').forEach(function (toggle) {
      var target = document.getElementById(toggle.getAttribute('aria-controls'));
      if (!target) return;
      toggle.addEventListener('click', function () {
        var open = toggle.getAttribute('aria-expanded') === 'true';
        toggle.setAttribute('aria-expanded', String(!open));
        target.classList.toggle('is-open', !open);
      });
    });
  }

  /* ---------- Modals ---------- */
  function openModal(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.classList.add('is-open');
    var focusable = el.querySelector('input, textarea, select, button');
    if (focusable) focusable.focus();
  }

  function closeModal(el) {
    el.classList.remove('is-open');
  }

  function bindModals() {
    document.querySelectorAll('[data-modal-open]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        openModal(btn.getAttribute('data-modal-open'));
      });
    });

    document.querySelectorAll('.modal-backdrop').forEach(function (backdrop) {
      backdrop.addEventListener('click', function (e) {
        if (e.target === backdrop) closeModal(backdrop);
      });
      backdrop.querySelectorAll('[data-modal-close]').forEach(function (btn) {
        btn.addEventListener('click', function () { closeModal(backdrop); });
      });
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-backdrop.is-open').forEach(closeModal);
      }
    });
  }

  /* ---------- Tabs ---------- */
  function bindTabs() {
    document.querySelectorAll('[data-tabs]').forEach(function (group) {
      var tabs = Array.prototype.slice.call(group.querySelectorAll('[data-tab]'));
      tabs.forEach(function (tab) {
        tab.addEventListener('click', function (e) {
          e.preventDefault();
          var name = tab.getAttribute('data-tab');
          tabs.forEach(function (t) { t.classList.toggle('is-active', t === tab); });
          document.querySelectorAll('[data-tab-panel]').forEach(function (panel) {
            panel.classList.toggle('is-active', panel.getAttribute('data-tab-panel') === name);
          });
        });
      });
    });
  }

  /* ---------- Client-side table filter ---------- */
  function bindFilters() {
    document.querySelectorAll('[data-filter]').forEach(function (input) {
      var table = document.querySelector(input.getAttribute('data-filter'));
      if (!table) return;
      var empty = table.querySelector('[data-filter-empty]');
      input.addEventListener('input', function () {
        var term = input.value.trim().toLowerCase();
        var rows = table.querySelectorAll('tbody tr');
        var visible = 0;
        rows.forEach(function (row) {
          if (row.hasAttribute('data-filter-empty')) return;
          var match = !term || row.textContent.toLowerCase().indexOf(term) !== -1;
          row.style.display = match ? '' : 'none';
          if (match) visible += 1;
        });
        if (empty) empty.style.display = visible ? 'none' : '';
        var count = table.querySelector('[data-visible-count]');
        if (count) count.textContent = String(visible);
      });
    });

    document.querySelectorAll('[data-filter-select]').forEach(function (select) {
      var table = document.querySelector(select.getAttribute('data-filter-select'));
      if (!table) return;
      select.addEventListener('change', function () {
        var term = select.value;
        table.querySelectorAll('tbody tr').forEach(function (row) {
          if (row.hasAttribute('data-filter-empty')) return;
          var val = row.getAttribute('data-' + select.getAttribute('data-filter-key')) || '';
          row.style.display = !term || val === term ? '' : 'none';
        });
      });
    });
  }

  /* ---------- Copy ---------- */
  function bindCopy() {
    document.querySelectorAll('[data-copy]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var text = btn.getAttribute('data-copy');
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).catch(function () {});
        }
        var label = btn.querySelector('.copy-label');
        if (label) {
          var old = label.textContent;
          label.textContent = '已复制';
          window.setTimeout(function () { label.textContent = old; }, 1400);
        }
        toast('已复制到剪贴板', 'ok');
      });
    });
  }

  /* ---------- Switches / segmented ---------- */
  function bindToggles() {
    document.querySelectorAll('.switch').forEach(function (sw) {
      sw.addEventListener('click', function () {
        var on = sw.classList.toggle('is-on');
        sw.setAttribute('aria-checked', String(on));
      });
    });

    document.querySelectorAll('[data-segment]').forEach(function (group) {
      group.querySelectorAll('button').forEach(function (btn) {
        btn.addEventListener('click', function () {
          group.querySelectorAll('button').forEach(function (b) { b.classList.remove('is-active'); });
          btn.classList.add('is-active');
          toast(btn.textContent.trim() + ' 视图已切换', 'ok');
        });
      });
    });
  }

  /* ---------- Row action demo ---------- */
  function bindRowActions() {
    document.querySelectorAll('[data-row-action]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        var action = btn.getAttribute('data-row-action');
        if (action === 'delete') {
          toast('已打开删除确认（演示环境不执行删除）', 'warn');
        } else {
          toast(btn.getAttribute('aria-label') || '操作已触发', 'ok');
        }
      });
    });
  }

  /* ---------- Quick filter chips ---------- */
  function bindChips() {
    document.querySelectorAll('[data-chip-group]').forEach(function (group) {
      var cards = document.querySelectorAll(group.getAttribute('data-chip-target'));
      group.querySelectorAll('[data-chip]').forEach(function (chip) {
        chip.addEventListener('click', function () {
          group.querySelectorAll('[data-chip]').forEach(function (c) { c.classList.remove('is-active'); });
          chip.classList.add('is-active');
          var key = chip.getAttribute('data-chip');
          cards.forEach(function (card) {
            card.style.display = key === 'all' || card.getAttribute('data-type') === key ? '' : 'none';
          });
        });
      });
    });
  }

  /* ---------- Login demo ---------- */
  function bindLogin() {
    var form = document.getElementById('login-form');
    if (!form) return;
    var captcha = document.getElementById('captcha-code');
    if (captcha) {
      captcha.addEventListener('click', function () {
        var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        var code = '';
        for (var i = 0; i < 4; i += 1) code += chars.charAt(Math.floor(Math.random() * chars.length));
        captcha.textContent = code;
      });
    }
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = form.querySelector('button[type="submit"]');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '正在登录…';
      }
      window.setTimeout(function () {
        window.location.href = 'index.html';
      }, 420);
    });
  }

  /* ---------- Boot ---------- */
  document.addEventListener('DOMContentLoaded', function () {
    bindNav();
    bindModals();
    bindTabs();
    bindFilters();
    bindCopy();
    bindToggles();
    bindToasts();
    bindRowActions();
    bindChips();
    bindLogin();
  });

  window.cgToast = toast;
})();
