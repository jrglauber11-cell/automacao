const API = ''; // em produção: 'https://seu-backend.vercel.app'

let token = localStorage.getItem('token');
let user = JSON.parse(localStorage.getItem('user') || 'null');
let countdownIntervals = {};

// ========== INIT ==========
document.addEventListener('DOMContentLoaded', () => {
  setTimeout(() => {
    document.getElementById('loading').classList.add('hidden');
    if (token && user) {
      enterDashboard();
    } else {
      showPage('page-login');
    }
  }, 500);

  // Forms
  document.getElementById('form-login').addEventListener('submit', handleLogin);
  document.getElementById('form-cadastro').addEventListener('submit', handleCadastro);
  document.getElementById('form-vaga')?.addEventListener('submit', handleCriarVaga);
});

// ========== PAGES ==========
function showPage(id) {
  document.querySelectorAll('.page').forEach(p => p.classList.add('hidden'));
  document.getElementById(id).classList.remove('hidden');
}

function showTab(tabId, btn) {
  document.querySelectorAll('.tab').forEach(t => t.classList.add('hidden'));
  document.getElementById(tabId).classList.remove('hidden');
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');

  if (tabId === 'tab-vagas') loadVagas();
  if (tabId === 'tab-minhas') loadMinhasReservas();
}

// ========== AUTH ==========
async function handleLogin(e) {
  e.preventDefault();
  const email = document.getElementById('login-email').value;
  const senha = document.getElementById('login-senha').value;

  try {
    const res = await fetch(`${API}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, senha })
    });
    const data = await res.json();

    if (!res.ok) throw new Error(data.error);

    token = data.token;
    user = data.user;
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(user));

    enterDashboard();
    toast('Login realizado!', 'success');
  } catch (err) {
    toast(err.message || 'Erro no login', 'error');
  }
}

async function handleCadastro(e) {
  e.preventDefault();
  const nome = document.getElementById('cad-nome').value;
  const email = document.getElementById('cad-email').value;
  const senha = document.getElementById('cad-senha').value;
  const confirma = document.getElementById('cad-confirma').value;

  if (senha !== confirma) {
    return toast('As senhas não coincidem', 'error');
  }

  try {
    const res = await fetch(`${API}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome, email, senha })
    });
    const data = await res.json();

    if (!res.ok) throw new Error(data.error);

    toast('Conta criada! Faça login.', 'success');
    showPage('page-login');
  } catch (err) {
    toast(err.message || 'Erro ao criar conta', 'error');
  }
}

function logout() {
  token = null;
  user = null;
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  showPage('page-login');
}

function enterDashboard() {
  document.getElementById('welcome-msg').textContent = `Seja bem-vindo, ${user.nome}!`;
  showPage('page-dashboard');
  showTab('tab-vagas', document.querySelector('.nav-btn'));
}

// ========== VAGAS ==========
async function loadVagas() {
  const container = document.getElementById('lista-vagas');
  container.innerHTML = '<p class="empty">Carregando...</p>';

  try {
    const res = await fetch(`${API}/api/vagas`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const vagas = await res.json();

    if (!res.ok) throw new Error(vagas.error);

    if (vagas.length === 0) {
      container.innerHTML = '<p class="empty">Nenhuma vaga disponível no momento.</p>';
      return;
    }

    container.innerHTML = vagas.map(v => {
      const abertura = new Date(v.data_abertura);
      const agora = new Date();
      const aberto = agora >= abertura;
      const cheio = v.total_reservas >= v.limite;

      let btnHtml;
      if (v.ja_reservou) {
        btnHtml = '<button class="btn-reservar" disabled>✅ Reservado</button>';
      } else if (cheio) {
        btnHtml = '<button class="btn-reservar esgotada" disabled>Esgotada</button>';
      } else if (!aberto) {
        btnHtml = `<button class="btn-reservar" disabled id="btn-${v.id}">Aguarde...</button>`;
      } else {
        btnHtml = `<button class="btn-reservar" onclick="reservar('${v.id}')">Reservar</button>`;
      }

      return `
        <div class="vaga-card">
          <div class="titulo">${v.titulo}</div>
          <div class="info">${v.descricao}</div>
          <div class="info">📍 ${v.local}</div>
          <div class="info">🕐 Abre em: <span>${abertura.toLocaleString('pt-BR')}</span></div>
          ${!aberto ? `<div class="countdown" id="cd-${v.id}">--:--:--</div>` : ''}
          <div class="status">
            <span class="contador ${cheio ? 'cheio' : ''}">${v.total_reservas}/${v.limite} vagas</span>
            ${btnHtml}
          </div>
        </div>
      `;
    }).join('');

    // Inicia contagens regressivas
    Object.values(countdownIntervals).forEach(clearInterval);
    countdownIntervals = {};

    vagas.forEach(v => {
      const abertura = new Date(v.data_abertura);
      if (new Date() < abertura && !v.ja_reservou) {
        startCountdown(v.id, abertura);
      }
    });

  } catch (err) {
    container.innerHTML = '<p class="empty">Erro ao carregar vagas.</p>';
  }
}

function startCountdown(vagaId, abertura) {
  const el = document.getElementById(`cd-${vagaId}`);
  const btn = document.getElementById(`btn-${vagaId}`);
  if (!el) return;

  countdownIntervals[vagaId] = setInterval(() => {
    const diff = abertura - new Date();
    if (diff <= 0) {
      clearInterval(countdownIntervals[vagaId]);
      el.textContent = '🟢 ABERTO!';
      el.style.color = '#2ecc71';
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Reservar';
        btn.onclick = () => reservar(vagaId);
      }
      // Recarrega para pegar estado atualizado
      setTimeout(() => loadVagas(), 1000);
      return;
    }

    const h = Math.floor(diff / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    const s = Math.floor((diff % 60000) / 1000);
    el.textContent = `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
  }, 1000);
}

async function reservar(vagaId) {
  try {
    const res = await fetch(`${API}/api/vagas/${vagaId}/reservar`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      }
    });
    const data = await res.json();

    if (!res.ok) throw new Error(data.error);

    toast('✅ Vaga reservada com sucesso!', 'success');
    loadVagas();
  } catch (err) {
    toast(err.message || 'Erro ao reservar', 'error');
  }
}

// ========== MINHAS RESERVAS ==========
async function loadMinhasReservas() {
  const container = document.getElementById('lista-reservas');
  container.innerHTML = '<p class="empty">Carregando...</p>';

  try {
    const res = await fetch(`${API}/api/minhas-reservas`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const reservas = await res.json();

    if (!res.ok) throw new Error(reservas.error);

    if (reservas.length === 0) {
      container.innerHTML = '<p class="empty">Nenhuma reserva encontrada.</p>';
      return;
    }

    container.innerHTML = reservas.map(r => `
      <div class="vaga-card">
        <div class="titulo">${r.vagas?.titulo || 'Vaga'}</div>
        <div class="info">${r.vagas?.descricao || ''}</div>
        <div class="info">📍 ${r.vagas?.local || ''}</div>
        <div class="info">📅 Reservado em: <span>${new Date(r.reservado_em).toLocaleString('pt-BR')}</span></div>
      </div>
    `).join('');
  } catch (err) {
    container.innerHTML = '<p class="empty">Erro ao carregar reservas.</p>';
  }
}

// ========== ADMIN ==========
async function handleCriarVaga(e) {
  e.preventDefault();
  try {
    const res = await fetch(`${API}/api/admin/vagas`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        titulo: document.getElementById('vaga-titulo').value,
        descricao: document.getElementById('vaga-descricao').value,
        local: document.getElementById('vaga-local').value,
        limite: parseInt(document.getElementById('vaga-limite').value),
        data_abertura: new Date(document.getElementById('vaga-abertura').value).toISOString()
      })
    });
    const data = await res.json();

    if (!res.ok) throw new Error(data.error);

    toast('Vaga criada!', 'success');
    e.target.reset();
  } catch (err) {
    toast(err.message || 'Erro ao criar vaga', 'error');
  }
}

// ========== TOAST ==========
function toast(msg, type = '') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast ${type}`;
  setTimeout(() => el.classList.add('hidden'), 3000);
}
