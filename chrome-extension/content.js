(() => {
  const STORAGE_KEY = 'ordertable_quickfill_profile';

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

    // 嘗試找對應的 <label>
    const id = el.getAttribute('id');
    if (id) {
      const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (label?.textContent) parts.push(label.textContent);
    }
    const parentLabel = el.closest('label');
    if (parentLabel?.textContent) parts.push(parentLabel.textContent);

    // 往上找一層容器的標籤文字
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

    // 1. Radio buttons or clickable label/button pills
    const clickable = Array.from(
      document.querySelectorAll('label, button, [role="radio"]')
    ).filter(isVisible);

    for (const el of clickable) {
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
      (el) => !el.disabled && !el.readOnly && isVisible(el)
    );

    for (const el of inputs) {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (['hidden', 'submit', 'button', 'checkbox', 'radio', 'password', 'file'].includes(type)) {
        continue;
      }

      const hint = getFieldHintText(el);

      // Email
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

      // 手機號碼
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

      // 姓名
      if (
        profile.name &&
        el.tagName !== 'TEXTAREA' &&
        (hint.includes('姓名') ||
          hint.includes('訂位人') ||
          hint.includes('聯絡人') ||
          hint.includes('customer') ||
          /\bname\b/.test(hint))
      ) {
        // 避免誤填餐廳搜尋框
        if (!hint.includes('search') && !hint.includes('搜尋') && !hint.includes('餐廳')) {
          if (setNativeValue(el, profile.name)) filledCount += 1;
          continue;
        }
      }

      // 備註／特殊需求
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

  // 頁面右下角浮動一鍵填表按鈕
  function mountFloatingButton() {
    if (document.getElementById('ordertable-quickfill-fab')) return;

    const btn = document.createElement('button');
    btn.id = 'ordertable-quickfill-fab';
    btn.type = 'button';
    btn.textContent = '⚡ 一鍵填表 (Alt+Q)';
    Object.assign(btn.style, {
      position: 'fixed',
      right: '18px',
      bottom: '18px',
      zIndex: '2147483647',
      padding: '10px 16px',
      borderRadius: '999px',
      border: 'none',
      background: '#2563eb',
      color: '#ffffff',
      fontSize: '13px',
      fontWeight: '700',
      fontFamily: "'Segoe UI', 'Microsoft JhengHei', sans-serif",
      boxShadow: '0 6px 18px rgba(37, 99, 235, 0.35)',
      cursor: 'pointer',
      transition: 'transform 0.12s, background 0.15s',
    });

    const flashButton = (text, bg) => {
      const origText = '⚡ 一鍵填表 (Alt+Q)';
      btn.textContent = text;
      btn.style.background = bg;
      setTimeout(() => {
        btn.textContent = origText;
        btn.style.background = '#2563eb';
      }, 2200);
    };

    const runManualFill = () => {
      chrome.storage.local.get([STORAGE_KEY], (result) => {
        const profile = result[STORAGE_KEY];
        if (!profile || (!profile.name && !profile.phone && !profile.email)) {
          flashButton('請先點右上角擴充圖示填資料', '#b45309');
          return;
        }
        const count = fillBookingForm(profile);
        if (count > 0) {
          flashButton(`✓ 已填入 ${count} 欄`, '#15803d');
        } else {
          flashButton('未找到可填欄位', '#475569');
        }
      });
    };

    btn.addEventListener('click', runManualFill);
    document.body.appendChild(btn);

    // 快捷鍵 Alt + Q
    window.addEventListener('keydown', (e) => {
      if (e.altKey && (e.key === 'q' || e.key === 'Q')) {
        e.preventDefault();
        runManualFill();
      }
    });
  }

  // 自動監聽 SPA 動態切換到填寫資料頁（不碰任何驗證碼、不自動送出）
  let autoFillCooldown = false;
  function tryAutoFill() {
    if (autoFillCooldown) return;
    chrome.storage.local.get([STORAGE_KEY], (result) => {
      const profile = result[STORAGE_KEY];
      if (!profile?.autoFill) return;
      const count = fillBookingForm(profile);
      if (count > 0) {
        autoFillCooldown = true;
        const fab = document.getElementById('ordertable-quickfill-fab');
        if (fab) {
          fab.textContent = `✓ 已自動填入 ${count} 欄`;
          fab.style.background = '#15803d';
          setTimeout(() => {
            fab.textContent = '⚡ 一鍵填表 (Alt+Q)';
            fab.style.background = '#2563eb';
          }, 2500);
        }
        setTimeout(() => {
          autoFillCooldown = false;
        }, 1500);
      }
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'ORDERTABLE_FILL_NOW') {
      const filledCount = fillBookingForm(msg.profile);
      sendResponse({ filledCount });
    }
  });

  mountFloatingButton();
  tryAutoFill();

  const observer = new MutationObserver(() => {
    tryAutoFill();
  });
  observer.observe(document.body, { childList: true, subtree: true });
})();
