import express, { Request, Response } from 'express';
import cors from 'cors';
import path from 'path';
import dotenv from 'dotenv';
import { PrismaClient, AppointmentStatus } from '@prisma/client';

dotenv.config();

const app = express();
const prisma = new PrismaClient();

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const VALOR_MULTA_FALTA = 25;

const CATALOGO_15 = [
  { nome: 'Corte máquina', descricao: 'Corte completo na máquina', preco: 33, duracao: 30 },
  { nome: 'Corte & Barba', descricao: 'Combo corte + barba completa', preco: 65, duracao: 50 },
  { nome: 'Barba', descricao: 'Modelagem e acabamento na navalha', preco: 35, duracao: 25 },
  { nome: 'Corte degrade tradicional', descricao: 'Disfarce e acabamento preciso', preco: 40, duracao: 30 },
  { nome: 'Corte na tesoura', descricao: 'Corte clássico modelado na tesoura', preco: 40, duracao: 30 },
  { nome: 'Navalhado', descricao: 'Acabamento zerado na navalha', preco: 45, duracao: 35 },
  { nome: 'Corte e sobrancelha', descricao: 'Corte + alinhamento de sobrancelha', preco: 55, duracao: 50 },
  { nome: 'Navalhado e sobrancelha', descricao: 'Corte navalhado + sobrancelha', preco: 60, duracao: 45 },
  { nome: 'Barba, Cabelo e sobrancelha', descricao: 'Pacote completo', preco: 80, duracao: 60 },
  { nome: 'Pezinho', descricao: 'Acabamento e contorno', preco: 15, duracao: 10 },
  { nome: 'Sobrancelha', descricao: 'Design e limpeza na navalha', preco: 20, duracao: 20 },
  { nome: 'Alisamento', descricao: 'Alisamento capilar masculino', preco: 100, duracao: 50 },
  { nome: 'Luzes', descricao: 'Reflexos e descoloração', preco: 120, duracao: 60 },
  { nome: 'Nevou', descricao: 'Platinado global', preco: 120, duracao: 60 },
  { nome: 'Plástica dos fios', descricao: 'Selagem e reconstrução capilar', preco: 160, duracao: 90 },
];

function normalizarSlug(raw: any): string {
  const limpo = String(raw || 'barberpro')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return limpo || 'barberpro';
}

function extrairSlugLoja(req: Request): string {
  return normalizarSlug(req.query.loja || req.body?.loja || req.headers['x-loja-slug'] || 'barberpro');
}

function tituloPorSlug(slug: string): string {
  if (slug === 'barberpro') return 'BarberPro Studio';
  return slug
    .split('-')
    .map((p) => (p ? p[0].toUpperCase() + p.slice(1) : ''))
    .join(' ');
}

function horaParaMinutos(hhmm: string): number {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function telefoneChave(tel: string): string {
  const digitos = String(tel || '').replace(/\D/g, '');
  return digitos.length >= 8 ? digitos.slice(-8) : digitos;
}

interface MetaNota {
  servicoNome?: string;
  valorTotal?: number;
  taxaFaltaValor?: number;
  taxaQuitada?: boolean;
  multaAplicada?: number;
}

function lerMetaNota(notes?: string | null): MetaNota {
  if (!notes) return {};
  try {
    const parsed = JSON.parse(notes);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {}
  return { servicoNome: notes };
}

function gravarMetaNota(meta: MetaNota): string {
  return JSON.stringify(meta);
}

async function obterOuCriarLoja(slugRaw: string, nomeOpcional?: string) {
  const slug = normalizarSlug(slugRaw);
  const nomeDesejado = (nomeOpcional && String(nomeOpcional).trim()) || tituloPorSlug(slug);

  let shop = await prisma.shop.findUnique({ where: { slug } });
  if (!shop) {
    shop = await prisma.shop.create({
      data: { name: nomeDesejado, slug },
    });
  } else if (nomeOpcional && String(nomeOpcional).trim() && shop.name !== String(nomeOpcional).trim()) {
    shop = await prisma.shop.update({
      where: { id: shop.id },
      data: { name: String(nomeOpcional).trim() },
    });
  }

  let barbeiro = await prisma.user.findFirst({ where: { shopId: shop.id } });
  if (!barbeiro) {
    barbeiro = await prisma.user.create({
      data: {
        name: `Barbeiro — ${shop.name}`,
        email: `admin+${slug}@barberpro.com`,
        password: '123',
        role: 'BARBER',
        shopId: shop.id,
      },
    });
  }

  if (slug === 'barberpro') {
    await prisma.service.updateMany({
      where: { shopId: null },
      data: { shopId: shop.id },
    });
    await prisma.appointment.updateMany({
      where: { shopId: null },
      data: { shopId: shop.id },
    });
  }

  const existentes = await prisma.service.findMany({ where: { shopId: shop.id } });
  const nomesExistentes = new Set(existentes.map((s) => s.name.trim().toLowerCase()));

  for (const item of CATALOGO_15) {
    if (!nomesExistentes.has(item.nome.toLowerCase())) {
      await prisma.service.create({
        data: {
          name: item.nome,
          description: item.descricao,
          price: item.preco,
          durationMin: item.duracao,
          active: true,
          shopId: shop.id,
        },
      });
    }
  }

  return { shop, barbeiro };
}

function formatarAgendamentoParaFront(a: any, slug: string) {
  const meta = lerMetaNota(a.notes);
  const inicio = new Date(a.startTime);
  const fim = new Date(a.endTime);
  const isoDate = inicio.toISOString().split('T')[0];
  const horaStr = `${String(inicio.getUTCHours()).padStart(2, '0')}:${String(inicio.getUTCMinutes()).padStart(2, '0')}`;
  const duracaoMin = Math.max(10, Math.round((fim.getTime() - inicio.getTime()) / 60000));

  const precoBase = Number(a.service?.price ?? 0);
  const valorTotal = meta.valorTotal !== undefined ? Number(meta.valorTotal) : precoBase;

  return {
    id: a.id,
    loja: slug,
    clienteNome: a.clientName || 'Cliente',
    clienteTelefone: a.clientPhone || '',
    servicoNome: meta.servicoNome || a.service?.name || 'Serviço',
    barbeiroId: a.userId,
    data: isoDate,
    date: isoDate,
    horario: horaStr,
    status: a.status,
    duracaoTotal: duracaoMin,
    duration: duracaoMin,
    valorTotal,
    totalPrice: valorTotal,
    criadoEm: a.createdAt ? new Date(a.createdAt).toISOString() : null,
    taxaFaltaValor: Number(meta.taxaFaltaValor || 0),
    taxaQuitada: Boolean(meta.taxaQuitada),
    multaAplicada: Number(meta.multaAplicada || 0),
  };
}

// Listar e criar barbearias direto no PostgreSQL
app.get('/api/lojas', async (_req: Request, res: Response) => {
  try {
    await obterOuCriarLoja('barberpro');
    const shops = await prisma.shop.findMany({ orderBy: { createdAt: 'asc' } });
    return res.json(
      shops
        .filter((s) => s.id !== 'default-shop')
        .map((s) => ({ id: s.id, slug: s.slug, nome: s.name }))
    );
  } catch (err: any) {
    console.error('Erro ao listar lojas:', err);
    return res.status(500).json({ error: 'Erro ao listar barbearias no banco.' });
  }
});

app.post('/api/lojas', async (req: Request, res: Response) => {
  try {
    const { slug, nome } = req.body || {};
    if (!slug && !nome) {
      return res.status(400).json({ error: 'Informe o nome da barbearia.' });
    }
    const slugFinal = normalizarSlug(slug || nome);
    const { shop } = await obterOuCriarLoja(slugFinal, nome);
    return res.status(201).json({ id: shop.id, slug: shop.slug, nome: shop.name });
  } catch (err: any) {
    console.error('Erro ao criar loja:', err);
    return res.status(500).json({ error: err?.message || 'Erro ao salvar barbearia no banco.' });
  }
});

app.get('/api/loja-info', async (req: Request, res: Response) => {
  try {
    const slug = extrairSlugLoja(req);
    const nomeParam = req.query.nome ? String(req.query.nome) : undefined;
    const { shop } = await obterOuCriarLoja(slug, nomeParam);
    return res.json({ id: shop.id, slug: shop.slug, nome: shop.name });
  } catch (err: any) {
    console.error('Erro em loja-info:', err);
    return res.status(500).json({ error: 'Erro ao carregar dados da barbearia.' });
  }
});

async function listarBarbeiros(req: Request, res: Response) {
  try {
    const slug = extrairSlugLoja(req);
    const { shop } = await obterOuCriarLoja(slug);
    const users = await prisma.user.findMany({ where: { shopId: shop.id } });
    return res.json(
      users.map((u) => ({
        id: u.id,
        nome: u.name,
        name: u.name,
        email: u.email,
      }))
    );
  } catch (err) {
    console.error('Erro ao listar barbeiros:', err);
    return res.status(500).json({ error: 'Erro ao listar barbeiros.' });
  }
}

app.get('/api/barbeiros', listarBarbeiros);
app.get('/barbeiros', listarBarbeiros);

async function listarServicos(req: Request, res: Response) {
  try {
    const slug = extrairSlugLoja(req);
    const { shop } = await obterOuCriarLoja(slug);
    const todos = await prisma.service.findMany({
      where: { shopId: shop.id, active: true },
      orderBy: { price: 'asc' },
    });

    return res.json(
      todos.map((s) => ({
        id: s.id,
        nome: s.name,
        name: s.name,
        descricao: s.description || '',
        description: s.description || '',
        preco: Number(s.price),
        price: Number(s.price),
        duracao: s.durationMin,
        duration: s.durationMin,
      }))
    );
  } catch (err) {
    console.error('Erro ao listar serviços:', err);
    return res.status(500).json({ error: 'Erro ao carregar serviços.' });
  }
}

app.get('/api/servicos', listarServicos);
app.get('/servicos', listarServicos);

async function listarAgendamentos(req: Request, res: Response) {
  try {
    const slug = extrairSlugLoja(req);
    const { shop } = await obterOuCriarLoja(slug);
    const { data } = req.query as Record<string, string>;

    const lista = await prisma.appointment.findMany({
      where: { shopId: shop.id },
      include: { service: true },
      orderBy: { startTime: 'asc' },
    });

    const formatados = lista
      .map((a) => formatarAgendamentoParaFront(a, slug))
      .filter((item) => !data || item.data === data);

    return res.json(formatados);
  } catch (err) {
    console.error('Erro ao listar agendamentos:', err);
    return res.status(500).json({ error: 'Erro ao carregar agendamentos.' });
  }
}

app.get('/api/agendamentos', listarAgendamentos);
app.get('/agendamentos', listarAgendamentos);

app.get('/api/taxa-pendente', async (req: Request, res: Response) => {
  try {
    const slug = extrairSlugLoja(req);
    const { shop } = await obterOuCriarLoja(slug);
    const chave = telefoneChave(String(req.query.telefone || ''));

    if (chave.length < 8) {
      return res.json({ pendente: false, valor: 0 });
    }

    const faltas = await prisma.appointment.findMany({
      where: { shopId: shop.id, status: AppointmentStatus.NO_SHOW },
    });

    const temFaltaAberta = faltas.some((item) => {
      const meta = lerMetaNota(item.notes);
      return !meta.taxaQuitada && telefoneChave(item.clientPhone) === chave;
    });

    return res.json({
      pendente: temFaltaAberta,
      valor: temFaltaAberta ? VALOR_MULTA_FALTA : 0,
    });
  } catch {
    return res.json({ pendente: false, valor: 0 });
  }
});

app.post('/api/agendamentos/:id/falta', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const atual = await prisma.appointment.findUnique({
      where: { id },
      include: { service: true },
    });
    if (!atual) return res.status(404).json({ error: 'Agendamento não encontrado.' });

    const metaAtual = lerMetaNota(atual.notes);
    await prisma.appointment.update({
      where: { id },
      data: {
        status: AppointmentStatus.NO_SHOW,
        notes: gravarMetaNota({
          ...metaAtual,
          servicoNome: metaAtual.servicoNome || atual.service?.name || 'Serviço',
          taxaFaltaValor: VALOR_MULTA_FALTA,
          taxaQuitada: false,
        }),
      },
    });

    return res.json({ ok: true, valor: VALOR_MULTA_FALTA });
  } catch (err) {
    console.error('Erro ao registrar falta:', err);
    return res.status(500).json({ error: 'Erro ao registrar falta.' });
  }
});

app.post('/api/agendamentos/:id/perdoar', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const atual = await prisma.appointment.findUnique({ where: { id } });
    if (!atual) return res.status(404).json({ error: 'Agendamento não encontrado.' });

    const metaAtual = lerMetaNota(atual.notes);
    await prisma.appointment.update({
      where: { id },
      data: {
        notes: gravarMetaNota({
          ...metaAtual,
          taxaFaltaValor: 0,
          taxaQuitada: true,
        }),
      },
    });

    return res.json({ ok: true });
  } catch (err) {
    console.error('Erro ao perdoar taxa:', err);
    return res.status(500).json({ error: 'Erro ao perdoar taxa.' });
  }
});

async function criarAgendamento(req: Request, res: Response) {
  try {
    const slug = extrairSlugLoja(req);
    const { shop, barbeiro } = await obterOuCriarLoja(slug);

    const {
      clienteNome,
      clienteTelefone,
      servicoId,
      servicoNome,
      data,
      horario,
      duracaoTotal,
      valorTotal,
    } = req.body;

    if (!data || !horario) {
      return res.status(400).json({ error: 'Data e horário são obrigatórios.' });
    }

    const duracaoFinal = Number(duracaoTotal) || 30;
    const iniNovo = horaParaMinutos(horario);
    const fimNovo = iniNovo + duracaoFinal;

    const doBanco = await prisma.appointment.findMany({
      where: {
        shopId: shop.id,
        status: AppointmentStatus.CONFIRMED,
      },
      include: { service: true },
    });

    const formatadosExistentes = doBanco.map((a) => formatarAgendamentoParaFront(a, slug));
    const conflito = formatadosExistentes.some((a) => {
      if (a.data !== data) return false;
      const iniEx = horaParaMinutos(a.horario);
      const fimEx = iniEx + (Number(a.duracaoTotal) || 30);
      return iniNovo < fimEx && fimNovo > iniEx;
    });

    if (conflito) {
      return res.status(409).json({ error: 'Este horário já está agendado! Escolha outro.' });
    }

    const chaveTel = telefoneChave(clienteTelefone || '');
    const faltasAbertas =
      chaveTel.length >= 8
        ? await prisma.appointment.findMany({
            where: {
              shopId: shop.id,
              status: AppointmentStatus.NO_SHOW,
            },
          })
        : [];

    const pendentesDoCliente = faltasAbertas.filter((item) => {
      const meta = lerMetaNota(item.notes);
      return !meta.taxaQuitada && telefoneChave(item.clientPhone) === chaveTel;
    });

    const temMultaPendente = pendentesDoCliente.length > 0;
    const multaAplicada = temMultaPendente ? VALOR_MULTA_FALTA : 0;
    const precoBase = Number(valorTotal) || 0;
    const precoFinal = precoBase + multaAplicada;
    const servicoNomeFinal = temMultaPendente
      ? `${servicoNome || 'Serviço'} + Multa falta anterior (R$ ${VALOR_MULTA_FALTA},00)`
      : servicoNome || 'Serviço';

    let servicoDb = servicoId
      ? await prisma.service.findFirst({ where: { id: String(servicoId), shopId: shop.id } })
      : null;

    if (!servicoDb) {
      servicoDb = await prisma.service.findFirst({ where: { shopId: shop.id } });
    }

    if (!servicoDb) {
      return res.status(400).json({ error: 'Nenhum serviço cadastrado nesta barbearia.' });
    }

    const startTime = new Date(`${data}T${horario}:00.000Z`);
    const endTime = new Date(startTime.getTime() + duracaoFinal * 60000);

    const criado = await prisma.appointment.create({
      data: {
        clientName: clienteNome || 'Cliente',
        clientPhone: clienteTelefone || '',
        startTime,
        endTime,
        status: AppointmentStatus.CONFIRMED,
        shopId: shop.id,
        userId: barbeiro.id,
        serviceId: servicoDb.id,
        notes: gravarMetaNota({
          servicoNome: servicoNomeFinal,
          valorTotal: precoFinal,
          multaAplicada,
        }),
      },
      include: { service: true },
    });

    for (const pend of pendentesDoCliente) {
      const metaAnt = lerMetaNota(pend.notes);
      await prisma.appointment.update({
        where: { id: pend.id },
        data: {
          notes: gravarMetaNota({ ...metaAnt, taxaQuitada: true }),
        },
      });
    }

    return res.status(201).json(formatarAgendamentoParaFront(criado, slug));
  } catch (error: any) {
    console.error('Erro ao agendar:', error);
    return res.status(500).json({ error: error?.message || 'Erro ao salvar agendamento.' });
  }
}

app.post('/api/agendamentos', criarAgendamento);
app.post('/agendamentos', criarAgendamento);

async function cancelarAgendamento(req: Request, res: Response) {
  try {
    const { id } = req.params;
    const origemCliente = String(req.query.origem || '') === 'cliente';

    const alvo = await prisma.appointment.findUnique({
      where: { id },
      include: { service: true },
    });

    if (!alvo) {
      return res.json({ ok: true, gerouMulta: false });
    }

    let gerouMultaTardia = false;

    if (origemCliente) {
      const agora = Date.now();
      const criadoMs = new Date(alvo.createdAt).getTime();
      const dentroJanela15Min = agora - criadoMs <= 15 * 60 * 1000;

      const inicioHorarioMs = new Date(alvo.startTime).getTime();
      const antecedencia2h = inicioHorarioMs - agora >= 2 * 60 * 60 * 1000;

      if (!dentroJanela15Min && !antecedencia2h) {
        gerouMultaTardia = true;
      }
    }

    if (gerouMultaTardia) {
      const metaAtual = lerMetaNota(alvo.notes);
      await prisma.appointment.update({
        where: { id },
        data: {
          status: AppointmentStatus.NO_SHOW,
          notes: gravarMetaNota({
            ...metaAtual,
            servicoNome: metaAtual.servicoNome || alvo.service?.name || 'Serviço',
            taxaFaltaValor: VALOR_MULTA_FALTA,
            taxaQuitada: false,
          }),
        },
      });
      return res.json({ ok: true, gerouMulta: true, valorMulta: VALOR_MULTA_FALTA });
    }

    await prisma.appointment.delete({ where: { id } });
    return res.json({ ok: true, gerouMulta: false });
  } catch (err) {
    console.error('Erro ao cancelar:', err);
    return res.status(500).json({ error: 'Erro ao cancelar agendamento.' });
  }
}

app.delete('/api/agendamentos/:id', cancelarAgendamento);
app.delete('/agendamentos/:id', cancelarAgendamento);

app.get('/availability', async (req: Request, res: Response) => {
  try {
    const slug = extrairSlugLoja(req);
    const { shop } = await obterOuCriarLoja(slug);
    const { date, duration } = req.query as Record<string, string>;
    const durMin = Number(duration) || 30;
    const base = [
      '09:00', '09:30', '10:00', '10:30', '11:00', '11:30',
      '13:00', '13:30', '14:00', '14:30', '15:00', '15:30',
      '16:00', '16:30', '17:00', '17:30', '18:00', '18:30',
    ];
    if (!date) return res.json(base);

    const lista = await prisma.appointment.findMany({
      where: { shopId: shop.id, status: AppointmentStatus.CONFIRMED },
      include: { service: true },
    });

    const doDia = lista
      .map((a) => formatarAgendamentoParaFront(a, slug))
      .filter((a) => a.data === date);

    const livres = base.filter((h) => {
      const s = horaParaMinutos(h);
      const e = s + durMin;
      return (
        e <= horaParaMinutos('19:00') &&
        !doDia.some((oc) => {
          const ini = horaParaMinutos(oc.horario);
          const fim = ini + (Number(oc.duracaoTotal) || 30);
          return s < fim && e > ini;
        })
      );
    });

    return res.json(livres);
  } catch {
    return res.json([]);
  }
});

app.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.get('/', (_req: Request, res: Response) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

app.get('/admin', (_req: Request, res: Response) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'admin.html'));
});

const PORT = Number(process.env.PORT) || 3000;

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor Multi-Barbearia PostgreSQL rodando na porta ${PORT}`);
  obterOuCriarLoja('barberpro').catch((err) =>
    console.warn('Aviso ao inicializar loja padrão:', err)
  );
});

server.on('error', (err: any) => {
  console.error('Erro ao iniciar servidor:', err);
});