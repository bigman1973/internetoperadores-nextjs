'use client';

import { useState, useEffect, useRef, type FormEvent } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import EmployeePrivateDocuments from '@/components/admin/EmployeePrivateDocuments';
import {
  ArrowLeftIcon,
  UserIcon,
  DocumentTextIcon,
  CurrencyEuroIcon,
  ClockIcon,
} from '@heroicons/react/24/outline';

interface Nomina {
  id: string;
  mes: number;
  anio: number;
  salarioBase: number | null;
  devengadoTotal: number;
  complementoEspecie: number | null;
  irpf: number | null;
  porcentajeIrpf: number | null;
  ssTrabajador: number | null;
  netoPercibir: number;
  baseIrpf: number | null;
  baseSS: number | null;
  ssEmpresa: number | null;
  ssTCI: number | null;
  costeTotalEmpresa: number | null;
  liquidacionDevengado: number | null;
  liquidacionNeto: number | null;
  liquidacionCoste: number | null;
  archivoUrl: string | null;
  documentos: { driveItemId: string; tipo: string }[];
}

interface Proyecto {
  id: string;
  nombre: string;
  codigo: string | null;
}

interface Asignacion {
  id: string;
  rol: string | null;
  porcentaje: number | null;
  proyecto: Proyecto;
}

interface EmpleadoRrhh {
  id: string;
  nombreCompleto: string;
  email: string | null;
  departamento: string | null;
  categoria: string | null;
  estado: string;
  fechaAlta: string | null;
  fechaBaja: string | null;
}

interface Empleado extends EmpleadoRrhh {
  codigoNomina: string | null;
  nif: string;
  costeHoraActual: number | null;
  numAfiliacionSS: string | null;
  nominas: Nomina[];
  asignaciones: Asignacion[];
}

interface ResumenAnual {
  mesesRegistrados: number;
  totalCosteEmpresa: number;
  totalNeto: number;
  totalSSEmpresa: number;
  totalIRPF: number;
  promedioCosteEmpresaMensual: number;
}

type RespuestaPersonal =
  | { vista: 'rrhh'; empleado: EmpleadoRrhh }
  | { vista: 'salarial'; empleado: Empleado; resumenAnual: ResumenAnual };

const CAMPOS_RRHH = ['id', 'nombreCompleto', 'email', 'departamento', 'categoria', 'estado', 'fechaAlta', 'fechaBaja'] as const;
const esObjeto = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const tiene = (value: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const esTextoNullable = (value: unknown) => value === null || typeof value === 'string';
const esNumero = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
const esNumeroNullable = (value: unknown) => value === null || esNumero(value);

function esEmpleadoRrhh(value: unknown): value is EmpleadoRrhh {
  return esObjeto(value) && CAMPOS_RRHH.every(key => tiene(value, key))
    && ['id', 'nombreCompleto', 'estado'].every(key => typeof value[key] === 'string')
    && ['email', 'departamento', 'categoria', 'fechaAlta', 'fechaBaja'].every(key => esTextoNullable(value[key]));
}

function leerPersonal(data: unknown): RespuestaPersonal {
  if (!esObjeto(data) || tiene(data, 'error') || !tiene(data, 'empleado') || !esEmpleadoRrhh(data.empleado)) throw new Error('Respuesta de personal no válida');
  if (tiene(data, 'vista') && data.vista === 'rrhh' && Object.keys(data.empleado).length === CAMPOS_RRHH.length && !tiene(data, 'resumenAnual')) {
    return { vista: 'rrhh', empleado: data.empleado };
  }
  const emp = data.empleado;
  const camposResumen = ['mesesRegistrados', 'totalCosteEmpresa', 'totalNeto', 'totalSSEmpresa', 'totalIRPF', 'promedioCosteEmpresaMensual'];
  if (!tiene(data, 'vista') && esObjeto(emp)
    && tiene(emp, 'nif') && typeof emp.nif === 'string'
    && tiene(emp, 'costeHoraActual') && esNumeroNullable(emp.costeHoraActual)
    && tiene(emp, 'nominas') && Array.isArray(emp.nominas) && emp.nominas.every(nomina => esObjeto(nomina)
      && ['mes', 'anio', 'devengadoTotal', 'netoPercibir'].every(key => tiene(nomina, key) && esNumero(nomina[key]))
      && ['irpf', 'ssTrabajador', 'ssEmpresa', 'costeTotalEmpresa', 'liquidacionCoste'].every(key => tiene(nomina, key) && esNumeroNullable(nomina[key]))
      && tiene(nomina, 'archivoUrl') && esTextoNullable(nomina.archivoUrl)
      && tiene(nomina, 'documentos') && Array.isArray(nomina.documentos) && nomina.documentos.every(doc => esObjeto(doc) && typeof doc.driveItemId === 'string' && typeof doc.tipo === 'string'))
    && tiene(emp, 'asignaciones') && Array.isArray(emp.asignaciones) && emp.asignaciones.every(asig => esObjeto(asig)
      && esObjeto(asig.proyecto) && typeof asig.proyecto.nombre === 'string' && esTextoNullable(asig.proyecto.codigo)
      && esTextoNullable(asig.rol) && esNumeroNullable(asig.porcentaje))
    && tiene(data, 'resumenAnual') && esObjeto(data.resumenAnual) && camposResumen.every(key => tiene(data.resumenAnual as Record<string, unknown>, key) && typeof data.resumenAnual[key] === 'number' && Number.isFinite(data.resumenAnual[key]))) {
    return { vista: 'salarial', empleado: emp as unknown as Empleado, resumenAnual: data.resumenAnual as unknown as ResumenAnual };
  }
  throw new Error('Respuesta de personal no válida');
}

const MESES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

export default function EmpleadoDetallePage() {
  const params = useParams();
  const router = useRouter();
  const [respuesta, setRespuesta] = useState<RespuestaPersonal | null>(null);
  const peticion = useRef(0);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [guardado, setGuardado] = useState(false);
  const [form, setForm] = useState({ departamento: '', categoria: '', estado: 'ACTIVO' });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchEmpleado();
    return () => { peticion.current++; };
  }, [params.id]);

  async function fetchEmpleado() {
    const actual = ++peticion.current;
    setLoading(true);
    setSaving(false);
    setRespuesta(null);
    setError('');
    setGuardado(false);
    try {
      if (typeof params.id !== 'string') throw new Error('No encontrado');
      const res = await fetch(`/api/admin/empleados/${encodeURIComponent(params.id)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('No encontrado');
      const data = leerPersonal(await res.json());
      if (data.empleado.id !== params.id) throw new Error('Empleado no encontrado');
      if (actual !== peticion.current) return;
      setRespuesta(data);
      if (data.vista === 'rrhh') setForm({ departamento: data.empleado.departamento || '', categoria: data.empleado.categoria || '', estado: data.empleado.estado });
    } catch (e) {
      if (actual !== peticion.current) return;
      setRespuesta(null);
      setError('No se pudo cargar la ficha del empleado');
      console.error(e);
    } finally {
      if (actual === peticion.current) setLoading(false);
    }
  }

  async function guardarDatos(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (respuesta?.vista !== 'rrhh' || saving) return;
    const actual = ++peticion.current;
    const id = respuesta.empleado.id;
    setSaving(true);
    setGuardado(false);
    try {
      const res = await fetch(`/api/admin/empleados/${encodeURIComponent(id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ departamento: form.departamento || null, categoria: form.categoria || null, estado: form.estado }),
      });
      if (!res.ok) throw new Error('No se pudo guardar');
      const data = leerPersonal(await res.json());
      if (data.vista !== 'rrhh' || data.empleado.id !== id) throw new Error('Respuesta de personal no válida');
      if (actual !== peticion.current) return;
      setRespuesta(data);
      setGuardado(true);
    } catch (e) {
      if (actual !== peticion.current) return;
      setRespuesta(null);
      setError('No se pudo guardar la ficha del empleado');
      console.error(e);
    } finally {
      if (actual === peticion.current) setSaving(false);
    }
  }

  function formatEur(val: number | null | undefined): string {
    if (val === null || val === undefined) return '—';
    return val.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
  }

  if (loading || (respuesta && respuesta.empleado.id !== params.id)) {
    return <div className="flex items-center justify-center py-20 text-gray-400">Cargando...</div>;
  }

  if (error || !respuesta) {
    return <div role="alert" className="py-20 text-center text-red-700">{error || 'Empleado no encontrado'}</div>;
  }

  if (respuesta.vista === 'rrhh') {
    const emp = respuesta.empleado;
    return (
      <div className="space-y-6">
        <Link href="/admin/empleados" className="inline-flex min-h-11 items-center gap-2 text-sm text-gray-600"><ArrowLeftIcon className="h-5 w-5" />Volver a personal</Link>
        <h1 className="text-2xl font-bold text-gray-900">{emp.nombreCompleto}</h1>
        <dl className="grid grid-cols-1 gap-4 rounded-xl border bg-white p-5 md:grid-cols-2">
          {([['ID', emp.id], ['Nombre completo', emp.nombreCompleto], ['Email', emp.email], ['Departamento', emp.departamento], ['Categoría', emp.categoria], ['Estado', emp.estado], ['Fecha de alta', emp.fechaAlta?.split('T')[0]], ['Fecha de baja', emp.fechaBaja?.split('T')[0]]] as const).map(([label, value]) => (
            <div key={label}><dt className="text-xs text-gray-500">{label}</dt><dd className="text-sm font-medium text-gray-900">{value || '—'}</dd></div>
          ))}
        </dl>
        <form onSubmit={guardarDatos} className="space-y-4 rounded-xl border bg-white p-5">
          <h2 className="text-lg font-semibold text-gray-900">Editar datos administrativos</h2>
          <fieldset disabled={saving} className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <label className="text-sm text-gray-600">Departamento<input value={form.departamento} onChange={e => { setGuardado(false); setForm({ ...form, departamento: e.target.value }); }} className="mt-1 block min-h-11 w-full rounded-lg border px-3 py-2" /></label>
            <label className="text-sm text-gray-600">Categoría<input value={form.categoria} onChange={e => { setGuardado(false); setForm({ ...form, categoria: e.target.value }); }} className="mt-1 block min-h-11 w-full rounded-lg border px-3 py-2" /></label>
            <label className="text-sm text-gray-600">Estado<select value={form.estado} onChange={e => { setGuardado(false); setForm({ ...form, estado: e.target.value }); }} className="mt-1 block min-h-11 w-full rounded-lg border px-3 py-2">{['ACTIVO', 'BAJA', 'EXCEDENCIA'].map(estado => <option key={estado} value={estado}>{estado}</option>)}</select></label>
          </fieldset>
          <button type="submit" disabled={saving} className="min-h-11 rounded-lg bg-orange-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{saving ? 'Guardando...' : 'Guardar datos administrativos'}</button>
          {guardado && <p role="status" className="text-sm text-green-700">Datos administrativos guardados</p>}
        </form>
      </div>
    );
  }

  const { empleado, resumenAnual } = respuesta;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <button onClick={() => router.back()} className="p-2 hover:bg-gray-100 rounded-lg">
          <ArrowLeftIcon className="h-5 w-5 text-gray-600" />
        </button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold text-gray-900">{empleado.nombreCompleto}</h1>
          <p className="text-sm text-gray-500">
            {empleado.categoria} · {empleado.departamento} · NIF: {empleado.nif}
          </p>
        </div>
        <span className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-medium ${
          empleado.estado === 'ACTIVO' ? 'bg-green-100 text-green-700' :
          empleado.estado === 'BAJA' ? 'bg-red-100 text-red-700' :
          'bg-yellow-100 text-yellow-700'
        }`}>
          {empleado.estado}
        </span>
      </div>

      {/* Info cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border p-4">
          <div className="flex items-center gap-2 mb-2">
            <UserIcon className="h-4 w-4 text-gray-400" />
            <span className="text-xs text-gray-500">Email</span>
          </div>
          <p className="text-sm font-medium text-gray-900">{empleado.email || 'Sin email'}</p>
        </div>
        <div className="bg-white rounded-xl border p-4">
          <div className="flex items-center gap-2 mb-2">
            <ClockIcon className="h-4 w-4 text-gray-400" />
            <span className="text-xs text-gray-500">Coste/Hora</span>
          </div>
          <p className="text-sm font-medium text-gray-900">
            {empleado.costeHoraActual ? `${empleado.costeHoraActual.toFixed(2)} €/h` : '—'}
          </p>
        </div>
        <div className="bg-white rounded-xl border p-4">
          <div className="flex items-center gap-2 mb-2">
            <CurrencyEuroIcon className="h-4 w-4 text-gray-400" />
            <span className="text-xs text-gray-500">Coste empresa promedio/mes</span>
          </div>
          <p className="text-sm font-medium text-gray-900">
            {resumenAnual ? formatEur(resumenAnual.promedioCosteEmpresaMensual) : '—'}
          </p>
        </div>
        <div className="bg-white rounded-xl border p-4">
          <div className="flex items-center gap-2 mb-2">
            <DocumentTextIcon className="h-4 w-4 text-gray-400" />
            <span className="text-xs text-gray-500">Nóminas registradas (2026)</span>
          </div>
          <p className="text-sm font-medium text-gray-900">
            {resumenAnual?.mesesRegistrados || 0} meses
          </p>
        </div>
      </div>

      {/* Resumen anual */}
      {resumenAnual && resumenAnual.mesesRegistrados > 0 && (
        <div className="bg-white rounded-xl border p-5">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Resumen Anual 2026</h2>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div>
              <p className="text-xs text-gray-500">Total Coste Empresa</p>
              <p className="text-lg font-bold text-gray-900">{formatEur(resumenAnual.totalCosteEmpresa)}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Total Neto</p>
              <p className="text-lg font-bold text-gray-900">{formatEur(resumenAnual.totalNeto)}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Total SS Empresa</p>
              <p className="text-lg font-bold text-gray-900">{formatEur(resumenAnual.totalSSEmpresa)}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Total IRPF</p>
              <p className="text-lg font-bold text-gray-900">{formatEur(resumenAnual.totalIRPF)}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Meses registrados</p>
              <p className="text-lg font-bold text-gray-900">{resumenAnual.mesesRegistrados}</p>
            </div>
          </div>
        </div>
      )}

      {/* Proyectos asignados */}
      {empleado.asignaciones.length > 0 && (
        <div className="bg-white rounded-xl border p-5">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Proyectos Asignados</h2>
          <div className="space-y-2">
            {empleado.asignaciones.map((asig) => (
              <div key={asig.id} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                <div>
                  <span className="font-medium text-gray-900">{asig.proyecto.nombre}</span>
                  {asig.proyecto.codigo && (
                    <span className="ml-2 text-xs text-gray-500">({asig.proyecto.codigo})</span>
                  )}
                  {asig.rol && <span className="ml-2 text-xs text-blue-600">· {asig.rol}</span>}
                </div>
                <span className="text-sm text-gray-600">{asig.porcentaje}% dedicación</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Historial de nóminas */}
      <EmployeePrivateDocuments employeeId={empleado.id} />
      <div className="bg-white rounded-xl border overflow-hidden">
        <div className="px-5 py-4 border-b">
          <h2 className="text-lg font-semibold text-gray-900">Historial de Nóminas</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                <th className="text-left px-4 py-3 font-medium text-gray-600">Período</th>
                <th className="text-right px-4 py-3 font-medium text-gray-600">Devengado</th>
                <th className="text-right px-4 py-3 font-medium text-gray-600">IRPF</th>
                <th className="text-right px-4 py-3 font-medium text-gray-600">SS Trab.</th>
                <th className="text-right px-4 py-3 font-medium text-gray-600">Neto</th>
                <th className="text-right px-4 py-3 font-medium text-gray-600">SS Empresa</th>
                <th className="text-right px-4 py-3 font-medium text-gray-600">Coste Empresa</th>
                <th className="text-center px-4 py-3 font-medium text-gray-600">PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {empleado.nominas.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-gray-400">
                    No hay nóminas registradas
                  </td>
                </tr>
              ) : (
                empleado.nominas.map((nom) => (
                  <tr key={nom.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 font-medium text-gray-900">
                      {MESES[nom.mes]} {nom.anio}
                      {nom.liquidacionCoste !== null && <span className="block text-xs font-normal text-amber-700">Incluye liquidación</span>}
                    </td>
                    <td className="px-4 py-3 text-right text-gray-700">{formatEur(nom.devengadoTotal)}</td>
                    <td className="px-4 py-3 text-right text-red-600">
                      {nom.irpf ? `-${formatEur(nom.irpf)}` : '—'}
                    </td>
                    <td className="px-4 py-3 text-right text-red-600">
                      {nom.ssTrabajador ? `-${formatEur(nom.ssTrabajador)}` : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-green-700">{formatEur(nom.netoPercibir)}</td>
                    <td className="px-4 py-3 text-right text-gray-700">{formatEur(nom.ssEmpresa)}</td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">
                      {formatEur(nom.costeTotalEmpresa)}
                      {nom.liquidacionCoste !== null && <span className="block text-xs font-normal text-amber-700">Liquidación incluida: {formatEur(nom.liquidacionCoste)}</span>}
                    </td>
                    <td className="px-4 py-3 text-center">
                      {nom.documentos?.length ? (
                        <div className="flex flex-wrap justify-center gap-2">
                          {nom.documentos.map(doc => (
                            <a key={doc.driveItemId} href={`/api/admin/nominas/download/${encodeURIComponent(doc.driveItemId)}`}
                              target="_blank" rel="noopener" className="text-orange-700 hover:underline text-xs">
                              <DocumentTextIcon className="h-4 w-4 inline" /> {doc.tipo === 'LIQUIDACION' ? 'Liquidación' : 'Nómina'}
                            </a>
                          ))}
                        </div>
                      ) : nom.archivoUrl ? (
                        <a href={nom.archivoUrl} target="_blank" rel="noopener" className="text-orange-600 hover:underline">
                          <DocumentTextIcon className="h-4 w-4 inline" />
                        </a>
                      ) : (
                        <span className="text-xs text-gray-500">Sin recibo individual</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
