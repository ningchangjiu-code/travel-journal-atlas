(() => {
  'use strict';

  const service = window.JournalCollab;
  let stopMailbox;
  let notice;
  let inboxButton;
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

  async function openInbox() {
    const account=await service.user() || await accountDialog();
    if(!account)return;
    const {dialog,content}=panel('共创信箱');
    const error=make('p','coauthor-error');
    const mailbox=await service.request('mailbox');
    const incoming=mailbox.filter(item=>item.recipient===account.id);
    const outgoing=mailbox.filter(item=>item.inviter===account.id);
    content.append(make('h3','','收到的信'));
    if(!incoming.length)content.append(make('p','coauthor-helper','信箱里暂时没有新信件。'));
    for(const item of incoming){
      const card=make('section','mailbox-letter');
      card.dataset.mailboxId=item.id;
      card.append(make('h4','',item.title),make('p','',item.inviterName+' 邀请你一起创作。'));
      if(item.state==='pending'){
        const actions=make('div','mailbox-actions');
        actions.append(action('一起写',async()=>{
          try{
            const result=await service.request('mailbox/'+item.id+'/accept',{body:{}});
            dialog.close();
            location.assign('journal.html?journal='+encodeURIComponent(result.book)+'&shared=1');
          }catch(failure){error.textContent=failure.message;}
        },true),action('暂不加入',async()=>{
          try{await service.request('mailbox/'+item.id+'/decline',{body:{}});card.remove();}
          catch(failure){error.textContent=failure.message;}
        }));
        card.append(actions);
      }else card.append(make('p','mailbox-state',{
        accepted:'已接受',declined:'已婉拒',cancelled:'邀请已撤回'
      }[item.state]||''));
      content.append(card);
    }
    content.append(make('h3','','已寄出的信'));
    const pending=outgoing.filter(item=>item.state==='pending');
    if(!pending.length)content.append(make('p','coauthor-helper','没有等待回复的邀请。'));
    for(const item of pending){
      const card=make('section','mailbox-letter');
      card.dataset.mailboxId=item.id;
      card.append(make('p','',item.recipientName+' 尚未回复《'+item.title+'》的邀请。'),action('撤回',async()=>{
        try{await service.request('mailbox/'+item.id+'/cancel',{body:{}});card.remove();}
        catch(failure){error.textContent=failure.message;}
      }));
      content.append(card);
    }
    const contacts=await service.request('contacts');
    content.append(make('h3','','我的共创伙伴'));
    if(!contacts.contacts.length)content.append(make('p','coauthor-helper','接受一次共创邀请后，你们会保存在彼此的伙伴名单里。'));
    else{
      const preference=make('select','mailbox-default');
      preference.setAttribute('aria-label','新手账默认邀请伙伴');
      preference.id='mailbox-default-contact';
      preference.append(new Option('新手账不自动邀请',''));
      for(const person of contacts.contacts)preference.append(new Option(person.name,person.id));
      preference.value=contacts.defaultContact||'';
      preference.addEventListener('change',async()=>{
        try{await service.request('contacts/default',{body:{contactId:preference.value||null}});}
        catch(failure){error.textContent=failure.message;}
      });
      const preferenceLabel=make('label','mailbox-preference','新手账默认邀请');
      preferenceLabel.htmlFor=preference.id;
      content.append(preferenceLabel,preference);
      for(const person of contacts.contacts){
        content.append(make('p','mailbox-contact',person.name+(person.id===contacts.defaultContact?' · 默认邀请':'')));
      }
    }
    content.append(error);
  }

  function showLetter(message){
    if(!message)return;
    if(message.type==='mailbox'){
      if(inboxButton)inboxButton.textContent=message.pending?'信箱 · '+message.pending:'信箱';
      return;
    }
    if(message.type==='invitation' && message.state && message.state!=='pending'){
      const card=document.querySelector('[data-mailbox-id="'+CSS.escape(message.id)+'"]');
      if(card)card.replaceChildren(make('p','mailbox-state',{
        accepted:'已接受',declined:'已婉拒',cancelled:'邀请已撤回'
      }[message.state]||''));
      const note=message.state==='accepted'
        ? '共创邀请已接受。'
        : message.state==='declined'
          ? (message.recipient?.name||'对方')+' 暂不接受《'+message.title+'》的邀请。'
          : message.state==='cancelled' ? '《'+message.title+'》的邀请已撤回。' : '';
      if(note){
        notice?.remove();
        notice=make('aside','mail-arrival',note);
        document.body.append(notice);
        setTimeout(()=>notice?.remove(),8000);
      }
      void service.user().then(user=>service.request('mailbox').then(items=>{
        const unread=items.filter(item=>item.recipient===user?.id&&item.state==='pending').length;
        if(inboxButton)inboxButton.textContent=unread?'信箱 · '+unread:'信箱';
      })).catch(()=>{});
      return;
    }
    if(!['invitation','invitation-sent'].includes(message.type))return;
    const author=message.inviter?.name||message.recipient?.name||'共创伙伴';
    notice?.remove();
    notice=make('aside','mail-arrival');
    notice.setAttribute('role','status');
    notice.append(make('span','mail-arrival-icon','✉'),make('span','','一封来自'+author+'的共创信，已放进信箱。'),
      action('查看信箱',()=>{notice?.remove();void openInbox();}));
    document.body.append(notice);
    void service.user().then(user=>service.request('mailbox').then(items=>{
      const unread=items.filter(item=>item.recipient===user?.id&&item.state==='pending').length;
      if(inboxButton)inboxButton.textContent=unread?'信箱 · '+unread:'信箱';
    })).catch(()=>{});
    setTimeout(()=>notice?.remove(),9000);
  }

  function installInboxButton(){
    inboxButton=document.getElementById('coauthor-inbox');
    if(!inboxButton){
      const shelf=document.querySelector('#journal-account')?.parentElement;
      if(!shelf)return;
      inboxButton=make('button','coauthor-button inbox-entry','信箱');
      inboxButton.id='coauthor-inbox';
      inboxButton.type='button';
      inboxButton.hidden=true;
      shelf.append(inboxButton);
    }
    inboxButton.addEventListener('click',()=>void openInbox().catch(error=>{
      notice?.remove();
      notice=make('aside','mail-arrival',error.message);
      document.body.append(notice);
      setTimeout(()=>notice?.remove(),8000);
    }));
    void service.user().then(user=>{inboxButton.hidden=!user;}).catch(()=>{inboxButton.hidden=true;});
  }

  function startInboxNotifications(){
    installInboxButton();
    function watch(){
      stopMailbox?.();
      stopMailbox=null;
      void service.user().then(user=>{
        if(!user)return;
        if(inboxButton)inboxButton.hidden=false;
      stopMailbox=service.watchMailbox(showLetter);
      }).catch(()=>{if(inboxButton)inboxButton.hidden=true;});
    }
    window.removeEventListener('journal-account',watch);
    window.addEventListener('journal-account',watch);
    watch();
    return openInbox;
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
        const form = make('form');
        const label = make('label', '', '选择共创伙伴');
        const login = make('input');
        login.id = 'coauthor-invite-login';
        login.name='login';
        login.placeholder='首次邀请时，输入对方账户名';
        login.autocomplete='off';
        label.htmlFor = login.id;
        Object.assign(login, {
          type:'text',
          required:true,
          maxLength:80,
          autocomplete:'off',
          autocapitalize:'none',
          spellcheck:false,
          placeholder:'注册时填写的账户名或邮箱'
        });
        label.append(login);
        const choose=make('select','mailbox-contact-picker');
        choose.setAttribute('aria-label','选择已保存的共创伙伴');
        const contacts=await service.request('contacts').catch(()=>({contacts:[],defaultContact:null}));
        choose.append(new Option('输入新伙伴的账户名',''));
        for(const person of contacts.contacts)choose.append(new Option(person.name,person.id));
        choose.value=contacts.defaultContact||'';
        choose.addEventListener('change',()=>{
          login.hidden=Boolean(choose.value);
          login.required=!choose.value;
        });
        choose.dispatchEvent(new Event('change'));
        const helper = make('p', 'coauthor-helper', '对方在线时会收到一封信，不在线也会存进信箱。接受后会保存在你的共创伙伴里。');
        const generate = make('button', 'coauthor-button coauthor-primary', '寄出共创信');
        generate.type = 'submit';
        form.addEventListener('submit', async event => {
          event.preventDefault();
          const requested = login.value.trim();
          generate.disabled = true;
          error.textContent = '';
          if (!isShared) {
            try {
              await share(account);
              isShared = true;
            } catch (failure) {
              error.textContent = failure.message;
              generate.disabled = false;
              return;
            }
          }
          let invitation;
          try {
            invitation = await service.request(bookPath + 'invite', {body:choose.value
              ? {contactId:choose.value} : {login:requested}});
          }
          catch (failure) {
            error.textContent = failure.message;
            generate.disabled = false;
            return;
          }
          const target = invitation.recipient;
          result.replaceChildren(make('p','mail-sent','共创信已寄给'+target.name+'。对方上线时会收到提示，接受后即可一起编辑。'));
          generate.disabled = false;
        });
        form.append(label,choose,login,helper,generate);
        content.append(form);
      }
    } else {
      content.append(task('退出共同创作', async () => {
        if (!confirm('退出这篇共同手账？已经写入的内容会保留。')) return;
        await service.request(bookPath + 'leave', {body:{}});
        dialog.close();
        leave();
      }));
    }
    content.append(result, error);
  }

  window.JournalCollabUI = Object.freeze({accountDialog, showAccount, manage, action, openInbox, startInboxNotifications});
})();
