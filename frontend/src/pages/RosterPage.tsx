import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Calendar, dateFnsLocalizer } from 'react-big-calendar';
import type { Event } from 'react-big-calendar';
import withDragAndDrop from 'react-big-calendar/lib/addons/dragAndDrop';
import { format } from 'date-fns/format';
import { parse } from 'date-fns/parse';
import { startOfWeek } from 'date-fns/startOfWeek';
import { getDay } from 'date-fns/getDay';
import { es } from 'date-fns/locale/es';
import { enGB } from 'date-fns/locale/en-GB';
import { dateFnsLocale, uiLanguage } from '../i18n/locale';
import 'react-big-calendar/lib/css/react-big-calendar.css';
import 'react-big-calendar/lib/addons/dragAndDrop/styles.css';
import { useAuth } from '../context/AuthContext';
import { latestPattern } from '../utils/personnelRoster';
import { getRoster, assignPattern, removePattern, addException, removeException, importRosterCalendar } from '../api/roster';
import { RosterWeeklySummaryModal } from '../components/RosterWeeklySummaryModal';
import { RosterMatrix, type RosterMatrixDay } from '../components/RosterMatrix';
import { rosterEventColor } from '../utils/rosterVisuals';
import type { TechnicianPattern, TechnicianException, TechnicianShift, RosterResponse, RosterImportSummary } from '../api/roster';
import { startOfMonth, endOfMonth, differenceInDays, addDays } from 'date-fns';
import { Trash2, UserPlus, BarChart3, Calendar as CalendarIcon, Clock, AlertCircle, X, Printer, FileSpreadsheet, Loader2 } from 'lucide-react';
import { useSocketRefresh } from '../hooks/useSocketRefresh';
import { SearchableSelect } from '../components/ui/SearchableSelect';
import { InfoTip } from '../components/common/InfoTip';
import { RosterCoverageBanner } from '../components/roster/RosterCoverageBanner';

import { RosterHoursModal, type HoursAssignment } from '../components/RosterHoursModal';
import { notify, confirmAction } from '../utils/feedback';
import { asApiError } from '../utils/apiError';

const locales = { 'es': es, 'en': enGB };
const localizer = dateFnsLocalizer({ format, parse, startOfWeek, getDay, locales });
// Cast is needed because vite/rollup export handling of this HOC can be tricky
const withDragAndDropRaw = withDragAndDrop as any;
const DnDCalendar = (withDragAndDropRaw.default ? withDragAndDropRaw.default(Calendar) : withDragAndDropRaw(Calendar)) as React.ComponentType<any>;

interface RosterEvent extends Event {
  id: string;
  title: string;
  isException: boolean;
  exceptionId?: string;
  user_id: string;
  shiftTitle: string;
  shiftCode?: string;
  hoursLabel?: string;
  dateStr: string;
}

const EXCEPTION_TYPES = [
  { type: 'FALTA', label: 'Falta', color: 'bg-rose-500', short: 'F' },
  { type: 'VACACIONES', label: 'Vacaciones', short: 'V', color: 'bg-emerald-500 hover:bg-emerald-600' },
  { type: 'PERMISO_SG', label: 'Permiso S/G', short: 'PSG', color: 'bg-amber-500 hover:bg-amber-600' },
  { type: 'PERMISO_CG', label: 'Permiso C/G', short: 'PCG', color: 'bg-indigo-500 hover:bg-indigo-600' },
  { type: 'TIEMPO_EXTRA', label: 'Tiempo Extra', short: 'TE', color: 'bg-cyan-500 hover:bg-cyan-600' },
  { type: 'TIEMPO_POR_TIEMPO', label: 'Tiempo por Tiempo', short: 'TxT', color: 'bg-teal-500 hover:bg-teal-600' },
  { type: 'FESTIVO', label: 'Día Festivo', short: 'DF', color: 'bg-fuchsia-500 hover:bg-fuchsia-600' },
];

/** Códigos de turno importados del calendario Excel (color → hex para eventPropGetter). */
const SHIFT_TYPES = [
  { code: 'D', label: 'Turno Día', short: 'D', color: '#3b82f6' },
  { code: 'N', label: 'Turno Noche', short: 'N', color: '#1e3a8a' },
  { code: 'M', label: 'Turno Mixto', short: 'M', color: '#0284c7' },
  { code: 'D_TE', label: 'Día + T. Extra', short: 'D+TE', color: '#2563eb' },
  { code: 'N_TE', label: 'Noche + T. Extra', short: 'N+TE', color: '#1d4ed8' },
  { code: 'TE', label: 'Tiempo Extra', short: 'TE', color: '#06b6d4' },
  { code: 'TXT', label: 'Tiempo por Tiempo', short: 'TxT', color: '#14b8a6' },
  { code: 'V', label: 'Vacaciones', short: 'V', color: '#10b981' },
  { code: 'I', label: 'Incapacidad', short: 'I', color: '#8b5cf6' },
  { code: 'F', label: 'Falta', short: 'F', color: '#ef4444' },
  { code: 'PSG', label: 'Permiso S/G Sueldo', short: 'PSG', color: '#f59e0b' },
  { code: 'X', label: 'Baja', short: 'X', color: '#64748b' },
  { code: 'CURSO', label: 'Curso', short: 'CURSO', color: '#6366f1' },
];

export const RosterPage = () => {
  const { hasPermission, user } = useAuth();
  const canManageShifts = hasPermission('MANAGE_SHIFTS');
  const isAdmin = user?.role === 'ADMINISTRADOR';
  const isGestor = user?.role === 'GESTIONADOR';
  const isTecnico = user?.role === 'TECNICO';
  const canFilterByPerson = isAdmin || isGestor;
  const [hoursAssignment, setHoursAssignment] = useState<HoursAssignment | null>(null);
  const [assignmentDate, setAssignmentDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [data, setData] = useState<RosterResponse | null>(null);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [loading, setLoading] = useState(false);
  const [showPatternModal, setShowPatternModal] = useState(false);
  const [showWeeklySummary, setShowWeeklySummary] = useState(false);
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);
  const [personFilter, setPersonFilter] = useState('ALL');
  /** Vista por defecto: semana (matriz). Mes = calendario clásico completo. */
  const [viewMode, setViewMode] = useState<'week' | 'month'>('week');
  
  const [selectedUser, setSelectedUser] = useState('');
  const [selectedPattern, setSelectedPattern] = useState('4X4_ROTATORIO');
  const [patternStartDate, setPatternStartDate] = useState(format(new Date(), 'yyyy-MM-dd'));

  /** Patrón que ya tiene la persona seleccionada (si lo hay). */
  const selectedPersonPattern = data && selectedUser ? latestPattern(data.patterns, selectedUser) : null;

  /** Al elegir la persona, precarga su patrón actual para poder editarlo desde aquí. */
  const handleSelectPatternUser = (userId: string) => {
    setSelectedUser(userId);
    const existing = data ? latestPattern(data.patterns, userId) : null;
    if (existing) {
      setSelectedPattern(existing.pattern_type);
      setPatternStartDate(existing.start_date.slice(0, 10));
    } else {
      setSelectedPattern('4X4_ROTATORIO');
      setPatternStartDate(format(new Date(), 'yyyy-MM-dd'));
    }
  };

  const [draggedException, setDraggedException] = useState<{ type: string, user_id: string } | null>(null);

  const [showImportModal, setShowImportModal] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importCreateMissing, setImportCreateMissing] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<RosterImportSummary | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const fetchData = async (background = false) => {
    if (!background) setLoading(true);
    try {
      const start = format(startOfMonth(currentDate), 'yyyy-MM-dd');
      const end = format(endOfMonth(currentDate), 'yyyy-MM-dd');
      const res = await getRoster(start, end);
      setData(res);
    } catch (error) {
      console.error(error);
    } finally {
      if (!background) setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [currentDate]);

  useSocketRefresh(['refresh_roster', 'refresh_users'], () => { void fetchData(true); });

  const activeTechnicians = (data?.technicians || []).filter(person => person.is_active);

  const handleAssignPattern = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTechnicians.some(person => person.id === selectedUser) || !selectedPattern || !patternStartDate) return;
    
    await assignPattern({
      user_id: selectedUser,
      pattern_type: selectedPattern,
      start_date: patternStartDate
    });
    
    setShowPatternModal(false);
    fetchData();
  };

  /** Quita el patrón del todo (los turnos explícitos e incidencias se conservan). */
  const handleRemovePattern = async () => {
    if (!selectedUser) return;
    if (!(await confirmAction('¿Quitar el patrón de turno de esta persona? Los turnos explícitos e incidencias se conservan.'))) return;
    try {
      await removePattern(selectedUser);
      setShowPatternModal(false);
      fetchData();
    } catch (err) {
      console.error(err);
      notify('No se pudo quitar el patrón. Intenta de nuevo.');
    }
  };

  const handleImport = async () => {
    if (!importFile) return;
    setImporting(true);
    setImportError(null);
    setImportResult(null);
    try {
      const res = await importRosterCalendar(importFile, importCreateMissing);
      setImportResult(res.summary);
      setImportFile(null);
      fetchData();
    } catch (caught) {
      const err = asApiError(caught);
      setImportError(err?.response?.data?.message || 'Error al importar el calendario de turnos.');
    } finally {
      setImporting(false);
    }
  };

  const openImportModal = () => {
    setImportResult(null);
    setImportError(null);
    setImportFile(null);
    setImportCreateMissing(true);
    setShowImportModal(true);
  };

  const handleDropFromOutside = useCallback(
    ({ start }: { start: Date, end: Date, allDay?: boolean }) => {
      if (!draggedException || !data?.technicians.some(person => person.id === draggedException.user_id && person.is_active)) return;

      const dateStr = format(start, 'yyyy-MM-dd');
      if (['TIEMPO_EXTRA', 'TIEMPO_POR_TIEMPO'].includes(draggedException.type)) {
        setHoursAssignment({ user_id: draggedException.user_id, date: dateStr, exception_type: draggedException.type });
        setDraggedException(null);
        return;
      }
      
      addException({
        user_id: draggedException.user_id,
        date: dateStr,
        exception_type: draggedException.type,
      }).then(() => {
        fetchData();
      }).catch(console.error);

      setDraggedException(null);
    },
    [draggedException, data]
  );

  const handleSelectEvent = async (event: RosterEvent) => {
    if (!canManageShifts) return;
    if (event.isException) {
      if ((await confirmAction(`¿Deseas eliminar la incidencia '${event.shiftTitle}' de ${event.title.split(' - ')[0]} para regresar al turno regular?`))) {
        removeException(event.exceptionId!).then(() => fetchData());
      }
    }
  };

  const events = useMemo(() => {
    if (!data) return [];
    const _events: RosterEvent[] = [];
    
    // We render for a slightly wider range to cover the visible calendar grid
    const calStart = addDays(startOfMonth(currentDate), -7);
    const calEnd = addDays(endOfMonth(currentDate), 7);

    // Mapas de búsqueda O(1) por "user_id|fecha"
    const shiftMap = new Map<string, TechnicianShift>();
    (data.shifts || []).forEach((s) => {
      shiftMap.set(`${s.user_id}|${s.date.split('T')[0]}`, s);
    });
    const exceptionMap = new Map<string, TechnicianException[]>();
    (data.exceptions || []).forEach((e) => {
      const key = `${e.user_id}|${e.date.split('T')[0]}`;
      if (!exceptionMap.has(key)) exceptionMap.set(key, []);
      exceptionMap.get(key)!.push(e);
    });
    const patternMap = new Map<string, TechnicianPattern>();
    (data.patterns || []).forEach((p) => patternMap.set(p.user_id, p));

    // Filtro de personal: el técnico ve solo su propio horario; admin/gestión
    // ven todos o solo la persona seleccionada en el desplegable.
    const myId = user?.userId || user?.id || '';
    const myName = (user?.name || '').trim().toLowerCase();
    let visibleIds: Set<string> | null = null; // null = todo el personal
    if (isTecnico) {
      visibleIds = new Set(
        data.technicians
          .filter((t) => t.id === myId || (myName && (t.name || '').toLowerCase() === myName))
          .map((t) => t.id)
      );
    } else if (personFilter !== 'ALL') {
      visibleIds = new Set([personFilter]);
    }
    
    let curr = new Date(calStart);
    while (curr <= calEnd) {
      const currStr = format(curr, 'yyyy-MM-dd');
      
      data.technicians.forEach(tech => {
        if (visibleIds && !visibleIds.has(tech.id)) return;
        const shortName = tech.name.split(' ')[0];

        const dayExceptions = exceptionMap.get(`${tech.id}|${currStr}`) || [];
        const timedExceptions = dayExceptions.filter(exc => ['TIEMPO_EXTRA', 'TIEMPO_POR_TIEMPO'].includes(exc.exception_type));
        for (const exc of timedExceptions) {
          const label = exc.exception_type === 'TIEMPO_EXTRA' ? 'TE' : 'TxT';
          const hoursLabel = exc.start_time && exc.end_time ? `${exc.start_time}–${exc.end_time}${exc.end_time < exc.start_time ? ' (+1 día)' : ''}` : 'Horas sin registrar';
          _events.push({ id: `exc-${exc.id}`, isException: true, exceptionId: exc.id, user_id: tech.id,
            shiftTitle: exc.exception_type, title: `${shortName} [${label}] ${hoursLabel}`, hoursLabel,
            start: new Date(curr), end: new Date(curr), allDay: true, dateStr: currStr });
        }
        // 1) Turno explícito importado desde Excel (prioridad sobre patrón e incidencias)
        const shift = shiftMap.get(`${tech.id}|${currStr}`);
        if (shift) {
          const typeInfo = SHIFT_TYPES.find(t => t.code === shift.shift_code);
          _events.push({
            id: `shift-${shift.id}`,
            isException: false,
            user_id: tech.id,
            shiftCode: shift.shift_code,
            shiftTitle: typeInfo?.label || shift.shift_code,
            title: shortName,
            start: new Date(curr),
            end: new Date(curr),
            allDay: true,
            dateStr: currStr,
          });
          return;
        }

        const pattern = patternMap.get(tech.id);
        const userExceptions = dayExceptions.filter(exc => !timedExceptions.includes(exc));
        if (userExceptions.length > 0) {
          userExceptions.forEach(exc => {
            const eType = EXCEPTION_TYPES.find(t => t.type === exc.exception_type);
            _events.push({
              id: `exc-${exc.id}`,
              isException: true,
              exceptionId: exc.id,
              user_id: exc.user_id,
              shiftTitle: exc.exception_type,
              title: `${shortName} [${eType?.short || exc.exception_type}]`,
              start: new Date(curr),
              end: new Date(curr),
              allDay: true,
              dateStr: currStr,
            });
          });
          return;
        }

        if (!pattern) return;
        const [yyyy, mm, dd] = pattern.start_date.split('T')[0].split('-');
        const patternStart = new Date(Number(yyyy), Number(mm) - 1, Number(dd));
        const daysDiff = differenceInDays(curr, patternStart);
        if (daysDiff < 0) return;

        let shiftTitle = '';
        if (pattern.pattern_type === 'MIXTO') {
           const dayOfWeek = getDay(curr); // 0 = Sunday, 1 = Monday
           if (dayOfWeek >= 1 && dayOfWeek <= 5) shiftTitle = 'Mixto (L-V)';
           else if (dayOfWeek === 6) shiftTitle = 'Mixto (Sáb)';
           else { shiftTitle = 'Descanso'; }
        } else if (pattern.pattern_type === '4X4_ROTATORIO') {
           const cycleDay = daysDiff % 8;
           if (cycleDay === 0 || cycleDay === 1) shiftTitle = 'Día';
           else if (cycleDay === 2 || cycleDay === 3) shiftTitle = 'Noche';
           else { shiftTitle = 'Descanso'; }
        } else if (pattern.pattern_type === '4X4_FIJO') {
           const cycleDay = daysDiff % 8;
           if (cycleDay >= 0 && cycleDay <= 3) shiftTitle = 'Día';
           else { shiftTitle = 'Descanso'; }
        }
        
        _events.push({
          id: `pattern-${pattern.user_id}-${currStr}`,
          isException: false,
          user_id: pattern.user_id,
          shiftTitle: shiftTitle,
          title: shortName,
          start: new Date(curr),
          end: new Date(curr),
          allDay: true,
          dateStr: currStr,
        });
      });
      
      curr = addDays(curr, 1);
    }
    return _events;
  }, [data, currentDate, user, isTecnico, personFilter]);

  const holidays = data?.holidays;
  const dayPropGetter = useCallback((date: Date) => {
    let className = '';
    
    // Highlight weekends
    if (date.getDay() === 0 || date.getDay() === 6) {
      className += ' bg-slate-50 dark:bg-slate-800/30';
    }

    if (holidays) {
      const isHoliday = holidays.some(h => h.date.split('T')[0] === format(date, 'yyyy-MM-dd'));
      if (isHoliday) {
        className += ' bg-rose-100 dark:bg-rose-900/40 ring-2 ring-inset ring-rose-400 dark:ring-rose-500';
      }
    }

    return { className };
  }, [holidays]);

  const eventPropGetter = useCallback((event: RosterEvent) => {
    // Un solo lugar define los colores (utils/rosterVisuals) para que el
    // calendario, la matriz y el índice de colores no se desincronicen.
    const bgColor = rosterEventColor(event);

    return {
      style: {
        backgroundColor: bgColor,
        borderColor: bgColor,
        color: 'white',
        fontSize: '0.75rem',
        padding: '2px 4px',
        border: 'none',
        borderRadius: '4px',
      }
    };
  }, []);

  // --- Matriz Personal × Días -------------------------------------------------
  const matrixWeekStart = useMemo(() => startOfWeek(currentDate, { weekStartsOn: 1 }), [currentDate]);

  const matrixDays = useMemo<RosterMatrixDay[]>(() => {
    const todayIso = format(new Date(), 'yyyy-MM-dd');
    return Array.from({ length: 7 }, (_, index) => {
      const date = addDays(matrixWeekStart, index);
      const iso = format(date, 'yyyy-MM-dd');
      const holiday = data?.holidays?.find((h) => h.date.split('T')[0] === iso)?.name;
      const weekday = format(date, 'EEE', { locale: dateFnsLocale() });
      return {
        iso,
        weekday: weekday.charAt(0).toUpperCase() + weekday.slice(1),
        dayNumber: format(date, 'd'),
        isWeekend: getDay(date) === 0 || getDay(date) === 6,
        isToday: iso === todayIso,
        holiday,
      };
    });
  }, [matrixWeekStart, data?.holidays]);

  const matrixWeekLabel = useMemo(() => {
    const end = addDays(matrixWeekStart, 6);
    return `${format(matrixWeekStart, 'd MMM', { locale: dateFnsLocale() })} – ${format(end, 'd MMM yyyy', { locale: dateFnsLocale() })}`;
  }, [matrixWeekStart]);

  /** Mismas reglas de visibilidad que el calendario (técnico ve solo lo suyo). */
  const matrixPeople = useMemo(() => {
    const myId = user?.userId || user?.id || '';
    const myName = (user?.name || '').trim().toLowerCase();
    let list = activeTechnicians;
    if (isTecnico) {
      list = list.filter((person) => person.id === myId || (myName && (person.name || '').toLowerCase() === myName));
    } else if (personFilter !== 'ALL') {
      list = list.filter((person) => person.id === personFilter);
    }
    return list.map((person) => ({ id: person.id, name: person.name, is_active: person.is_active }));
  }, [activeTechnicians, isTecnico, user, personFilter]);

  const handleMatrixDrop = useCallback((personId: string, iso: string) => {
    if (!draggedException) return;
    addException({ user_id: personId, date: iso, exception_type: draggedException.type })
      .then(() => fetchData())
      .catch(console.error);
    setDraggedException(null);
  }, [draggedException, fetchData]);

  /**
   * Atajos del módulo: S = semana, M = mes, H = hoy, ←/→ = semana anterior/siguiente.
   * Se ignoran al escribir en un campo o con un modal abierto.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || target?.isContentEditable) return;
      if (showPatternModal || showImportModal || selectedDay || hoursAssignment || showWeeklySummary) return;

      const key = event.key.toLowerCase();
      if (key === 's') {
        setViewMode('week');
      } else if (key === 'm') {
        setViewMode('month');
      } else if (key === 'h') {
        setCurrentDate(new Date());
      } else if (key === 'arrowleft' || key === 'arrowright') {
        if (viewMode !== 'week') return;
        event.preventDefault();
        setCurrentDate(addDays(matrixWeekStart, key === 'arrowleft' ? -7 : 7));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode, matrixWeekStart, showPatternModal, showImportModal, selectedDay, hoursAssignment, showWeeklySummary]);

  return (
    <div className="h-full flex flex-col space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 md:gap-4 print:hidden">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <CalendarIcon className="text-blue-500 shrink-0" />
            <span className="sm:hidden">Horarios</span>
            <span className="hidden sm:inline">Horarios y Turnos (Roster)</span>
          </h1>
          <p className="flex flex-wrap items-center gap-1.5 text-slate-500 dark:text-slate-400 text-sm"><span className="hidden sm:inline">Gestiona los patrones 4x4 y mixtos, y asigna excepciones arrastrando los bloques.</span><span className="sm:hidden text-xs">Patrones y códigos de turno</span><InfoTip label="Ayuda: patrones y códigos de turno" text="Patrones: Mixto (lun-vie 07:00-16:00, sábado 07:00-12:00), 4x4 fijo (4 días de día y 4 de descanso) y 4x4 rotatorio (2 días, 2 noches y 4 descansos). Códigos: D día, N noche, M mixto, TXT tiempo por tiempo, PSG permiso, V vacaciones, I incapacidad, F falta, X baja." /></p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 md:justify-end">
          {/* Selector de vista: Semana (matriz, por defecto) o Mes (calendario clásico) */}
          <div className="flex overflow-hidden rounded-xl border border-slate-300 text-sm dark:border-slate-600 print:hidden">
            <button
              type="button"
              onClick={() => setViewMode('week')}
              aria-pressed={viewMode === 'week'}
              title="Vista de semana: matriz con todas las personas (atajo: S)"
              className={`px-3 py-2 font-medium transition-colors ${
                viewMode === 'week'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-50 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600'
              }`}
            >
              Semana
            </button>
            <button
              type="button"
              onClick={() => setViewMode('month')}
              aria-pressed={viewMode === 'month'}
              title="Vista de mes: calendario completo (atajo: M)"
              className={`px-3 py-2 font-medium transition-colors ${
                viewMode === 'month'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-50 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600'
              }`}
            >
              Mes
            </button>
          </div>

          {canManageShifts && (
            <button
              onClick={() => setShowWeeklySummary(true)}
              className="bg-teal-600 hover:bg-teal-700 text-white px-3 sm:px-4 py-2 rounded-xl flex items-center gap-2 transition-colors shadow-sm"
              title="Resumen de horas extra, faltas, tiempos y deudas de la semana"
            >
              <BarChart3 size={18} />
              <span className="hidden sm:inline">Resumen semanal</span>
            </button>
          )}

          <button
            onClick={() => window.print()}
            className="bg-white dark:bg-slate-700 hover:bg-slate-50 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 px-3 sm:px-4 py-2 rounded-xl flex items-center gap-2 transition-colors shadow-sm"
          >
            <Printer size={18} />
            <span className="hidden sm:inline">Imprimir / PDF</span>
          </button>

          {canFilterByPerson && (
            <SearchableSelect
              value={personFilter}
              onChange={setPersonFilter}
              options={[
                { value: 'ALL', label: 'Todo el personal' },
                ...(data?.technicians || []).map((t) => ({ value: t.id, label: t.name })),
              ]}
              placeholder="Filtrar personal..."
              className="order-last w-full sm:order-none sm:w-auto"
              inputClassName="w-full sm:min-w-[220px] px-3 py-2 pr-8 border border-slate-300 dark:border-slate-600 rounded-xl bg-white dark:bg-slate-700 text-slate-900 dark:text-white"
            />
          )}

          {isTecnico && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-700/50">
              <Clock size={14} /> Viendo solo tu horario
            </span>
          )}

          {isAdmin && (
            <button
              onClick={openImportModal}
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 sm:px-4 py-2 rounded-xl flex items-center gap-2 transition-colors shadow-sm"
            >
              <FileSpreadsheet size={18} />
              <span className="hidden sm:inline">Importar Calendario</span>
            </button>
          )}

          {isAdmin && (
            <button
              onClick={() => setShowPatternModal(true)}
              className="bg-blue-600 hover:bg-blue-700 text-white px-3 sm:px-4 py-2 rounded-xl flex items-center gap-2 transition-colors shadow-sm"
            >
              <UserPlus size={18} />
              <span className="hidden sm:inline">Asignar / Editar Patrón</span>
            </button>
          )}
        </div>
      </div>

      {!isTecnico && <RosterCoverageBanner />}

      <div className="flex-1 flex flex-col lg:flex-row gap-4 lg:gap-6 min-h-0 lg:min-h-[700px] print:block print:min-h-[auto]">
        {/* Calendar Area */}
        <div className="flex-1 bg-white dark:bg-slate-800 rounded-2xl sm:rounded-3xl p-2 sm:p-6 shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col h-[65dvh] min-h-[420px] lg:h-auto lg:min-h-[700px] print:h-[650px] print:border-none print:shadow-none print:p-0">
          {loading && !data ? (
            <div className="flex-1 flex items-center justify-center">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
            </div>
          ) : viewMode === 'week' ? (
            <div className="flex h-full min-h-0 flex-col">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1 print:hidden">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCurrentDate(addDays(matrixWeekStart, -7))}
                    aria-label="Semana anterior"
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-base leading-none text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentDate(new Date())}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
                  >
                    Hoy
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentDate(addDays(matrixWeekStart, 7))}
                    aria-label="Semana siguiente"
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-base leading-none text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-700"
                  >
                    ›
                  </button>
                  <span className="ml-2 text-sm font-bold text-slate-700 dark:text-slate-200">{matrixWeekLabel}</span>
                </div>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  {matrixPeople.length} persona{matrixPeople.length === 1 ? '' : 's'}
                  {canManageShifts ? ' · arrastra una incidencia sobre una celda' : ''}
                  <span className="hidden sm:inline"> · atajos: S semana · M mes · ← → cambiar semana</span>
                </span>
              </div>
              <div className="min-h-0 flex-1">
                <RosterMatrix
                  days={matrixDays}
                  people={matrixPeople}
                  events={events}
                  canManageShifts={canManageShifts}
                  draggingException={Boolean(draggedException)}
                  onSelectDay={(iso) => setSelectedDay(parse(iso, 'yyyy-MM-dd', new Date()))}
                  onSelectEvent={handleSelectEvent}
                  onDropOnCell={handleMatrixDrop}
                />
              </div>
            </div>
          ) : (
            <DnDCalendar
              localizer={localizer}
              events={events}
              startAccessor="start"
              endAccessor="end"
              onNavigate={(date: Date) => setCurrentDate(date)}
              date={currentDate}
              views={['month']}
              defaultView="month"
              culture={uiLanguage()}
              style={{ height: '100%', minHeight: 400 }}
              messages={{
                next: 'Siguiente',
                previous: 'Anterior',
                today: 'Hoy',
                month: 'Mes',
                week: 'Semana',
                day: 'Día'
              }}
              className="font-sans dark:text-slate-300"
              dayPropGetter={dayPropGetter}
              eventPropGetter={eventPropGetter}
              onSelectEvent={handleSelectEvent}
              selectable={true}
              onSelectSlot={(slotInfo: { start: Date }) => setSelectedDay(slotInfo.start)}
              draggableAccessor={() => false}
              onDropFromOutside={handleDropFromOutside}
              popup={true}
            />
          )}
        </div>

        {/* Sidebar for Drag & Drop Exceptions */}
        <div className="w-full lg:w-80 flex flex-col gap-6 print:hidden shrink-0">
          {canManageShifts && (
            <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 shadow-sm border border-slate-200 dark:border-slate-700">
              <h3 className="font-semibold text-slate-800 dark:text-slate-200 mb-4 flex items-center gap-2">
                <AlertCircle size={18} className="text-amber-500" />
                Incidencias (Arrastrar)
              </h3>
              
              <p className="text-xs text-slate-500 mb-4">
                Selecciona un técnico, elige una incidencia y arrástrala hacia el calendario para sobreescribir su turno de ese día.
              </p>

              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Técnico afectado:</label>
                  <SearchableSelect
                    value={draggedException?.user_id || ''}
                    onChange={(v) => {
                      setDraggedException(prev => prev ? { ...prev, user_id: v } : { type: 'FALTA', user_id: v })
                    }}
                    options={activeTechnicians.map((t) => ({ value: t.id, label: t.name }))}
                    placeholder="Selecciona un técnico..."
                    inputClassName="w-full px-3 py-2 pr-8 border border-slate-300 dark:border-slate-600 rounded-xl bg-white dark:bg-slate-700 text-slate-900 dark:text-white"
                  />
                </div>

                {draggedException?.user_id && activeTechnicians.some(person => person.id === draggedException.user_id) && (
                  <div className="space-y-2 mt-4">
                    <label className="block text-sm">Fecha para asignar horas<input type="date" value={assignmentDate} onChange={e => setAssignmentDate(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 p-2 dark:bg-slate-800" /></label>
                    <div className="flex flex-wrap gap-2">{['TIEMPO_EXTRA', 'TIEMPO_POR_TIEMPO'].map(type => <button key={type} disabled={!assignmentDate} type="button" onClick={() => setHoursAssignment({ user_id: draggedException.user_id, date: assignmentDate, exception_type: type })} className="rounded-lg bg-cyan-600 px-3 py-2 text-xs font-semibold text-white">{type === 'TIEMPO_EXTRA' ? 'Asignar tiempo extra' : 'Deudas y abonos TxT'}</button>)}</div>
                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Tipos de Incidencia:</label>
                    {EXCEPTION_TYPES.map(type => (
                      <div
                        key={type.type}
                        draggable="true"
                        onDragStart={() => setDraggedException({ type: type.type, user_id: draggedException.user_id })}
                        className={`${type.color} text-white px-4 py-2 rounded-lg cursor-grab active:cursor-grabbing text-sm font-medium shadow-sm transition-transform hover:scale-[1.02]`}
                      >
                        :: {type.label}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              
              <div className="mt-8 border-t border-slate-200 dark:border-slate-700 pt-4">
                <h4 className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-3">Índice de colores:</h4>

                <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Turnos del calendario
                </p>
                <div className="grid grid-cols-2 gap-x-2 gap-y-3 text-xs">
                  {[
                    { color: SHIFT_TYPES.find((t) => t.code === 'D')?.color ?? '#3b82f6', label: 'Turno día', hint: '4x4 fijo (4 días) y los días de día del 4x4 rotatorio' },
                    { color: SHIFT_TYPES.find((t) => t.code === 'N')?.color ?? '#1e3a8a', label: 'Turno noche', hint: 'Noches del 4x4 rotatorio (2 noches)' },
                    { color: SHIFT_TYPES.find((t) => t.code === 'M')?.color ?? '#0284c7', label: 'Turno mixto', hint: 'Patrón mixto: L-V día y sábado medio' },
                    { color: '#cbd5e1', label: 'Descanso', hint: 'Día libre del ciclo' },
                  ].map((t) => (
                    <div key={t.label} className="flex items-start gap-2 text-slate-600 dark:text-slate-400">
                      <span
                        className="mt-0.5 h-3 w-3 shrink-0 rounded-sm ring-1 ring-black/10 dark:ring-white/20"
                        style={{ backgroundColor: t.color }}
                      />
                      <span>
                        <span className="font-medium text-slate-700 dark:text-slate-300">{t.label}</span>
                        <span className="block text-[10px] leading-tight text-slate-400 dark:text-slate-500">{t.hint}</span>
                      </span>
                    </div>
                  ))}
                </div>

                <p className="mb-2 mt-4 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Incidencias
                </p>
                <div className="grid grid-cols-2 gap-x-2 gap-y-3 text-xs">
                  {EXCEPTION_TYPES.map(t => (
                    <div key={t.type} className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                      <span className={`font-bold text-white px-2 py-0.5 rounded ${t.color}`}>[{t.short}]</span>
                      <span>= {t.label}</span>
                    </div>
                  ))}
                </div>

                <p className="mb-2 mt-4 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Turnos importados del Excel
                </p>
                <div className="grid grid-cols-2 gap-x-2 gap-y-3 text-xs">
                  {SHIFT_TYPES.filter((t) => ['D_TE', 'N_TE', 'I', 'X', 'CURSO'].includes(t.code)).map(t => (
                    <div key={t.code} className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                      <span
                        className="font-bold text-white px-2 py-0.5 rounded"
                        style={{ backgroundColor: t.color }}
                      >[{t.short}]</span>
                      <span>= {t.label}</span>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[10px] leading-snug text-slate-400 dark:text-slate-500">
                  D, N, M, TE, TxT, V, F y PSG se describen arriba (turnos del calendario o incidencias).
                </p>
              </div>

            </div>
          )}
        </div>
      </div>

      <RosterWeeklySummaryModal
        isOpen={showWeeklySummary}
        onClose={() => setShowWeeklySummary(false)}
      />

      {hoursAssignment && <RosterHoursModal key={`${hoursAssignment.user_id}-${hoursAssignment.date}-${hoursAssignment.exception_type}`} assignment={hoursAssignment} name={data?.technicians.find(t => t.id === hoursAssignment.user_id)?.name || ''} onClose={() => setHoursAssignment(null)} onSaved={() => void fetchData(true)} />}

      {/* Modal Asignar Patrón */}
      {showPatternModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 md:p-8 max-w-md w-full shadow-2xl">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-6">{selectedPersonPattern ? 'Editar Patrón de Turno' : 'Asignar Patrón de Turno'}</h2>
            
            <form onSubmit={handleAssignPattern} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Técnico</label>
                <SearchableSelect
                  required
                  value={selectedUser}
                  onChange={handleSelectPatternUser}
                  options={activeTechnicians.map((t) => ({ value: t.id, label: t.name }))}
                  placeholder="Seleccionar técnico"
                  inputClassName="w-full px-4 py-2 pr-8 border border-slate-300 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-emerald-500 bg-white dark:bg-slate-700 text-slate-900 dark:text-white"
                />
                <p className="text-xs text-slate-500 mt-1">
                  {selectedPersonPattern
                    ? `Ya tiene patrón: ${selectedPersonPattern.pattern_type === 'MIXTO' ? 'Mixto' : selectedPersonPattern.pattern_type === '4X4_FIJO' ? '4x4 Fijo' : '4x4 Rotatorio'} desde ${selectedPersonPattern.start_date.slice(0, 10)}. Puedes cambiarlo o quitarlo.`
                    : 'Si la persona ya tuviera un patrón, aquí se precarga para editarlo.'}
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Patrón de Turno</label>
                <SearchableSelect
                  required
                  value={selectedPattern}
                  onChange={setSelectedPattern}
                  options={[
                    { value: 'MIXTO', label: 'Mixto (L-V Día, Sáb Medio)' },
                    { value: '4X4_ROTATORIO', label: '4x4 Rotatorio (2D, 2N, 4 Descanso)' },
                    { value: '4X4_FIJO', label: '4x4 Fijo (4D, 4 Descanso)' },
                  ]}
                  placeholder="Buscar…"
                  inputClassName="w-full px-4 py-2 pr-8 border border-slate-300 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-emerald-500 bg-white dark:bg-slate-700 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Día 1 del Patrón</label>
                <input 
                  type="date"
                  required
                  value={patternStartDate}
                  onChange={e => setPatternStartDate(e.target.value)}
                  className="w-full px-4 py-2 border border-slate-300 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-emerald-500 bg-white dark:bg-slate-700 text-slate-900 dark:text-white"
                />
                <p className="text-xs text-slate-500 mt-1">Este será el día donde empieza a correr su ciclo.</p>
              </div>

              <div className="flex flex-wrap gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => setShowPatternModal(false)}
                  className="flex-1 px-4 py-2 border border-slate-300 text-slate-700 rounded-xl hover:bg-slate-50 transition-colors font-medium"
                >
                  Cancelar
                </button>
                {selectedPersonPattern && (
                  <button
                    type="button"
                    onClick={() => void handleRemovePattern()}
                    className="px-4 py-2 border border-rose-300 text-rose-700 rounded-xl hover:bg-rose-50 transition-colors font-medium dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/40"
                  >
                    Quitar patrón
                  </button>
                )}
                <button
                  type="submit"
                  className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-colors font-medium shadow-sm"
                >
                  {selectedPersonPattern ? 'Guardar cambios' : 'Guardar patrón'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Importar Calendario */}
      {showImportModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 md:p-8 max-w-lg w-full shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <FileSpreadsheet className="text-emerald-500" />
                Importar Calendario de Turnos
              </h2>
              <button onClick={() => setShowImportModal(false)} className="text-slate-400 hover:text-slate-500 p-2">
                <X size={20} />
              </button>
            </div>

            <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
              Sube el Excel anual (<span className="font-medium">Calendario Turno 2026.xlsx</span>). Los turnos de cada
              técnico se cargan día por día y sobrescriben los patrones del rango del archivo.
            </p>

            <div className="mb-4 bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300 rounded-xl px-3 py-2 text-xs">
              <span className="font-semibold">Orden recomendado:</span> importa primero la base de datos (CSV/usuarios) y
              deja este calendario para el final, así los técnicos se vinculan por nombre y no se duplican.
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Archivo Excel (.xlsx)</label>
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                  className="w-full text-sm text-slate-600 dark:text-slate-300 file:mr-3 file:px-4 file:py-2 file:rounded-xl file:border-0 file:bg-emerald-600 file:text-white file:cursor-pointer hover:file:bg-emerald-700"
                />
              </div>

              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={importCreateMissing}
                  onChange={(e) => setImportCreateMissing(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                Crear como técnicos a los trabajadores que aún no existan en la app
              </label>

              <div className="border-t border-slate-200 dark:border-slate-700 pt-3">
                <h4 className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-2">Códigos que se importan:</h4>
                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                  {SHIFT_TYPES.map(t => (
                    <div key={t.code} className="flex items-center gap-2">
                      <span className="w-3 h-3 rounded shrink-0" style={{ backgroundColor: t.color }} />
                      <span><span className="font-semibold">{t.short}</span> = {t.label}</span>
                    </div>
                  ))}
                </div>
              </div>

              {importError && (
                <div className="bg-rose-50 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300 rounded-xl px-4 py-3 text-sm">
                  {importError}
                </div>
              )}

              {importResult && (
                <div className="bg-emerald-50 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-200 rounded-xl px-4 py-3 text-sm space-y-1">
                  <div className="font-semibold">Importación completada ✓</div>
                  <div>{importResult.createdShifts} turnos cargados ({importResult.totalRows} celdas leídas).</div>
                  <div>{importResult.matchedTechnicians} técnicos asignados{importResult.createdTechnicians > 0 ? ` · ${importResult.createdTechnicians} creados` : ''}.</div>
                  {importResult.dateStart && importResult.dateEnd && (
                    <div>Rango: {importResult.dateStart} → {importResult.dateEnd}.</div>
                  )}
                  {importResult.unmatched.length > 0 && (
                    <div className="text-amber-700 dark:text-amber-300">
                      Sin coincidencia: {importResult.unmatched.join(', ')}.
                    </div>
                  )}
                  {importResult.unknownCodes.length > 0 && (
                    <div className="text-amber-700 dark:text-amber-300">
                      Códigos no reconocidos: {importResult.unknownCodes.join(', ')}.
                    </div>
                  )}
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  className="flex-1 px-4 py-2 border border-slate-300 text-slate-700 rounded-xl hover:bg-slate-50 transition-colors font-medium"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  disabled={!importFile || importing}
                  onClick={handleImport}
                  className="flex-1 px-4 py-2 bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 transition-colors font-medium shadow-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {importing ? <Loader2 size={16} className="animate-spin" /> : <FileSpreadsheet size={16} />}
                  {importing ? 'Importando…' : 'Importar'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Detalles del Día */}
      {selectedDay && (() => {
        const holiday = data?.holidays?.find(h => h.date.split('T')[0] === format(selectedDay, 'yyyy-MM-dd'));
        
        return (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-3xl p-6 md:p-8 max-w-2xl w-full shadow-2xl max-h-[90vh] flex flex-col">
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <CalendarIcon className="text-blue-500" />
                Detalles del Día: {format(selectedDay, 'dd/MM/yyyy')}
              </h2>
              <button onClick={() => setSelectedDay(null)} className="text-slate-400 hover:text-slate-500 p-2">
                <X size={20} />
              </button>
            </div>
            
            {holiday && (
              <div className="mb-4 bg-gradient-to-r from-fuchsia-500 to-fuchsia-600 rounded-xl p-4 text-white shadow-sm flex items-center justify-between">
                <div>
                  <div className="font-bold text-lg">🎉 DÍA FESTIVO OFICIAL</div>
                  <div className="text-fuchsia-100">{holiday.name}</div>
                </div>
              </div>
            )}
            
            <div className="flex-1 overflow-auto">
              <div className="space-y-3">
                {events
                  .filter(e => e.dateStr === format(selectedDay, 'yyyy-MM-dd'))
                  .sort((a, b) => a.title.localeCompare(b.title))
                  .map(event => (
                  <div key={event.id} className="flex flex-col sm:flex-row sm:items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50">
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-slate-200">{event.title.split(' - ')[0]}</div>
                      <div className="text-sm text-slate-500">Turno actual: <span className="font-medium">{EXCEPTION_TYPES.find(t => t.type === event.shiftTitle)?.label || event.shiftTitle}</span>{event.hoursLabel && <p>{event.hoursLabel}</p>}</div>
                    </div>
                    {canManageShifts && (event.isException || activeTechnicians.some(person => person.id === event.user_id)) && (
                      <div className="mt-3 sm:mt-0 flex gap-2">
                        {event.isException ? (
                          <button 
                            onClick={async () => {
                              if ((await confirmAction('¿Eliminar incidencia?'))) {
                                await removeException(event.exceptionId!);
                                fetchData();
                              }
                            }}
                            className="px-3 py-1 text-sm bg-rose-100 text-rose-700 hover:bg-rose-200 rounded-lg flex items-center gap-1"
                          >
                            <Trash2 size={14} /> Quitar
                          </button>
                        ) : (
                          <SearchableSelect
                            value=""
                            onChange={async (v) => {
                              if (v) {
                                if (['TIEMPO_EXTRA', 'TIEMPO_POR_TIEMPO'].includes(v)) {
                                  setHoursAssignment({ user_id: event.user_id, exception_type: v, date: format(selectedDay, 'yyyy-MM-dd') });
                                  return;
                                }
                                await addException({
                                  user_id: event.user_id,
                                  exception_type: v,
                                  date: format(selectedDay, 'yyyy-MM-dd')
                                });
                                notify('Incidencia añadida correctamente');
                                fetchData();
                              }
                            }}
                            options={EXCEPTION_TYPES.map((t) => ({ value: t.type, label: t.label }))}
                            placeholder="Añadir Incidencia..."
                            inputClassName="px-3 py-1 pr-8 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200"
                          />
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {events.filter(e => e.dateStr === format(selectedDay, 'yyyy-MM-dd')).length === 0 && (
                  <div className="text-center text-slate-500 py-8">No hay personal programado para este día.</div>
                )}
              </div>
            </div>
          </div>
        </div>
        );
      })()}

    </div>
  );
};
