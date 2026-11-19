import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  collection,
  getDocs,
  doc,
  updateDoc,
  setDoc,
  addDoc,
} from 'firebase/firestore';
import {
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Printer,
  Save,
  Trash2,
  ArrowLeft,
  Search,
  Loader2,
  AlertCircle,
  Wrench,
  User,
  MapPin,
  Phone,
  ShieldCheck,
  FileCheck2,
  RefreshCw,
} from 'lucide-react';
import { db, AuthState } from '../lib/firebase';
import { compressImage } from '../lib/imageCompressor';
import { FixitLogo } from './FixitLogo';
import { WorkClosureChecklist, WorkClosureReportData, normalizeStatus } from '../types';

interface WorkClosureReportProps {
  initialOrderId?: string;
  authState?: AuthState;
  onBack?: () => void;
}

interface ActiveOrderOption {
  id: string;
  sourceCollection: 'orders' | 'requests';
  orderCode: string;
  clienteNombre: string;
  clienteTelefono: string;
  servicio: string;
  direccion: string;
  estado: string;
  fecha: string;
  existingReport?: WorkClosureReportData;
}

const MAX_PHOTOS_PER_BLOCK = 2;

const CHECKLIST_ITEMS: { key: keyof WorkClosureChecklist; label: string; helper: string }[] = [
  {
    key: 'area_limpia',
    label: 'Área de trabajo limpia y ordenada',
    helper: 'Residuos retirados y superficie entregada en óptimas condiciones.',
  },
  {
    key: 'prueba_funcionamiento',
    label: 'Prueba de funcionamiento realizada con el cliente',
    helper: 'Equipo o reparación verificado operando correctamente frente al cliente.',
  },
  {
    key: 'sin_fugas_conexiones',
    label: 'Sin fugas / conexiones verificadas',
    helper: 'Sellos, tuberías, conexiones eléctricas o fijaciones comprobadas.',
  },
  {
    key: 'garantia_explicada',
    label: 'Garantía FIXIT de 30 días explicada',
    helper: 'Se informó cobertura de mano de obra y canal oficial de soporte.',
  },
];

function extractOrderCode(data: Record<string, any>, fallbackId: string): string {
  return (
    data.codigo_seguimiento ||
    data.numero_pedido ||
    data.orderNumber ||
    data.consecutiveId ||
    fallbackId
  );
}

function extractServiceName(data: Record<string, any>): string {
  return (
    data.servicio_probable?.service_name ||
    data.servicio_probable?.nombre ||
    data.servicio ||
    data.serviceName ||
    'Servicio Técnico FIXIT'
  );
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('No se pudo leer la imagen.'));
      }
    };
    reader.onerror = () => reject(new Error('Error leyendo archivo de imagen.'));
    reader.readAsDataURL(file);
  });
}

export const WorkClosureReport: React.FC<WorkClosureReportProps> = ({
  initialOrderId,
  authState,
  onBack,
}) => {
  const currentUser = authState?.user || null;

  // Ordenes activas de Firestore
  const [orders, setOrders] = useState<ActiveOrderOption[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [orderSearch, setOrderSearch] = useState('');
  const [entryMode, setEntryMode] = useState<'select' | 'manual'>('select');
  const [selectedOrderKey, setSelectedOrderKey] = useState<string>('');

  // Campos de orden (autocompletados o manuales)
  const [orderCode, setOrderCode] = useState('');
  const [clienteNombre, setClienteNombre] = useState('');
  const [clienteTelefono, setClienteTelefono] = useState('');
  const [servicio, setServicio] = useState('');
  const [direccion, setDireccion] = useState('');

  // Evidencia fotográfica (máx. 2 por bloque)
  const [beforePhotos, setBeforePhotos] = useState<string[]>([]);
  const [afterPhotos, setAfterPhotos] = useState<string[]>([]);
  const [compressingBlock, setCompressingBlock] = useState<'before' | 'after' | null>(null);

  // Checklist táctil de cierre
  const [checklist, setChecklist] = useState<WorkClosureChecklist>({
    area_limpia: false,
    prueba_funcionamiento: false,
    sin_fugas_conexiones: false,
    garantia_explicada: false,
  });

  // Observaciones y materiales
  const [observacionesTecnicas, setObservacionesTecnicas] = useState('');
  const [materialesUsados, setMaterialesUsados] = useState('');

  // Estado de guardado
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<{
    message: string;
    savedAt: string;
    orderCode: string;
  } | null>(null);

  const beforeInputRef = useRef<HTMLInputElement>(null);
  const afterInputRef = useRef<HTMLInputElement>(null);

  const applySelectedOrder = (order: ActiveOrderOption) => {
    setSelectedOrderKey(`${order.sourceCollection}:${order.id}`);
    setOrderCode(order.orderCode);
    setClienteNombre(order.clienteNombre);
    setClienteTelefono(order.clienteTelefono);
    setServicio(order.servicio);
    setDireccion(order.direccion);

    if (order.existingReport) {
      setBeforePhotos(order.existingReport.fotos_antes || []);
      setAfterPhotos(order.existingReport.fotos_despues || []);
      if (order.existingReport.checklist) {
        setChecklist(order.existingReport.checklist);
      }
      setObservacionesTecnicas(order.existingReport.observaciones_tecnicas || '');
      setMaterialesUsados(order.existingReport.materiales_usados || '');
    }
  };

  // Cargar órdenes activas desde Firestore (orders + requests deduplicadas)
  const fetchOrders = async () => {
    setLoadingOrders(true);
    try {
      const [ordersSnap, requestsSnap] = await Promise.allSettled([
        getDocs(collection(db, 'orders')),
        getDocs(collection(db, 'requests')),
      ]);

      const merged = new Map<string, ActiveOrderOption>();

      const ingestDoc = (
        id: string,
        data: Record<string, any>,
        sourceCollection: 'orders' | 'requests'
      ) => {
        const code = extractOrderCode(data, id);
        const normalized = normalizeStatus(data.estado);
        const isInitialMatch =
          Boolean(initialOrderId) &&
          (id === initialOrderId || code.toLowerCase() === initialOrderId!.toLowerCase());

        // Omitir canceladas o archivadas salvo que coincida exactamente con initialOrderId
        if (!isInitialMatch && (normalized === 'CANCELADA' || normalized === 'ARCHIVADA' || data.isArchived)) {
          return;
        }

        const dedupKey = code.trim().toUpperCase() || id;
        const option: ActiveOrderOption = {
          id,
          sourceCollection,
          orderCode: code,
          clienteNombre: data.cliente?.nombre || data.cliente_nombre || 'Cliente FIXIT',
          clienteTelefono: data.cliente?.telefono || data.cliente_telefono || '',
          servicio: extractServiceName(data),
          direccion: data.direccion || data.ubicacion || 'Ciudad de Panamá',
          estado: data.estado || 'NUEVA',
          fecha: data.fecha || data.createdAt || '',
          existingReport: data.reporte_cierre,
        };

        // Si ya existe el mismo folio en orders, priorizar requests cuando sea la fuente operativa
        if (!merged.has(dedupKey) || sourceCollection === 'requests') {
          merged.set(dedupKey, option);
        }
      };

      if (ordersSnap.status === 'fulfilled') {
        ordersSnap.value.forEach((docSnap) =>
          ingestDoc(docSnap.id, docSnap.data() as Record<string, any>, 'orders')
        );
      }
      if (requestsSnap.status === 'fulfilled') {
        requestsSnap.value.forEach((docSnap) =>
          ingestDoc(docSnap.id, docSnap.data() as Record<string, any>, 'requests')
        );
      }

      const sorted = Array.from(merged.values()).sort((a, b) => {
        const aDone = normalizeStatus(a.estado) === 'COMPLETADA' ? 1 : 0;
        const bDone = normalizeStatus(b.estado) === 'COMPLETADA' ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone; // Activas primero
        return String(b.fecha).localeCompare(String(a.fecha));
      });

      setOrders(sorted);

      // Si viene /cierre/:orderId, preseleccionar automáticamente
      if (initialOrderId) {
        const match = sorted.find(
          (o) =>
            o.id === initialOrderId ||
            o.orderCode.toLowerCase() === initialOrderId.toLowerCase()
        );
        if (match) {
          setEntryMode('select');
          applySelectedOrder(match);
        } else {
          setEntryMode('manual');
          setOrderCode(initialOrderId);
        }
      }
    } catch (err) {
      console.warn('[FIXIT Cierre] Error cargando órdenes de Firestore:', err);
    } finally {
      setLoadingOrders(false);
    }
  };

  useEffect(() => {
    fetchOrders();
  }, [initialOrderId]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(
      (o) =>
        o.orderCode.toLowerCase().includes(q) ||
        o.clienteNombre.toLowerCase().includes(q) ||
        o.servicio.toLowerCase().includes(q) ||
        o.direccion.toLowerCase().includes(q)
    );
  }, [orders, orderSearch]);

  const selectedOrder = useMemo(
    () => orders.find((o) => `${o.sourceCollection}:${o.id}` === selectedOrderKey) || null,
    [orders, selectedOrderKey]
  );

  const checklistCompletedCount = useMemo(
    () => Object.values(checklist).filter(Boolean).length,
    [checklist]
  );

  const handleCapturePhoto = async (
    event: React.ChangeEvent<HTMLInputElement>,
    block: 'before' | 'after'
  ) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;

    const currentList = block === 'before' ? beforePhotos : afterPhotos;
    const remainingSlots = MAX_PHOTOS_PER_BLOCK - currentList.length;
    if (remainingSlots <= 0) {
      event.target.value = '';
      return;
    }

    setCompressingBlock(block);
    setSaveError(null);

    try {
      const filesToProcess = Array.from(files).slice(0, remainingSlots);
      const compressedList: string[] = [];

      for (const file of filesToProcess) {
        const rawDataUrl = await readFileAsDataUrl(file);
        // Comprimir con compressImage manteniendo peso liviano para Firestore y acta PDF
        const compressed = await compressImage(rawDataUrl, 900, 900, 0.7);
        compressedList.push(compressed);
      }

      if (block === 'before') {
        setBeforePhotos((prev) => [...prev, ...compressedList].slice(0, MAX_PHOTOS_PER_BLOCK));
      } else {
        setAfterPhotos((prev) => [...prev, ...compressedList].slice(0, MAX_PHOTOS_PER_BLOCK));
      }
    } catch (err) {
      console.error('[FIXIT Cierre] Error procesando fotografía:', err);
      setSaveError('No se pudo procesar la foto seleccionada. Intenta nuevamente.');
    } finally {
      setCompressingBlock(null);
      event.target.value = '';
    }
  };

  const removePhoto = (block: 'before' | 'after', index: number) => {
    if (block === 'before') {
      setBeforePhotos((prev) => prev.filter((_, i) => i !== index));
    } else {
      setAfterPhotos((prev) => prev.filter((_, i) => i !== index));
    }
  };

  const toggleChecklistItem = (key: keyof WorkClosureChecklist) => {
    setChecklist((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const markAllChecklist = () => {
    setChecklist({
      area_limpia: true,
      prueba_funcionamiento: true,
      sin_fugas_conexiones: true,
      garantia_explicada: true,
    });
  };

  const handleSaveClosure = async () => {
    setSaveError(null);
    setSaveSuccess(null);

    const effectiveCode =
      orderCode.trim() ||
      `FIX-${new Date().getFullYear().toString().slice(-2)}${String(
        new Date().getMonth() + 1
      ).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;

    if (!clienteNombre.trim() || !servicio.trim()) {
      setSaveError(
        'Selecciona una orden activa o completa al menos el nombre del cliente y el servicio.'
      );
      return;
    }

    setIsSaving(true);
    const nowIso = new Date().toISOString();
    const tecnicoNombre =
      currentUser?.displayName || currentUser?.nombre || currentUser?.email || 'Técnico FIXIT';

    const reporteCierre: WorkClosureReportData = {
      order_code: effectiveCode,
      cliente_nombre: clienteNombre.trim(),
      cliente_telefono: clienteTelefono.trim(),
      servicio: servicio.trim(),
      direccion: direccion.trim() || 'Ciudad de Panamá',
      fotos_antes: beforePhotos,
      fotos_despues: afterPhotos,
      checklist,
      observaciones_tecnicas: observacionesTecnicas.trim(),
      materiales_usados: materialesUsados.trim(),
      tecnico_uid: currentUser?.uid || '',
      tecnico_nombre: tecnicoNombre,
      fecha_cierre: nowIso,
    };

    try {
      if (entryMode === 'select' && selectedOrder) {
        const updatePayload = {
          estado: 'Completado',
          reporte_cierre: reporteCierre,
          updatedAt: nowIso,
        };

        if (selectedOrder.sourceCollection === 'orders') {
          await updateDoc(doc(db, 'orders', selectedOrder.id), updatePayload);
        } else {
          // Intentar actualizar en la colección operativa (requests) y respaldar en orders
          try {
            await updateDoc(doc(db, 'requests', selectedOrder.id), updatePayload);
            // Espejo best-effort en orders para consistencia
            await setDoc(
              doc(db, 'orders', selectedOrder.id),
              {
                codigo_seguimiento: effectiveCode,
                numero_pedido: effectiveCode,
                cliente: {
                  nombre: clienteNombre.trim(),
                  telefono: clienteTelefono.trim(),
                },
                servicio_probable: {
                  nombre: servicio.trim(),
                  service_name: servicio.trim(),
                },
                direccion: direccion.trim() || 'Ciudad de Panamá',
                tecnico_id: currentUser?.uid || '',
                tecnico_nombre: tecnicoNombre,
                ...updatePayload,
              },
              { merge: true }
            ).catch(() => {});
          } catch (reqErr) {
            console.warn('[FIXIT Cierre] Fallback a colección orders:', reqErr);
            await setDoc(
              doc(db, 'orders', selectedOrder.id),
              {
                codigo_seguimiento: effectiveCode,
                numero_pedido: effectiveCode,
                cliente: {
                  nombre: clienteNombre.trim(),
                  telefono: clienteTelefono.trim(),
                },
                servicio_probable: {
                  nombre: servicio.trim(),
                  service_name: servicio.trim(),
                },
                direccion: direccion.trim() || 'Ciudad de Panamá',
                tecnico_id: currentUser?.uid || '',
                tecnico_nombre: tecnicoNombre,
                ...updatePayload,
              },
              { merge: true }
            );
          }
        }
      } else {
        // Ingreso manual: registrar cierre directamente en la colección orders
        await addDoc(collection(db, 'orders'), {
          codigo_seguimiento: effectiveCode,
          numero_pedido: effectiveCode,
          cliente: {
            nombre: clienteNombre.trim(),
            telefono: clienteTelefono.trim(),
          },
          servicio_probable: {
            nombre: servicio.trim(),
            service_name: servicio.trim(),
          },
          direccion: direccion.trim() || 'Ciudad de Panamá',
          estado: 'Completado',
          reporte_cierre: reporteCierre,
          creado_por_uid: currentUser?.uid || '',
          tecnico_id: currentUser?.uid || '',
          tecnico_nombre: tecnicoNombre,
          fecha: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      setOrderCode(effectiveCode);
      setSaveSuccess({
        message: 'Cierre de trabajo guardado en sistema y orden marcada como Completado.',
        savedAt: new Date(nowIso).toLocaleString('es-PA', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }),
        orderCode: effectiveCode,
      });

      // Refrescar lista de órdenes en segundo plano
      fetchOrders();
    } catch (err: any) {
      console.error('[FIXIT Cierre] Error guardando reporte de cierre:', err);
      setSaveError(
        err?.message ||
          'No se pudo guardar el reporte de cierre en Firestore. Verifica tu conexión e inténtalo de nuevo.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handlePrintActa = () => {
    window.print();
  };

  const formattedDate = new Date().toLocaleDateString('es-PA', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const tecnicoDisplay =
    currentUser?.displayName || currentUser?.nombre || currentUser?.email || 'Técnico FIXIT';

  return (
    <div className="max-w-3xl mx-auto px-3 sm:px-6 py-4 sm:py-6">
      {/* ============================================================ */}
      {/* INTERFAZ INTERACTIVA (OCULTA AL IMPRIMIR)                    */}
      {/* ============================================================ */}
      <div className="space-y-5 print:hidden">
        {/* Cabecera estilo Copeland / FIXIT */}
        <div className="bg-[#082D60] text-white rounded-3xl p-4 sm:p-5 shadow-md border border-[#0B72D9]/30">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  aria-label="Volver"
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}
              <div>
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#0B72D9] bg-white/95 px-2 py-0.5 rounded-md inline-block mb-1">
                  Cierre Técnico · Evidencia
                </span>
                <h1 className="font-serif font-bold text-lg sm:text-xl leading-tight text-white">
                  Reporte de Cierre de Trabajo
                </h1>
              </div>
            </div>
            <div className="w-11 h-11 rounded-2xl bg-[#0B72D9] flex items-center justify-center shadow-inner shrink-0">
              <Camera className="w-5 h-5 text-white" />
            </div>
          </div>
          <p className="text-xs text-white/80 mt-2.5 leading-relaxed">
            Registra evidencia fotográfica Antes/Después, completa la lista de verificación y genera el Acta PDF de entrega con garantía FIXIT.
          </p>
        </div>

        {/* Bloque 1: Selector de Orden Activa o Ingreso Manual */}
        <section className="bg-[#FFFEFA] border border-[#DED4C5] rounded-3xl p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-[#082D60]/10 text-[#082D60] flex items-center justify-center">
                <Wrench className="w-4 h-4" />
              </div>
              <h2 className="font-serif font-bold text-base text-[#082D60]">
                1. Orden de Trabajo
              </h2>
            </div>

            <div className="inline-flex rounded-xl bg-[#F6F4EF] border border-[#DED4C5] p-1">
              <button
                type="button"
                onClick={() => setEntryMode('select')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  entryMode === 'select'
                    ? 'bg-[#082D60] text-white shadow-2xs'
                    : 'text-[#756A5D] hover:text-[#082D60]'
                }`}
              >
                Orden Activa
              </button>
              <button
                type="button"
                onClick={() => {
                  setEntryMode('manual');
                  setSelectedOrderKey('');
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  entryMode === 'manual'
                    ? 'bg-[#082D60] text-white shadow-2xs'
                    : 'text-[#756A5D] hover:text-[#082D60]'
                }`}
              >
                Ingreso Manual
              </button>
            </div>
          </div>

          {entryMode === 'select' ? (
            <div className="space-y-3">
              {/* Buscador rápido */}
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#756A5D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="Buscar por FIX-YYMM-####, cliente o servicio..."
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[#F6F4EF] border border-[#DED4C5] text-xs sm:text-sm text-[#1F2421] focus:outline-none focus:border-[#0B72D9]"
                  />
                </div>
                <button
                  type="button"
                  onClick={fetchOrders}
                  disabled={loadingOrders}
                  title="Actualizar lista de órdenes"
                  className="p-2.5 rounded-xl bg-[#F6F4EF] hover:bg-[#DED4C5]/50 border border-[#DED4C5] text-[#082D60] transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingOrders ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {loadingOrders ? (
                <div className="flex items-center justify-center gap-2 py-6 text-xs text-[#756A5D]">
                  <Loader2 className="w-4 h-4 animate-spin text-[#0B72D9]" />
                  <span>Cargando órdenes activas desde Firestore...</span>
                </div>
              ) : filteredOrders.length === 0 ? (
                <div className="p-4 rounded-2xl bg-[#F6F4EF] border border-dashed border-[#DED4C5] text-center space-y-2">
                  <p className="text-xs text-[#756A5D]">
                    No se encontraron órdenes activas que coincidan.
                  </p>
                  <button
                    type="button"
                    onClick={() => setEntryMode('manual')}
                    className="text-xs font-bold text-[#0B72D9] hover:underline cursor-pointer"
                  >
                    Cambiar a ingreso manual →
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <label
                    htmlFor="closure-order-select"
                    className="block text-[11px] font-bold uppercase tracking-wider text-[#756A5D]"
                  >
                    Selecciona la orden ({filteredOrders.length})
                  </label>
                  <select
                    id="closure-order-select"
                    value={selectedOrderKey}
                    onChange={(e) => {
                      const found = orders.find(
                        (o) => `${o.sourceCollection}:${o.id}` === e.target.value
                      );
                      if (found) applySelectedOrder(found);
                      else setSelectedOrderKey('');
                    }}
                    className="w-full px-3.5 py-3 rounded-xl bg-[#F6F4EF] border border-[#DED4C5] text-xs sm:text-sm font-semibold text-[#082D60] focus:outline-none focus:border-[#0B72D9]"
                  >
                    <option value="">-- Seleccionar orden (FIX-YYMM-####) --</option>
                    {filteredOrders.map((ord) => (
                      <option key={`${ord.sourceCollection}:${ord.id}`} value={`${ord.sourceCollection}:${ord.id}`}>
                        {ord.orderCode} · {ord.clienteNombre} · {ord.servicio} ({ord.estado})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {selectedOrder && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3.5 rounded-2xl bg-[#F6F4EF] border border-[#DED4C5] text-xs">
                  <div className="flex items-center gap-2 text-[#082D60] font-bold">
                    <FileCheck2 className="w-4 h-4 text-[#0B72D9] shrink-0" />
                    <span>{orderCode}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[#1F2421]">
                    <User className="w-4 h-4 text-[#756A5D] shrink-0" />
                    <span className="truncate">{clienteNombre}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[#1F2421]">
                    <Wrench className="w-4 h-4 text-[#756A5D] shrink-0" />
                    <span className="truncate">{servicio}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[#756A5D]">
                    <MapPin className="w-4 h-4 shrink-0" />
                    <span className="truncate">{direccion || 'Ciudad de Panamá'}</span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[#756A5D] mb-1">
                  Número de Orden (opcional)
                </label>
                <input
                  type="text"
                  value={orderCode}
                  onChange={(e) => setOrderCode(e.target.value)}
                  placeholder="Ej: FIX-2611-0042"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EF] border border-[#DED4C5] text-xs sm:text-sm text-[#1F2421] focus:outline-none focus:border-[#0B72D9]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[#756A5D] mb-1">
                  Nombre del Cliente *
                </label>
                <input
                  type="text"
                  value={clienteNombre}
                  onChange={(e) => setClienteNombre(e.target.value)}
                  placeholder="Ej: María Rodríguez"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EF] border border-[#DED4C5] text-xs sm:text-sm text-[#1F2421] focus:outline-none focus:border-[#0B72D9]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[#756A5D] mb-1">
                  Teléfono / WhatsApp
                </label>
                <input
                  type="tel"
                  value={clienteTelefono}
                  onChange={(e) => setClienteTelefono(e.target.value)}
                  placeholder="Ej: 6123-4567"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EF] border border-[#DED4C5] text-xs sm:text-sm text-[#1F2421] focus:outline-none focus:border-[#0B72D9]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[#756A5D] mb-1">
                  Servicio Realizado *
                </label>
                <input
                  type="text"
                  value={servicio}
                  onChange={(e) => setServicio(e.target.value)}
                  placeholder="Ej: Mantenimiento de A/C Split 18,000 BTU"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EF] border border-[#DED4C5] text-xs sm:text-sm text-[#1F2421] focus:outline-none focus:border-[#0B72D9]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-[#756A5D] mb-1">
                  Dirección / PH
                </label>
                <input
                  type="text"
                  value={direccion}
                  onChange={(e) => setDireccion(e.target.value)}
                  placeholder="Ej: PH Costa Pacífica, San Francisco"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EF] border border-[#DED4C5] text-xs sm:text-sm text-[#1F2421] focus:outline-none focus:border-[#0B72D9]"
                />
              </div>
            </div>
          )}
        </section>

        {/* Bloque 2: Evidencia Fotográfica (Antes / Después) */}
        <section className="bg-[#FFFEFA] border border-[#DED4C5] rounded-3xl p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-[#0B72D9]/12 text-[#0B72D9] flex items-center justify-center">
                <Camera className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-serif font-bold text-base text-[#082D60]">
                  2. Evidencia Fotográfica
                </h2>
                <p className="text-[11px] text-[#756A5D]">
                  Cámara trasera directa · Máximo {MAX_PHOTOS_PER_BLOCK} fotos por bloque (compresión automática).
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Foto Antes */}
            <div className="p-3.5 rounded-2xl bg-[#F6F4EF] border border-[#DED4C5] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#082D60]">
                  Foto Antes
                </span>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#082D60]/10 text-[#082D60]">
                  {beforePhotos.length}/{MAX_PHOTOS_PER_BLOCK}
                </span>
              </div>

              <input
                ref={beforeInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => handleCapturePhoto(e, 'before')}
                className="hidden"
                aria-label="Tomar Foto Antes"
              />

              {beforePhotos.length > 0 && (
                <div className="grid grid-cols-2 gap-2">
                  {beforePhotos.map((src, idx) => (
                    <div
                      key={`before-${idx}`}
                      className="relative aspect-square rounded-xl overflow-hidden border border-[#DED4C5] bg-white"
                    >
                      <img
                        src={src}
                        alt={`Foto Antes ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => removePhoto('before', idx)}
                        aria-label={`Eliminar foto antes ${idx + 1}`}
                        className="absolute top-1.5 right-1.5 p-1.5 rounded-full bg-black/65 hover:bg-red-600 text-white transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {beforePhotos.length < MAX_PHOTOS_PER_BLOCK && (
                <button
                  type="button"
                  onClick={() => beforeInputRef.current?.click()}
                  disabled={compressingBlock === 'before'}
                  className="w-full py-3.5 px-4 rounded-xl border-2 border-dashed border-[#0B72D9]/45 hover:border-[#0B72D9] bg-[#FFFEFA] hover:bg-[#0B72D9]/5 text-[#082D60] font-bold text-xs flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer"
                >
                  {compressingBlock === 'before' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-[#0B72D9]" />
                      <span>Comprimiendo foto...</span>
                    </>
                  ) : (
                    <>
                      <Camera className="w-4 h-4 text-[#0B72D9]" />
                      <span>
                        {beforePhotos.length === 0 ? 'Tomar Foto Antes' : 'Agregar 2ª Foto Antes'}
                      </span>
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Foto Después */}
            <div className="p-3.5 rounded-2xl bg-[#F6F4EF] border border-[#DED4C5] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold uppercase tracking-wider text-[#082D60]">
                  Foto Después
                </span>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#0B72D9]/15 text-[#0B72D9]">
                  {afterPhotos.length}/{MAX_PHOTOS_PER_BLOCK}
                </span>
              </div>

              <input
                ref={afterInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => handleCapturePhoto(e, 'after')}
                className="hidden"
                aria-label="Tomar Foto Después"
              />

              {afterPhotos.length > 0 && (
                <div className="grid grid-cols-2 gap-2">
                  {afterPhotos.map((src, idx) => (
                    <div
                      key={`after-${idx}`}
                      className="relative aspect-square rounded-xl overflow-hidden border border-[#DED4C5] bg-white"
                    >
                      <img
                        src={src}
                        alt={`Foto Después ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => removePhoto('after', idx)}
                        aria-label={`Eliminar foto después ${idx + 1}`}
                        className="absolute top-1.5 right-1.5 p-1.5 rounded-full bg-black/65 hover:bg-red-600 text-white transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {afterPhotos.length < MAX_PHOTOS_PER_BLOCK && (
                <button
                  type="button"
                  onClick={() => afterInputRef.current?.click()}
                  disabled={compressingBlock === 'after'}
                  className="w-full py-3.5 px-4 rounded-xl border-2 border-dashed border-[#0B72D9]/45 hover:border-[#0B72D9] bg-[#FFFEFA] hover:bg-[#0B72D9]/5 text-[#082D60] font-bold text-xs flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer"
                >
                  {compressingBlock === 'after' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-[#0B72D9]" />
                      <span>Comprimiendo foto...</span>
                    </>
                  ) : (
                    <>
                      <Camera className="w-4 h-4 text-[#0B72D9]" />
                      <span>
                        {afterPhotos.length === 0
                          ? 'Tomar Foto Después'
                          : 'Agregar 2ª Foto Después'}
                      </span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Bloque 3: Checklist Táctil de Cierre */}
        <section className="bg-[#FFFEFA] border border-[#DED4C5] rounded-3xl p-4 sm:p-5 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-[#082D60]/10 text-[#082D60] flex items-center justify-center">
                <ClipboardCheck className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-serif font-bold text-base text-[#082D60]">
                  3. Checklist de Cierre
                </h2>
                <p className="text-[11px] text-[#756A5D]">
                  {checklistCompletedCount} de {CHECKLIST_ITEMS.length} puntos verificados
                </p>
              </div>
            </div>

            {checklistCompletedCount < CHECKLIST_ITEMS.length && (
              <button
                type="button"
                onClick={markAllChecklist}
                className="text-[11px] font-bold text-[#0B72D9] hover:underline cursor-pointer"
              >
                Marcar todos
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {CHECKLIST_ITEMS.map((item) => {
              const checked = checklist[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  onClick={() => toggleChecklistItem(item.key)}
                  className={`w-full flex items-start gap-3 p-3.5 rounded-2xl border text-left transition-all active:scale-[0.99] cursor-pointer ${
                    checked
                      ? 'bg-[#0B72D9]/8 border-[#0B72D9] shadow-2xs'
                      : 'bg-[#F6F4EF] border-[#DED4C5] hover:border-[#082D60]/40'
                  }`}
                >
                  <div
                    className={`mt-0.5 w-6 h-6 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                      checked
                        ? 'bg-[#0B72D9] border-[#0B72D9] text-white'
                        : 'bg-white border-[#DED4C5] text-transparent'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div
                      className={`text-xs sm:text-sm font-bold ${
                        checked ? 'text-[#082D60]' : 'text-[#1F2421]'
                      }`}
                    >
                      {item.label}
                    </div>
                    <div className="text-[11px] text-[#756A5D] mt-0.5">{item.helper}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Bloque 4: Observaciones Técnicas y Materiales Usados */}
        <section className="bg-[#FFFEFA] border border-[#DED4C5] rounded-3xl p-4 sm:p-5 shadow-xs space-y-4">
          <h2 className="font-serif font-bold text-base text-[#082D60]">
            4. Observaciones Técnicas y Materiales
          </h2>

          <div className="space-y-3">
            <div>
              <label
                htmlFor="closure-observaciones"
                className="block text-[11px] font-bold uppercase tracking-wider text-[#756A5D] mb-1"
              >
                Observaciones técnicas del trabajo realizado
              </label>
              <textarea
                id="closure-observaciones"
                rows={3}
                value={observacionesTecnicas}
                onChange={(e) => setObservacionesTecnicas(e.target.value)}
                placeholder="Describe hallazgos, mediciones (presión, voltaje, amperaje), recomendaciones preventivas..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EF] border border-[#DED4C5] text-xs sm:text-sm text-[#1F2421] focus:outline-none focus:border-[#0B72D9]"
              />
            </div>

            <div>
              <label
                htmlFor="closure-materiales"
                className="block text-[11px] font-bold uppercase tracking-wider text-[#756A5D] mb-1"
              >
                Materiales y repuestos utilizados
              </label>
              <textarea
                id="closure-materiales"
                rows={2}
                value={materialesUsados}
                onChange={(e) => setMaterialesUsados(e.target.value)}
                placeholder="Ej: Capacitor 45/5 µF, cinta aislante, 1 lb gas R-410A, válvula de paso 1/2..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EF] border border-[#DED4C5] text-xs sm:text-sm text-[#1F2421] focus:outline-none focus:border-[#0B72D9]"
              />
            </div>
          </div>
        </section>

        {/* Mensajes de Error / Éxito */}
        {saveError && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            <span>{saveError}</span>
          </div>
        )}

        {saveSuccess && (
          <div className="flex items-start gap-2.5 p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs">
            <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600" />
            <div className="space-y-0.5">
              <div className="font-bold">{saveSuccess.message}</div>
              <div className="text-[11px] text-emerald-700">
                Folio: <span className="font-mono font-bold">{saveSuccess.orderCode}</span> · Guardado el {saveSuccess.savedAt}
              </div>
            </div>
          </div>
        )}

        {/* Botones de Acción Finales */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-4">
          <button
            type="button"
            id="btn-save-closure"
            onClick={handleSaveClosure}
            disabled={isSaving || compressingBlock !== null}
            className="w-full py-3.5 px-5 rounded-2xl bg-[#082D60] hover:bg-[#0B72D9] disabled:opacity-60 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-md transition-all active:scale-[0.99] cursor-pointer"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Guardando cierre...</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>Guardar Cierre en Sistema</span>
              </>
            )}
          </button>

          <button
            type="button"
            id="btn-print-closure-pdf"
            onClick={handlePrintActa}
            className="w-full py-3.5 px-5 rounded-2xl bg-[#FFFEFA] hover:bg-[#F6F4EF] text-[#082D60] border-2 border-[#082D60] font-bold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer"
          >
            <Printer className="w-4 h-4 text-[#0B72D9]" />
            <span>Generar / Imprimir Acta PDF</span>
          </button>
        </div>
      </div>

      {/* ============================================================ */}
      {/* ACTA IMPRIMIBLE PDF (SOLO VISIBLE AL IMPRIMIR: print:block)  */}
      {/* ============================================================ */}
      <article className="hidden print:block bg-white text-[#1F2421] p-4 space-y-4">
        {/* Encabezado Oficial FIXIT */}
        <header className="flex items-start justify-between border-b-2 border-[#082D60] pb-3 gap-4">
          <div className="flex items-center gap-3">
            <FixitLogo variant="compact" size={40} />
            <div>
              <h1 className="font-serif font-bold text-lg text-[#082D60] leading-tight">
                ACTA DE CIERRE Y ENTREGA DE SERVICIO
              </h1>
              <p className="text-[10px] text-[#756A5D]">
                FIXIT PANAMÁ · Mantenimiento y Reparaciones Residenciales
              </p>
              <p className="text-[10px] text-[#756A5D]">
                R.U.C. 155743410-2-2023 · WhatsApp +507 6535-6072
              </p>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wider text-[#756A5D] font-bold">
              Orden / Folio
            </div>
            <div className="font-mono font-extrabold text-sm text-[#082D60]">
              {orderCode || 'SIN FOLIO'}
            </div>
            <div className="text-[10px] text-[#756A5D] mt-0.5">{formattedDate}</div>
          </div>
        </header>

        {/* Datos de la Orden */}
        <section className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-[#F6F4EF] border border-[#DED4C5] text-xs">
          <div>
            <span className="text-[10px] font-bold uppercase text-[#756A5D] block">Cliente</span>
            <span className="font-bold text-[#082D60]">{clienteNombre || '—'}</span>
          </div>
          <div>
            <span className="text-[10px] font-bold uppercase text-[#756A5D] block">Teléfono</span>
            <span className="font-semibold flex items-center gap-1">
              <Phone className="w-3 h-3 text-[#756A5D]" />
              {clienteTelefono || '—'}
            </span>
          </div>
          <div>
            <span className="text-[10px] font-bold uppercase text-[#756A5D] block">Servicio</span>
            <span className="font-semibold">{servicio || '—'}</span>
          </div>
          <div>
            <span className="text-[10px] font-bold uppercase text-[#756A5D] block">Dirección</span>
            <span className="font-semibold">{direccion || 'Ciudad de Panamá'}</span>
          </div>
          <div>
            <span className="text-[10px] font-bold uppercase text-[#756A5D] block">
              Técnico Responsable
            </span>
            <span className="font-semibold">{tecnicoDisplay}</span>
          </div>
          <div>
            <span className="text-[10px] font-bold uppercase text-[#756A5D] block">Estado</span>
            <span className="font-bold text-emerald-700">COMPLETADO</span>
          </div>
        </section>

        {/* Checklist de Verificación */}
        <section className="space-y-2">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#082D60] border-b border-[#DED4C5] pb-1">
            Verificación de Entrega ({checklistCompletedCount}/{CHECKLIST_ITEMS.length})
          </h2>
          <div className="grid grid-cols-2 gap-2 text-xs">
            {CHECKLIST_ITEMS.map((item) => (
              <div
                key={`print-${item.key}`}
                className="flex items-center gap-2 p-2 rounded-lg border border-[#DED4C5]"
              >
                <span
                  className={`font-bold ${
                    checklist[item.key] ? 'text-emerald-700' : 'text-[#756A5D]'
                  }`}
                >
                  {checklist[item.key] ? '☑' : '☐'}
                </span>
                <span>{item.label}</span>
              </div>
            ))}
          </div>
        </section>

        {/* Observaciones y Materiales */}
        <section className="grid grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-xl border border-[#DED4C5]">
            <h3 className="text-[10px] font-extrabold uppercase tracking-wider text-[#082D60] mb-1">
              Observaciones Técnicas
            </h3>
            <p className="whitespace-pre-wrap text-[11px] leading-relaxed">
              {observacionesTecnicas.trim() || 'Sin observaciones adicionales.'}
            </p>
          </div>
          <div className="p-3 rounded-xl border border-[#DED4C5]">
            <h3 className="text-[10px] font-extrabold uppercase tracking-wider text-[#082D60] mb-1">
              Materiales y Repuestos Usados
            </h3>
            <p className="whitespace-pre-wrap text-[11px] leading-relaxed">
              {materialesUsados.trim() || 'No se reportaron materiales adicionales.'}
            </p>
          </div>
        </section>

        {/* Evidencia Fotográfica Antes / Después */}
        {(beforePhotos.length > 0 || afterPhotos.length > 0) && (
          <section className="space-y-2 break-inside-avoid">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-[#082D60] border-b border-[#DED4C5] pb-1">
              Registro Fotográfico Antes y Después
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase text-[#756A5D]">
                  Antes del Servicio ({beforePhotos.length})
                </div>
                {beforePhotos.length === 0 ? (
                  <div className="p-4 border border-dashed border-[#DED4C5] rounded-lg text-[10px] text-[#756A5D] text-center">
                    Sin fotos registradas
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {beforePhotos.map((src, idx) => (
                      <img
                        key={`print-before-${idx}`}
                        src={src}
                        alt={`Antes ${idx + 1}`}
                        className="w-full h-36 object-cover rounded-lg border border-[#DED4C5]"
                      />
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase text-[#0B72D9]">
                  Después del Servicio ({afterPhotos.length})
                </div>
                {afterPhotos.length === 0 ? (
                  <div className="p-4 border border-dashed border-[#DED4C5] rounded-lg text-[10px] text-[#756A5D] text-center">
                    Sin fotos registradas
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {afterPhotos.map((src, idx) => (
                      <img
                        key={`print-after-${idx}`}
                        src={src}
                        alt={`Después ${idx + 1}`}
                        className="w-full h-36 object-cover rounded-lg border border-[#DED4C5]"
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Garantía y Firmas */}
        <footer className="pt-3 border-t border-[#DED4C5] space-y-4 break-inside-avoid">
          <div className="flex items-start gap-2 p-2.5 rounded-xl bg-[#F6F4EF] border border-[#DED4C5] text-[10px] text-[#082D60]">
            <ShieldCheck className="w-4 h-4 text-[#0B72D9] shrink-0 mt-0.5" />
            <p>
              <strong>Garantía FIXIT de 30 días:</strong> Este servicio cuenta con 30 días de garantía sobre la mano de obra ejecutada. La garantía aplica únicamente para trabajos facturados y gestionados a través de los canales oficiales de FIXIT Panamá.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 pt-6 text-center text-[11px]">
            <div>
              <div className="border-t border-[#082D60] pt-1 font-bold text-[#082D60]">
                {tecnicoDisplay}
              </div>
              <div className="text-[10px] text-[#756A5D]">Firma del Técnico FIXIT</div>
            </div>
            <div>
              <div className="border-t border-[#082D60] pt-1 font-bold text-[#082D60]">
                {clienteNombre || 'Cliente'}
              </div>
              <div className="text-[10px] text-[#756A5D]">Firma de Conformidad del Cliente</div>
            </div>
          </div>
        </footer>
      </article>
    </div>
  );
};
