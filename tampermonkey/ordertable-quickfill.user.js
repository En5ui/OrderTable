// ==UserScript==
// @name         OrderTable 一鍵訂位填表助手 (inline / EZTABLE)
// @namespace    https://github.com/En5ui/OrderTable
// @version      1.0.0
// @description  專為 inline（島語等）與 EZTABLE（旭集等）設計的每月 1 號搶位加速工具：自動／一鍵填入姓名、稱謂、手機、Email、備註並勾選條款，資料僅存於本機篡改猴。
// @author       OrderTable
// @match        https://inline.app/*
// @match        https://*.inline.app/*
// @match        https://*.eztable.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @updateURL    https://raw.githubusercontent.com/En5ui/OrderTable/main/tampermonkey/ordertable-quickfill.user.js
// @downloadURL  https://raw.githubusercontent.com/En5ui/OrderTable/main/tampermonkey/ordertable-quickfill.user.js
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';

  const STORAGE_KEY = 'ordertable_quickfill_profile';

  const DEFAULT_PROFILE = {
    name: '',
    gender: 'male',
    phone: '',
    email: '',
    note: '',
    autoFill: true,
    autoAgree: true,
  };

  function loadProfile() {
    try {
      const saved = GM_getValue(STORAGE_KEY, null);
      if (saved && typeof saved === 'object') {
        return { ...DEFAULT_PROFILE, ...saved };
      }
      if (typeof saved === 'string') {
        return { ...DEFAULT_PROFILE, ...JSON.parse(saved) };
      }
    } catch {
      // ignore parse error
    }
    return { ...DEFAULT_PROFILE };
  }

  function saveProfile(profile) {
    GM_setValue(STORAGE_KEY, profile);
  }

  const nativeInputSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value'
  )?.set;
  const nativeTextareaSetter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    'value'
  )?.set;

  function setNativeValue(el, value) {
    if (!value) return false;
    if (el.value === value) return false;
    el.focus();
    if (el.tagName === 'TEXTAREA' && nativeTextareaSetter) {
      nativeTextareaSetter.call(el, value);
    } else if (nativeInputSetter) {
      nativeInputSetter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    return true;
  }

  function isVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getFieldHintText(el) {
    const parts = [
      el.getAttribute('name') || '',
      el.getAttribute('id') || '',
      el.getAttribute('placeholder') || '',
      el.getAttribute('aria-label') || '',
      el.getAttribute('autocomplete') || '',
      el.getAttribute('data-cy') || '',
      el.getAttribute('data-testid') || '',
    ];

    const id = el.getAttribute('id');
    if (id) {
      const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (label?.textContent) parts.push(label.textContent);
    }
    const parentLabel = el.closest('label');
    if (parentLabel?.textContent) parts.push(parentLabel.textContent);

    const container = el.closest('div, section, li');
    if (container) {
      const prevLabel = container.querySelector('label, span, p');
      if (prevLabel?.textContent && prevLabel.textContent.length < 40) {
        parts.push(prevLabel.textContent);
      }
    }

    return parts.join(' ').toLowerCase();
  }

  function selectGender(gender) {
    const targets =
      gender === 'female'
        ? ['小姐', '女', 'ms', 'mrs', 'female']
        : gender === 'male'
          ? ['先生', '男', 'mr', 'male']
          : ['其他', 'other'];

    const clickable = Array.from(
      document.querySelectorAll('label, button, [role="radio"]')
    ).filter(isVisible);

    for (const el of clickable) {
      if (el.closest('#ordertable-tm-root')) continue;
      const txt = (el.textContent || '').trim().toLowerCase();
      if (!txt || txt.length > 12) continue;
      if (targets.some((t) => txt === t || txt.startsWith(t))) {
        const radio = el.querySelector('input[type="radio"]');
        if (radio && radio.checked) return false;
        if (el.getAttribute('aria-checked') === 'true') return false;
        el.click();
        return true;
      }
    }
    return false;
  }

  function checkAgreementCheckboxes() {
    let checkedCount = 0;
    const agreeKeywords = ['同意', '已閱讀', '條款', '規範', '規則', '隱私', '注意事項', 'agree', 'terms'];
    const checkboxes = Array.from(document.querySelectorAll('input[type="checkbox"]'));

    for (const cb of checkboxes) {
      if (cb.closest('#ordertable-tm-root')) continue;
      if (cb.checked || cb.disabled) continue;
      const container = cb.closest('label') || cb.parentElement;
      const text = (container?.textContent || '').toLowerCase();
      if (agreeKeywords.some((kw) => text.includes(kw))) {
        cb.click();
        checkedCount += 1;
      }
    }
    return checkedCount;
  }

  function fillBookingForm(profile) {
    if (!profile) return 0;
    let filledCount = 0;

    const inputs = Array.from(document.querySelectorAll('input, textarea')).filter(
      (el) => !el.closest('#ordertable-tm-root') && !el.disabled && !el.readOnly && isVisible(el)
    );

    for (const el of inputs) {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (['hidden', 'submit', 'button', 'checkbox', 'radio', 'password', 'file'].includes(type)) {
        continue;
      }

      const hint = getFieldHintText(el);

      if (
        profile.email &&
        (type === 'email' ||
          hint.includes('email') ||
          hint.includes('信箱') ||
          hint.includes('電子郵件'))
      ) {
        if (setNativeValue(el, profile.email)) filledCount += 1;
        continue;
      }

      if (
        profile.phone &&
        (type === 'tel' ||
          hint.includes('phone') ||
          hint.includes('mobile') ||
          hint.includes('手機') ||
          hint.includes('電話') ||
          hint.includes('09'))
      ) {
        if (setNativeValue(el, profile.phone)) filledCount += 1;
        continue;
      }

      if (
        profile.name &&
        el.tagName !== 'TEXTAREA' &&
        (hint.includes('姓名') ||
          hint.includes('訂位人') ||
          hint.includes('聯絡人') ||
          hint.includes('customer') ||
          /\bname\b/.test(hint))
      ) {
        if (!hint.includes('search') && !hint.includes('搜尋') && !hint.includes('餐廳')) {
          if (setNativeValue(el, profile.name)) filledCount += 1;
          continue;
        }
      }

      if (
        profile.note &&
        (el.tagName === 'TEXTAREA' ||
          hint.includes('備註') ||
          hint.includes('需求') ||
          hint.includes('note') ||
          hint.includes('remark') ||
          hint.includes('comment'))
      ) {
        if (setNativeValue(el, profile.note)) filledCount += 1;
      }
    }

    if (profile.gender && filledCount > 0) {
      if (selectGender(profile.gender)) filledCount += 1;
    }

    if (profile.autoAgree && filledCount > 0) {
      filledCount += checkAgreementCheckboxes();
    }

    return filledCount;
  }

  let fillBtn = null;
  let settingsPanel = null;

  function flashButton(text, bg) {
    if (!fillBtn) return;
    fillBtn.textContent = text;
    fillBtn.style.background = bg;
    setTimeout(() => {
      if (!fillBtn) return;
      fillBtn.textContent = '⚡ 一鍵填表 (Alt+Q)';
      fillBtn.style.background = '#2563eb';
    }, 2200);
  }

  function runManualFill() {
    const profile = loadProfile();
    if (!profile.name && !profile.phone && !profile.email) {
      toggleSettingsPanel(true);
      flashButton('請先填寫聯絡資料', '#b45309');
      return;
    }
    const count = fillBookingForm(profile);
    if (count > 0) {
      flashButton(`✓ 已填入 ${count} 欄`, '#15803d');
    } else {
      flashButton('未找到可填欄位', '#475569');
    }
  }

  function toggleSettingsPanel(forceOpen) {
    if (!settingsPanel) return;
    const isHidden = settingsPanel.style.display === 'none';
    const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : isHidden;
    settingsPanel.style.display = nextOpen ? 'block' : 'none';
  }

  function mountUI() {
    if (document.getElementById('ordertable-tm-root')) return;

    const root = document.createElement('div');
    root.id = 'ordertable-tm-root';
    Object.assign(root.style, {
      position: 'fixed',
      right: '18px',
      bottom: '18px',
      zIndex: '2147483647',
      fontFamily: "'Segoe UI', 'Microsoft JhengHei', sans-serif",
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'flex-end',
      gap: '8px',
    });

    const profile = loadProfile();

    // 設定面板
    settingsPanel = document.createElement('div');
    Object.assign(settingsPanel.style, {
      display: 'none',
      width: '300px',
      background: '#ffffff',
      border: '1px solid #cbd5e1',
      borderRadius: '12px',
      padding: '14px',
      boxShadow: '0 10px 30px rgba(15, 23, 42, 0.2)',
      color: '#0f172a',
      fontSize: '13px',
    });

    settingsPanel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong style="font-size:14px;">⚡ OrderTable 填表資料</strong>
        <button type="button" id="ot-close-btn" style="border:none;background:transparent;font-size:16px;cursor:pointer;color:#64748b;">×</button>
      </div>
      <div style="display:grid;grid-template-columns:1.5fr 1fr;gap:6px;margin-bottom:8px;">
        <input id="ot-name" type="text" placeholder="姓名（例：王小明）" style="height:32px;padding:0 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;" />
        <select id="ot-gender" style="height:32px;padding:0 6px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;background:#fff;">
          <option value="male">先生</option>
          <option value="female">小姐</option>
          <option value="other">其他</option>
        </select>
      </div>
      <input id="ot-phone" type="tel" placeholder="手機號碼（例：0912345678）" style="width:100%;box-sizing:border-box;height:32px;padding:0 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-bottom:8px;" />
      <input id="ot-email" type="email" placeholder="Email 信箱" style="width:100%;box-sizing:border-box;height:32px;padding:0 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-bottom:8px;" />
      <input id="ot-note" type="text" placeholder="備註／特殊需求（選填）" style="width:100%;box-sizing:border-box;height:32px;padding:0 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;margin-bottom:8px;" />
      <label style="display:flex;align-items:center;gap:6px;font-size:12px;margin-bottom:4px;cursor:pointer;">
        <input id="ot-autofill" type="checkbox" /> 進入表單頁時自動填入
      </label>
      <label style="display:flex;align-items:center;gap:6px;font-size:12px;margin-bottom:10px;cursor:pointer;">
        <input id="ot-autoagree" type="checkbox" /> 自動勾選同意訂位條款
      </label>
      <button type="button" id="ot-save-btn" style="width:100%;height:34px;border:none;border-radius:8px;background:#2563eb;color:#fff;font-weight:700;cursor:pointer;font-size:13px;">
        儲存並立即填入
      </button>
    `;

    // 浮動按鈕列
    const bar = document.createElement('div');
    Object.assign(bar.style, {
      display: 'flex',
      gap: '6px',
      alignItems: 'center',
    });

    fillBtn = document.createElement('button');
    fillBtn.type = 'button';
    fillBtn.textContent = '⚡ 一鍵填表 (Alt+Q)';
    Object.assign(fillBtn.style, {
      padding: '10px 14px',
      borderRadius: '999px',
      border: 'none',
      background: '#2563eb',
      color: '#ffffff',
      fontSize: '13px',
      fontWeight: '700',
      boxShadow: '0 6px 18px rgba(37, 99, 235, 0.35)',
      cursor: 'pointer',
    });

    const gearBtn = document.createElement('button');
    gearBtn.type = 'button';
    gearBtn.textContent = '⚙️';
    gearBtn.title = '設定訂位資料';
    Object.assign(gearBtn.style, {
      width: '38px',
      height: '38px',
      borderRadius: '999px',
      border: '1px solid #cbd5e1',
      background: '#ffffff',
      fontSize: '15px',
      boxShadow: '0 4px 12px rgba(15, 23, 42, 0.12)',
      cursor: 'pointer',
    });

    bar.appendChild(fillBtn);
    bar.appendChild(gearBtn);
    root.appendChild(settingsPanel);
    root.appendChild(bar);
    document.body.appendChild(root);

    // 綁定初始值
    const nameEl = settingsPanel.querySelector('#ot-name');
    const genderEl = settingsPanel.querySelector('#ot-gender');
    const phoneEl = settingsPanel.querySelector('#ot-phone');
    const emailEl = settingsPanel.querySelector('#ot-email');
    const noteEl = settingsPanel.querySelector('#ot-note');
    const autoFillEl = settingsPanel.querySelector('#ot-autofill');
    const autoAgreeEl = settingsPanel.querySelector('#ot-autoagree');

    nameEl.value = profile.name;
    genderEl.value = profile.gender;
    phoneEl.value = profile.phone;
    emailEl.value = profile.email;
    noteEl.value = profile.note;
    autoFillEl.checked = Boolean(profile.autoFill);
    autoAgreeEl.checked = Boolean(profile.autoAgree);

    fillBtn.addEventListener('click', runManualFill);
    gearBtn.addEventListener('click', () => toggleSettingsPanel());
    settingsPanel.querySelector('#ot-close-btn').addEventListener('click', () => toggleSettingsPanel(false));

    settingsPanel.querySelector('#ot-save-btn').addEventListener('click', () => {
      const next = {
        name: nameEl.value.trim(),
        gender: genderEl.value,
        phone: phoneEl.value.trim(),
        email: emailEl.value.trim(),
        note: noteEl.value.trim(),
        autoFill: autoFillEl.checked,
        autoAgree: autoAgreeEl.checked,
      };
      saveProfile(next);
      toggleSettingsPanel(false);
      const count = fillBookingForm(next);
      flashButton(count > 0 ? `✓ 已儲存並填入 ${count} 欄` : '✓ 資料已儲存', '#15803d');
    });

    window.addEventListener('keydown', (e) => {
      if (e.altKey && (e.key === 'q' || e.key === 'Q')) {
        e.preventDefault();
        runManualFill();
      }
    });
  }

  let autoFillCooldown = false;
  function tryAutoFill() {
    if (autoFillCooldown) return;
    const profile = loadProfile();
    if (!profile.autoFill) return;
    const count = fillBookingForm(profile);
    if (count > 0) {
      autoFillCooldown = true;
      flashButton(`✓ 已自動填入 ${count} 欄`, '#15803d');
      setTimeout(() => {
        autoFillCooldown = false;
      }, 1500);
    }
  }

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('⚡ 立即一鍵填表', runManualFill);
    GM_registerMenuCommand('⚙️ 設定訂位人資料', () => toggleSettingsPanel(true));
  }

  mountUI();
  tryAutoFill();

  const observer = new MutationObserver(() => {
    tryAutoFill();
  });
  observer.observe(document.body, { childList: true, subtree: true });
})();
