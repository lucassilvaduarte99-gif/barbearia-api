import express, { Request, Response } from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

dotenv.config();

const app = express();
const prisma = new PrismaClient();
const db = prisma as any;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const ARQUIVO_BACKUP = path.join(__dirname, '..', 'agendamentos-local.json');
const VALOR_MULTA_FALTA = 25;

function lerBackupLocal(): any[] {
  try {
    if (!fs.existsSync(ARQUIVO_BACKUP)) return [];
    return JSON.parse(fs.readFileSync(ARQUIVO_BACKUP, 'utf-8'));
  } catch {
    return [];
  }
}

function salvarBackupLocal(lista: any[]) {
  try {
    fs.writeFileSync(ARQUIVO_BACKUP, JSON.stringify(lista, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Aviso ao gravar backup local:', e);
  }
}

const CATALOGO_15 = [
  { id: 'srv-1', nome: 'Corte máquina', name: 'Corte máquina', descricao: 'Corte completo na máquina', description: 'Corte completo na máquina', preco: 33, price: 33, duracao: 30, duration: 30 },
  { id: 'srv-2', nome: 'Corte & Barba', name: 'Corte & Barba', descricao: 'Combo corte + barba completa', description: 'Combo corte + barba completa', preco: 65, price: 65, duracao: 50, duration: 50 },
  { id: 'srv-3', nome: 'Barba', name: 'Barba', descricao: 'Modelagem e acabamento na navalha', description: 'Modelagem e acabamento na navalha', preco: 35, price: 35, duracao: 25, duration: 25 },
  { id: 'srv-4', nome: 'Corte degrade tradicional', name: 'Corte degrade tradicional', descricao: 'Disfarce e acabamento preciso', description: 'Disfarce e acabamento preciso', preco: 40, price: 40, duracao: 30, duration: 30 },
  { id: 'srv-5', nome: 'Corte na tesoura', name: 'Corte na tesoura', descricao: 'Corte clássico modelado na tesoura', description: 'Corte clássico modelado na tesoura', preco: 40, price: 40, duracao: 30, duration: 30 },
  { id: 'srv-6', nome: 'Navalhado', name: 'Navalhado', descricao: 'Acabamento zerado na navalha', description: 'Acabamento zerado na navalha', preco: 45, price: 45, duracao: 35, duration: 35 },
  { id: 'srv-7', nome: 'Corte e sobrancelha', name: 'Corte e sobrancelha', descricao: 'Corte + alinhamento de sobrancelha', description: 'Corte + alinhamento de sobrancelha', preco: 55, price: 55, duracao: 50, duration: 50 },
  { id: 'srv-8', nome: 'Navalhado e sobrancelha', name: 'Navalhado e sobrancelha', descricao: 'Corte navalhado + sobrancelha', description: 'Corte navalhado + sobrancelha', preco: 60, price: 60, duracao: 45, duration: 45 },
  { id: 'srv-9', nome: 'Barba, Cabelo e sobrancelha', name: 'Barba, Cabelo e sobrancelha', descricao: 'Pacote completo', description: 'Pacote completo', preco: 80, price: 80, duracao: 60, duration: 60 },
  { id: 'srv-10', nome: 'Pezinho', name: 'Pezinho', descricao: 'Acabamento e contorno', description: 'Acabamento e contorno', preco: 15, price: 15, duracao: 10, duration: 10 },
  { id: 'srv-11', nome: 'Sobrancelha', name: 'Sobrancelha', descricao: 'Design e limpeza na navalha', description: 'Design e limpeza na navalha', preco: 20, price: 20, duracao: 20, duration: 20 },
  { id: 'srv-12', nome: 'Alisamento', name: 'Alisamento', descricao: 'Alisamento capilar masculino', description: 'Alisamento capilar masculino', preco: 100, price: 100, duracao: 50, duration: 50 },
  { id: 'srv-13', nome: 'Luzes', name: 'Luzes', descricao: 'Reflexos e descoloração', description: 'Reflexos e descoloração', preco: 120, price: 120, duracao: 60, duration: 60 },
  { id: 'srv-14', nome: 'Nevou', name: 'Nevou', descricao: 'Platinado global', description: 'Platinado global', preco: 120, price: 120, duracao: 60, duration: 60 },
  { id: 'srv-15', nome: 'Plástica dos fios', name: 'Plástica dos fios', descricao: 'Selagem e reconstrução capilar', description: 'Selagem e reconstrução capilar', preco: 160, price: 160, duracao: 90, duration: 90 },
];

function horaParaMinutos(hhmm: string): number {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function telefoneChave(tel: string): string {
  const digitos = String(tel || '').replace(/\D/g, '');
  return digitos.length >= 8 ? digitos.slice(-8) : digitos;
}

async function garantirCatalogoNoBanco(): Promise<any[]> {
  try {
    let shop = db.shop ? await db.shop.findFirst() : null;
    if (db.shop && !shop) {
      shop = await db.shop.create({ data: { name: 'BarberPro Studio', slug: 'barberpro' } });
    }

    let barbeiro = await db.user.findFirst();
    if (!barbeiro) {
      const dadosUser: any = {
        name: 'Barbeiro Principal',
        email: 'admin@barberpro.com',
        password: '123',
        role: 'BARBER',
      };
      if (shop) dadosUser.shop = { connect: { id: shop.id } };
      barbeiro = await db.user.create({ data: dadosUser });
    }

    const existentes: any[] = await db.service.findMany();
    const nomesExistentes = new Set(existentes.map((s: any) => String(s.name || '').trim().toLowerCase()));

    for (const item of CATALOGO_15) {
      if (!nomesExistentes.has(item.name.toLowerCase())) {
        const dadosServ: any = {
          name: item.name,
          description: item.description,
          price: item.price,
          duration: item.duration,
          barber: { connect: { id: barbeiro.id } },
        };
        if (shop) dadosServ.shop = { connect: { id: shop.id } };
        await db.service.create({ data: dadosServ });
      }
    }

    const todos: any[] = await db.service.findMany({ orderBy: { price: 'asc' } });
    return todos.map((s: any) => ({
      id: s.id,
      nome: s.name || s.nome,
      name: s.name || s.nome,
      descricao: s.description || s.descricao || '',
      description: s.description || s.descricao || '',
      preco: Number(s.price ?? s.preco ?? 0),
      price: Number(s.price ?? s.preco ?? 0),
      duracao: Number(s.duration ?? s.duracao ?? 30),
      duration: Number(s.duration ?? s.duracao ?? 30),
    }));
  } catch {
    return CATALOGO_15;
  }
}

async function listarBarbeiros(_req: Request, res: Response) {
  try {
    const users: any[] = await db.user.findMany();
    if (!users.length) return res.json([{ id: '1', nome: 'Barbeiro Principal', name: 'Barbeiro Principal' }]);
    return res.json(users.map((u: any) => ({
      id: u.id,
      nome: u.name || u.nome || 'Barbeiro Principal',
      name: u.name || u.nome || 'Barbeiro Principal',
      email: u.email,
    })));
  } catch {
    return res.json([{ id: '1', nome: 'Barbeiro Principal', name: 'Barbeiro Principal' }]);
  }
}

app.get('/api/barbeiros', listarBarbeiros);
app.get('/barbeiros', listarBarbeiros);

async function listarServicos(_req: Request, res: Response) {
  const lista = await garantirCatalogoNoBanco();
  return res.json(lista);
}

app.get('/api/servicos', listarServicos);
app.get('/servicos', listarServicos);

async function obterTodosAgendamentosUnificados(): Promise<any[]> {
  let doBanco: any[] = [];
  const locais = lerBackupLocal();
  const mapaLocal = new Map(locais.map((item) => [String(item.id), item]));

  try {
    const lista: any[] = await db.appointment.findMany({
      include: {
        service: true,
        services: { include: { service: true } },
      },
      orderBy: { startTime: 'asc' },
    });

    doBanco = lista.map((a: any) => {
      const extraLocal = mapaLocal.get(String(a.id)) || {};
      const inicio = new Date(a.startTime);
      const fim = a.endTime ? new Date(a.endTime) : new Date(inicio.getTime() + 30 * 60000);
      const isoDate = inicio.toISOString().split('T')[0];
      const horaStr = `${String(inicio.getUTCHours()).padStart(2, '0')}:${String(inicio.getUTCMinutes()).padStart(2, '0')}`;
      const duracaoMin = Math.max(10, Math.round((fim.getTime() - inicio.getTime()) / 60000));

      const itensPivot: any[] = Array.isArray(a.services) ? a.services : [];
      const nomesServicos = extraLocal.servicoNome
        || (itensPivot.length
          ? itensPivot.map((item: any) => item.service?.name).filter(Boolean).join(' + ')
          : a.service?.name || a.notes || 'Serviço');

      const totalPrice = extraLocal.valorTotal !== undefined
        ? Number(extraLocal.valorTotal)
        : itensPivot.length
        ? itensPivot.reduce((acc: number, item: any) => acc + Number(item.service?.price || 0), 0)
        : Number(a.service?.price || a.totalPrice || 0);

      return {
        id: String(a.id),
        clienteNome: a.clientName || extraLocal.clienteNome || 'Cliente',
        clienteTelefone: a.clientPhone || extraLocal.clienteTelefone || '',
        servicoNome: nomesServicos,
        barbeiroId: a.barberId || '1',
        data: isoDate,
        date: isoDate,
        horario: horaStr,
        status: extraLocal.status || a.status || 'CONFIRMED',
        duracaoTotal: duracaoMin,
        duration: duracaoMin,
        valorTotal: totalPrice,
        totalPrice,
        criadoEm: extraLocal.criadoEm || a.createdAt || null,
        taxaFaltaValor: Number(extraLocal.taxaFaltaValor || 0),
        taxaQuitada: Boolean(extraLocal.taxaQuitada),
        multaAplicada: Number(extraLocal.multaAplicada || 0),
      };
    });
  } catch {
    doBanco = [];
  }

  const idsBanco = new Set(doBanco.map((x) => x.id));
  const apenasLocais = locais.filter((x) => !idsBanco.has(String(x.id)));

  return [...doBanco, ...apenasLocais].sort((a, b) => {
    const chaveA = `${a.data || ''}T${String(a.horario || '00:00').padStart(5, '0')}`;
    const chaveB = `${b.data || ''}T${String(b.horario || '00:00').padStart(5, '0')}`;
    return chaveA.localeCompare(chaveB);
  });
}

async function listarAgendamentos(req: Request, res: Response) {
  const { data } = req.query as Record<string, string>;
  const todos = await obterTodosAgendamentosUnificados();
  return res.json(todos.filter((item) => !data || item.data === data));
}

app.get('/api/agendamentos', listarAgendamentos);
app.get('/agendamentos', listarAgendamentos);

app.get('/api/taxa-pendente', async (req: Request, res: Response) => {
  const chave = telefoneChave(String(req.query.telefone || ''));
  if (chave.length < 8) {
    return res.json({ pendente: false, valor: 0 });
  }

  const todos = await obterTodosAgendamentosUnificados();
  const temFaltaAberta = todos.some((item) => {
    return (
      item.status === 'NO_SHOW' &&
      !item.taxaQuitada &&
      telefoneChave(item.clienteTelefone) === chave
    );
  });

  return res.json({
    pendente: temFaltaAberta,
    valor: temFaltaAberta ? VALOR_MULTA_FALTA : 0,
  });
});

app.post('/api/agendamentos/:id/falta', async (req: Request, res: Response) => {
  const { id } = req.params;
  try {
    await db.appointment.update({
      where: { id },
      data: { status: 'NO_SHOW' },
    });
  } catch (_) {}

  const todos = await obterTodosAgendamentosUnificados();
  const alvo = todos.find((x) => String(x.id) === String(id));
  const backupAtual = lerBackupLocal();
  const idx = backupAtual.findIndex((x) => String(x.id) === String(id));

  if (idx !== -1) {
    backupAtual[idx] = {
      ...backupAtual[idx],
      status: 'NO_SHOW',
      taxaFaltaValor: VALOR_MULTA_FALTA,
      taxaQuitada: false,
    };
  } else if (alvo) {
    backupAtual.push({
      ...alvo,
      status: 'NO_SHOW',
      taxaFaltaValor: VALOR_MULTA_FALTA,
      taxaQuitada: false,
    });
  }

  salvarBackupLocal(backupAtual);
  return res.json({ ok: true, valor: VALOR_MULTA_FALTA });
});

app.post('/api/agendamentos/:id/perdoar', async (req: Request, res: Response) => {
  const { id } = req.params;
  const backupAtual = lerBackupLocal().map((item) =>
    String(item.id) === String(id)
      ? { ...item, taxaQuitada: true, taxaFaltaValor: 0 }
      : item
  );
  salvarBackupLocal(backupAtual);
  return res.json({ ok: true });
});

async function criarAgendamento(req: Request, res: Response) {
  try {
    const {
      clienteNome,
      clienteTelefone,
      servicoId,
      servicoIds,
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

    const existentes = await obterTodosAgendamentosUnificados();
    const conflito = existentes.some((a) => {
      if (a.status === 'CANCELADO' || a.status === 'NO_SHOW' || a.data !== data) return false;
      const iniEx = horaParaMinutos(a.horario);
      const fimEx = iniEx + (Number(a.duracaoTotal) || 30);
      return iniNovo < fimEx && fimNovo > iniEx;
    });

    if (conflito) {
      return res.status(409).json({ error: 'Este horário já está agendado! Escolha outro.' });
    }

    const chaveTel = telefoneChave(clienteTelefone || '');
    const temMultaPendente =
      chaveTel.length >= 8 &&
      existentes.some(
        (item) =>
          item.status === 'NO_SHOW' &&
          !item.taxaQuitada &&
          telefoneChave(item.clienteTelefone) === chaveTel
      );

    const multaAplicada = temMultaPendente ? VALOR_MULTA_FALTA : 0;
    const precoBase = Number(valorTotal) || 0;
    const precoFinal = precoBase + multaAplicada;
    const servicoNomeFinal = temMultaPendente
      ? `${servicoNome || 'Serviço'} + Multa falta anterior (R$ ${VALOR_MULTA_FALTA},00)`
      : servicoNome || 'Serviço';

    let idGerado = `ag-${Date.now()}`;

    try {
      await garantirCatalogoNoBanco();
      const barbeiro = await db.user.findFirst();
      const ids: string[] = Array.isArray(servicoIds) && servicoIds.length
        ? servicoIds
        : servicoId
        ? [servicoId]
        : [];
      const servicosDb: any[] = ids.length
        ? await db.service.findMany({ where: { id: { in: ids } } })
        : [];
      const primeiroServico = servicosDb[0] || (await db.service.findFirst());
      const shop = db.shop ? await db.shop.findFirst() : null;

      const startTime = new Date(`${data}T${horario}:00.000Z`);
      const endTime = new Date(startTime.getTime() + duracaoFinal * 60000);

      if (barbeiro) {
        const dadosPrisma: any = {
          clientName: clienteNome || 'Cliente',
          clientPhone: clienteTelefone || '',
          startTime,
          endTime,
          status: 'CONFIRMED',
          barber: { connect: { id: barbeiro.id } },
        };
        if (shop) dadosPrisma.shop = { connect: { id: shop.id } };
        if (primeiroServico) dadosPrisma.service = { connect: { id: primeiroServico.id } };

        const criado = await db.appointment.create({ data: dadosPrisma });
        idGerado = String(criado.id);

        if (db.appointmentService && servicosDb.length > 0) {
          try {
            await db.appointmentService.createMany({
              data: servicosDb.map((s: any) => ({
                appointmentId: criado.id,
                serviceId: s.id,
              })),
            });
          } catch (_) {}
        }
      }
    } catch (errPrisma) {
      console.warn('Gravado no backup local sincronizado:', errPrisma);
    }

    const registro = {
      id: idGerado,
      clienteNome: clienteNome || 'Cliente',
      clienteTelefone: clienteTelefone || '',
      servicoNome: servicoNomeFinal,
      barbeiroId: '1',
      data,
      date: data,
      horario,
      status: 'CONFIRMED',
      duracaoTotal: duracaoFinal,
      duration: duracaoFinal,
      valorTotal: precoFinal,
      totalPrice: precoFinal,
      multaAplicada,
      criadoEm: new Date().toISOString(),
    };

    const backupAtual = lerBackupLocal().map((item) => {
      if (
        temMultaPendente &&
        item.status === 'NO_SHOW' &&
        !item.taxaQuitada &&
        telefoneChave(item.clienteTelefone) === chaveTel
      ) {
        return { ...item, taxaQuitada: true };
      }
      return item;
    });

    backupAtual.push(registro);
    salvarBackupLocal(backupAtual);

    return res.status(201).json(registro);
  } catch (error: any) {
    console.error('Erro ao agendar:', error);
    return res.status(500).json({ error: error?.message || 'Erro ao agendar' });
  }
}

app.post('/api/agendamentos', criarAgendamento);
app.post('/agendamentos', criarAgendamento);

async function cancelarAgendamento(req: Request, res: Response) {
  const { id } = req.params;
  const origemCliente = String(req.query.origem || '') === 'cliente';
  const todos = await obterTodosAgendamentosUnificados();
  const alvo = todos.find((x) => String(x.id) === String(id));

  let gerouMultaTardia = false;

  if (origemCliente && alvo) {
    const agora = Date.now();
    const criadoMs = alvo.criadoEm ? new Date(alvo.criadoEm).getTime() : 0;
    const dentroJanela15Min = criadoMs > 0 && agora - criadoMs <= 15 * 60 * 1000;

    const inicioHorarioMs = new Date(`${alvo.data}T${alvo.horario}:00`).getTime();
    const antecedencia2h = !Number.isNaN(inicioHorarioMs) && inicioHorarioMs - agora >= 2 * 60 * 60 * 1000;

    if (!dentroJanela15Min && !antecedencia2h) {
      gerouMultaTardia = true;
    }
  }

  if (gerouMultaTardia && alvo) {
    try {
      await db.appointment.update({
        where: { id },
        data: { status: 'NO_SHOW' },
      });
    } catch (_) {}

    const backupAtual = lerBackupLocal();
    const idx = backupAtual.findIndex((x) => String(x.id) === String(id));
    const atualizado = {
      ...alvo,
      status: 'NO_SHOW',
      taxaFaltaValor: VALOR_MULTA_FALTA,
      taxaQuitada: false,
    };
    if (idx !== -1) backupAtual[idx] = atualizado;
    else backupAtual.push(atualizado);
    salvarBackupLocal(backupAtual);

    return res.json({ ok: true, gerouMulta: true, valorMulta: VALOR_MULTA_FALTA });
  }

  try {
    if (db.appointmentService) {
      try {
        await db.appointmentService.deleteMany({ where: { appointmentId: id } });
      } catch (_) {}
    }
    await db.appointment.delete({ where: { id } });
  } catch (_) {}

  const backupAtual = lerBackupLocal().filter((x) => String(x.id) !== String(id));
  salvarBackupLocal(backupAtual);
  return res.json({ ok: true, gerouMulta: false });
}

app.delete('/api/agendamentos/:id', cancelarAgendamento);
app.delete('/agendamentos/:id', cancelarAgendamento);

app.get('/availability', async (req: Request, res: Response) => {
  const { date, duration } = req.query as Record<string, string>;
  const durMin = Number(duration) || 30;
  const base = [
    '09:00', '09:30', '10:00', '10:30', '11:00', '11:30',
    '13:00', '13:30', '14:00', '14:30', '15:00', '15:30',
    '16:00', '16:30', '17:00', '17:30', '18:00', '18:30',
  ];
  if (!date) return res.json(base);

  const todos = await obterTodosAgendamentosUnificados();
  const doDia = todos.filter((a) => a.status !== 'CANCELADO' && a.status !== 'NO_SHOW' && a.data === date);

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
  console.log(`Servidor rodando com sucesso na porta ${PORT}`);
  garantirCatalogoNoBanco().catch((err) =>
    console.warn('Aviso no catálogo inicial:', err)
  );
});

server.on('error', (err: any) => {
  console.error('Erro ao iniciar servidor:', err);
});

setInterval(() => {}, 1 << 30);