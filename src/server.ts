import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import path from 'path';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { PrismaClient, AppointmentStatus, BillingStatus, UserRole } from '@prisma/client';

dotenv.config();

const app = express();
const prisma = new PrismaClient();

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(process.cwd(), 'public')));

const VALOR_MULTA_FALTA = 25;
const JWT_SECRET = process.env.JWT_SECRET || 'secreta_barbearia_key';
const MASTER_EMAIL = process.env.MASTER_EMAIL || 'master@barberpro.local';
const MASTER_PASSWORD = process.env.MASTER_PASSWORD || 'Master@123';

interface AuthPayload {
  userId: string;
  role: UserRole;
  shopId: string | null;
  slug?: string;
}

interface AuthRequest extends Request {
  auth?: AuthPayload;
}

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

function normalizarFoneWhatsapp(tel: string): string {
  const digitos = String(tel || '').replace(/\D/g, '');
  if (!digitos) return '';
  if (digitos.startsWith('55') && digitos.length >= 12) return digitos;
  return `55${digitos}`;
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

function verificarBloqueioPagamento(shop: { billingStatus: BillingStatus; name: string }): string | null {
  if (shop.billingStatus === BillingStatus.BLOCKED) {
    return `A barbearia "${shop.name}" está temporariamente bloqueada por pendência de pagamento.`;
  }
  if (shop.billingStatus === BillingStatus.OVERDUE) {
    return `A barbearia "${shop.name}" possui mensalidade em atraso e está com agendamentos pausados.`;
  }
  return null;
}

async function dispararWhatsapp(shop: any, telefoneDestino: string, mensagem: string) {
  const numero = normalizarFoneWhatsapp(telefoneDestino);
  if (!numero) return { enviado: false, motivo: 'Telefone inválido' };

  if (shop?.whatsappEnabled && shop?.whatsappApiUrl && shop?.whatsappToken) {
    try {
      const baseUrl = String(shop.whatsappApiUrl).replace(/\/+$/, '');
      const instancia = shop.whatsappInst ? `/${encodeURIComponent(shop.whatsappInst)}` : '';
      const resp = await fetch(`${baseUrl}/message/sendText${instancia}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: shop.whatsappToken,
          Authorization: `Bearer ${shop.whatsappToken}`,
        },
        body: JSON.stringify({
          number: numero,
          text: mensagem,
        }),
      });
      return { enviado: resp.ok, statusHttp: resp.status };
    } catch (err: any) {
      return { enviado: false, motivo: err?.message || 'Falha de rede no WhatsApp' };
    }
  }

  return {
    enviado: false,
    modo: 'link_manual',
    whatsappLink: `https://wa.me/${numero}?text=${encodeURIComponent(mensagem)}`,
  };
}

async function seedMasterEGarantirCatalogo(shopId: string, nomeLoja: string, slug: string) {
  const senhaPadraoHash = await bcrypt.hash('123456', 10);
  const donoExistente = await prisma.user.findFirst({ where: { shopId } });
  if (!donoExistente) {
    await prisma.user.create({
      data: {
        name: `Dono — ${nomeLoja}`,
        email: `dono.${slug}@barberpro.local`,
        passwordHash: senhaPadraoHash,
        role: UserRole.OWNER,
        shopId,
      },
    });
  }

  const existentes = await prisma.service.findMany({ where: { shopId } });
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
          shopId,
        },
      });
    }
  }
}

async function obterOuCriarLoja(slugRaw: string, nomeOpcional?: string) {
  const slug = normalizarSlug(slugRaw);
  const nomeDesejado = (nomeOpcional && String(nomeOpcional).trim()) || tituloPorSlug(slug);

  let shop = await prisma.shop.findUnique({ where: { slug } });
  if (!shop) {
    shop = await prisma.shop.create({
      data: {
        name: nomeDesejado,
        slug,
        billingStatus: BillingStatus.ACTIVE,
      },
    });
  } else if (nomeOpcional && String(nomeOpcional).trim() && shop.name !== String(nomeOpcional).trim()) {
    shop = await prisma.shop.update({
      where: { id: shop.id },
      data: { name: String(nomeOpcional).trim() },
    });
  }

  if (slug === 'barberpro') {
    await prisma.service.updateMany({ where: { shopId: null }, data: { shopId: shop.id } });
    await prisma.appointment.updateMany({ where: { shopId: null }, data: { shopId: shop.id } });
  }

  await seedMasterEGarantirCatalogo(shop.id, shop.name, shop.slug);
  const barbeiro = await prisma.user.findFirst({ where: { shopId: shop.id } });

  return { shop, barbeiro };
}

function exigirToken(req: AuthRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ error: 'Token de autenticação obrigatório.' });
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as AuthPayload;
    req.auth = decoded;
    return next();
  } catch {
    return res.status(401).json({ error: 'Sessão inválida ou expirada.' });
  }
}

function exigirMaster(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.auth || req.auth.role !== UserRole.MASTER) {
    return res.status(403).json({ error: 'Acesso restrito ao Painel Master.' });
  }
  return next();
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

// --- AUTENTICAÇÃO (DONO DA BARBEARIA E MASTER) ---
app.post('/api/auth/login', async (req: Request, res: Response) => {
  try {
    const emailInput = String(req.body?.email || '').trim().toLowerCase();
    const senhaInput = String(req.body?.password || '');

    if (!emailInput || !senhaInput) {
      return res.status(400).json({ error: 'Informe e-mail e senha.' });
    }

    if (emailInput === MASTER_EMAIL.toLowerCase() && senhaInput === MASTER_PASSWORD) {
      const token = jwt.sign(
        { userId: 'master-admin', role: UserRole.MASTER, shopId: null },
        JWT_SECRET,
        { expiresIn: '24h' }
      );
      return res.json({
        token,
        user: { name: 'Administrador Master', email: MASTER_EMAIL, role: UserRole.MASTER },
      });
    }

    const user = await prisma.user.findUnique({
      where: { email: emailInput },
      include: { shop: true },
    });

    if (!user) {
      return res.status(401).json({ error: 'E-mail ou senha inválidos.' });
    }

    const senhaOk = await bcrypt.compare(senhaInput, user.passwordHash);
    if (!senhaOk) {
      return res.status(401).json({ error: 'E-mail ou senha inválidos.' });
    }

    if (user.role !== UserRole.MASTER && user.shop) {
      if (user.shop.billingStatus === BillingStatus.BLOCKED) {
        return res.status(402).json({
          error: 'Acesso bloqueado por falta de pagamento. Entre em contato com o suporte.',
          billingStatus: user.shop.billingStatus,
        });
      }
    }

    const token = jwt.sign(
      {
        userId: user.id,
        role: user.role,
        shopId: user.shopId,
        slug: user.shop?.slug,
      },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    return res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        shopId: user.shopId,
        shopSlug: user.shop?.slug,
        shopName: user.shop?.name,
        billingStatus: user.shop?.billingStatus || BillingStatus.ACTIVE,
      },
    });
  } catch (err) {
    console.error('Erro no login:', err);
    return res.status(500).json({ error: 'Erro interno ao autenticar.' });
  }
});

// --- ROTAS PÚBLICAS DE LOJA E AGENDAMENTO (CLIENTE) ---
app.get('/api/lojas', async (_req: Request, res: Response) => {
  try {
    await obterOuCriarLoja('barberpro');
    const shops = await prisma.shop.findMany({ orderBy: { createdAt: 'asc' } });
    return res.json(
      shops
        .filter((s) => s.id !== 'default-shop')
        .map((s) => ({
          id: s.id,
          slug: s.slug,
          nome: s.name,
          billingStatus: s.billingStatus,
        }))
    );
  } catch (err) {
    console.error('Erro ao listar lojas:', err);
    return res.status(500).json({ error: 'Erro ao listar barbearias.' });
  }
});

app.get('/api/loja-info', async (req: Request, res: Response) => {
  try {
    const slug = extrairSlugLoja(req);
    const { shop } = await obterOuCriarLoja(slug);
    const bloqueio = verificarBloqueioPagamento(shop);
    return res.json({
      id: shop.id,
      slug: shop.slug,
      nome: shop.name,
      billingStatus: shop.billingStatus,
      bloqueada: Boolean(bloqueio),
      motivoBloqueio: bloqueio,
      whatsappEnabled: shop.whatsappEnabled,
      whatsappPhone: shop.whatsappPhone,
    });
  } catch (err) {
    console.error('Erro em loja-info:', err);
    return res.status(500).json({ error: 'Erro ao carregar dados da barbearia.' });
  }
});

app.get('/api/servicos', async (req: Request, res: Response) => {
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
  } catch {
    return res.status(500).json({ error: 'Erro ao listar serviços.' });
  }
});

app.get('/api/taxa-pendente', async (req: Request, res: Response) => {
  try {
    const slug = extrairSlugLoja(req);
    const { shop } = await obterOuCriarLoja(slug);
    const chave = telefoneChave(String(req.query.telefone || ''));
    if (chave.length < 8) return res.json({ pendente: false, valor: 0 });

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

app.get('/availability', async (req: Request, res: Response) => {
  try {
    const slug = extrairSlugLoja(req);
    const { shop } = await obterOuCriarLoja(slug);
    if (verificarBloqueioPagamento(shop)) return res.json([]);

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

async function criarAgendamento(req: Request, res: Response) {
  try {
    const slug = extrairSlugLoja(req);
    const { shop, barbeiro } = await obterOuCriarLoja(slug);

    const bloqueio = verificarBloqueioPagamento(shop);
    if (bloqueio) {
      return res.status(402).json({ error: bloqueio, billingStatus: shop.billingStatus });
    }

    const { clienteNome, clienteTelefone, servicoId, servicoNome, data, horario, duracaoTotal, valorTotal } = req.body;
    if (!data || !horario) {
      return res.status(400).json({ error: 'Data e horário são obrigatórios.' });
    }

    const duracaoFinal = Number(duracaoTotal) || 30;
    const iniNovo = horaParaMinutos(horario);
    const fimNovo = iniNovo + duracaoFinal;

    const doBanco = await prisma.appointment.findMany({
      where: { shopId: shop.id, status: AppointmentStatus.CONFIRMED },
      include: { service: true },
    });

    const conflito = doBanco.map((a) => formatarAgendamentoParaFront(a, slug)).some((a) => {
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
            where: { shopId: shop.id, status: AppointmentStatus.NO_SHOW },
          })
        : [];

    const pendentesDoCliente = faltasAbertas.filter((item) => {
      const meta = lerMetaNota(item.notes);
      return !meta.taxaQuitada && telefoneChave(item.clientPhone) === chaveTel;
    });

    const temMultaPendente = pendentesDoCliente.length > 0;
    const multaAplicada = temMultaPendente ? VALOR_MULTA_FALTA : 0;
    const precoFinal = (Number(valorTotal) || 0) + multaAplicada;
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

    const criado = await prisma.$transaction(async (tx) => {
      const novo = await tx.appointment.create({
        data: {
          clientName: clienteNome || 'Cliente',
          clientPhone: clienteTelefone || '',
          startTime,
          endTime,
          status: AppointmentStatus.CONFIRMED,
          shopId: shop.id,
          userId: barbeiro?.id || null,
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
        await tx.appointment.update({
          where: { id: pend.id },
          data: { notes: gravarMetaNota({ ...metaAnt, taxaQuitada: true }) },
        });
      }

      return novo;
    });

    const msgZap = `Olá ${clienteNome || 'Cliente'}! Seu horário na *${shop.name}* está confirmado para *${data}* às *${horario}* (${servicoNomeFinal} - R$ ${precoFinal.toFixed(2).replace('.', ',')}).`;
    const zapResult = await dispararWhatsapp(shop, clienteTelefone || '', msgZap);

    return res.status(201).json({
      ...formatarAgendamentoParaFront(criado, slug),
      whatsapp: zapResult,
    });
  } catch (error: any) {
    console.error('Erro ao agendar:', error);
    return res.status(500).json({ error: error?.message || 'Erro ao salvar agendamento.' });
  }
}

app.post('/api/agendamentos', criarAgendamento);
app.post('/agendamentos', criarAgendamento);

// --- ROTAS PROTEGIDAS DO DONO / BARBEIRO (ISOLADAS POR LOJA) ---
app.get('/api/painel/resumo', exigirToken, async (req: AuthRequest, res: Response) => {
  try {
    const auth = req.auth!;
    const slugAlvo =
      auth.role === UserRole.MASTER ? extrairSlugLoja(req) : auth.slug || 'barberpro';

    const { shop } = await obterOuCriarLoja(slugAlvo);
    if (auth.role !== UserRole.MASTER && auth.shopId !== shop.id) {
      return res.status(403).json({ error: 'Acesso negado a outra barbearia.' });
    }

    const bloqueio = verificarBloqueioPagamento(shop);
    const lista = await prisma.appointment.findMany({
      where: { shopId: shop.id },
      include: { service: true },
      orderBy: { startTime: 'asc' },
    });

    return res.json({
      loja: {
        id: shop.id,
        slug: shop.slug,
        nome: shop.name,
        billingStatus: shop.billingStatus,
        bloqueada: Boolean(bloqueio),
        motivoBloqueio: bloqueio,
        whatsappEnabled: shop.whatsappEnabled,
        whatsappPhone: shop.whatsappPhone,
      },
      agendamentos: lista.map((a) => formatarAgendamentoParaFront(a, shop.slug)),
    });
  } catch (err) {
    console.error('Erro no resumo do painel:', err);
    return res.status(500).json({ error: 'Erro ao carregar painel da barbearia.' });
  }
});

app.post('/api/agendamentos/concluir-lote', exigirToken, async (req: AuthRequest, res: Response) => {
  try {
    const auth = req.auth!;
    const idsRaw = Array.isArray(req.body?.ids) ? req.body.ids.map(String).filter(Boolean) : [];
    const dataFiltro = req.body?.data ? String(req.body.data).trim() : '';

    const slugAlvo =
      auth.role === UserRole.MASTER ? extrairSlugLoja(req) : auth.slug || 'barberpro';

    const { shop } = await obterOuCriarLoja(slugAlvo);
    if (auth.role !== UserRole.MASTER && auth.shopId !== shop.id) {
      return res.status(403).json({ error: 'Acesso negado a outra barbearia.' });
    }

    const whereClause: any = {
      shopId: shop.id,
      status: AppointmentStatus.CONFIRMED,
    };

    if (idsRaw.length > 0) {
      whereClause.id = { in: idsRaw };
    } else if (dataFiltro) {
      whereClause.startTime = {
        gte: new Date(`${dataFiltro}T00:00:00.000Z`),
        lte: new Date(`${dataFiltro}T23:59:59.999Z`),
      };
    }

    const resultado = await prisma.appointment.updateMany({
      where: whereClause,
      data: { status: AppointmentStatus.COMPLETED },
    });

    return res.json({ ok: true, atualizados: resultado.count });
  } catch (err) {
    console.error('Erro ao concluir lote:', err);
    return res.status(500).json({ error: 'Erro ao concluir agendamentos em lote.' });
  }
});

app.post('/api/agendamentos/:id/concluir', exigirToken, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const atual = await prisma.appointment.findUnique({ where: { id } });
    if (!atual) return res.status(404).json({ error: 'Agendamento não encontrado.' });

    if (req.auth?.role !== UserRole.MASTER && atual.shopId !== req.auth?.shopId) {
      return res.status(403).json({ error: 'Sem permissão para alterar este agendamento.' });
    }

    await prisma.appointment.update({
      where: { id },
      data: { status: AppointmentStatus.COMPLETED },
    });

    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Erro ao concluir agendamento.' });
  }
});

app.post('/api/agendamentos/:id/falta', exigirToken, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const atual = await prisma.appointment.findUnique({
      where: { id },
      include: { service: true, shop: true },
    });
    if (!atual) return res.status(404).json({ error: 'Agendamento não encontrado.' });

    if (req.auth?.role !== UserRole.MASTER && atual.shopId !== req.auth?.shopId) {
      return res.status(403).json({ error: 'Sem permissão para alterar este agendamento.' });
    }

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

    const msgFalta = `Olá ${atual.clientName}, registramos sua falta no horário agendado na *${atual.shop?.name || 'Barbearia'}*. Foi gerada taxa de *R$ ${VALOR_MULTA_FALTA},00* para futuros agendamentos.`;
    const zapResult = await dispararWhatsapp(atual.shop, atual.clientPhone, msgFalta);

    return res.json({
      ok: true,
      valor: VALOR_MULTA_FALTA,
      whatsapp: zapResult,
      whatsappLink: (zapResult as any)?.whatsappLink || null,
    });
  } catch {
    return res.status(500).json({ error: 'Erro ao registrar falta.' });
  }
});

app.post('/api/agendamentos/:id/perdoar', exigirToken, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const atual = await prisma.appointment.findUnique({ where: { id } });
    if (!atual) return res.status(404).json({ error: 'Agendamento não encontrado.' });

    if (req.auth?.role !== UserRole.MASTER && atual.shopId !== req.auth?.shopId) {
      return res.status(403).json({ error: 'Sem permissão para alterar este agendamento.' });
    }

    const metaAtual = lerMetaNota(atual.notes);
    await prisma.appointment.update({
      where: { id },
      data: { notes: gravarMetaNota({ ...metaAtual, taxaFaltaValor: 0, taxaQuitada: true }) },
    });

    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Erro ao perdoar taxa.' });
  }
});

app.delete('/api/agendamentos/:id', exigirToken, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const alvo = await prisma.appointment.findUnique({ where: { id } });
    if (!alvo) return res.json({ ok: true });

    if (req.auth?.role !== UserRole.MASTER && alvo.shopId !== req.auth?.shopId) {
      return res.status(403).json({ error: 'Sem permissão para cancelar este agendamento.' });
    }

    await prisma.appointment.delete({ where: { id } });
    return res.json({ ok: true });
  } catch {
    return res.status(500).json({ error: 'Erro ao cancelar agendamento.' });
  }
});

// --- ROTAS DO PAINEL MASTER (SÓ SEU) ---
app.get('/api/master/lojas', exigirToken, exigirMaster, async (_req: AuthRequest, res: Response) => {
  try {
    const shops = await prisma.shop.findMany({
      include: { users: { select: { id: true, name: true, email: true, role: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return res.json(shops);
  } catch {
    return res.status(500).json({ error: 'Erro ao listar lojas no Master.' });
  }
});

app.post('/api/master/lojas', exigirToken, exigirMaster, async (req: AuthRequest, res: Response) => {
  try {
    const { nome, slug, ownerEmail, ownerPassword, whatsappPhone, whatsappApiUrl, whatsappToken, whatsappInst, whatsappEnabled } = req.body;
    const slugFinal = normalizarSlug(slug || nome);
    const nomeFinal = String(nome || tituloPorSlug(slugFinal)).trim();

    const { shop } = await obterOuCriarLoja(slugFinal, nomeFinal);

    const atualizada = await prisma.shop.update({
      where: { id: shop.id },
      data: {
        name: nomeFinal,
        billingStatus: BillingStatus.ACTIVE,
        whatsappEnabled: Boolean(whatsappEnabled),
        whatsappPhone: whatsappPhone ? String(whatsappPhone).trim() : null,
        whatsappApiUrl: whatsappApiUrl ? String(whatsappApiUrl).trim() : null,
        whatsappToken: whatsappToken ? String(whatsappToken).trim() : null,
        whatsappInst: whatsappInst ? String(whatsappInst).trim() : null,
      },
    });

    if (ownerEmail && ownerPassword) {
      const hash = await bcrypt.hash(String(ownerPassword), 10);
      const emailLimpo = String(ownerEmail).trim().toLowerCase();
      await prisma.user.upsert({
        where: { email: emailLimpo },
        update: { passwordHash: hash, shopId: atualizada.id, role: UserRole.OWNER },
        create: {
          name: `Dono — ${nomeFinal}`,
          email: emailLimpo,
          passwordHash: hash,
          role: UserRole.OWNER,
          shopId: atualizada.id,
        },
      });
    }

    return res.status(201).json(atualizada);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Erro ao criar barbearia.' });
  }
});

app.patch('/api/master/lojas/:id/pagamento', exigirToken, exigirMaster, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const statusRaw = String(req.body?.billingStatus || '').toUpperCase();
    if (!['ACTIVE', 'OVERDUE', 'BLOCKED'].includes(statusRaw)) {
      return res.status(400).json({ error: 'Status de pagamento inválido.' });
    }

    const loja = await prisma.shop.update({
      where: { id },
      data: { billingStatus: statusRaw as BillingStatus },
    });

    return res.json(loja);
  } catch {
    return res.status(500).json({ error: 'Erro ao atualizar status de pagamento.' });
  }
});

app.patch('/api/master/lojas/:id/whatsapp', exigirToken, exigirMaster, async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { whatsappEnabled, whatsappPhone, whatsappApiUrl, whatsappToken, whatsappInst } = req.body;

    const loja = await prisma.shop.update({
      where: { id },
      data: {
        whatsappEnabled: Boolean(whatsappEnabled),
        whatsappPhone: whatsappPhone !== undefined ? String(whatsappPhone || '').trim() || null : undefined,
        whatsappApiUrl: whatsappApiUrl !== undefined ? String(whatsappApiUrl || '').trim() || null : undefined,
        whatsappToken: whatsappToken !== undefined ? String(whatsappToken || '').trim() || null : undefined,
        whatsappInst: whatsappInst !== undefined ? String(whatsappInst || '').trim() || null : undefined,
      },
    });

    return res.json(loja);
  } catch {
    return res.status(500).json({ error: 'Erro ao salvar configuração do WhatsApp.' });
  }
});

// --- PÁGINAS ---
app.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.get('/', (_req: Request, res: Response) => {
  res.sendFile(path.join(process.cwd(), 'public', 'index.html'));
});

app.get('/admin', (_req: Request, res: Response) => {
  res.sendFile(path.join(process.cwd(), 'public', 'admin.html'));
});

app.get('/master', (_req: Request, res: Response) => {
  res.sendFile(path.join(process.cwd(), 'public', 'master.html'));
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