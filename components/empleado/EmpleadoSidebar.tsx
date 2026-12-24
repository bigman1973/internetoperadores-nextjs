'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOut } from 'next-auth/react';
import {
  ReceiptPercentIcon,
  HomeIcon,
  ArrowLeftOnRectangleIcon,
  Bars3Icon,
  XMarkIcon,
  CheckBadgeIcon,
  ShieldCheckIcon,
  DocumentTextIcon,
  ClockIcon,
  ChatBubbleLeftEllipsisIcon,
  BanknotesIcon,
} from '@heroicons/react/24/outline';
import { useImpersonation } from './ImpersonationContext';
import { useDraxtonPageScope } from '@/components/admin/DraxtonPageScope';
import { DRAXTON_OWN_PAGES, DRAXTON_PAGE_SURFACES } from '@/lib/area4/draxton-page-contract';

interface EmpleadoSidebarProps {
  canAccessAdmin: boolean;
  user: {
    name?: string | null;
    email?: string | null;
    role?: string;
  };
}

// Roles que pueden aprobar
const ROLES_APROBADOR = ['SUPER_ADMIN', 'GERENTE'];
const EMAILS_APROBADOR = [
  'jordi@farmsplanet.es',
  'lorena.gimeno@internetoperadores.com',
  'david.perez@internetoperadores.com',
];

// Categorías de empleado que implican rol de aprobador
const CATEGORIAS_APROBADOR = ['GERENTE'];

function esEmpleadoAprobador(email?: string | null, categoria?: string | null): boolean {
  if (email && EMAILS_APROBADOR.includes(email.toLowerCase())) return true;
  if (categoria && CATEGORIAS_APROBADOR.includes(categoria.toUpperCase())) return true;
  return false;
}

export default function EmpleadoSidebar({ user, canAccessAdmin }: EmpleadoSidebarProps) {
  const restricted = useDraxtonPageScope();
  return restricted ? <LimitedEmpleadoSidebar user={user} /> : <LegacyEmpleadoSidebar user={user} canAccessAdmin={canAccessAdmin} />;
}

function LimitedEmpleadoSidebar({ user }: Pick<EmpleadoSidebarProps, 'user'>) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  useEffect(() => { setMobileOpen(false); }, [pathname]);
  const icons = [HomeIcon, ChatBubbleLeftEllipsisIcon, ReceiptPercentIcon, DocumentTextIcon];
  return (
    <>
      <button
        onClick={() => setMobileOpen(!mobileOpen)}
        className="fixed left-4 top-4 z-50 flex h-11 w-11 items-center justify-center rounded-lg bg-white shadow-md lg:hidden"
        aria-label={mobileOpen ? 'Cerrar menú' : 'Abrir menú'}
        aria-expanded={mobileOpen}
      >
        {mobileOpen ? <XMarkIcon className="h-6 w-6" /> : <Bars3Icon className="h-6 w-6" />}
      </button>
      {mobileOpen && <div className="lg:hidden fixed inset-0 bg-black/30 z-40" onClick={() => setMobileOpen(false)} />}
      <aside className={`fixed inset-y-0 left-0 z-40 w-[min(88vw,20rem)] max-w-[calc(100vw-3rem)] border-r bg-white transition-transform duration-200 lg:flex lg:w-64 ${mobileOpen ? 'flex translate-x-0' : 'hidden -translate-x-full lg:translate-x-0'}`}>
        <div className="flex flex-col h-full w-full">
          <div className="px-6 py-5 border-b">
            <h1 className="text-lg font-bold text-gray-900">Internet Operadores</h1>
            <p className="text-xs text-gray-500 mt-0.5">Mi espacio</p>
          </div>
          <nav aria-label="Mi espacio y Draxton" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
            {DRAXTON_OWN_PAGES.map((page, index) => {
              const isActive = pathname === page.path;
              const Icon = icons[index];
              return (
                <Link
                  key={page.path}
                  href={page.path}
                  onClick={() => setMobileOpen(false)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${isActive ? 'bg-orange-50 text-orange-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                >
                  <Icon className={`h-5 w-5 ${isActive ? 'text-orange-600' : 'text-gray-400'}`} />
                  {page.name}
                </Link>
              );
            })}
            <div className="pt-4 mt-4 border-t">
              <p className="px-3 pb-2 text-xs font-semibold text-gray-500">Draxton</p>
              {DRAXTON_PAGE_SURFACES.map(page => {
                const isActive = pathname === page.path;
                return (
                  <Link
                    key={page.path}
                    href={page.path}
                    onClick={() => setMobileOpen(false)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${isActive ? 'bg-orange-50 text-orange-700' : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'}`}
                  >
                    <ShieldCheckIcon className={`h-5 w-5 ${isActive ? 'text-orange-600' : 'text-gray-400'}`} />
                    {page.name}
                  </Link>
                );
              })}
            </div>
          </nav>
          <div className="px-4 py-4 border-t">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-orange-100 flex items-center justify-center">
                <span className="text-sm font-bold text-orange-700">{user.name?.[0] || user.email?.[0] || '?'}</span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-gray-900 truncate">{user.name}</p>
                <p className="text-xs text-gray-500 truncate">{user.email}</p>
              </div>
            </div>
            <button onClick={() => signOut({ callbackUrl: '/login' })} className="mt-3 flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50">
              <ArrowLeftOnRectangleIcon className="h-4 w-4" />
              Cerrar sesión
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}

function LegacyEmpleadoSidebar({ user, canAccessAdmin }: EmpleadoSidebarProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  // Área 5: acceso a «Revisar gastos» solo para David y Víctor (lo decide el servidor, no el rol).
  const [area5, setArea5] = useState<{ revisor: boolean; pendientesRevision: number; noLeidos: number }>({ revisor: false, pendientesRevision: 0, noLeidos: 0 });
  useEffect(() => { fetch('/api/empleado/mis-gastos/avisos', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(d => d && setArea5(d)).catch(() => {}); }, [pathname]);
  const { impersonatedEmail, impersonatedEmpleado, getQueryParam } = useImpersonation();

  const esAprobador = ROLES_APROBADOR.includes(user.role || '') ||
    EMAILS_APROBADOR.includes(user.email?.toLowerCase() || '');
  
  // Cuando se impersona, verificar si el empleado impersonado tiene permisos de aprobador
  const isImpersonating = !!impersonatedEmail;
  const impersonadoEsAprobador = isImpersonating && impersonatedEmpleado
    ? esEmpleadoAprobador(impersonatedEmpleado.email, impersonatedEmpleado.categoria)
    : false;

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // Mostrar "Aprobar Tickets" si:
  // - No se está impersonando Y el usuario real es aprobador
  // - O se está impersonando Y el empleado impersonado es aprobador
  const mostrarAprobar = isImpersonating ? impersonadoEsAprobador : esAprobador;

  const navItems = [
    { href: '/empleado', label: 'Inicio', icon: HomeIcon },
    { href: '/empleado/nominas', label: isImpersonating ? 'Nóminas' : 'Mis Nóminas', icon: DocumentTextIcon },
    { href: '/empleado/imputaciones', label: 'Imputación de Horas', icon: ClockIcon },
    { href: '/empleado/gastos', label: isImpersonating ? 'Tickets de Gasto' : 'Mis Tickets de Gasto', icon: ReceiptPercentIcon },
    { href: '/empleado/mis-gastos', label: area5.noLeidos > 0 ? `Mis gastos (${area5.noLeidos})` : 'Mis gastos', icon: BanknotesIcon },
    { href: `/peticiones${getQueryParam() ? `?${getQueryParam()}` : ''}`, label: 'Peticiones y Mejoras', icon: ChatBubbleLeftEllipsisIcon },
  ];

  if (mostrarAprobar) {
    navItems.push({
      href: '/empleado/gastos/aprobar',
      label: 'Aprobar Tickets',
      icon: CheckBadgeIcon,
    });
  }

  if (area5.revisor && !isImpersonating) {
    navItems.push({ href: '/admin/gastos-nominas', label: area5.pendientesRevision > 0 ? `Revisar gastos (${area5.pendientesRevision})` : 'Revisar gastos', icon: CheckBadgeIcon });
  }
  return (
    <>
      {/* Mobile toggle */}
      <button
        onClick={() => setMobileOpen(!mobileOpen)}
        className="fixed left-4 top-4 z-50 flex h-11 w-11 items-center justify-center rounded-lg bg-white shadow-md lg:hidden"
        aria-label={mobileOpen ? 'Cerrar menú' : 'Abrir menú'}
        aria-expanded={mobileOpen}
      >
        {mobileOpen ? <XMarkIcon className="h-6 w-6" /> : <Bars3Icon className="h-6 w-6" />}
      </button>

      {/* Overlay */}
      {mobileOpen && (
        <div
          className="lg:hidden fixed inset-0 bg-black/30 z-40"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={`fixed inset-y-0 left-0 z-40 w-[min(88vw,20rem)] max-w-[calc(100vw-3rem)] border-r bg-white transition-transform duration-200 lg:flex lg:w-64 ${mobileOpen ? 'flex translate-x-0' : 'hidden -translate-x-full lg:translate-x-0'}`}>
        <div className="flex flex-col h-full">
          {/* Logo */}
          <div className="px-6 py-5 border-b">
            <h1 className="text-lg font-bold text-gray-900">Internet Operadores</h1>
            <p className="text-xs text-gray-500 mt-0.5">Portal Empleado</p>
          </div>

          {/* Navigation */}
          <nav className="flex-1 px-3 py-4 space-y-1">
            {navItems.map(item => {
              const itemPath = item.href.split('?')[0];
              const isActive = pathname === itemPath || pathname.startsWith(itemPath + '/');
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={`flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-orange-50 text-orange-700'
                      : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                  }`}
                >
                  <Icon className={`h-5 w-5 ${isActive ? 'text-orange-600' : 'text-gray-400'}`} />
                  {item.label}
                </Link>
              );
            })}

            {/* Acceso de la sesión real comprobado en servidor; no concede permisos. */}
            {canAccessAdmin && (
              <div className="pt-4 mt-4 border-t">
                <Link
                  href="/admin"
                  onClick={() => setMobileOpen(false)}
                  className="flex min-h-11 items-center gap-3 rounded-lg bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-900 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                >
                  <ShieldCheckIcon className="h-5 w-5 text-slate-600" />
                  Panel Admin
                </Link>
              </div>
            )}
          </nav>

          {/* User info */}
          <div className="px-4 py-4 border-t">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-orange-100 flex items-center justify-center">
                <span className="text-sm font-bold text-orange-700">
                  {user.name?.[0] || user.email?.[0] || '?'}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-gray-900 truncate">{user.name}</p>
                <p className="text-xs text-gray-500 truncate">{user.email}</p>
              </div>
            </div>
            <button
              onClick={() => signOut({ callbackUrl: '/login' })}
              className="mt-3 flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50"
            >
              <ArrowLeftOnRectangleIcon className="h-4 w-4" />
              Cerrar sesión
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
