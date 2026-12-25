import * as React from 'react'
import { createRoot } from 'react-dom/client'
import Header from '../components/Header'
import EmpresaFooter from '../components/EmpresaFooter'
import ToolsPage from '../app/herramientas-gratis/page'
import SavingsPage from '../app/herramientas-gratis/ahorro-ia/page'
import CyberPage from '../app/herramientas-gratis/ciberseguridad/page'
import PaidPage from '../app/herramientas-gratis/diagnostico/page'
import '../components/m17/public.css'

// Harness de componentes reales. NO sustituye gate/SSR/router/auth HTTP de Next.
const path = window.location.pathname
const Page = path.endsWith('/ahorro-ia') ? SavingsPage : path.endsWith('/ciberseguridad') ? CyberPage : path.endsWith('/diagnostico') ? PaidPage : ToolsPage
createRoot(document.getElementById('root')!).render(<><Header /><main className="m17-surface"><Page /></main><EmpresaFooter /></>)
