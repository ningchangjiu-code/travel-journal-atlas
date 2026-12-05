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

  document.addEventListener('DOMContentLoaded', async () => {
    document.querySelector('#opening-start').href = atlas;
    const account = document.querySelector('#opening-account');
    const status = document.querySelector('#opening-status');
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
