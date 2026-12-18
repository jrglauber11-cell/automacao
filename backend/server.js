try { require('dotenv').config(); } catch(e) {}
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { createClient } = require('@supabase/supabase-js');

const app = express();
app.use(cors());
app.use(express.json());

// Supabase
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
);

const JWT_SECRET = process.env.JWT_SECRET || 'chave-secreta-padrao';

// ========== MIDDLEWARE AUTH ==========
function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Token não fornecido' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Token inválido' });
  }
}

function adminMiddleware(req, res, next) {
  if (!req.user.is_admin) return res.status(403).json({ error: 'Acesso negado' });
  next();
}

// ========== AUTH ROUTES ==========

// Cadastro
app.post('/api/auth/register', async (req, res) => {
  try {
    const { nome, email, senha } = req.body;
    if (!nome || !email || !senha) {
      return res.status(400).json({ error: 'Preencha todos os campos' });
    }

    // Verifica se já existe (maybeSingle não lança erro se não encontrar)
    const { data: existing } = await supabase
      .from('usuarios')
      .select('id')
      .eq('email', email)
      .maybeSingle();

    if (existing) {
      return res.status(400).json({ error: 'Email já cadastrado' });
    }

    const hash = await bcrypt.hash(senha, 10);
    const { data, error } = await supabase
      .from('usuarios')
      .insert({ nome, email, senha: hash, is_admin: false })
      .select()
      .single();

    if (error) throw error;

    res.json({ message: 'Conta criada com sucesso!' });
  } catch (err) {
    console.error('Erro register:', err);
    res.status(500).json({ error: 'Erro ao criar conta' });
  }
});

// Login
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, senha } = req.body;

    const { data: user, error } = await supabase
      .from('usuarios')
      .select('*')
      .eq('email', email)
      .maybeSingle();

    if (!user) {
      return res.status(401).json({ error: 'Email ou senha incorretos' });
    }

    const senhaOk = await bcrypt.compare(senha, user.senha);
    if (!senhaOk) {
      return res.status(401).json({ error: 'Email ou senha incorretos' });
    }

    const token = jwt.sign(
      { id: user.id, nome: user.nome, email: user.email, is_admin: user.is_admin },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    res.json({ token, user: { id: user.id, nome: user.nome, is_admin: user.is_admin } });
  } catch (err) {
    console.error('Erro login:', err);
    res.status(500).json({ error: 'Erro no login' });
  }
});

// ========== VAGAS ROUTES ==========

// Listar vagas disponíveis
app.get('/api/vagas', authMiddleware, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('vagas')
      .select(`
        *,
        reservas (
          id,
          usuario_id,
          usuarios ( nome )
        )
      `)
      .gte('data_abertura', new Date().toISOString())
      .order('data_abertura', { ascending: true });

    if (error) throw error;

    const vagas = data.map(v => ({
      ...v,
      total_reservas: v.reservas?.length || 0,
      disponivel: (v.reservas?.length || 0) < v.limite,
      ja_reservou: v.reservas?.some(r => r.usuario_id === req.user.id) || false
    }));

    res.json(vagas);
  } catch (err) {
    console.error('Erro vagas:', err);
    res.status(500).json({ error: 'Erro ao buscar vagas' });
  }
});

// Reservar vaga (com trava contra duplicidade e corrida)
app.post('/api/vagas/:id/reservar', authMiddleware, async (req, res) => {
  try {
    const vagaId = req.params.id;
    const userId = req.user.id;

    // Busca a vaga
    const { data: vaga, error: errVaga } = await supabase
      .from('vagas')
      .select('*')
      .eq('id', vagaId)
      .single();

    if (!vaga) return res.status(404).json({ error: 'Vaga não encontrada' });

    // Verifica se já abriu para agendamento
    if (new Date(vaga.data_abertura) > new Date()) {
      return res.status(400).json({ error: 'Agendamento ainda não aberto' });
    }

    // Verifica se já reservou
    const { data: jaReservou } = await supabase
      .from('reservas')
      .select('id')
      .eq('vaga_id', vagaId)
      .eq('usuario_id', userId)
      .maybeSingle();

    if (jaReservou) {
      return res.status(400).json({ error: 'Você já reservou esta vaga' });
    }

    // Conta reservas atuais
    const { count } = await supabase
      .from('reservas')
      .select('id', { count: 'exact' })
      .eq('vaga_id', vagaId);

    if (count >= vaga.limite) {
      return res.status(400).json({ error: 'Vaga esgotada!' });
    }

    // Faz a reserva
    const { data: reserva, error: errReserva } = await supabase
      .from('reservas')
      .insert({
        vaga_id: vagaId,
        usuario_id: userId,
        reservado_em: new Date().toISOString()
      })
      .select()
      .single();

    if (errReserva) {
      // Possível corrida: outra pessoa reservou ao mesmo tempo
      if (errReserva.code === '23505') {
        return res.status(400).json({ error: 'Você já reservou esta vaga' });
      }
      throw errReserva;
    }

    res.json({ message: 'Vaga reservada com sucesso!', reserva });
  } catch (err) {
    console.error('Erro reservar:', err);
    res.status(500).json({ error: 'Erro ao reservar vaga' });
  }
});

// Minhas reservas
app.get('/api/minhas-reservas', authMiddleware, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('reservas')
      .select(`
        *,
        vagas ( titulo, descricao, data_abertura, local )
      `)
      .eq('usuario_id', req.user.id)
      .order('reservado_em', { ascending: false });

    if (error) throw error;
    res.json(data);
  } catch (err) {
    console.error('Erro reservas:', err);
    res.status(500).json({ error: 'Erro ao buscar reservas' });
  }
});

// ========== ADMIN ROUTES ==========

// Criar vaga (admin)
app.post('/api/admin/vagas', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { titulo, descricao, local, limite, data_abertura } = req.body;

    const { data, error } = await supabase
      .from('vagas')
      .insert({ titulo, descricao, local, limite, data_abertura })
      .select()
      .single();

    if (error) throw error;
    res.json(data);
  } catch (err) {
    console.error('Erro criar vaga:', err);
    res.status(500).json({ error: 'Erro ao criar vaga' });
  }
});

// Listar todos os usuários (admin)
app.get('/api/admin/usuarios', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('usuarios')
      .select('id, nome, email, is_admin, criado_em')
      .order('criado_em', { ascending: false });

    if (error) throw error;
    res.json(data);
  } catch (err) {
    console.error('Erro usuarios:', err);
    res.status(500).json({ error: 'Erro ao buscar usuários' });
  }
});

// ========== EXPORT FOR VERCEL ==========
module.exports = app;
