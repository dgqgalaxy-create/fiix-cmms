import { useState, useEffect } from 'react';
import type { WorkOrderCreatePayload } from '../api/workOrders';
import { X, Loader2, Copy, ListChecks, Save, Trash2, Siren } from 'lucide-react';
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
import { WarrantyNotice } from './assets/WarrantyNotice';
import { createWorkOrderTemplate, deleteWorkOrderTemplate, getWorkOrderTemplates, type WorkOrderTemplate } from '../api/woTemplates';
import { confirmAction, notify } from '../utils/feedback';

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
  /** Duplicar orden: resto de los datos de la orden original. */
  zoneId?: string;
  assetId?: string;
  priority?: string;
  maintenanceType?: string;
  categoryId?: string;
  productionGroup?: string;
  estimatedHours?: number | null;
  assignedTechnicianIds?: string[];
  tasks?: string[];
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: WorkOrderCreatePayload) => Promise<void>;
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
  const [tasksText, setTasksText] = useState('');
  const [showTasks, setShowTasks] = useState(false);
  // Prioridad cambiada a mano (o por plantilla/duplicado): ya no se sugiere por criticidad.
  const [priorityTouched, setPriorityTouched] = useState(false);
  const [templates, setTemplates] = useState<WorkOrderTemplate[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [savingTemplate, setSavingTemplate] = useState<null | 'form' | 'busy'>(null);
  const [templateName, setTemplateName] = useState('');
  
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
      const [assetsData, usersData, zonesData, requestersData, categoriesData, templatesData] = await Promise.all([
        getAssets(),
        getUsers(),
        getZones(),
        getRequesters(),
        getWorkOrderCategories(),
        getWorkOrderTemplates().catch(() => [] as WorkOrderTemplate[]),
      ]);
      setTemplates(templatesData);
      setTemplateId('');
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
        setMaintenanceType(prefill.maintenanceType || 'CORRECTIVO');
        // Duplicar: se copian zona, equipo y el resto de datos de la orden original.
        if (prefill.zoneId && zonesData.some((zone) => zone.id === prefill.zoneId)) {
          setZoneId(prefill.zoneId);
          if (prefill.assetId && assetsData.some((asset) => asset.id === prefill.assetId)) setAssetId(prefill.assetId);
        }
        if (prefill.priority) {
          setPriority(prefill.priority);
          setPriorityTouched(true);
        }
        if (prefill.categoryId) setCategoryId(prefill.categoryId);
        if (prefill.productionGroup) setProductionGroup(prefill.productionGroup);
        if (prefill.estimatedHours) setEstimatedHours(String(prefill.estimatedHours));
        if (prefill.assignedTechnicianIds?.length) setAssignedTechniciansIds(prefill.assignedTechnicianIds);
        if (prefill.tasks?.length) {
          setTasksText(prefill.tasks.join('\n'));
          setShowTasks(true);
        }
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

  const taskList = () => tasksText.split('\n').map((line) => line.trim()).filter(Boolean);
  const selectedAsset = assets.find((asset) => asset.id === assetId);

  /** Equipo crítico: propone «Urgente» mientras no se haya elegido prioridad a mano. */
  const handleAssetChange = (value: string) => {
    setAssetId(value);
    const asset = assets.find((item) => item.id === value);
    if (asset?.is_critical && !priorityTouched) setPriority('URGENTE');
  };

  const applyTemplate = (id: string) => {
    setTemplateId(id);
    const template = templates.find((item) => item.id === id);
    if (!template) return;
    setTitle(template.title);
    setDescription(template.description ?? '');
    setPriority(template.priority);
    setPriorityTouched(true);
    setMaintenanceType(template.maintenance_type);
    setCategoryId(template.category_id && categories.some((c) => c.id === template.category_id) ? template.category_id : '');
    if (template.zone_id && zones.some((zone) => zone.id === template.zone_id)) {
      setZoneId(template.zone_id);
      setAssetId(template.asset_id && assets.some((asset) => asset.id === template.asset_id && asset.zone_id === template.zone_id) ? template.asset_id : '');
    }
    setEstimatedHours(template.estimated_hours ? String(template.estimated_hours) : '');
    setTasksText(template.tasks.join('\n'));
    setShowTasks(template.tasks.length > 0);
  };

  const canDeleteTemplate = (template?: WorkOrderTemplate) =>
    Boolean(template) && (user?.role === 'ADMINISTRADOR' || user?.role === 'GESTIONADOR' || template?.created_by_id === user?.id);

  const handleDeleteTemplate = async () => {
    const template = templates.find((item) => item.id === templateId);
    if (!template) return;
    if (!(await confirmAction(`¿Borrar la plantilla «${template.name}»? Las órdenes ya creadas no cambian.`))) return;
    try {
      await deleteWorkOrderTemplate(template.id);
      setTemplates((list) => list.filter((item) => item.id !== template.id));
      setTemplateId('');
    } catch (caught) {
      notify(asApiError(caught).response?.data?.error || 'No se pudo borrar la plantilla', 'error');
    }
  };

  const handleSaveTemplate = async () => {
    const name = templateName.trim();
    if (!name) {
      notify('Escribe un nombre para la plantilla.', 'warning');
      return;
    }
    if (!title.trim()) {
      notify('Escribe el título de la orden antes de guardar la plantilla.', 'warning');
      return;
    }
    setSavingTemplate('busy');
    try {
      const created = await createWorkOrderTemplate({
        name,
        title: title.trim(),
        description: description.trim() || null,
        priority: priority as WorkOrderTemplate['priority'],
        maintenance_type: maintenanceType as WorkOrderTemplate['maintenance_type'],
        category_id: categoryId || null,
        zone_id: zoneId || null,
        asset_id: assetId || null,
        estimated_hours: estimatedHours.trim() ? Number(estimatedHours.trim().replace(',', '.')) || null : null,
        tasks: taskList(),
      });
      setTemplates((list) => [...list, created].sort((a, b) => a.name.localeCompare(b.name)));
      setTemplateId(created.id);
      setTemplateName('');
      setSavingTemplate(null);
      notify(`Plantilla «${created.name}» guardada.`, 'success');
    } catch (caught) {
      setSavingTemplate('form');
      notify(asApiError(caught).response?.data?.error || 'No se pudo guardar la plantilla', 'error');
    }
  };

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
      taskList().forEach((task) => payload.append('tasks', task));
      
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
      setTasksText('');
      setShowTasks(false);
      setPriorityTouched(false);
      setTemplateId('');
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
            {!isLoading && (templates.length > 0 || savingTemplate) && (
              <div className="rounded-xl border border-violet-200 bg-violet-50/60 p-3 dark:border-violet-900/60 dark:bg-violet-950/20">
                <label className="mb-1 flex items-center gap-1.5 text-xs font-bold text-violet-800 dark:text-violet-200">
                  <Copy size={13} aria-hidden /> Usar plantilla
                </label>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <SearchableSelect
                      value={templateId}
                      onChange={applyTemplate}
                      options={templates.map((template) => ({ value: template.id, label: template.name }))}
                      allowEmpty
                      emptyLabel="Sin plantilla"
                      placeholder="Buscar plantilla…"
                      inputClassName="w-full px-3 py-2 pr-10 bg-white dark:bg-slate-800 border border-violet-200 dark:border-violet-900 rounded-lg text-sm text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-violet-500"
                    />
                  </div>
                  {templateId && canDeleteTemplate(templates.find((item) => item.id === templateId)) && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteTemplate()}
                      title="Borrar esta plantilla"
                      aria-label="Borrar esta plantilla"
                      className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
                <p className="mt-1 hidden sm:block text-[11px] text-violet-700/80 dark:text-violet-300/80">Llena título, datos y pasos; puedes cambiarlos antes de crear.</p>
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
                      onChange={handleAssetChange}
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
            <WarrantyNotice until={selectedAsset?.warranty_until} notes={selectedAsset?.warranty_notes} />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {f.show('priority') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('priority', 'Prioridad')}</label>
                <SearchableSelect
                  required
                  value={priority}
                  onChange={(value) => {
                    setPriority(value);
                    setPriorityTouched(true);
                  }}
                  options={[
                    { value: 'BAJO', label: 'Bajo' },
                    { value: 'NORMAL', label: 'Normal' },
                    { value: 'URGENTE', label: 'Urgente' },
                  ]}
                  placeholder="Prioridad…"
                  inputClassName="w-full px-4 py-3 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all"
                />
                {selectedAsset?.is_critical && (
                  <p className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    <Siren size={12} aria-hidden />
                    Equipo crítico: se sugiere Urgente.
                    {priority !== 'URGENTE' && (
                      <button type="button" onClick={() => setPriority('URGENTE')} className="ml-1 underline decoration-dotted underline-offset-2">
                        Usar Urgente
                      </button>
                    )}
                  </p>
                )}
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

            <div>
              {showTasks ? (
                <>
                  <label htmlFor="wo-tasks" className="mb-1 flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-slate-200">
                    <ListChecks size={15} aria-hidden /> Pasos a palomear <span className="text-xs font-normal text-slate-400">(uno por renglón)</span>
                  </label>
                  <textarea
                    id="wo-tasks"
                    rows={4}
                    className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 focus:border-transparent outline-none transition-all"
                    placeholder={'Ej.\nBloquear y etiquetar\nCambiar banda\nProbar en vacío'}
                    value={tasksText}
                    onChange={(e) => setTasksText(e.target.value)}
                  />
                  <p className="mt-1 text-[11px] text-slate-400">El técnico marca cada paso en la orden; no se puede finalizar con pasos pendientes.</p>
                </>
              ) : (
                <button type="button" onClick={() => setShowTasks(true)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-300">
                  <ListChecks size={14} aria-hidden /> + Agregar pasos a palomear (opcional)
                </button>
              )}
            </div>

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

        {savingTemplate && (
          <div className="flex flex-wrap items-center gap-2 border-t border-violet-100 bg-violet-50/60 px-6 py-3 dark:border-violet-900/50 dark:bg-violet-950/20">
            <input
              type="text"
              autoFocus
              maxLength={80}
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSaveTemplate();
                }
              }}
              placeholder="Nombre de la plantilla (ej. Cambio de banda L2)"
              className="min-w-0 flex-1 rounded-lg border border-violet-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-violet-500 dark:border-violet-900 dark:bg-slate-800 dark:text-slate-100"
            />
            <button
              type="button"
              disabled={savingTemplate === 'busy'}
              onClick={() => void handleSaveTemplate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-2 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-60"
            >
              {savingTemplate === 'busy' ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Guardar plantilla
            </button>
            <button type="button" onClick={() => setSavingTemplate(null)} className="px-2 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400">
              Cancelar
            </button>
          </div>
        )}
        <div className="px-4 py-3 sm:px-6 sm:py-5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2 sm:gap-3 bg-slate-50/50 dark:bg-slate-900/50">
          {!savingTemplate && (
            <button
              type="button"
              onClick={() => setSavingTemplate('form')}
              title="Guarda título, datos y pasos para crear órdenes iguales después"
              aria-label="Guardar como plantilla"
              className="mr-auto inline-flex shrink-0 items-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-violet-700 hover:bg-violet-50 rounded-xl dark:text-violet-300 dark:hover:bg-violet-950/30"
            >
              <Save size={16} /> <span className="hidden sm:inline">Guardar como plantilla</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 px-4 sm:px-5 py-2.5 text-sm font-medium text-slate-600 dark:text-slate-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 dark:text-slate-100 rounded-xl transition-colors shadow-sm"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="create-wo-form"
            disabled={isSubmitting || isLoading}
            className="flex-1 sm:flex-none whitespace-nowrap px-6 py-2.5 flex items-center justify-center gap-2 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-emerald-950 disabled:opacity-70 disabled:cursor-not-allowed rounded-xl transition-colors shadow-sm shadow-emerald-700/20"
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
