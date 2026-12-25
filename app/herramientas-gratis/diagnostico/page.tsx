import type { Metadata } from 'next'
import PaidDiagnosticWizard from '@/components/m17/PaidDiagnosticWizard'
import { PageIntro } from '@/components/m17/PublicParts'

export const metadata: Metadata = {
  title: 'Diagnóstico de procesos e IA con David | Internet Operadores',
  description: 'Cuestionario detallado de procesos, madurez y riesgos. Borrador por reglas y solicitud opcional de revisión con David: 100 € + IVA. Sin cobro automático.',
  alternates: { canonical: 'https://internetoperadores.com/herramientas-gratis/diagnostico' },
}

export default function DiagnosticPage() {
  return <div className="m17-wrap">
    <PageIntro title="Tu plan de IA, con tus datos y revisión humana" current="Diagnóstico detallado" eyebrow="Cuestionario detallado · unos 25 minutos" description="Sustituye los ejemplos estimados por tus procesos reales. Revisa seis áreas de madurez, los riesgos de los datos y las preguntas propias de tu sector. Genera un borrador en tres fases antes de solicitar la revisión." />
    <PaidDiagnosticWizard />
  </div>
}
