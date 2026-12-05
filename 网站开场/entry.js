(() => {
  'use strict';

  const page = new URL(location.href);
  const atlas = new URL(page.protocol === 'file:'
    ? '数字手账_美术与编辑器交付/web-editor/index.html' : 'atlas.html', page);

  if (page.searchParams.has('place') || page.hash === '#journals') {
    atlas.search = page.search;
    atlas.hash = page.hash;
    location.replace(atlas);
    return;
  }

  function revealControls() {
    document.querySelector('.opening-controls').hidden = false;
  }

  window.addEventListener('message', event => {
    const frame = document.querySelector('.opening-art');
    if (event.origin === page.origin && event.source === frame?.contentWindow && event.data === 'journal-opening-finished') {
      revealControls();
    }
  });

  window.addEventListener('load', () => {
    if (page.protocol === 'file:') return;
    const frame = document.querySelector('.opening-art');
    if (!frame.contentDocument?.querySelector('[data-opening-ready]')) revealControls();
  });

  document.addEventListener('DOMContentLoaded', async () => {
    document.querySelector('#opening-start').href = atlas;
    const account = document.querySelector('#opening-account');
    const status = document.querySelector('#opening-status');
    const codeForm = document.querySelector('#opening-code-form');
    const codeInput = document.querySelector('#opening-code');
    codeInput.addEventListener('input', () => { codeInput.value = codeInput.value.toUpperCase(); });
    codeForm.addEventListener('submit', event => {
      event.preventDefault();
      if (!codeForm.reportValidity()) return;
      const code = new FormData(codeForm).get('code').trim().toUpperCase();
      const invitation = new URL('journal.html', location.href);
      invitation.hash = 'invite=' + code;
      location.assign(invitation);
    });
    const service = window.JournalCollab;
    const accountUI = window.JournalCollabUI;
    if (!service || !accountUI || !await service.available()) return;

    async function updateAccount() {
      try {
        const user = await service.user();
        account.textContent = user ? user.name + ' · 已登录' : '登录 / 注册';
        status.textContent = '';
      } catch (error) {
        status.textContent = error.message;
      }
    }

    account.addEventListener('click', async () => {
      account.disabled = true;
      try {
        await accountUI.showAccount();
        await updateAccount();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        account.disabled = false;
        account.focus();
      }
    });
    window.addEventListener('journal-account', updateAccount);
    window.addEventListener('pageshow', updateAccount);
    await updateAccount();
    account.hidden = false;
  });
})();
