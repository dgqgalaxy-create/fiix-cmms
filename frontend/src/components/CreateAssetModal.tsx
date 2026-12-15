import { useAnimatedClose } from '../hooks/useAnimatedClose';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useBackToClose } from '../hooks/useBackToClose';
import { useState, useEffect, useMemo } from 'react';
import { X, Loader2, Trash2 } from 'lucide-react';
import type { Asset, AssetPayload } from '../api/assets';
import { getAssets } from '../api/assets';
import { getZones } from '../api/zones';
import type { Zone } from '../api/zones';
import { getVendors, getItems } from '../api/inventory';
import { getAssetCategories, type AssetCategory } from '../api/categories';
import type { Vendor, Item } from '../api/inventory';
import {
  ASSET_KIND_LABELS,
  assetKindLetter,
  sectionCodeLetter,
  type AssetKindValue,
} from '../utils/assetSection';
import { SearchableSelect } from './ui/SearchableSelect';
import { Skeleton } from './common/Skeleton';
import { asApiError } from '../utils/apiError';
import { useFieldConfig } from '../api/fieldConfig';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: AssetPayload) => Promise<void>;
  initialData?: Asset | null;
  /** Al crear un componente desde la jerarquía: equipo padre ya elegido. */
  defaultParentId?: string | null;
}

export const CreateAssetModal = ({ isOpen, onClose, onSubmit, initialData, defaultParentId }: Props) => {
  const { closing, requestClose } = useAnimatedClose(onClose, isOpen);
  // Campos propios que la empresa ocultó, renombró o hizo obligatorios (Configuración).
  const f = useFieldConfig('ASSET');
  const mark = (key: string, byDefault = false) => (f.required(key, byDefault) ? ' *' : ' (Opcional)');
  useEscapeKey(requestClose, isOpen && !closing);
  useBackToClose(requestClose, isOpen);
  const [internalCode, setInternalCode] = useState('');
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<'OPERATIVO' | 'EN_MANTENIMIENTO' | 'FUERA_DE_SERVICIO'>('OPERATIVO');
  const [zoneId, setZoneId] = useState('');
  const [zoneSectionId, setZoneSectionId] = useState('');
  const [assetKind, setAssetKind] = useState<AssetKindValue | ''>('');
  const [vendorId, setVendorId] = useState('');
  const [price, setPrice] = useState('');
  const [acquisitionDate, setAcquisitionDate] = useState('');
  const [usefulLife, setUsefulLife] = useState('');
  const [residualValue, setResidualValue] = useState('');
  const [warrantyUntil, setWarrantyUntil] = useState('');
  const [warrantyNotes, setWarrantyNotes] = useState('');
  const [isCritical, setIsCritical] = useState(false);
  const [isObsolete, setIsObsolete] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [categories, setCategories] = useState<AssetCategory[]>([]);
  const [parentId, setParentId] = useState('');
  const [allAssets, setAllAssets] = useState<Asset[]>([]);
  
  const [zones, setZones] = useState<Zone[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [isLoadingZones, setIsLoadingZones] = useState(false);
  const [isLoadingVendors, setIsLoadingVendors] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [parts, setParts] = useState<{ item_id: string; quantity: number }[]>([]);
  const [selectedPartId, setSelectedPartId] = useState('');
  const [selectedPartQty, setSelectedPartQty] = useState('1');

  const selectedZone = zones.find((z) => z.id === zoneId);
  const zoneSections = selectedZone?.sections || [];
  const needsSection = Boolean(
    selectedZone?.has_sections && zoneSections.length > 0
  );
  const selectedSectionName =
    zoneSections.find((s) => s.id === zoneSectionId)?.name || null;

  // Cálculo trivial: sin useMemo (el compilador de React no podía conservarlo).
  const codePreview = (() => {
    const s = needsSection
      ? sectionCodeLetter(selectedSectionName)
      : sectionCodeLetter(null);
    const t = assetKind ? assetKindLetter(assetKind) : '?';
    return `MTTO-····-${s}-···-${t}`;
  })();

  const willRegenerateOnEdit = useMemo(() => {
    if (!initialData) return false;
    const nameChanged =
      name.trim().toLowerCase().replace(/\s+/g, ' ') !==
      initialData.name.trim().toLowerCase().replace(/\s+/g, ' ');
    const zoneChanged = zoneId !== (initialData.zone_id || '');
    const nextSectionId = needsSection ? zoneSectionId || null : null;
    const sectionChanged =
      (nextSectionId || null) !== (initialData.zone_section_id || null);
    const kindChanged = assetKind !== (initialData.asset_kind || '');
    return nameChanged || zoneChanged || sectionChanged || kindChanged;
  }, [initialData, name, zoneId, needsSection, zoneSectionId, assetKind]);

  useEffect(() => {
    if (isOpen) {
      if (initialData) {
        setInternalCode(initialData.internal_code);
        setName(initialData.name);
        setBrand(initialData.brand);
        setModel(initialData.model);
        setSerialNumber(initialData.serial_number || '');
        setDescription(initialData.description || '');
        setStatus(initialData.status);
        setZoneId(initialData.zone_id || '');
        setZoneSectionId(initialData.zone_section_id || '');
        setAssetKind(initialData.asset_kind || '');
        setVendorId(initialData.vendor_id || '');
        setPrice(initialData.price?.toString() || '');
        setAcquisitionDate(initialData.acquisition_date ? String(initialData.acquisition_date).slice(0, 10) : '');
        setUsefulLife(initialData.useful_life_years != null ? String(initialData.useful_life_years) : '');
        setResidualValue(initialData.residual_value != null ? String(initialData.residual_value) : '');
        setWarrantyUntil(initialData.warranty_until ? String(initialData.warranty_until).slice(0, 10) : '');
        setWarrantyNotes(initialData.warranty_notes || '');
        setIsCritical(initialData.is_critical || false);
        setIsObsolete(initialData.is_obsolete || false);
        setParentId(initialData.parent_id || '');
        setCategoryId(initialData.category_id || initialData.category?.id || '');
        setParts(
          (initialData.parts || [])
            .map((p) => ({ item_id: p.item?.id || '', quantity: p.quantity }))
            .filter((p) => p.item_id)
        );
      } else {
        setInternalCode('');
        setName('');
        setBrand('');
        setModel('');
        setSerialNumber('');
        setDescription('');
        setStatus('OPERATIVO');
        setZoneId('');
        setZoneSectionId('');
        setAssetKind('');
        setVendorId('');
        setPrice('');
        setWarrantyUntil('');
        setWarrantyNotes('');
        setAcquisitionDate('');
        setUsefulLife('');
        setResidualValue('');
        setIsCritical(false);
        setIsObsolete(false);
        setParentId(defaultParentId || '');
        setCategoryId('');
        setParts([]);
        setSelectedPartId('');
        setSelectedPartQty('1');
      }
      setImageFile(null);
      setDocumentFile(null);
      setError('');

      setIsLoadingZones(true);
      getZones()
        .then((data) => {
          setZones(data);
          if (data.length > 0 && !initialData?.zone_id) setZoneId((current) => current || data[0].id);
        })
        .catch(() => {
          setError('Error al cargar las zonas');
        })
        .finally(() => {
          setIsLoadingZones(false);
        });

      setIsLoadingVendors(true);
      getVendors()
        .then((data) => {
          setVendors(data);
        })
        .catch(() => {})
        .finally(() => {
          setIsLoadingVendors(false);
        });

      getAssetCategories()
        .then((data) => setCategories(data.filter((c) => c.is_active)))
        .catch(() => {});

      getItems()
        .then((data) => setItems(data))
        .catch(() => {});

      getAssets({ includeObsolete: 'false' })
        .then((data) => {
          setAllAssets(data);
          // Componente nuevo: hereda la zona y sección de su equipo padre.
          const parent = !initialData && defaultParentId ? data.find((a) => a.id === defaultParentId) : null;
          if (parent?.zone_id) {
            setZoneId(parent.zone_id);
            setZoneSectionId(parent.zone_section_id || '');
          }
        })
        .catch(() => {});
    }
  }, [isOpen, initialData, defaultParentId]);

  // Opciones de equipo padre: excluye al propio activo y a sus componentes (evita ciclos).
  const parentOptions = useMemo(() => {
    const blocked = new Set<string>();
    if (initialData) {
      blocked.add(initialData.id);
      let grew = true;
      while (grew) {
        grew = false;
        for (const candidate of allAssets) {
          if (candidate.parent_id && blocked.has(candidate.parent_id) && !blocked.has(candidate.id)) {
            blocked.add(candidate.id);
            grew = true;
          }
        }
      }
    }
    return allAssets
      .filter((candidate) => !blocked.has(candidate.id))
      .map((candidate) => ({
        value: candidate.id,
        label: `${candidate.name} · ${candidate.internal_code}${candidate.zone?.name ? ` · ${candidate.zone.name}` : ''}`,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, 'es'));
  }, [allAssets, initialData]);

  const handleParentChange = (nextParentId: string) => {
    setParentId(nextParentId);
    if (initialData || !nextParentId) return;
    const parent = allAssets.find((candidate) => candidate.id === nextParentId);
    if (parent?.zone_id) {
      setZoneId(parent.zone_id);
      setZoneSectionId(parent.zone_section_id || '');
    }
  };

  const handleZoneChange = (nextZoneId: string) => {
    setZoneId(nextZoneId);
    setZoneSectionId('');
  };

  const addPart = () => {
    if (!selectedPartId) return;
    const qty = Number(selectedPartQty) || 1;
    setParts((prev) => {
      const exists = prev.some((p) => p.item_id === selectedPartId);
      if (exists) {
        return prev.map((p) => (p.item_id === selectedPartId ? { ...p, quantity: qty } : p));
      }
      return [...prev, { item_id: selectedPartId, quantity: qty }];
    });
    setSelectedPartId('');
    setSelectedPartQty('1');
  };

  const removePart = (itemId: string) => {
    setParts((prev) => prev.filter((p) => p.item_id !== itemId));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (!zoneId) {
        setError('Debes seleccionar una zona');
        return;
      }
      if (needsSection && !zoneSectionId) {
        setError('Debes seleccionar una sección de la zona');
        return;
      }
      if (!assetKind) {
        setError('Debes indicar si es Activo fijo o Controlable');
        return;
      }
      const requiredChecks: Array<[string, string, boolean, boolean]> = [
        ['category', 'Categoría', !!categoryId, false],
        ['brand', 'Marca', !!brand.trim(), true],
        ['model', 'Modelo', !!model.trim(), true],
        ['vendor', 'Proveedor', !!vendorId, false],
        ['price', 'Precio de compra', price !== '', false],
        ['acquisition_date', 'Fecha de adquisición', !!acquisitionDate, false],
        ['useful_life', 'Vida útil (años)', usefulLife !== '', false],
        ['residual_value', 'Valor residual', residualValue !== '', false],
        ['serial_number', 'Número de serie', !!serialNumber.trim(), false],
        ['description', 'Descripción', !!description.trim(), false],
        // Archivos: al editar ya puede tener uno guardado; solo se exigen al registrar.
        ['image', 'Foto del equipo', !!imageFile || !!initialData, false],
        ['document', 'Ficha técnica / manual', !!documentFile || !!initialData, false],
      ];
      const missing = requiredChecks.find(([key, , filled, byDefault]) => f.required(key, byDefault) && !filled);
      if (missing) {
        setError(`El campo «${f.label(missing[0], missing[1])}» es obligatorio`);
        return;
      }
      setIsSubmitting(true);
      setError('');
      
      const submitData = new FormData();
      submitData.append('name', name);
      submitData.append('brand', brand);
      submitData.append('model', model);
      submitData.append('serial_number', serialNumber);
      submitData.append('description', description);
      submitData.append('status', status);
      submitData.append('zone_id', zoneId);
      submitData.append('vendor_id', vendorId);
      submitData.append('price', price);
      submitData.append('acquisition_date', acquisitionDate);
      submitData.append('useful_life_years', usefulLife);
      submitData.append('residual_value', residualValue);
      submitData.append('warranty_until', warrantyUntil);
      submitData.append('warranty_notes', warrantyNotes);
      submitData.append('zone_section_id', needsSection ? zoneSectionId : '');
      submitData.append('asset_kind', assetKind);
      submitData.append('is_critical', String(isCritical));
      submitData.append('is_obsolete', String(isObsolete));
      submitData.append('parts', JSON.stringify(parts));
      submitData.append('category_id', categoryId);
      submitData.append('parent_id', parentId);
      
      if (imageFile) submitData.append('image', imageFile);
      if (documentFile) submitData.append('document', documentFile);

      await onSubmit(submitData);
      onClose();
    } catch (caught) {
      const err = asApiError(caught);
      setError(err.response?.data?.error || 'Error al guardar el activo');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${closing ? 'animate-fade-out' : 'animate-in fade-in duration-150'}`}>
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={requestClose}></div>

      <div className={`relative bg-white dark:bg-slate-900 rounded-3xl shadow-2xl w-full max-w-xl overflow-hidden flex flex-col max-h-[90vh] ${closing ? 'animate-zoom-out' : 'animate-in zoom-in-95 duration-200'}`}>
        <div className="px-6 py-5 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center bg-slate-50/50 dark:bg-slate-900/50">
          <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">{initialData ? 'Editar Activo' : 'Registrar Nuevo Activo'}</h2>
          <button onClick={requestClose} className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 dark:bg-slate-800 rounded-full transition-colors">
            <X size={20} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto">
          {error && (
            <div className="mb-5 p-3 bg-red-50 text-red-600 rounded-xl text-sm font-medium border border-red-100">
              {error}
            </div>
          )}

          <form id="create-asset-form" onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Código Interno</label>
                <input
                  type="text"
                  disabled
                  className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-sm cursor-not-allowed"
                  value={
                    initialData
                      ? willRegenerateOnEdit
                        ? `Se regenerará → ${codePreview}`
                        : internalCode
                      : codePreview
                  }
                />
                <p className="text-xs text-slate-400 mt-1">
                  {initialData
                    ? willRegenerateOnEdit
                      ? 'Al cambiar nombre, zona, sección o tipo (fijo/controlable), el código se regenera automáticamente.'
                      : 'El código se mantiene si no cambias nombre, zona, sección ni tipo.'
                    : 'Formato MTTO-NNNN-S-DDD-T. NNNN y DDD se asignan al guardar.'}
                </p>
              </div>
              {f.show('category') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('category', 'Categoría')}{f.required('category') ? ' *' : ''}</label>
                <select
                  required={f.required('category')}
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="">Sin categoría</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>{category.name}</option>
                  ))}
                </select>
              </div>
              )}

              <div>
                <label title="Operativo: en producción. En mantenimiento: fuera por trabajo. Fuera de servicio: no puede operar." className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Estado *</label>
                <SearchableSelect
                  value={status}
                  onChange={(v) => setStatus(v as typeof status)}
                  options={[
                    { value: 'OPERATIVO', label: 'Operativo' },
                    { value: 'EN_MANTENIMIENTO', label: 'En Mantenimiento' },
                    { value: 'FUERA_DE_SERVICIO', label: 'Fuera de Servicio' },
                  ]}
                  placeholder="Seleccionar estado…"
                  required
                  inputClassName="w-full px-4 py-2.5 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all"
                />
              </div>
            </div>

            {f.show('parent') && (
            <div>
              <label
                title="Úsalo para armar la jerarquía: línea → equipo → componente. Vacío = equipo principal."
                className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1"
              >
                {f.label('parent', 'Pertenece a (equipo padre)')}
              </label>
              <SearchableSelect
                value={parentId}
                onChange={handleParentChange}
                options={parentOptions}
                allowEmpty
                emptyLabel="— Ninguno: es un equipo principal —"
                placeholder="Ninguno: es un equipo principal"
                inputClassName="w-full px-4 py-2.5 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all"
              />
              <p className="text-xs text-slate-400 mt-1">
                Ej.: el motor pertenece a la bomba; la bomba, a la línea. Así sus costos y paros se suman al equipo padre.
                {!initialData && parentId && ' La zona y sección se toman del equipo padre (puedes cambiarlas).'}
              </p>
            </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label title="Nombre que verá el técnico en las órdenes. Sé específico y único." className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Nombre del Equipo *</label>
                <input type="text" required className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all" placeholder="Bomba centrífuga..." value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div>
                <label title="Área de la planta donde está instalado el equipo." className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Zona *</label>
                {isLoadingZones ? (
                  <div className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-500 dark:text-slate-400"><Skeleton className="h-3 w-24" /></div>
                ) : (
                  <SearchableSelect
                    required
                    value={zoneId}
                    onChange={handleZoneChange}
                    options={zones.map((z) => ({ value: z.id, label: z.name }))}
                    placeholder="Selecciona una zona"
                    inputClassName="w-full px-4 py-2.5 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all"
                  />
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                  Sección {needsSection ? '*' : ''}
                </label>
                {needsSection ? (
                  <>
                    <SearchableSelect
                      required
                      value={zoneSectionId}
                      onChange={setZoneSectionId}
                      options={zoneSections.map((s) => ({ value: s.id, label: s.name }))}
                      placeholder="Selecciona sección"
                      inputClassName="w-full px-4 py-2.5 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all"
                    />
                    <p className="text-xs text-slate-400 mt-1">
                      Secciones de la zona (administrables desde Activos → Administrar zonas).
                    </p>
                  </>
                ) : (
                  <>
                    <input
                      type="text"
                      disabled
                      className="w-full px-4 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-500 border border-slate-200 dark:border-slate-700 rounded-xl cursor-not-allowed"
                      value="Sin sección"
                    />
                    <p className="text-xs text-slate-400 mt-1">
                      Esta zona no tiene secciones configuradas (modo «Sin secciones» o lista vacía).
                    </p>
                  </>
                )}
              </div>
              <div>
                <label title="Fijo: maquinaria principal. Controlable: equipo auxiliar o herramienta." className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Tipo de activo *</label>
                <SearchableSelect
                  required
                  value={assetKind}
                  onChange={(v) => setAssetKind(v as AssetKindValue)}
                  options={[
                    { value: 'FIJO', label: `${ASSET_KIND_LABELS.FIJO} (F)` },
                    { value: 'CONTROLABLE', label: `${ASSET_KIND_LABELS.CONTROLABLE} (C)` },
                  ]}
                  placeholder="Selecciona tipo"
                  inputClassName="w-full px-4 py-2.5 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all"
                />
                <p className="text-xs text-slate-400 mt-1">Define la letra final del código (F o C).</p>
              </div>
            </div>

            {f.show('flags') && (
            <div className="flex flex-wrap gap-2">
              <label className="flex items-center gap-2.5 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isCritical}
                  onChange={(e) => setIsCritical(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-red-600 focus:ring-red-500"
                />
                <span className="text-sm font-medium text-slate-700 dark:text-slate-200">Equipo crítico</span>
                <span className="text-xs text-slate-400">(prioridad alta)</span>
              </label>
              <label className="flex items-center gap-2.5 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isObsolete}
                  onChange={(e) => setIsObsolete(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-slate-500 focus:ring-slate-400"
                />
                <span className="text-sm font-medium text-slate-700 dark:text-slate-200">Equipo obsoleto</span>
                <span className="text-xs text-slate-400">(se oculta por defecto)</span>
              </label>
            </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {f.show('brand') && (
              <div>
                <label title="Fabricante del equipo (ej. Siemens, ABB)." className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('brand', 'Marca')}{f.required('brand', true) ? ' *' : ''}</label>
                <input type="text" required={f.required('brand', true)} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all" placeholder="Goulds" value={brand} onChange={(e) => setBrand(e.target.value)} />
              </div>
              )}
              {f.show('model') && (
              <div>
                <label title="Modelo o número de parte del fabricante." className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('model', 'Modelo')}{f.required('model', true) ? ' *' : ''}</label>
                <input type="text" required={f.required('model', true)} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all" placeholder="3196" value={model} onChange={(e) => setModel(e.target.value)} />
              </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {f.show('vendor') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('vendor', 'Proveedor')}{mark('vendor')}</label>
                {isLoadingVendors ? (
                  <div className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-500 dark:text-slate-400"><Skeleton className="h-3 w-24" /></div>
                ) : (
                  <SearchableSelect
                    value={vendorId}
                    onChange={setVendorId}
                    options={vendors.map((v) => ({ value: v.id, label: v.name }))}
                    allowEmpty
                    emptyLabel="Sin proveedor registrado"
                    placeholder="Buscar proveedor…"

                    inputClassName="w-full px-4 py-2.5 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all"
                  />
                )}
              </div>
              )}
              {f.show('price') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('price', 'Precio de Compra')}{mark('price')}</label>
                <div className="relative">
                  <span className="absolute left-4 top-2.5 text-slate-500 dark:text-slate-400">$</span>
                  <input type="number" step="0.01" min="0" className="w-full pl-8 pr-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all" placeholder="0.00" value={price} onChange={(e) => setPrice(e.target.value)} />
                </div>
              </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {f.show('acquisition_date') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('acquisition_date', 'Fecha de adquisición')}{f.required('acquisition_date') ? ' *' : ''}</label>
                <input type="date" className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all" value={acquisitionDate} onChange={(e) => setAcquisitionDate(e.target.value)} />
              </div>
              )}
              {f.show('useful_life') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('useful_life', 'Vida útil (años)')}{f.required('useful_life') ? ' *' : ''}</label>
                <input type="number" min="1" step="1" className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all" placeholder="10" value={usefulLife} onChange={(e) => setUsefulLife(e.target.value)} />
              </div>
              )}
              {f.show('residual_value') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('residual_value', 'Valor residual')}{f.required('residual_value') ? ' *' : ''}</label>
                <input type="number" min="0" step="0.01" className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all" placeholder="0.00" value={residualValue} onChange={(e) => setResidualValue(e.target.value)} />
              </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="asset-warranty-until" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Garantía hasta <span className="text-xs font-normal text-slate-400">(opcional)</span></label>
                <input id="asset-warranty-until" type="date" className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all" value={warrantyUntil} onChange={(e) => setWarrantyUntil(e.target.value)} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="asset-warranty-notes" className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">Condiciones de la garantía <span className="text-xs font-normal text-slate-400">(opcional)</span></label>
                <input id="asset-warranty-notes" type="text" maxLength={500} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all" placeholder="Ej. Cubre motor y tarjeta; llamar a soporte 800…" value={warrantyNotes} onChange={(e) => setWarrantyNotes(e.target.value)} />
              </div>
              <p className="sm:col-span-3 -mt-2 text-[11px] text-slate-400">Se avisa 30 días antes de que venza y al crear una orden del equipo mientras siga vigente.</p>
            </div>

            {f.show('serial_number') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('serial_number', 'Número de Serie')}{mark('serial_number')}</label>
                <input type="text" className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all" placeholder="SN-12345" value={serialNumber} onChange={(e) => setSerialNumber(e.target.value)} />
              </div>
            </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {f.show('image') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('image', 'Foto del Equipo')}{mark('image')}</label>
                <input type="file" accept="image/*" onChange={(e) => setImageFile(e.target.files?.[0] || null)} className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-600 dark:text-slate-400 text-sm file:mr-4 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-emerald-50 file:text-emerald-700 hover:file:bg-emerald-100 transition-all cursor-pointer" />
              </div>
              )}
              {f.show('document') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('document', 'Ficha Técnica/Manual')}{mark('document')}</label>
                <input type="file" accept=".pdf,.doc,.docx" onChange={(e) => setDocumentFile(e.target.files?.[0] || null)} className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-600 dark:text-slate-400 text-sm file:mr-4 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 transition-all cursor-pointer" />
              </div>
              )}
            </div>

            {f.show('description') && (
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('description', 'Descripción')}{mark('description')}</label>
              <textarea rows={2} className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all resize-none" placeholder="Detalles adicionales..." value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            )}

            {f.show('parts') && (
            <div className="border-t border-slate-200 dark:border-slate-700 pt-4">
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">{f.label('parts', 'Refacciones que usa este activo')}</label>
              <p className="text-xs text-slate-400 mb-2">Selecciona del inventario y asigna la cantidad.</p>
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <SearchableSelect
                    value={selectedPartId}
                    onChange={setSelectedPartId}
                    options={items
                      .filter((i) => i.is_active !== false)
                      .map((i) => ({ value: i.id, label: `${i.internal_code} · ${i.name}` }))}
                    placeholder="Buscar refacción…"
                    inputClassName="w-full px-4 py-2.5 pr-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all"
                  />
                </div>
                <div className="w-24">
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={selectedPartQty}
                    onChange={(e) => setSelectedPartQty(e.target.value)}
                    placeholder="Cant."
                    className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-emerald-600 outline-none transition-all"
                  />
                </div>
                <button
                  type="button"
                  onClick={addPart}
                  disabled={!selectedPartId}
                  className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-medium disabled:opacity-50 transition-colors"
                >
                  Agregar
                </button>
              </div>

              {parts.length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {parts.map((p) => {
                    const item = items.find((i) => i.id === p.item_id);
                    return (
                      <li key={p.item_id} className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm">
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="text-slate-700 dark:text-slate-200 truncate">{item?.name || 'Refacción'}</span>
                          {item?.internal_code && <span className="text-slate-400 text-xs shrink-0">{item.internal_code}</span>}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-slate-600 dark:text-slate-300 font-medium">{p.quantity}</span>
                          <button type="button" onClick={() => removePart(p.item_id)} className="p-1 text-slate-400 hover:text-red-600 rounded-lg" title="Quitar">
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            )}
          </form>
        </div>

        <div className="px-6 py-5 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-3 bg-slate-50/50 dark:bg-slate-900/50">
          <button type="button" onClick={requestClose} className="px-5 py-2.5 text-sm font-medium text-slate-600 dark:text-slate-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-colors">Cancelar</button>
          <button type="submit" form="create-asset-form" disabled={isSubmitting} className="px-6 py-2.5 flex items-center justify-center gap-2 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-400 dark:text-emerald-950 disabled:opacity-70 rounded-xl shadow-sm shadow-emerald-500/20 transition-colors">
            {isSubmitting && <Loader2 className="animate-spin" size={16} />}
            Guardar Activo
          </button>
        </div>
      </div>
    </div>
  );
};