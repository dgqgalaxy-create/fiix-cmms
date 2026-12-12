import fs from 'fs';
import os from 'os';
import path from 'path';
import { fetchAllImportTabs, recordsToCsv } from './googleSheetsClient';
import { processCsvImportFiles, formatImportResultsMessage, type CsvImportResults } from './runCsvImport';
import { logImportAudit } from './importAuditLog';
import { setImportProgress, resetImportProgress } from './importProgress';
import { endImportGuard, isImportCancelled, throwIfCancelled, type ImportCancelledError } from './importCancel';
import { endImportJob } from './maintenance';

const importTmpDir = path.join(os.tmpdir(), 'manvik-csv-import');

export type SheetsImportOutcome = {
  ok: boolean;
  cancelled: boolean;
  message: string;
  results?: CsvImportResults;
};

/**
 * Importa las 7 pestañas mapeadas desde Google Sheets (+ fotos de Drive) con el mismo motor que
 * los CSV. Lo usan el botón «Importar Sheets» y la importación programada.
 *
 * Quien llama ya obtuvo el candado (tryStartImportJob) y el tope de tiempo (startImportGuard);
 * aquí se liberan siempre al terminar. El avance se publica en GET /dev/import-progress.
 */
export async function runSheetsImportJob(opts: {
  userId: string | null;
  useGoogleDrive: boolean;
  skipAssets: boolean;
  signal: AbortSignal;
  scheduled?: boolean;
}): Promise<SheetsImportOutcome> {
  const tempPaths: string[] = [];
  try {
    resetImportProgress();
    setImportProgress('sheets', 5, 'Leyendo pestañas de Google Sheets…');
    throwIfCancelled(opts.signal);
    fs.mkdirSync(importTmpDir, { recursive: true });
    const tabs = await fetchAllImportTabs();
    throwIfCancelled(opts.signal);
    const nonEmpty = tabs.filter((t) => t.records.length > 0);
    if (nonEmpty.length === 0) {
      const message = 'Hojas vacías o sin filas';
      setImportProgress('error', 0, message, { active: false, finishedAt: new Date().toISOString() });
      await logImportAudit({
        source: 'sheets',
        userId: opts.userId,
        errorMessage: message,
        useGoogleDrive: opts.useGoogleDrive,
        scheduled: opts.scheduled,
      });
      return { ok: false, cancelled: false, message };
    }
    setImportProgress('sheets', 15, `Sheets leídos (${nonEmpty.length} pestañas). Preparando import…`);
    const files = nonEmpty.map((tab) => {
      const csv = recordsToCsv(tab.records);
      const originalname = `Items - ${tab.filenameToken}.csv`;
      const tempPath = path.join(
        importTmpDir,
        `sheets-${Date.now()}-${Math.round(Math.random() * 1e9)}-${tab.filenameToken.replace(/\s+/g, '_')}.csv`
      );
      fs.writeFileSync(tempPath, csv, 'utf8');
      tempPaths.push(tempPath);
      return { originalname, path: tempPath };
    });

    const results = await processCsvImportFiles(files, {
      includeLocalPhotoFolders: true,
      useGoogleDrive: opts.useGoogleDrive,
      skipAssets: opts.skipAssets,
      signal: opts.signal,
    });

    const sheetsMeta = tabs.map((t) => ({
      sheetTitle: t.sheetTitle,
      rows: t.records.length,
    }));
    await logImportAudit({
      source: 'sheets',
      userId: opts.userId,
      results,
      useGoogleDrive: opts.useGoogleDrive,
      sheets: sheetsMeta,
      scheduled: opts.scheduled,
    });

    setImportProgress('done', 100, 'Importación terminada', {
      active: false,
      result: results,
      finishedAt: new Date().toISOString(),
    });
    return {
      ok: true,
      cancelled: false,
      message: formatImportResultsMessage(results, 'Google Sheets importados'),
      results,
    };
  } catch (error: any) {
    const cancelled = isImportCancelled(error);
    const msg = String(error?.message || error);
    setImportProgress('error', 0, msg || 'Error en importación', {
      active: false,
      finishedAt: new Date().toISOString(),
    });
    await logImportAudit({
      source: 'sheets',
      userId: opts.userId,
      errorMessage: msg,
      useGoogleDrive: opts.useGoogleDrive,
      scheduled: opts.scheduled,
    });
    if (cancelled) {
      console.log(`[Import] Sheets detenida (${(error as ImportCancelledError).reason}): ${msg}`);
    } else {
      console.error('Sheets import error:', error);
    }
    return { ok: false, cancelled, message: msg || 'Error en importación' };
  } finally {
    await endImportJob();
    endImportGuard();
    for (const p of tempPaths) {
      try {
        fs.unlinkSync(p);
      } catch {
        /* ignore */
      }
    }
  }
}
