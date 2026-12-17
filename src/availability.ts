import { PrismaClient, AppointmentStatus } from '@prisma/client';

const prisma = new PrismaClient();

const HORARIOS_PADRAO = [
  '09:00', '09:30', '10:00', '10:30', '11:00', '11:30',
  '13:00', '13:30', '14:00', '14:30', '15:00', '15:30',
  '16:00', '16:30', '17:00', '17:30', '18:00', '18:30',
];

function horaParaMinutos(hhmm: string): number {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export async function getAvailableSlots(
  barberId: string,
  serviceId: string,
  date: string
): Promise<string[]> {
  if (!date) return HORARIOS_PADRAO;

  const [barber, service] = await Promise.all([
    prisma.user.findUnique({ where: { id: barberId } }),
    prisma.service.findUnique({ where: { id: serviceId } }),
  ]);

  const durMin = Number(service?.durationMin) || 30;
  const shopId = barber?.shopId || service?.shopId || undefined;

  const appointments = await prisma.appointment.findMany({
    where: {
      ...(shopId ? { shopId } : {}),
      status: AppointmentStatus.CONFIRMED,
    },
    include: { service: true },
  });

  const ocupadosDoDia = appointments
    .map((a) => {
      const inicio = new Date(a.startTime);
      const fim = new Date(a.endTime);
      const isoDate = inicio.toISOString().split('T')[0];
      const horaStr = `${String(inicio.getUTCHours()).padStart(2, '0')}:${String(
        inicio.getUTCMinutes()
      ).padStart(2, '0')}`;
      const duracao = Math.max(10, Math.round((fim.getTime() - inicio.getTime()) / 60000));
      return { data: isoDate, horario: horaStr, duracao };
    })
    .filter((item) => item.data === date);

  return HORARIOS_PADRAO.filter((horario) => {
    const iniNovo = horaParaMinutos(horario);
    const fimNovo = iniNovo + durMin;

    return (
      fimNovo <= horaParaMinutos('19:00') &&
      !ocupadosDoDia.some((oc) => {
        const iniEx = horaParaMinutos(oc.horario);
        const fimEx = iniEx + (oc.duracao || 30);
        return iniNovo < fimEx && fimNovo > iniEx;
      })
    );
  });
}