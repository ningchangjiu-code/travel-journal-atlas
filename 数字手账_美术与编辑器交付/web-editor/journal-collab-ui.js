(() => {
  'use strict';

  const service = window.JournalCollab;
  const make = (tag, className, content) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content) node.textContent = content;
    return node;
  };
  function action(label, run, primary = false) {
    const button = make('button', 'coauthor-button' + (primary ? ' coauthor-primary' : ''), label);
    button.type = 'button';
    button.addEventListener('click', run);
    return button;
  }

  function panel(title) {
    const dialog = make('dialog', 'coauthor-dialog');
    dialog.setAttribute('aria-label', title);
    const header = make('header');
    const close = action('关闭', () => dialog.close());
    header.append(make('h2', '', title), close);
    const content = make('div', 'coauthor-content');
    dialog.append(header, content);
    document.body.append(dialog);
    dialog.addEventListener('close', () => dialog.remove());
    dialog.showModal();
    return {dialog, content, close};
  }

  function accountDialog() {
    return new Promise(resolve => {
      const {dialog, content} = panel('枝间共创账户');
      let account = null;
      let registering = false;
      const form = make('form');
      const field = (title, name, type, autocomplete) => {
        const label = make('label', '', title);
        const input = make('input');
        Object.assign(input, {id:'coauthor-' + name, name, type, autocomplete, required:true, maxLength:name === 'name' ? 24 : 128});
        label.append(input);
        return label;
      };
      const login = field('账户名', 'login', 'text', 'username');
      const nickname = field('昵称', 'name', 'text', 'nickname');
      const password = field('密码', 'password', 'password', 'current-password');
      password.lastChild.minLength = 8;
      const submit = make('button', 'coauthor-button coauthor-primary', '登录');
      const switchMode = action('创建账户', () => {
        registering = !registering;
        nickname.hidden = nickname.lastChild.disabled = !registering;
        password.lastChild.autocomplete = registering ? 'new-password' : 'current-password';
        submit.textContent = registering ? '注册并登录' : '登录';
        switchMode.textContent = registering ? '使用已有账户' : '创建账户';
        error.textContent = '';
      });
      const error = make('p', 'coauthor-error');
      error.setAttribute('role', 'status');
      nickname.hidden = nickname.lastChild.disabled = true;
      form.append(login, nickname, password, error, submit, switchMode);
      content.append(form);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        submit.disabled = switchMode.disabled = true;
        try {
          const data = Object.fromEntries(new FormData(form));
          account = await service.account(registering ? 'register' : 'login', data);
          dialog.close();
        } catch (failure) {
          error.textContent = failure.message;
          submit.disabled = switchMode.disabled = false;
        }
      });
      dialog.addEventListener('close', () => resolve(account), {once:true});
    });
  }

  async function showAccount() {
    const user = await service.user();
    if (!user) return accountDialog();
    const {dialog, content} = panel('枝间共创账户');
    const error = make('p', 'coauthor-error');
    content.append(make('p', '', user.name), action('退出登录', async () => {
      try { await service.account('logout'); dialog.close(); }
      catch (failure) { error.textContent = failure.message; }
    }), error);
    return user;
  }

  async function join(token) {
    const account = await service.user() || await accountDialog();
    if (!account) return null;
    const {dialog, content} = panel('受邀一起写手账');
    let switchingAccount = false;
    const joined = await new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(null), {once:true});
      const error = make('p', 'coauthor-error');
      error.setAttribute('role', 'status');
      service.request('invitations/' + encodeURIComponent(token)).then(invite => {
        const confirm = action('确认加入共同创作', async () => {
          confirm.disabled = true;
          try {
            const result = await service.request('invitations/' + encodeURIComponent(token), {body:{}});
            resolve(result.id);
            dialog.close();
          } catch (failure) {
            error.textContent = failure.message;
            confirm.disabled = false;
          }
        }, true);
        content.append(make('h3', '', invite.title), make('p', '', invite.owner + ' 邀请你一起写这篇手账。'),
          make('p', '', '以 ' + account.name + ' 的身份加入。'), confirm, error);
      }).catch(failure => {
        error.textContent = failure.message;
        content.append(error);
        if (failure.code !== 'wrong_recipient') return;
        const switchAccount = action('切换账户', async () => {
          switchAccount.disabled = true;
          try {
            await service.account('logout');
            switchingAccount = true;
            dialog.close();
          } catch (failure) {
            error.textContent = failure.message;
            switchAccount.disabled = false;
          }
        });
        content.append(switchAccount);
      });
    });
    return switchingAccount ? join(token) : joined;
  }

  async function manage({account, metadata, share, leave}) {
    const {dialog, content} = panel('一起写手账');
    const bookPath = 'books/' + metadata.id + '/';
    const error = make('p', 'coauthor-error');
    error.setAttribute('role', 'status');
    const result = make('div', 'coauthor-invitation');
    let isShared = metadata.shared;
    function task(label, run, primary) {
      const button = action(label, async () => {
        button.disabled = true;
        error.textContent = '';
        try { await run(); }
        catch (failure) { error.textContent = failure.message; }
        finally { button.disabled = false; }
      }, primary);
      return button;
    }
    if (!metadata.shared || metadata.owner === account.id) {
      if (metadata.guest) {
        content.append(make('p', '', '这篇手账已有两位创作者。'), task('移除协作者', async () => {
          if (!confirm('移除协作者？已经写入的内容会保留。')) return;
          await service.request(bookPath + 'remove', {body:{}});
          dialog.close();
        }));
      } else {
        let recipient;
        const form = make('form');
        const label = make('label', '', '对方的账户名');
        const login = make('input');
        Object.assign(login, {type:'text', required:true, maxLength:80, autocomplete:'off', autocapitalize:'none', spellcheck:false});
        label.append(login);
        const selected = make('p');
        selected.setAttribute('role', 'status');
        const revoke = task('收回邀请', async () => {
          await service.request(bookPath + 'revoke', {body:{}});
          result.replaceChildren(make('p', '', '邀请已收回。'));
        });
        revoke.hidden = !isShared;
        const generate = task('生成邀请链接与二维码', async () => {
          if (!recipient) return;
          const target = recipient;
          if (!isShared) {
            await share(account);
            isShared = true;
          }
          revoke.hidden = false;
          const invitation = await service.request(bookPath + 'invite', {body:{recipient:target.id}});
          const url = new URL('journal.html', location.href);
          url.hash = 'invite=' + invitation.token;
          const input = make('input');
          input.readOnly = true;
          input.value = url.href;
          input.setAttribute('aria-label', '邀请链接');
          input.addEventListener('focus', () => input.select());
          const qr = qrcode(0, 'M');
          qr.addData(url.href);
          qr.make();
          const size = qr.getModuleCount();
          const canvas = make('canvas', 'coauthor-qr');
          canvas.setAttribute('role', 'img');
          canvas.setAttribute('aria-label', '共同创作邀请二维码');
          canvas.width = canvas.height = (size + 8) * 4;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.fillStyle = '#272c25';
          for (let row = 0; row < size; row++) {
            for (let col = 0; col < size; col++) if (qr.isDark(row,col)) ctx.fillRect((col+4)*4, (row+4)*4, 4, 4);
          }
          result.replaceChildren(make('p', '', '已为 ' + target.name + ' 生成邀请，有效至 ' + new Date(invitation.expires).toLocaleString() + '。'),
            canvas, input, task('复制邀请链接', async () => {
              await navigator.clipboard.writeText(input.value);
              error.textContent = '邀请链接已复制。';
            }));
        }, true);
        generate.hidden = true;
        const verify = make('button', 'coauthor-button', '核对账户');
        verify.type = 'submit';
        const resetRecipient = () => {
          recipient = null;
          selected.textContent = '';
          selected.hidden = generate.hidden = true;
          error.textContent = '';
        };
        resetRecipient();
        login.addEventListener('input', resetRecipient);
        form.addEventListener('submit', async event => {
          event.preventDefault();
          resetRecipient();
          verify.disabled = true;
          const requested = login.value;
          try {
            const verified = await service.request('invite-recipient', {body:{login:requested}});
            if (requested !== login.value) return;
            recipient = verified;
            selected.textContent = '邀请 ' + verified.name + '（' + requested.trim() + '）';
            selected.hidden = generate.hidden = false;
          } catch (failure) {
            if (requested === login.value) error.textContent = failure.message;
          } finally {
            verify.disabled = false;
          }
        });
        form.append(label, verify, selected);
        content.append(form, generate, revoke);
      }
    } else {
      content.append(task('退出共同创作', async () => {
        if (!confirm('退出这篇共同手账？已经写入的内容会保留。')) return;
        await service.request(bookPath + 'leave', {body:{}});
        dialog.close();
        leave();
      }));
    }
    const editorLink = document.getElementById('atlas-return');
    if (editorLink) content.append(task('切换账户', async () => {
      await service.account('logout');
      dialog.close();
      location.reload();
    }));
    content.append(result, error);
  }

  window.JournalCollabUI = Object.freeze({accountDialog, showAccount, join, manage, action});
})();
