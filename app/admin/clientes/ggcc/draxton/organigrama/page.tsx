'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useDraxtonPageScope } from '@/components/admin/DraxtonPageScope';
import { readOperationalList, readOperationalObject, readOperationalText, requestOperational } from '@/components/admin/DraxtonGuardiasOperational';
import {
  PlusIcon,
  PencilIcon,
  TrashIcon,
  ArrowLeftIcon,
  UserGroupIcon,
  BuildingOfficeIcon,
  MapPinIcon,
  PhoneIcon,
  EnvelopeIcon,
  PrinterIcon,
} from '@heroicons/react/24/outline';

interface NodoOrganigrama {
  id: string;
  nombre: string;
  rol: string;
  tipoEntidad: string;
  empresa: string | null;
  ubicacion: string;
  departamento: string | null;
  esColaborador: boolean;
  especialidad: string | null;
  email?: string | null;
  telefono?: string | null;
  notas?: string | null;
  reportaAId: string | null;
  orden: number;
}

const TIPOS_ENTIDAD = [
  { value: 'interno', label: 'Interno Draxton', color: 'bg-sky-100 border-sky-300 text-sky-900' },
  { value: 'io', label: 'Internet Operadores', color: 'bg-orange-100 border-orange-300 text-orange-900' },
  { value: 'externo', label: 'Empresa externa', color: 'bg-amber-100 border-amber-300 text-amber-900' },
];

const UBICACIONES = ['HQ', 'BCN', 'LLEIDA', 'REMOTO'];

const emptyForm = {
  nombre: '', rol: '', tipoEntidad: 'interno', empresa: '', ubicacion: 'HQ',
  departamento: '', esColaborador: false, especialidad: '', email: '', telefono: '',
  notas: '', reportaAId: '',
};

function parseReadonlyNodes(raw: unknown): NodoOrganigrama[] {
  return readOperationalList(raw).map(value => {
    const n = readOperationalObject(value);
    if (typeof n.esColaborador !== 'boolean' || typeof n.orden !== 'number' || !Number.isFinite(n.orden)) {
      throw new Error('El servicio ha devuelto un nodo no válido.');
    }
    return {
      id: readOperationalText(n.id, true)!, nombre: readOperationalText(n.nombre, true)!,
      rol: readOperationalText(n.rol, true)!, tipoEntidad: readOperationalText(n.tipoEntidad, true)!,
      empresa: readOperationalText(n.empresa), ubicacion: readOperationalText(n.ubicacion, true)!,
      departamento: readOperationalText(n.departamento), esColaborador: n.esColaborador,
      especialidad: readOperationalText(n.especialidad),
      reportaAId: readOperationalText(n.reportaAId), orden: n.orden,
    };
  });
}

export default function OrganigramaDraxtonPage() {
  return useDraxtonPageScope() ? <ReadonlyOrganigrama /> : <LegacyOrganigramaDraxtonPage />
}

function LegacyOrganigramaDraxtonPage() {
  const restricted = useDraxtonPageScope();
  const [nodos, setNodos] = useState<NodoOrganigrama[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [filtroUbicacion, setFiltroUbicacion] = useState('todos');
  const [dataError, setDataError] = useState<string | null>(null);

  useEffect(() => { fetchNodos(); }, [restricted]);

  async function fetchNodos() {
    setLoading(true);
    if (restricted) { setNodos([]); setDataError(null); }
    try {
      if (restricted) {
        const data = await requestOperational('/api/admin/clientes/ggcc/draxton/organigrama');
        if (data.operational !== true) throw new Error('El servicio no ha confirmado la vista de consulta. No se han mostrado los datos.');
        setNodos(parseReadonlyNodes(data.nodos));
        return;
      }
      const res = await fetch('/api/admin/clientes/ggcc/draxton/organigrama');
      const data = await res.json();
      setNodos(data.nodos || []);
    } catch (e) {
      if (restricted) { setNodos([]); setDataError(e instanceof Error ? e.message : 'No se pudo cargar el organigrama.'); }
      else console.error(e);
    }
    finally { setLoading(false); }
  }

  // Construir árbol jerárquico
  const arbol = useMemo(() => {
    const orgNodos = nodos.filter(n => !n.esColaborador);
    const raices = orgNodos.filter(n => !n.reportaAId);
    function buildTree(parentId: string | null): NodoOrganigrama[] {
      return orgNodos
        .filter(n => n.reportaAId === parentId)
        .sort((a, b) => a.orden - b.orden);
    }
    return { raices, buildTree };
  }, [nodos]);

  const colaboradores = useMemo(() => nodos.filter(n => n.esColaborador), [nodos]);

  const nodosFiltrados = useMemo(() => {
    if (filtroUbicacion === 'todos') return nodos;
    return nodos.filter(n => n.ubicacion === filtroUbicacion);
  }, [nodos, filtroUbicacion]);

  function openNew(reportaAId?: string) {
    if (restricted) return;
    setEditingId(null);
    setForm({ ...emptyForm, reportaAId: reportaAId || '' });
    setShowModal(true);
  }

  function openEdit(nodo: NodoOrganigrama) {
    if (restricted) return;
    setEditingId(nodo.id);
    setForm({
      nombre: nodo.nombre,
      rol: nodo.rol,
      tipoEntidad: nodo.tipoEntidad,
      empresa: nodo.empresa || '',
      ubicacion: nodo.ubicacion,
      departamento: nodo.departamento || '',
      esColaborador: nodo.esColaborador,
      especialidad: nodo.especialidad || '',
      email: nodo.email || '',
      telefono: nodo.telefono || '',
      notas: nodo.notas || '',
      reportaAId: nodo.reportaAId || '',
    });
    setShowModal(true);
  }

  async function guardar() {
    if (restricted) return;
    setSaving(true);
    try {
      const payload = {
        ...form,
        reportaAId: form.reportaAId || null,
        empresa: form.empresa || null,
        departamento: form.departamento || null,
        especialidad: form.especialidad || null,
        email: form.email || null,
        telefono: form.telefono || null,
        notas: form.notas || null,
      };

      if (editingId) {
        await fetch('/api/admin/clientes/ggcc/draxton/organigrama', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: editingId, ...payload }),
        });
      } else {
        await fetch('/api/admin/clientes/ggcc/draxton/organigrama', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      }
      setShowModal(false);
      await fetchNodos();
    } finally { setSaving(false); }
  }

  async function eliminar(id: string) {
    if (restricted) return;
    if (!confirm('¿Eliminar este nodo del organigrama?')) return;
    await fetch(`/api/admin/clientes/ggcc/draxton/organigrama?id=${id}`, { method: 'DELETE' });
    await fetchNodos();
  }

  function getTipoStyle(tipo: string) {
    return TIPOS_ENTIDAD.find(t => t.value === tipo)?.color || 'bg-gray-100 border-gray-300 text-gray-900';
  }

  function getTipoLabel(tipo: string) {
    return TIPOS_ENTIDAD.find(t => t.value === tipo)?.label || tipo;
  }

  // Componente de nodo del árbol usando CSS tree clásico
  function NodoArbol({ nodo, nivel }: { nodo: NodoOrganigrama; nivel: number }) {
    const hijos = arbol.buildTree(nodo.id);
    const tipoStyle = getTipoStyle(nodo.tipoEntidad);

    return (
      <li className="org-li">
        <div
          className={`relative border-2 rounded-lg px-4 py-3 min-w-[140px] max-w-[180px] text-center ${restricted ? '' : 'cursor-pointer hover:shadow-md transition-shadow'} ${tipoStyle}`}
          onClick={restricted ? undefined : () => openEdit(nodo)}
        >
          <p className="font-semibold text-sm leading-tight">{nodo.nombre}</p>
          <p className="text-xs mt-0.5 opacity-80">{nodo.rol}</p>
          {nodo.empresa && nodo.tipoEntidad !== 'interno' && (
            <p className="text-xs font-medium mt-0.5">{nodo.empresa}</p>
          )}
          <p className="text-[10px] mt-1 opacity-60">{nodo.ubicacion}</p>
        </div>
        {hijos.length > 0 && (
          <ul className="org-ul">
            {hijos.map(hijo => (
              <NodoArbol key={hijo.id} nodo={hijo} nivel={nivel + 1} />
            ))}
          </ul>
        )}
      </li>
    );
  }

  return (
    <div className="space-y-6">
      {restricted && <p role="note" className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm text-[#2D2A26]">Organigrama de consulta. No se permite editar, añadir, eliminar ni imprimir personas.</p>}
      {restricted && dataError && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{dataError} <button type="button" disabled={loading} onClick={fetchNodos} className="ml-2 underline">Volver a cargar</button></div>}
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href="/admin/clientes/ggcc/draxton" className="p-2 hover:bg-gray-100 rounded-lg">
            <ArrowLeftIcon className="h-5 w-5 text-gray-500" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Organigrama IT · Draxton</h1>
            <p className="text-sm text-gray-500">Estructura del equipo IT con empresas externas</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <select
            value={filtroUbicacion}
            onChange={e => setFiltroUbicacion(e.target.value)}
            className="px-3 py-1.5 border rounded-lg text-sm"
          >
            <option value="todos">Todas las ubicaciones</option>
            {UBICACIONES.map(u => <option key={u} value={u}>{u}</option>)}
          </select>
          {!restricted && <button
            onClick={() => window.open('/api/admin/clientes/ggcc/draxton/organigrama/imprimir', '_blank')}
            className="flex items-center gap-1 px-3 py-2 bg-gray-100 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-200 border"
          >
            <PrinterIcon className="h-4 w-4" /> Imprimir
          </button>}
          {!restricted && <button
            onClick={() => openNew()}
            className="flex items-center gap-1 px-3 py-2 bg-orange-600 text-white rounded-lg text-sm font-medium hover:bg-orange-700"
          >
            <PlusIcon className="h-4 w-4" /> Añadir persona
          </button>}
        </div>
      </div>

      {/* Leyenda */}
      <div className="flex items-center gap-4 text-xs">
        <span className="font-medium text-gray-500">Leyenda:</span>
        {TIPOS_ENTIDAD.map(t => (
          <span key={t.value} className={`px-2 py-1 rounded border ${t.color}`}>{t.label}</span>
        ))}
      </div>

      {loading ? (
        <div className="text-center py-12 text-gray-400">Cargando organigrama...</div>
      ) : restricted && dataError ? null : (
        <>
          {/* Organigrama visual */}
          <div className="bg-white rounded-xl border p-8 overflow-x-auto">
            <style dangerouslySetInnerHTML={{ __html: `
              .org-tree { display: flex; justify-content: center; padding-top: 10px; }
              .org-ul { position: relative; padding-top: 30px; list-style: none; display: flex; justify-content: center; margin: 0; padding-left: 0; }
              .org-li { position: relative; padding: 30px 8px 0 8px; display: flex; flex-direction: column; align-items: center; list-style: none; }
              /* Línea vertical desde el padre (ul::before) */
              .org-ul::before { content: ''; position: absolute; top: 0; left: 50%; width: 2px; height: 30px; background: #9ca3af; }
              /* Línea vertical hacia cada hijo (li::before) */
              .org-li::before { content: ''; position: absolute; top: 0; left: 50%; width: 2px; height: 30px; background: #9ca3af; }
              /* Barra horizontal entre hermanos (li::after) */
              .org-li::after { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 2px; background: #9ca3af; }
              /* Primer hijo: barra solo a la derecha */
              .org-li:first-child::after { left: 50%; }
              /* Último hijo: barra solo a la izquierda */
              .org-li:last-child::after { right: 50%; }
              /* Hijo único: sin barra horizontal */
              .org-li:only-child::after { display: none; }
              /* Raíz: sin líneas superiores */
              .org-tree > .org-ul > .org-li::before,
              .org-tree > .org-ul > .org-li::after,
              .org-tree > .org-ul::before { display: none; }
            `}} />
            <div className="org-tree" style={{ minWidth: '900px' }}>
              <ul className="org-ul">
                {arbol.raices.map(raiz => (
                  <NodoArbol key={raiz.id} nodo={raiz} nivel={0} />
                ))}
              </ul>
            </div>
          </div>

          {/* Colaboradores externos */}
          {colaboradores.length > 0 && (
            <div className="bg-white rounded-xl border p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                  <UserGroupIcon className="h-5 w-5 text-purple-600" />
                  Colaboradores Externos
                </h3>
                {!restricted && <button
                  onClick={() => { setEditingId(null); setForm({ ...emptyForm, esColaborador: true, tipoEntidad: 'externo' }); setShowModal(true); }}
                  className="flex items-center gap-1 px-3 py-1.5 bg-purple-600 text-white rounded-lg text-xs hover:bg-purple-700"
                >
                  <PlusIcon className="h-3 w-3" /> Añadir colaborador
                </button>}
              </div>

              {/* Agrupar por empresa */}
              {(() => {
                const porEmpresa: Record<string, NodoOrganigrama[]> = {};
                colaboradores.forEach(c => {
                  const emp = c.empresa || 'Sin empresa';
                  if (!porEmpresa[emp]) porEmpresa[emp] = [];
                  porEmpresa[emp].push(c);
                });
                return (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {Object.entries(porEmpresa).map(([empresa, cols]) => (
                      <div key={empresa} className="border rounded-lg p-3 bg-purple-50">
                        <h4 className="font-medium text-sm text-purple-800 mb-2 flex items-center gap-1">
                          <BuildingOfficeIcon className="h-4 w-4" />
                          {empresa}
                        </h4>
                        <div className="space-y-1.5">
                          {cols.map(c => (
                            <div key={c.id} className="flex items-center justify-between text-xs">
                              <div>
                                <span className="font-medium text-gray-900">{c.nombre}</span>
                                {c.especialidad && <span className="text-gray-500 ml-1">· {c.especialidad}</span>}
                              </div>
                              {!restricted && <div className="flex items-center gap-1">
                                <button onClick={() => openEdit(c)} className="text-gray-400 hover:text-blue-600 p-0.5">
                                  <PencilIcon className="h-3 w-3" />
                                </button>
                                <button onClick={() => eliminar(c.id)} className="text-gray-400 hover:text-red-600 p-0.5">
                                  <TrashIcon className="h-3 w-3" />
                                </button>
                              </div>}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}

          {/* Directorio completo */}
          <div className="bg-white rounded-xl border overflow-hidden">
            <div className="px-6 py-4 border-b bg-gray-50">
              <h3 className="font-semibold text-gray-900">Directorio completo</h3>
              <p className="text-xs text-gray-500">{restricted ? 'Consulta de personas y responsables' : 'Click en un nombre para editar'}</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b">
                  <tr>
                    <th className="text-left px-4 py-2 font-medium text-gray-600">Nombre</th>
                    <th className="text-left px-4 py-2 font-medium text-gray-600">Rol</th>
                    <th className="text-left px-4 py-2 font-medium text-gray-600">Tipo</th>
                    <th className="text-left px-4 py-2 font-medium text-gray-600">Empresa</th>
                    <th className="text-left px-4 py-2 font-medium text-gray-600">Ubicación</th>
                    <th className="text-left px-4 py-2 font-medium text-gray-600">Reporta a</th>
                    {!restricted && <th className="text-right px-4 py-2 font-medium text-gray-600">Acciones</th>}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {nodosFiltrados.map(n => {
                    const superior = nodos.find(x => x.id === n.reportaAId);
                    return (
                      <tr key={n.id} className="hover:bg-gray-50">
                        <td className={restricted ? 'px-4 py-2 font-medium' : 'px-4 py-2 font-medium cursor-pointer hover:text-orange-600'} onClick={restricted ? undefined : () => openEdit(n)}>
                          {n.nombre}
                        </td>
                        <td className="px-4 py-2 text-gray-600">{n.rol}</td>
                        <td className="px-4 py-2">
                          <span className={`px-2 py-0.5 rounded text-xs font-medium ${getTipoStyle(n.tipoEntidad)}`}>
                            {getTipoLabel(n.tipoEntidad)}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-gray-600">{n.empresa || '—'}</td>
                        <td className="px-4 py-2 text-gray-600">{n.ubicacion}</td>
                        <td className="px-4 py-2 text-gray-500 text-xs">{superior?.nombre || '—'}</td>
                        {!restricted && <td className="px-4 py-2 text-right">
                          <button onClick={() => openEdit(n)} className="text-gray-400 hover:text-blue-600 p-1">
                            <PencilIcon className="h-4 w-4" />
                          </button>
                          <button onClick={() => eliminar(n.id)} className="text-gray-400 hover:text-red-600 p-1 ml-1">
                            <TrashIcon className="h-4 w-4" />
                          </button>
                        </td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Modal CRUD */}
      {!restricted && showModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => setShowModal(false)}>
          <div className="bg-white rounded-xl shadow-xl max-w-lg w-full max-h-[85vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="p-6 border-b">
              <h3 className="text-lg font-bold text-gray-900">
                {editingId ? 'Editar persona' : 'Añadir persona al organigrama'}
              </h3>
            </div>
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="text-xs text-gray-500">Nombre completo *</label>
                  <input type="text" value={form.nombre} onChange={e => setForm({...form, nombre: e.target.value})}
                    className="w-full px-3 py-1.5 border rounded text-sm" placeholder="Ej: Alejandro Martinez" />
                </div>
                <div className="col-span-2">
                  <label className="text-xs text-gray-500">Rol / Función *</label>
                  <input type="text" value={form.rol} onChange={e => setForm({...form, rol: e.target.value})}
                    className="w-full px-3 py-1.5 border rounded text-sm" placeholder="Ej: Advanced Support IT, Guardias" />
                </div>
                <div>
                  <label className="text-xs text-gray-500">Tipo</label>
                  <select value={form.tipoEntidad} onChange={e => setForm({...form, tipoEntidad: e.target.value})}
                    className="w-full px-3 py-1.5 border rounded text-sm">
                    {TIPOS_ENTIDAD.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-500">Empresa (si externo)</label>
                  <input type="text" value={form.empresa} onChange={e => setForm({...form, empresa: e.target.value})}
                    className="w-full px-3 py-1.5 border rounded text-sm" placeholder="IO, Inkoova, IPS..." />
                </div>
                <div>
                  <label className="text-xs text-gray-500">Ubicación</label>
                  <select value={form.ubicacion} onChange={e => setForm({...form, ubicacion: e.target.value})}
                    className="w-full px-3 py-1.5 border rounded text-sm">
                    {UBICACIONES.map(u => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-500">Departamento</label>
                  <input type="text" value={form.departamento} onChange={e => setForm({...form, departamento: e.target.value})}
                    className="w-full px-3 py-1.5 border rounded text-sm" placeholder="Infraestructura, ERP..." />
                </div>
                <div>
                  <label className="text-xs text-gray-500">Reporta a</label>
                  <select value={form.reportaAId} onChange={e => setForm({...form, reportaAId: e.target.value})}
                    className="w-full px-3 py-1.5 border rounded text-sm">
                    <option value="">— Nadie (nivel superior) —</option>
                    {nodos.filter(n => n.id !== editingId && !n.esColaborador).map(n => (
                      <option key={n.id} value={n.id}>{n.nombre} ({n.rol})</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-gray-500">Email</label>
                  <input type="email" value={form.email} onChange={e => setForm({...form, email: e.target.value})}
                    className="w-full px-3 py-1.5 border rounded text-sm" />
                </div>
                <div>
                  <label className="text-xs text-gray-500">Teléfono</label>
                  <input type="text" value={form.telefono} onChange={e => setForm({...form, telefono: e.target.value})}
                    className="w-full px-3 py-1.5 border rounded text-sm" />
                </div>
                <div className="col-span-2 flex items-center gap-2">
                  <input type="checkbox" id="esColaborador" checked={form.esColaborador}
                    onChange={e => setForm({...form, esColaborador: e.target.checked})} className="rounded" />
                  <label htmlFor="esColaborador" className="text-sm text-gray-700">Es colaborador externo (aparece en sección aparte)</label>
                </div>
                {form.esColaborador && (
                  <div className="col-span-2">
                    <label className="text-xs text-gray-500">Especialidad</label>
                    <input type="text" value={form.especialidad} onChange={e => setForm({...form, especialidad: e.target.value})}
                      className="w-full px-3 py-1.5 border rounded text-sm" placeholder="Soporte código .NET, Redes..." />
                  </div>
                )}
                <div className="col-span-2">
                  <label className="text-xs text-gray-500">Notas</label>
                  <textarea value={form.notas} onChange={e => setForm({...form, notas: e.target.value})}
                    className="w-full px-3 py-1.5 border rounded text-sm" rows={2} />
                </div>
              </div>
            </div>
            <div className="p-6 border-t bg-gray-50 flex justify-end gap-2">
              <button onClick={() => setShowModal(false)} className="px-4 py-2 text-gray-600 text-sm">Cancelar</button>
              <button onClick={guardar} disabled={saving || !form.nombre || !form.rol}
                className="px-4 py-2 bg-orange-600 text-white rounded-lg text-sm font-medium hover:bg-orange-700 disabled:opacity-50">
                {saving ? 'Guardando...' : editingId ? 'Actualizar' : 'Crear'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ReadonlyOrganigrama() {
  const [arbol, setArbol] = useState<ArbolOrganigramaConsulta | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void requestOperational('/api/admin/clientes/ggcc/draxton/organigrama', undefined, controller.signal).then(data => {
      const parsed = buildOrganigramaConsulta(parseOrganigramaConsulta(data))
      if (!controller.signal.aborted) setArbol(parsed)
    }).catch(() => { if (!controller.signal.aborted) { setArbol(null); setError('No se pudo consultar la información.') } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [])
  return <main className="mx-auto max-w-6xl space-y-4 p-6">
    <h1 className="text-2xl font-bold">Organigrama · vista de consulta</h1>
    {loading && <p role="status">Cargando…</p>}{error && <p role="alert">{error}</p>}
    {!loading && !error && arbol && <>
      <div className="flex items-center gap-4 text-xs">
        <span className="font-medium text-gray-500">Leyenda:</span>
        {TIPOS_ENTIDAD.map(t => <span key={t.value} className={`px-2 py-1 rounded border ${t.color}`}>{t.label}</span>)}
      </div>
      <div className="bg-white rounded-xl border p-8 overflow-x-auto">
        <EstilosArbolOrganigramaConsulta />
        {arbol.raices.length > 0 ? <div className="org-tree min-w-max md:min-w-[900px]">
          <ul className="org-ul">{renderArbolOrganigramaConsulta(arbol)}</ul>
        </div> : <p className="text-sm text-gray-500">No hay nodos jerárquicos disponibles.</p>}
      </div>
      {arbol.colaboradores.length > 0 && <section className="bg-white rounded-xl border p-6">
        <h3 className="font-semibold text-gray-900 flex items-center gap-2 mb-4">
          <UserGroupIcon className="h-5 w-5 text-purple-600" /> Colaboradores Externos
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {arbol.colaboradores.map(grupo => <div key={grupo.empresa} className="border rounded-lg p-3 bg-purple-50">
            <h4 className="font-medium text-sm text-purple-800 mb-2 flex items-center gap-1">
              <BuildingOfficeIcon className="h-4 w-4" />{grupo.empresa}
            </h4>
            <div className="space-y-1.5">{grupo.nodos.map(nodo => <div key={nodo.id} className="flex items-center justify-between text-xs">
              <div><span className="font-medium text-gray-900">{nodo.nombre}</span>
                {nodo.especialidad && <span className="text-gray-500 ml-1">· {nodo.especialidad}</span>}
              </div>
            </div>)}</div>
          </div>)}
        </div>
      </section>}
    </>}
  </main>
}

// Projection for presentation only: no legacy contact fields, authorization or writes.
// Texts accept null/empty values without length caps; identifiers are opaque strings.
type NodoOrganigramaConsulta = {
  id: string
  nombre: string | null
  rol: string | null
  tipoEntidad: string | null
  empresa: string | null
  ubicacion: string | null
  departamento: string | null
  esColaborador: boolean
  especialidad: string | null
  reportaAId: string | null
  orden: number
}
type ArbolOrganigramaConsulta = {
  raices: NodoOrganigramaConsulta[]
  hijos: Map<string, NodoOrganigramaConsulta[]>
  colaboradores: Array<{ empresa: string; nodos: NodoOrganigramaConsulta[] }>
}
const ORGANIGRAMA_FIELDS = ['id', 'nombre', 'rol', 'tipoEntidad', 'empresa', 'ubicacion',
  'departamento', 'esColaborador', 'especialidad', 'reportaAId', 'orden'] as const
const ORGANIGRAMA_ERROR = 'No se pudo consultar la información.'

function organigramaObject(raw: unknown, fields: readonly string[]): Record<string, unknown> {
  const row = readOperationalObject(raw)
  if (Object.keys(row).some(key => !fields.includes(key))
    || fields.some(key => !Object.prototype.hasOwnProperty.call(row, key))) {
    throw new Error(ORGANIGRAMA_ERROR)
  }
  return row
}

function parseOrganigramaConsulta(raw: unknown): NodoOrganigramaConsulta[] {
  const data = organigramaObject(raw, ['operational', 'nodos'])
  if (data.operational !== true) throw new Error(ORGANIGRAMA_ERROR)
  const ids = new Set<string>()
  return readOperationalList(data.nodos).map(value => {
    const row = organigramaObject(value, ORGANIGRAMA_FIELDS)
    if (typeof row.id !== 'string' || ids.has(row.id)
      || row.reportaAId !== null && typeof row.reportaAId !== 'string'
      || typeof row.esColaborador !== 'boolean'
      || typeof row.orden !== 'number' || !Number.isInteger(row.orden)
      || row.orden < -2147483648 || row.orden > 2147483647) {
      throw new Error(ORGANIGRAMA_ERROR)
    }
    ids.add(row.id)
    return {
      id: row.id, nombre: readOperationalText(row.nombre), rol: readOperationalText(row.rol),
      tipoEntidad: readOperationalText(row.tipoEntidad), empresa: readOperationalText(row.empresa),
      ubicacion: readOperationalText(row.ubicacion), departamento: readOperationalText(row.departamento),
      esColaborador: row.esColaborador, especialidad: readOperationalText(row.especialidad),
      reportaAId: row.reportaAId as string | null, orden: row.orden,
    }
  })
}

function buildOrganigramaConsulta(rows: NodoOrganigramaConsulta[]): ArbolOrganigramaConsulta {
  const byId = new Map(rows.map(nodo => [nodo.id, nodo]))
  const validated = new Set<string>()
  // Validate the complete response, including disconnected components and collaborators.
  // A finite acyclic parent graph has at most rows.length levels; no arbitrary depth cap.
  for (const nodo of rows) {
    if (nodo.reportaAId !== null) {
      const parent = byId.get(nodo.reportaAId)
      if (!parent || !nodo.esColaborador && parent.esColaborador) throw new Error(ORGANIGRAMA_ERROR)
    }
    const path = new Set<string>()
    let current: NodoOrganigramaConsulta | undefined = nodo
    while (current && !validated.has(current.id)) {
      if (path.has(current.id)) throw new Error(ORGANIGRAMA_ERROR)
      path.add(current.id)
      if (current.reportaAId === null) current = undefined
      else {
        current = byId.get(current.reportaAId)
        if (!current) throw new Error(ORGANIGRAMA_ERROR)
      }
    }
    for (const id of path) validated.add(id)
  }
  const org = rows.filter(nodo => !nodo.esColaborador)
  const hijos = new Map<string, NodoOrganigramaConsulta[]>()
  for (const nodo of org) {
    if (nodo.reportaAId === null) continue
    const siblings = hijos.get(nodo.reportaAId) || []
    siblings.push(nodo)
    hijos.set(nodo.reportaAId, siblings)
  }
  // Same stable sibling sort as legacy; roots and collaborators retain server order.
  for (const siblings of hijos.values()) siblings.sort((a, b) => a.orden - b.orden)
  const companies = new Map<string, NodoOrganigramaConsulta[]>()
  for (const nodo of rows.filter(row => row.esColaborador)) {
    const empresa = nodo.empresa || 'Sin empresa'
    const group = companies.get(empresa) || []
    group.push(nodo)
    companies.set(empresa, group)
  }
  return {
    raices: org.filter(nodo => nodo.reportaAId === null), hijos,
    colaboradores: Array.from(companies, ([empresa, nodos]) => ({ empresa, nodos })),
  }
}

function renderArbolOrganigramaConsulta(arbol: ArbolOrganigramaConsulta) {
  // Assemble children before parents without a recursive application renderer.
  // Validation is all-or-nothing before state is set; no truncation or fabricated roots.
  const pending = arbol.raices.slice()
  const ordered: NodoOrganigramaConsulta[] = []
  while (pending.length > 0) {
    const nodo = pending.pop()!
    ordered.push(nodo)
    for (const hijo of arbol.hijos.get(nodo.id) || []) pending.push(hijo)
  }
  const rendered = new Map<string, import('react').ReactElement>()
  for (let index = ordered.length - 1; index >= 0; index--) {
    const nodo = ordered[index]
    const hijos = (arbol.hijos.get(nodo.id) || []).map(hijo => rendered.get(hijo.id)!)
    rendered.set(nodo.id, <NodoArbolConsulta key={nodo.id} nodo={nodo} hijos={hijos} />)
  }
  return arbol.raices.map(nodo => rendered.get(nodo.id)!)
}

function NodoArbolConsulta({ nodo, hijos }: {
  nodo: NodoOrganigramaConsulta; hijos: import('react').ReactElement[]
}) {
  const tipoStyle = TIPOS_ENTIDAD.find(t => t.value === nodo.tipoEntidad)?.color
    || 'bg-gray-100 border-gray-300 text-gray-900'
  return <li className="org-li">
    <div className={`relative border-2 rounded-lg px-4 py-3 min-w-[140px] max-w-[180px] text-center ${tipoStyle}`}>
      <p className="font-semibold text-sm leading-tight">{nodo.nombre}</p>
      <p className="text-xs mt-0.5 opacity-80">{nodo.rol}</p>
      {nodo.empresa && nodo.tipoEntidad !== 'interno' && (
        <p className="text-xs font-medium mt-0.5">{nodo.empresa}</p>
      )}
      <p className="text-[10px] mt-1 opacity-60">{nodo.ubicacion}</p>
    </div>
    {hijos.length > 0 && <ul className="org-ul">{hijos}</ul>}
  </li>
}

function EstilosArbolOrganigramaConsulta() {
  // Literal legacy connector CSS; the original branch is byte-identical.
  return <style dangerouslySetInnerHTML={{ __html: `
              .org-tree { display: flex; justify-content: center; padding-top: 10px; }
              .org-ul { position: relative; padding-top: 30px; list-style: none; display: flex; justify-content: center; margin: 0; padding-left: 0; }
              .org-li { position: relative; padding: 30px 8px 0 8px; display: flex; flex-direction: column; align-items: center; list-style: none; }
              /* Línea vertical desde el padre (ul::before) */
              .org-ul::before { content: ''; position: absolute; top: 0; left: 50%; width: 2px; height: 30px; background: #9ca3af; }
              /* Línea vertical hacia cada hijo (li::before) */
              .org-li::before { content: ''; position: absolute; top: 0; left: 50%; width: 2px; height: 30px; background: #9ca3af; }
              /* Barra horizontal entre hermanos (li::after) */
              .org-li::after { content: ''; position: absolute; top: 0; left: 0; right: 0; height: 2px; background: #9ca3af; }
              /* Primer hijo: barra solo a la derecha */
              .org-li:first-child::after { left: 50%; }
              /* Último hijo: barra solo a la izquierda */
              .org-li:last-child::after { right: 50%; }
              /* Hijo único: sin barra horizontal */
              .org-li:only-child::after { display: none; }
              /* Raíz: sin líneas superiores */
              .org-tree > .org-ul > .org-li::before,
              .org-tree > .org-ul > .org-li::after,
              .org-tree > .org-ul::before { display: none; }
            `}} />
}
