import cron from 'node-cron';
import { PrismaClient, AppointmentStatus } from '@prisma/client';

const prisma = new PrismaClient();

export const startReminderCron = () => {
  cron.schedule('*/5 * * * *', async () => {
    try {
      const now = new Date();
      const inOneHour = new Date(now.getTime() + 60 * 60000);

      const upcomingAppointments = await prisma.appointment.findMany({
        where: {
          status: AppointmentStatus.CONFIRMED,
          startTime: {
            gte: now,
            lte: inOneHour,
          },
        },
        include: {
          service: true,
          shop: true,
        },
      });

      for (const app of upcomingAppointments) {
        const time = new Date(app.startTime).toISOString().slice(11, 16);
        const nomeServico = app.service?.name || 'Serviço';
        const nomeLoja = app.shop?.name || 'Barbearia';

        console.log('\n🔔 [LEMBRETE DISPARADO]');
        console.log(`🏪 Loja: ${nomeLoja}`);
        console.log(`📱 Enviando mensagem para: ${app.clientPhone}`);
        console.log(`💬 "Olá, ${app.clientName}! Seu agendamento para ${nomeServico} na ${nomeLoja} está confirmado para hoje às ${time}."\n`);
      }
    } catch (error) {
      console.error('Erro ao processar lembretes:', error);
    }
  });

  console.log('⏰ Serviço de lembretes automáticos ativado (checagem a cada 5 min)');
};