import type { Metadata } from 'next'
import Link from 'next/link'
import { IoStory, MethodNotice, PageIntro, ReviewOffer } from '@/components/m17/PublicParts'

export const metadata: Metadata = {
  title: 'Herramientas gratuitas para empresas | Internet Operadores',
  description: 'Descubre qué procesos automatizar y por dónde empezar a proteger tu empresa. Tests gratuitos con resultado y PDF sin registro.',
  alternates: { canonical: 'https://internetoperadores.com/herramientas-gratis' },
}

export default function ToolsPage() {
  return <div className="m17-wrap m17-stack">
    <PageIntro title="Menos trabajo manual. Decisiones más claras." description="Dos herramientas gratuitas para entender dónde se pierde tiempo y qué protección conviene revisar. Sin pedirte un correo para ver lo importante." />
    <section className="m17-grid" aria-label="Elige una herramienta gratuita">
      <article className="m17-card m17-tool"><p className="m17-tool-number">01 / PROCESOS Y AHORRO</p><h2>Test de ahorro con IA y programas</h2><p className="m17-muted">Diez sectores, las ocho preguntas del simulador original y tus procesos reales. Compara qué automatizar con o sin IA antes de comprar software.</p><ul className="m17-list m17-small"><li>Horas y datos dispersos, proceso a proceso</li><li>Caja separada del tiempo liberado</li><li>Tres escenarios, supuestos y plan en tres pasos</li></ul><Link href="/herramientas-gratis/ahorro-ia" className="m17-button">Explorar mis procesos y ahorro</Link></article>
      <article className="m17-card m17-tool"><p className="m17-tool-number">02 / CIBERSEGURIDAD</p><h2>¿Qué deberías proteger primero?</h2><p className="m17-muted">Quince preguntas sobre copias, accesos, equipos y continuidad. Sin claves ni datos sensibles: solo tus medidas actuales.</p><ul className="m17-list m17-small"><li>15 respuestas explícitas, sin premarcar</li><li>Riesgo orientativo, no una auditoría</li><li>Tres recomendaciones para priorizar</li></ul><Link href="/herramientas-gratis/ciberseguridad" className="m17-button">Revisar mi ciberseguridad</Link></article>
    </section>
    <MethodNotice />
    <section className="m17-grid-three" aria-label="Cómo funciona"><article className="m17-card"><p className="m17-eyebrow">01 / Responde</p><h2>Con lo que sabes hoy</h2><p className="m17-muted">Aporta volúmenes y medidas, no documentos ni datos de terceros. Si falta algo, quedará visible.</p></article><article className="m17-card"><p className="m17-eyebrow">02 / Compara</p><h2>Sin esconder supuestos</h2><p className="m17-muted">Ve tu resultado en pantalla y descarga el PDF. No hay un muro de registro.</p></article><article className="m17-card"><p className="m17-eyebrow">03 / Decide</p><h2>La revisión es opcional</h2><p className="m17-muted">Puedes terminar ahí o pedir a David que revise tu caso. Nada se contrata automáticamente.</p></article></section>
    <ReviewOffer /><IoStory />
  </div>
}
