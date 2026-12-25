import type { Metadata } from 'next'
import CyberWizard from '@/components/m17/CyberWizard'
import { PageIntro } from '@/components/m17/PublicParts'

export const metadata: Metadata = {
  title: 'Test de ciberseguridad para empresas | Internet Operadores',
  description: '15 preguntas explícitas para priorizar la protección de tu empresa. Resultado y PDF gratuitos sin correo.',
  alternates: { canonical: 'https://internetoperadores.com/herramientas-gratis/ciberseguridad' },
}

export default function CyberPage() {
  return <div className="m17-wrap">
    <PageIntro title="¿Por dónde empezar a proteger tu empresa?" current="Ciberseguridad" description="15 preguntas sobre tus medidas actuales. Identifica prioridades y llévate tres recomendaciones, sin facilitar claves ni datos sensibles." />
    <CyberWizard />
  </div>
}
