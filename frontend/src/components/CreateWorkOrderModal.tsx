import { useState, useEffect } from 'react';
import { X, Loader2 } from 'lucide-react';
import { getAssets } from '../api/assets';
import type { Asset } from '../api/assets';
import { getZones } from '../api/zones';
import type { Zone } from '../api/zones';
import { getUsers } from '../api/users';
import type { User } from '../api/users';
import { getRequesters } from '../api/requesters';
import type { Requester } from '../api/requesters';
import { RequesterModal } from './RequesterModal';
import { SearchableSelect } from './ui/SearchableSelect';
import { getWorkOrderCategories, type WorkOrderCategory } from '../api/categories';
import { useAuth } from '../context/AuthContext';
import { asApiError } from '../utils/apiError';
import { useFieldConfig } from '../api/fieldConfig';
import { ClipboardCheck } from 'lucide-react';
import { RepeatFailureNotice } from './workorders/RepeatFailureNotice';

/** Datos para abrir el formulario ya llenado (p. ej. desde una falla del checklist). */
export interface WorkOrderPrefill {
  title?: string;
  description?: string;
  /** Fila del checklist diario de donde sale la orden. */
  checklistRowId?: string;
  /** Texto del origen que se muestra arriba del formulario. */
  sourceLabel?: string;
  /** Solicitante sugerido (p. ej. quien hizo el checklist). */
  requesterName?: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: any) => Promise<void>;
  prefill?: WorkOrderPrefill | null;
}

export const CreateWorkOrderModal = ({ isOpen, onClose, onSubmit, prefill }: Props) => {
  const { user } = useAuth();
  // Campos propios que la empresa ocultó, renombró o hizo obligatorios (Configuración).
  const f = useFieldConfig('WORK_ORDER');
  const opt = (key: string, byDefault = false) => (f.required(key, byDefault) ? null : <span className="text-xs font-normal text-slate-400">(opcional)</span>);
  // Horas estimadas: dato de planeación (Administrador / Gestionador).
  const canEstimate = user?.role === 'ADMINISTRADOR' || user?.role === 'GESTIONADOR';
  const [estimatedHours, setEstimatedHours] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assetId, setAssetId] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [priority, setPriority] = useState('NORMAL');
  const [maintenanceType, setMaintenanceType] = useState('CORRECTIVO');
  const [categories, setCategories] = useState<WorkOrderCategory[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [machineStopped, setMachineStopped] = useState(false);
  const [requesterName, setRequesterName] = useState('');
  const [productionGroup, setProductionGroup] = useState('NA');
  const [assignedTechniciansIds, setAssignedTechniciansIds] = useState<string[]>([]);
  const [requestImage, setRequestImage] = useState<File | null>(null);
  const [scheduledDate, setScheduledDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  
  const [assets, setAssets] = useState<Asset[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [technicians, setTechnicians] = useState<User[]>([]);
  const [requesters, setRequesters] = useState<Requester[]>([]);
  const [isAddRequesterOpen, setIsAddRequesterOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const loadAssetsAndTechs = async () => {
    try {
      setIsLoading(true);
      const [assetsData, usersData, zonesData, requestersData, categoriesData] = await Promise.all([
        getAssets(),
        getUsers(),
        getZones(),
        getRequesters(),
        getWorkOrderCategories()
      ]);
      setAssets(assetsData);
      setTechnicians(
        usersData.filter(
          (u) => u.is_active && (u.role === 'TECNICO' || u.role === 'GESTIONADOR')
        )
      );
      setZones(zonesData);
      setRequesters(requestersData);
      setCategories(categoriesData.filter((c) => c.is_active));
      setAssetId('');
      setZoneId('');
      // Al abrir con datos previos (falla del checklist), se llenan título y descripción.
      if (prefill) {
        if (prefill.title !== undefined) setTitle(prefill.title);
        if (prefill.description !== undefined) setDescription(prefill.description);
        if (prefill.requesterName) setRequesterName(prefill.requesterName);
        setMaintenanceType('CORRECTIVO');
      }
    } catch {
      setError('Error al cargar datos del formulario');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadAssetsAndTechs();
    }
  }, [isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assetId) {
      setError('Debes seleccionar un activo');
      return;
    }
    if (!zoneId) {
      setError('Debes seleccionar una zona');
      return;
    }
    const requiredChecks: Array<[string, string, boolean]> = [
      ['description', 'Descripción', !!description.trim()],
      ['category', 'Categoría', !!categoryId],
      ['scheduled_date', 'Fecha programada', !!scheduledDate],
      ['due_date', 'Fecha límite', !!dueDate],
      ['requester', 'Nombre del solicitante', !!requesterName.trim()],
      ['assigned_technicians', 'Personal asignado', assignedTechniciansIds.length > 0],
      ['request_image', 'Foto de la falla', !!requestImage],
    ];
    const missing = requiredChecks.find(([key, , filled]) => f.required(key, key === 'requester') && !filled);
    if (missing) {
      setError(`El campo «${f.label(missing[0], missing[1])}» es obligatorio`);
      return;
    }
    if (scheduledDate && dueDate && dueDate < scheduledDate) {
      setError('La fecha límite no puede ser anterior a la fecha programada');
      return;
    }
    const estimateValue = estimatedHours.trim().replace(',', '.');
    if (estimateValue && (!Number.isFinite(Number(estimateValue)) || Number(estimateValue) <= 0 || Number(estimateValue) > 1000)) {
      setError('Las horas estimadas deben ser un número entre 0.1 y 1000.');
      return;
    }
    
    try {
      setIsSubmitting(true);
      setError('');
      
      const payload = new FormData();
      payload.append('title', title);
      if (f.show('description')) payload.append('description', description);
      payload.append('asset_id', assetId);
      payload.append('zone_id', zoneId);
      payload.append('priority', priority);
      payload.append('maintenance_type', maintenanceType);
      if (categoryId && f.show('category')) payload.append('category_id', categoryId);
      payload.append('machine_stopped', String(f.show('machine_stopped') && machineStopped));
      if (f.show('requester')) payload.append('requester_name', requesterName.trim());
      payload.append('production_group', productionGroup);
      if (scheduledDate && f.show('scheduled_date')) payload.append('scheduled_date', scheduledDate);
      if (dueDate && f.show('due_date')) payload.append('due_date', dueDate);
      if (canEstimate && estimateValue && f.show('estimated_hours')) payload.append('estimated_hours', estimateValue);
      
      if (assignedTechniciansIds.length > 0 && f.show('assigned_technicians')) {
        assignedTechniciansIds.forEach(id => payload.append('assigned_technicians_ids', id));
      }
      if (requestImage && f.show('request_image')) {
        payload.append('request_image', requestImage);
      }
      if (prefill?.checklistRowId) payload.append('checklist_row_id', prefill.checklistRowId);
      
      await onSubmit(payload);
      // Reset form
      setTitle('');
      setDescription('');
      setRequesterName('');
      setMachineStopped(false);
      setPriority('NORMAL');
      setMaintenanceType('CORRECTIVO');
      setCategoryId('');
      setProductionGroup('NA');
      setAssignedTechniciansIds([]);
      setRequestImage(null);
      setScheduledDate('');
      setDueDate('');
      setEstimatedHours('');
      onClose();
    } catch (caught) {
      const err = asApiError(caught);
      setError(err.response?.data?.error || 'Ocurrió un error al crear la orden');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop overlay */}
      <div 
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm transition-opacity"
        onClick={onClose}
      ></div>

      {/* Modal */}
      <div className="relative bg-white dark:bg-slate-900 rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-6 py-5 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center bg-slate-50/50 dark:bg-slate-900/50">
          <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">Nueva Orden de Trabajo</h2>
          <button 
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 dark:bg-slate-800 rounded-full transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto">
          {error && (
            <div className="mb-4 p-3 bg-red-50 text-red-600 rounded-xl text-sm font-medium border border-red-100">
              {error}
            </div>
          )}

          <form id="create-wo-form" onSubmit={handleSubmit} className="space-y-5">
            {prefill?.sourceLabel && (
              <div className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-100">
                <ClipboardCheck size={16} aria-hidden className="mt-0.5 shrink-0 text-sky-600" />
                <span>{prefill.sourceLabel}</span>
              </div>
            )}
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Título</label>
              <input
                type="text"
                required
                className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all"
                placeholder="Ej: Mantenimiento preventivo de bomba"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            {f.show('description') && (
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('description', 'Descripción')} {opt('description')}</label>
              <textarea
                rows={3}
                required={f.required('description')}
                className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all resize-none"
                placeholder="Detalla el problema o tarea a realizar..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Zona</label>
                <div className="relative">
                  {isLoading ? (
                    <div className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-500 dark:text-slate-400 flex items-center gap-2">
                      <Loader2 className="animate-spin" size={16} /> Cargando zonas...
                    </div>
                  ) : (
                    <SearchableSelect
                      required
                      value={zoneId}
                      onChange={(v) => {
                        setZoneId(v);
                        setAssetId('');
                      }}
                      options={zones.map((zone) => ({ value: zone.id, label: zone.name }))}
                      placeholder="Selecciona una zona"
                      inputClassName="w-full px-4 py-3 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all"
                    />
                  )}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Activo asociado</label>
                <div className="relative">
                  {isLoading ? (
                    <div className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-500 dark:text-slate-400 flex items-center gap-2">
                      <Loader2 className="animate-spin" size={16} /> Cargando activos...
                    </div>
                  ) : (
                    <SearchableSelect
                      required
                      disabled={!zoneId}
                      value={assetId}
                      onChange={setAssetId}
                      options={assets
                        .filter((a) => a.zone_id === zoneId)
                        .map((asset) => ({
                          value: asset.id,
                          label: `${asset.name} (${asset.internal_code})`,
                        }))}
                      placeholder={zoneId ? 'Selecciona un activo' : 'Primero selecciona una zona'}
                      inputClassName="w-full px-4 py-3 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all disabled:opacity-50 disabled:bg-slate-100 dark:disabled:bg-slate-800 disabled:cursor-not-allowed"
                    />
                  )}
                </div>
              </div>
            </div>

            <RepeatFailureNotice assetId={assetId} newTab />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {f.show('priority') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('priority', 'Prioridad')}</label>
                <SearchableSelect
                  required
                  value={priority}
                  onChange={setPriority}
                  options={[
                    { value: 'BAJO', label: 'Bajo' },
                    { value: 'NORMAL', label: 'Normal' },
                    { value: 'URGENTE', label: 'Urgente' },
                  ]}
                  placeholder="Prioridad…"
                  inputClassName="w-full px-4 py-3 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all"
                />
              </div>
              )}

              {f.show('category') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {f.label('category', 'Categoría')} {opt('category')}
                </label>
                <SearchableSelect
                  required={f.required('category')}
                  value={categoryId}
                  onChange={setCategoryId}
                  options={[
                    { value: '', label: 'Sin categoría' },
                    ...categories.map((category) => ({ value: category.id, label: category.name })),
                  ]}
                  placeholder="Categoría…"
                  inputClassName="w-full px-4 py-3 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all"
                />
              </div>
              )}

              {f.show('maintenance_type') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('maintenance_type', 'Tipo de Mantenimiento')}</label>
                <SearchableSelect
                  required
                  value={maintenanceType}
                  onChange={setMaintenanceType}
                  options={[
                    { value: 'SERVICIO', label: 'Servicio' },
                    { value: 'PREVENTIVO', label: 'Preventivo' },
                    { value: 'CORRECTIVO', label: 'Correctivo' },
                  ]}
                  placeholder="Tipo de mantenimiento…"
                  inputClassName="w-full px-4 py-3 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all"
                />
              </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {f.show('scheduled_date') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                  📅 {f.label('scheduled_date', 'Fecha programada')} {opt('scheduled_date')}
                </label>
                <input
                  type="date"
                  required={f.required('scheduled_date')}
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all"
                  value={scheduledDate}
                  onChange={(e) => setScheduledDate(e.target.value)}
                />
                <p className="mt-1 text-[11px] text-slate-400">Cuándo se realizará el trabajo.</p>
              </div>
              )}
              {f.show('due_date') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                  ⏰ {f.label('due_date', 'Fecha límite')} {opt('due_date')}
                </label>
                <input
                  type="date"
                  required={f.required('due_date')}
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
                <p className="mt-1 text-[11px] text-slate-400">Si pasa sin cerrarse, aparecerá como vencida.</p>
              </div>
              )}
            </div>

            {canEstimate && f.show('estimated_hours') && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="wo-estimated-hours" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                    ⏱ {f.label('estimated_hours', 'Horas estimadas')} <span className="text-xs font-normal text-slate-400">(opcional)</span>
                  </label>
                  <input
                    id="wo-estimated-hours"
                    type="number"
                    inputMode="decimal"
                    min={0.1}
                    max={1000}
                    step={0.25}
                    placeholder="Ej. 1.5"
                    className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all"
                    value={estimatedHours}
                    onChange={(e) => setEstimatedHours(e.target.value)}
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    Cuánto debe durar el trabajo (reloj de la OT). Sirve para planear la semana y medir eficiencia.
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {f.show('requester') && (
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-200">{f.label('requester', 'Nombre del Solicitante')} {opt('requester', true)}</label>
                  <button
                    type="button"
                    onClick={() => setIsAddRequesterOpen(true)}
                    className="text-xs font-semibold text-blue-600 hover:text-emerald-800 dark:text-emerald-300 transition-colors"
                  >
                    + Nuevo
                  </button>
                </div>
                <SearchableSelect
                  required={f.required('requester', true)}
                  value={requesterName}
                  onChange={setRequesterName}
                  options={[
                    ...requesters.map((req) => ({ value: req.name, label: req.name })),
                    // Solicitante sugerido que aún no está en el catálogo (se da de alta al crear).
                    ...(requesterName && !requesters.some((req) => req.name === requesterName) ? [{ value: requesterName, label: requesterName }] : []),
                  ]}
                  placeholder="Selecciona un solicitante"
                  inputClassName="w-full px-4 py-3 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all"
                />
              </div>
              )}

              {f.show('production_group') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('production_group', 'Grupo de Producción')}</label>
                <SearchableSelect
                  required
                  value={productionGroup}
                  onChange={setProductionGroup}
                  options={[
                    { value: 'A', label: 'Grupo A' },
                    { value: 'B', label: 'Grupo B' },
                    { value: 'C', label: 'Grupo C' },
                    { value: 'D', label: 'Grupo D' },
                    { value: 'NA', label: 'N/A' },
                  ]}
                  placeholder="Grupo de producción…"
                  inputClassName="w-full px-4 py-3 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all"
                />
              </div>
              )}
            </div>

            {f.show('machine_stopped') && (
            <div className="flex items-center gap-3 p-4 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl">
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  className="w-5 h-5 text-red-600 rounded border-slate-300 focus:ring-red-600"
                  checked={machineStopped}
                  onChange={(e) => setMachineStopped(e.target.checked)}
                />
                <div>
                  <span className="font-medium text-slate-800 dark:text-slate-100 block">{f.label('machine_stopped', 'Paro de máquina')}</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">¿Esta falla detuvo la producción?</span>
                </div>
              </label>
            </div>
            )}

            {f.show('assigned_technicians') && (
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-2">{f.label('assigned_technicians', 'Personal asignado')} {f.required('assigned_technicians') && <span className="text-red-500">*</span>}</label>
              {isLoading ? (
                <div className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-500 dark:text-slate-400 flex items-center gap-2">
                  <Loader2 className="animate-spin" size={16} /> Cargando personal...
                </div>
              ) : (
                <div className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-3 max-h-40 overflow-y-auto space-y-2">
                  {technicians.length === 0 ? (
                    <div className="text-sm text-slate-500 dark:text-slate-400 italic">
                      {navigator.onLine
                        ? 'No hay personal disponible'
                        : 'Sin personal en caché. Conéctate una vez para cargar la lista.'}
                    </div>
                  ) : (
                    technicians.map((tech) => (
                      <label key={tech.id} className="flex items-center gap-3 p-2 hover:bg-slate-100 dark:hover:bg-slate-800 dark:bg-slate-800 rounded-lg cursor-pointer transition-colors">
                        <input
                          type="checkbox"
                          className="w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-600"
                          checked={assignedTechniciansIds.includes(tech.id)}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setAssignedTechniciansIds([...assignedTechniciansIds, tech.id]);
                            } else {
                              setAssignedTechniciansIds(assignedTechniciansIds.filter(id => id !== tech.id));
                            }
                          }}
                        />
                        <span className="text-sm font-medium text-slate-700 dark:text-slate-200">{tech.name}</span>
                      </label>
                    ))
                  )}
                </div>
              )}
            </div>
            )}

            {f.show('request_image') && (
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-2">📸 {f.label('request_image', 'Foto de la Falla')} {f.required('request_image') ? <span className="text-red-500">*</span> : '(Opcional)'}</label>
              <div className="flex gap-2">
                <label className="flex-1 flex flex-col items-center justify-center py-3 border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer transition-colors text-slate-600 dark:text-slate-400">
                  <span className="text-xl mb-1">📷</span>
                  <span className="text-xs font-semibold">Tomar Foto</span>
                  <input 
                    type="file" 
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => setRequestImage(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </label>
                
                <label className="flex-1 flex flex-col items-center justify-center py-3 border border-slate-200 dark:border-slate-700 rounded-xl bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer transition-colors text-slate-600 dark:text-slate-400">
                  <span className="text-xl mb-1">🖼️</span>
                  <span className="text-xs font-semibold">Subir Archivo</span>
                  <input 
                    type="file" 
                    accept="image/*"
                    onChange={(e) => setRequestImage(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </label>
              </div>
              {requestImage && (
                <div className="mt-2 text-xs text-emerald-600 font-medium px-2 flex justify-between items-center">
                  <span className="truncate max-w-[80%]">✓ {requestImage.name}</span>
                  <button type="button" onClick={() => setRequestImage(null)} className="text-red-500 hover:text-red-700 font-semibold p-1">Quitar</button>
                </div>
              )}
            </div>
            )}
          </form>
        </div>

        <div className="px-6 py-5 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-3 bg-slate-50/50 dark:bg-slate-900/50">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 text-sm font-medium text-slate-600 dark:text-slate-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 dark:text-slate-100 rounded-xl transition-colors shadow-sm"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="create-wo-form"
            disabled={isSubmitting || isLoading}
            className="px-6 py-2.5 flex items-center justify-center gap-2 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-emerald-950 disabled:opacity-70 disabled:cursor-not-allowed rounded-xl transition-colors shadow-sm shadow-emerald-700/20"
          >
            {isSubmitting ? <Loader2 className="animate-spin" size={16} /> : null}
            Crear Orden
          </button>
        </div>
      </div>

      <RequesterModal 
        isOpen={isAddRequesterOpen}
        onClose={() => setIsAddRequesterOpen(false)}
        onSuccess={async (name) => {
          // Recargar la lista y seleccionarlo automáticamente
          const data = await getRequesters();
          setRequesters(data);
          setRequesterName(name);
        }}
      />
    </div>
  );
};
