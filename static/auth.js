'use strict';
const byId = id => document.getElementById(id);
const page = document.body.dataset.page;
const message = (value, success=false) => {
  const element = byId('auth-message');
  element.textContent = value;
  element.style.background = success ? '#e5f7ed' : '#fff0ed';
  element.style.color = success ? '#1e8360' : '#b04d3e';
  element.classList.remove('hidden');
};
const submit = byId('auth-submit');

async function send(path, body) {
  const response = await fetch(path, {method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},credentials:'same-origin',body:JSON.stringify(body)});
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Não foi possível continuar. Tente novamente.');
  return data;
}

if (page === 'login') {
  byId('login-form').addEventListener('submit', async event => {
    event.preventDefault();submit.disabled=true;submit.textContent='Entrando...';
    try {await send('/api/auth/login',{email:byId('email').value.trim(),password:byId('password').value});window.location.replace('/');}
    catch(error){message(error.message);submit.disabled=false;submit.textContent='Entrar no sistema →';}
  });
  byId('forgot').addEventListener('click', async () => {
    const email = byId('email').value.trim();
    if (!email || !email.includes('@')) {message('Informe seu e-mail no campo acima para recuperar a senha.');return;}
    try {await send('/api/auth/forgot',{email});message('Se o e-mail estiver cadastrado, você receberá instruções.',true);}
    catch(error){message(error.message);}
  });
}

if (page === 'activate') {
  const tokens = new URLSearchParams(location.hash.slice(1));
  const access = tokens.get('access_token');
  const refresh = tokens.get('refresh_token');
  // Remove bearer tokens from the address bar, history and future copy/paste.
  history.replaceState(null,'',location.pathname);
  if (!access || !refresh) {message('Este link não contém um convite válido. Solicite um novo link ao administrador.');byId('activate-form').classList.add('hidden');}
  byId('activate-form').addEventListener('submit',async event => {
    event.preventDefault();
    const password=byId('password').value;
    if(password!==byId('password-confirm').value){message('As duas senhas precisam ser iguais.');return;}
    submit.disabled=true;submit.textContent='Salvando...';
    try{await send('/api/auth/activate',{access_token:access,refresh_token:refresh,password});window.location.replace('/');}
    catch(error){message(error.message);submit.disabled=false;submit.textContent='Salvar senha e acessar →';}
  });
}
