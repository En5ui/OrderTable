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

const fields = {
  name: document.getElementById('name'),
  gender: document.getElementById('gender'),
  phone: document.getElementById('phone'),
  email: document.getElementById('email'),
  note: document.getElementById('note'),
  autoFill: document.getElementById('autoFill'),
  autoAgree: document.getElementById('autoAgree'),
};

const statusEl = document.getElementById('status');

function showStatus(msg, isError = false) {
  statusEl.textContent = msg;
  statusEl.className = isError ? 'status error' : 'status';
}

function readForm() {
  return {
    name: fields.name.value.trim(),
    gender: fields.gender.value,
    phone: fields.phone.value.trim(),
    email: fields.email.value.trim(),
    note: fields.note.value.trim(),
    autoFill: fields.autoFill.checked,
    autoAgree: fields.autoAgree.checked,
  };
}

chrome.storage.local.get([STORAGE_KEY], (result) => {
  const profile = { ...DEFAULT_PROFILE, ...(result[STORAGE_KEY] || {}) };
  fields.name.value = profile.name;
  fields.gender.value = profile.gender;
  fields.phone.value = profile.phone;
  fields.email.value = profile.email;
  fields.note.value = profile.note;
  fields.autoFill.checked = Boolean(profile.autoFill);
  fields.autoAgree.checked = Boolean(profile.autoAgree);
});

document.getElementById('profile-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const profile = readForm();
  chrome.storage.local.set({ [STORAGE_KEY]: profile }, () => {
    showStatus('✓ 設定已儲存（僅存於本機 Chrome）');
  });
});

document.getElementById('fill-now-btn').addEventListener('click', () => {
  const profile = readForm();
  chrome.storage.local.set({ [STORAGE_KEY]: profile }, () => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0];
      if (!tab?.id) {
        showStatus('找不到目前分頁', true);
        return;
      }
      chrome.tabs.sendMessage(tab.id, { type: 'ORDERTABLE_FILL_NOW', profile }, (resp) => {
        if (chrome.runtime.lastError) {
          showStatus('請先切換到 inline 或 EZTABLE 訂位頁面再點此按鈕', true);
          return;
        }
        if (resp?.filledCount > 0) {
          showStatus(`⚡ 已成功填入 ${resp.filledCount} 個欄位！`);
        } else {
          showStatus('目前畫面尚未出現訂位資料欄位（請先選好日期與時段）', true);
        }
      });
    });
  });
});
