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
import { runPlanGeneration } from './pmGenerator';
import { runLatePurchaseCheck } from './purchaseInsights';
import { runWarrantyCheck } from './warrantyInsights';
import { runPlanningChecks } from './planningForecast';
import { runWeeklyInventoryReview, runWeeklyLowStockSummary } from './weeklyInventoryDigest';
import { isFeatureEnabled } from './features';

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
    if (!(await isFeatureEnabled('checklists'))) return;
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

  // Lunes 8:30: revisión de inventario (al Administrador, si hay algo que corregir) y resumen de
  // stock bajo con los borradores de OC que se pueden armar (a quien gestiona compras).
  cron.schedule('30 8 * * 1', async () => {
    if ((await getSharedMaintenanceState()).active) return;
    try {
      // Módulos apagados en Configuración → Características: sin avisos de inventario ni de compras.
      if (!(await isFeatureEnabled('inventory'))) return;
      const review = await runWeeklyInventoryReview();
      const lowStock = (await isFeatureEnabled('purchases')) ? await runWeeklyLowStockSummary() : 0;
      if (review || lowStock) console.log(`Weekly inventory notices: review ${review}, low stock ${lowStock}`);
    } catch (error) {
      console.error('Error in weekly inventory digest:', error);
    }
  }, { timezone: CHECKLIST_TZ });

  // Compras atrasadas (8:40): avisa una vez por compra cuando pasa su fecha esperada.
  cron.schedule('40 8 * * *', async () => {
    if ((await getSharedMaintenanceState()).active) return;
    try {
      if (!(await isFeatureEnabled('purchases'))) return;
      const notified = await runLatePurchaseCheck();
      if (notified) console.log(`Late purchase orders notified: ${notified}`);
    } catch (error) {
      console.error('Error in late purchase check:', error);
    }
  }, { timezone: CHECKLIST_TZ });

  // Garantías por vencer (8:45): avisa 30 días antes, una vez por fecha de garantía.
  cron.schedule('45 8 * * *', async () => {
    if ((await getSharedMaintenanceState()).active) return;
    try {
      if (!(await isFeatureEnabled('assets'))) return;
      const notified = await runWarrantyCheck();
      if (notified) console.log(`Warranty notices sent: ${notified}`);
    } catch (error) {
      console.error('Error in warranty check:', error);
    }
  }, { timezone: CHECKLIST_TZ });

  // Planeación (8:50): turnos sin técnico y repuestos que no alcanzan para los preventivos
  // de los próximos 7 días. Cada aviso se manda una sola vez.
  cron.schedule('50 8 * * *', async () => {
    if ((await getSharedMaintenanceState()).active) return;
    try {
      const sent = await runPlanningChecks(new Date(), {
        coverage: await isFeatureEnabled('roster'),
        parts: await isFeatureEnabled('inventory'),
      });
      if (sent.coverage || sent.parts) console.log(`Planning notices: coverage ${sent.coverage}, parts ${sent.parts}`);
    } catch (error) {
      console.error('Error in planning check:', error);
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
      if (!(await isFeatureEnabled('notes'))) return;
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
    isFeatureEnabled('checklists')
      .then((enabled) => (enabled ? runChecklistNonComplianceClose() : { closed: 0, createdMissing: false }))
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
    const generated = await runPlanGeneration();
    if (generated) console.log(`Preventivos generados hoy: ${generated}`);
  } catch (error) {
    console.error('Error generating maintenance orders:', error);
  }
};
