import { getSharedMaintenanceState } from './maintenance';
import cron from 'node-cron';
import prisma from '../config/prisma';
import { evaluateOpenWorkOrders, silentBackfillSlaEvents } from '../services/SlaService';
import { emitRefresh } from './socket';
import { scheduleAutomaticBackup, scheduledRestoreCheck, checkBackupFreshness } from './backupMonitor';
import { runDbSelfCheck } from './dbHealthCheck';
import { scheduleSheetsImport } from './sheetsImportSchedule';
import { CHECKLIST_TZ } from './checklistReminder';
import { runChecklistNonComplianceClose } from './checklistNonCompliance';
import { runNotesReminders } from './notesReminders';
import { pruneLoginEvents } from './loginEvents';
import { pruneErrorEvents } from './errorMonitor';

// This cron job will run every day at 00:01
export const initCronJobs = () => {
  cron.schedule('1 0 * * *', async () => {
    if ((await getSharedMaintenanceState()).active) return;
    console.log('Running daily preventative maintenance check...');
    await checkAndGenerateMaintenanceOrders();
  }, { timezone: CHECKLIST_TZ });

  // Autocierre: checklists no enviados del día anterior → Incumplimiento (00:05 MX)
  cron.schedule('5 0 * * *', async () => {
    if ((await getSharedMaintenanceState()).active) return;
    console.log('Running checklist non-compliance close...');
    try {
      const result = await runChecklistNonComplianceClose();
      console.log(
        `Checklist non-compliance: closed=${result.closed}, createdMissing=${result.createdMissing}`
      );
    } catch (error) {
      console.error('Error in checklist non-compliance close:', error);
    }
  }, { timezone: CHECKLIST_TZ });

  // Respaldo automático (BD + uploads) con la frecuencia, carpeta y días a conservar elegidos en
  // Opciones de Desarrollador → Respaldo del servidor (por omisión diario 2:15, 7 días) y copia
  // de seguridad en otro disco si está activada. Avisa si falla.
  scheduleAutomaticBackup();
  // Importación programada de Google Sheets (si está activada en Opciones de Desarrollador).
  void scheduleSheetsImport().catch((error) =>
    console.error('[Sheets] No se pudo programar la importación automática:', error)
  );

  // Bitácora de inicios de sesión (180 días) y errores viejos (4:20 AM).
  cron.schedule('20 4 * * *', async () => {
    try {
      const removed = await pruneLoginEvents();
      if (removed) console.log(`Login events pruned: ${removed}`);
      const errorsRemoved = await pruneErrorEvents();
      if (errorsRemoved) console.log(`Error events pruned: ${errorsRemoved}`);
    } catch (error) {
      console.error('Error pruning login events:', error);
    }
  }, { timezone: CHECKLIST_TZ });

  // Prueba de restauración semanal (domingo 3:30): restaura el respaldo más reciente en una
  // base temporal, comprueba que tiene datos y la borra. Nunca toca la base en uso.
  cron.schedule('30 3 * * 0', async () => {
    if ((await getSharedMaintenanceState()).active) return;
    try {
      await scheduledRestoreCheck();
    } catch (error) {
      console.error('Error in scheduled restore check:', error);
    }
  }, { timezone: CHECKLIST_TZ });

  // Vigilancia de respaldos (9:10): avisa una vez al día si están atrasados o fallando.
  cron.schedule('10 9 * * *', async () => {
    try {
      await checkBackupFreshness();
    } catch (error) {
      console.error('Error in backup freshness check:', error);
    }
  }, { timezone: CHECKLIST_TZ });

  // Autocomprobación de Postgres cada 5 min
  cron.schedule('*/5 * * * *', async () => {
    if ((await getSharedMaintenanceState()).active) return;
    try {
      await runDbSelfCheck();
    } catch (error) {
      console.error('Error in DB self-check:', error);
    }
  });


  // Recordatorios de notas personales y pendientes operativos (in-app + push)
  cron.schedule('*/5 * * * *', async () => {
    if ((await getSharedMaintenanceState()).active) return;
    try {
      const result = await runNotesReminders();
      if (result.notes > 0 || result.tasks > 0) {
        console.log(`Notes reminders: notes=${result.notes}, tasks=${result.tasks}`);
      }
    } catch (error) {
      console.error('Error in notes reminders:', error);
    }
  });

  // SLA reminders / escalations every 15 minutes (con digest si hay muchos)
  cron.schedule('*/15 * * * *', async () => {
    if ((await getSharedMaintenanceState()).active) return;
    console.log('Running SLA evaluation...');
    try {
      const result = await evaluateOpenWorkOrders({ mode: 'notify' });
      console.log(
        `SLA check done. Open WOs: ${result.checked}, events: ${result.emitted}, messages: ${result.notified}`
      );
    } catch (error) {
      console.error('Error evaluating SLA:', error);
    }
  });

  // For development and testing, run PM once immediately on startup
  setTimeout(() => {
    console.log('Running initial PM check on startup...');
    checkAndGenerateMaintenanceOrders();
  }, 5000);

  setTimeout(() => {
    console.log('Running silent SLA backfill on startup...');
    silentBackfillSlaEvents()
      .then((result) => {
        console.log(
          `Silent SLA backfill done. Open WOs: ${result.checked}, events recorded: ${result.emitted}`
        );
      })
      .catch((error) => console.error('Error in silent SLA backfill:', error));
  }, 8000);

  // Arranque: catch-up de incumplimientos si el server estuvo apagado a medianoche
  setTimeout(() => {
    console.log('Running checklist non-compliance catch-up on startup...');
    runChecklistNonComplianceClose()
      .then((result) => {
        console.log(
          `Checklist non-compliance catch-up: closed=${result.closed}, createdMissing=${result.createdMissing}`
        );
      })
      .catch((error) => console.error('Error in checklist non-compliance catch-up:', error));
  }, 10000);
};

export const checkAndGenerateMaintenanceOrders = async () => {
    if ((await getSharedMaintenanceState()).active) return;
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Find active plans where today >= (next_due_date - days_in_advance)
    const activePlans = await prisma.maintenancePlan.findMany({
      where: {
        is_active: true
      },
      include: {
        required_items: {
          include: { item: true }
        }
      }
    });

    // Filtramos en memoria para facilidad con fechas
    for (const plan of activePlans) {
      const triggerDate = new Date(plan.next_due_date);
      triggerDate.setDate(triggerDate.getDate() - plan.days_in_advance);
      triggerDate.setHours(0, 0, 0, 0);

      if (today.getTime() >= triggerDate.getTime()) {
        console.log(`Triggering PM Plan: ${plan.title}`);

        // Primero verificamos si ya existe una orden generada para esta fecha
        // para evitar crear múltiples órdenes si el cron corre varias veces.
        // Asumimos que si hay una orden generada en los últimos `days_in_advance` días, ya se disparó.
        const recentOrder = await prisma.workOrder.findFirst({
          where: {
            maintenance_plan_id: plan.id,
            created_at: {
              gte: triggerDate
            }
          }
        });

        if (recentOrder) {
          console.log(`Plan ${plan.id} already triggered recently. Skipping.`);
          continue;
        }

        // Crear la descripción con los repuestos
        let desc = plan.description ? plan.description + '\n\n' : '';
        if (plan.required_items.length > 0) {
          desc += '--- REPUESTOS REQUERIDOS ---\n';
          plan.required_items.forEach(req => {
            desc += `- ${req.quantity_required} x [${req.item.internal_code}] ${req.item.name}\n`;
          });
        }

        // We need an admin user to set as creator. We'll find the first admin.
        const systemAdmin = await prisma.user.findFirst({
          where: { role: 'ADMINISTRADOR' }
        });

        if (!systemAdmin) {
          console.error('No admin found to create the automatic WO.');
          continue;
        }

        // Create the Work Order
        await prisma.workOrder.create({
          data: {
            title: `[PREVENTIVO] ${plan.title}`,
            description: desc,
            asset_id: plan.asset_id,
            priority: 'NORMAL',
            maintenance_type: 'PREVENTIVO',
            status: 'PENDIENTE',
            created_by_id: systemAdmin.id,
            maintenance_plan_id: plan.id,
            estimated_hours: plan.estimated_hours ?? null
          }
        });

        // Update the plan's next_due_date
        let next_due_date = new Date(plan.next_due_date);
        if (plan.frequency_type === 'DIAS') next_due_date.setDate(next_due_date.getDate() + plan.frequency_value);
        else if (plan.frequency_type === 'SEMANAS') next_due_date.setDate(next_due_date.getDate() + (plan.frequency_value * 7));
        else if (plan.frequency_type === 'MESES') next_due_date.setMonth(next_due_date.getMonth() + plan.frequency_value);
        else if (plan.frequency_type === 'ANUAL') next_due_date.setFullYear(next_due_date.getFullYear() + plan.frequency_value);

        await prisma.maintenancePlan.update({
          where: { id: plan.id },
          data: {
            last_triggered_at: new Date(),
            next_due_date
          }
        });

        emitRefresh('refresh_work_orders');
        emitRefresh('refresh_maintenance');
        console.log(`Successfully generated WO for PM Plan: ${plan.title}`);
      }
    }
  } catch (error) {
    console.error('Error generating maintenance orders:', error);
  }
};
