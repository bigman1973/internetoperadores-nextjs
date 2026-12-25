import type { Metadata } from 'next'
import SavingsWizard from '@/components/m17/SavingsWizard'
import { PageIntro } from '@/components/m17/PublicParts'

export const metadata: Metadata = {
  title: 'Test de ahorro con IA y programas | Internet Operadores',
  description: 'Identifica procesos manuales y datos dispersos. Compara automatización con y sin IA, tres escenarios y caja frente a tiempo. Resultado y PDF sin correo.',
  alternates: { canonical: 'https://internetoperadores.com/herramientas-gratis/ahorro-ia' },
}

export default function SavingsPage() {
  return <div className="m17-wrap">
    <PageIntro title="Test de ahorro con IA y programas" current="Ahorro con IA" description="No empieces comprando otra herramienta. Revisa tus procesos manuales, dónde está la información y qué se puede automatizar con o sin IA. Después compara tiempo, inversión y tres escenarios, con los límites a la vista." />
    <SavingsWizard />
  </div>
}
