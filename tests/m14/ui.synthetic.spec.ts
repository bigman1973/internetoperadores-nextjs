import { expect, test as base, type Page } from '@playwright/test'
import { AREA4_DRAXTON_TECHNICAL_MENU } from '../../lib/area4/section-registry'
import { getSidebarNavigation, isSidebarNavigationGroup, type SidebarNavigationItem } from '../../components/admin/sidebar-navigation'

/** UI local solamente. No prueba acceso HTTP real, RBAC vivo ni autenticación. */
const ORIGIN = 'http://127.0.0.1:4174'
const localPaths = new Set([
  '/', '/login', '/menu/tecnico', '/dashboard/preview', '/login.js', '/fixture.css', '/manifest.json', '/healthz',
  '/fonts/RobotoLatin.woff2', '/fonts/RobotoCondensedLatin.woff2', '/fonts/RobotoMonoLatin.woff2', '/fonts/RobotoLatin-VF.woff2',
])
// Las etiquetas de la presentación histórica difieren legítimamente de los títulos planos.
const historicalLabels = new Map<string, string>()
const rememberLabel = (item: SidebarNavigationItem) => {
  historicalLabels.set(item.href, item.name)
  item.subitems?.forEach(rememberLabel)
}
getSidebarNavigation('staging', true, 'historico').forEach(entry => {
  if (isSidebarNavigationGroup(entry)) entry.children.forEach(rememberLabel)
  else rememberLabel(entry)
})
type Audit = {
  pageErrors: number
  consoleErrors: number
  httpErrors: number
  failedRequests: number
  forbiddenRequests: number
}
const test = base.extend<{ audit: Audit }>({
  audit: [async ({ context, page }, use) => {
    const audit: Audit = { pageErrors: 0, consoleErrors: 0, httpErrors: 0, failedRequests: 0, forbiddenRequests: 0 }
    const permitted = (urlText: string, method: string) => {
      try {
        const url = new URL(urlText)
        return url.origin === ORIGIN && !url.username && !url.password && ['GET', 'HEAD'].includes(method) && localPaths.has(url.pathname)
      } catch { return false }
    }
    // Se registra antes de page.goto, incluso para popups o recursos secundarios.
    await context.route('**/*', async route => {
      const request = route.request()
      if (permitted(request.url(), request.method())) return route.continue()
      audit.forbiddenRequests++
      await route.abort('blockedbyclient')
    })
    const observe = (observed: Page) => {
      observed.on('pageerror', () => audit.pageErrors++)
      observed.on('console', message => { if (message.type() === 'error') audit.consoleErrors++ })
      observed.on('response', response => { if (response.status() >= 400) audit.httpErrors++ })
      observed.on('requestfailed', request => {
        if (permitted(request.url(), request.method())) audit.failedRequests++
      })
    }
    context.pages().forEach(observe)
    context.on('page', observe)
    // Ningún proyecto hereda cookies ni sesiones guardadas, aunque la config general las tenga.
    expect(await context.cookies()).toEqual([])
    expect([390, 1440]).toContain(page.viewportSize()?.width)
    await use(audit)
    expect(await context.cookies()).toEqual([])
    expect(audit, 'Sin errores JS/HTTP, fallos de carga ni solicitudes externas/API').toEqual({
      pageErrors: 0, consoleErrors: 0, httpErrors: 0, failedRequests: 0, forbiddenRequests: 0,
    })
  }, { auto: true }],
})

test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: 'block', colorScheme: 'light' })

async function load(page: Page, path: string, mode: string) {
  const response = await page.goto(ORIGIN + path, { waitUntil: 'load' })
  expect(response?.status()).toBe(200)
  expect(new URL(page.url()).origin).toBe(ORIGIN)
  await expect(page.locator('[data-m14-fixture="synthetic-local"]')).toHaveAttribute('data-m14-mode', mode)
  await page.evaluate(() => document.fonts.ready)
  await expect(page.locator('body')).not.toContainText(/Application error|Internal Server Error|client-side exception/i)
}

async function noHorizontalOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }))
  expect(dimensions.document, 'Documento sin desborde horizontal').toBeLessThanOrEqual(dimensions.viewport + 1)
  expect(dimensions.body, 'Contenido sin desborde horizontal').toBeLessThanOrEqual(dimensions.viewport + 1)
}

async function touchTarget(page: Page, name: string) {
  const target = page.getByRole('button', { name, exact: true })
  await expect(target).toBeVisible()
  const box = await target.boundingBox()
  expect(box?.height, `Objetivo táctil ${name} de al menos 44 px`).toBeGreaterThanOrEqual(44)
}

test('Login real: formulario claro, etiquetas y carga sin errores; no envía credenciales', async ({ page }, info) => {
  await load(page, '/login', 'interactivo-sin-auth')
  await expect(page).toHaveTitle('Login sintético local M14')
  await expect(page.getByRole('heading', { name: 'Iniciar sesión', exact: true })).toBeVisible()
  await expect(page.getByLabel('Email', { exact: true })).toHaveAttribute('type', 'email')
  await expect(page.getByLabel('Email', { exact: true })).toHaveAttribute('required', '')
  await expect(page.getByLabel('Contraseña', { exact: true })).toHaveAttribute('type', 'password')
  await expect(page.getByLabel('Contraseña', { exact: true })).toHaveAttribute('required', '')
  await touchTarget(page, 'Iniciar sesión con Microsoft')
  await touchTarget(page, 'Iniciar sesión')
  await touchTarget(page, 'Administrador')
  await touchTarget(page, 'Cliente')
  // Comprueba que se compiló la paleta Tailwind REAL, no un CSS de imitación.
  await expect(page.getByRole('button', { name: 'Iniciar sesión', exact: true })).toHaveCSS('background-color', 'rgb(224, 73, 0)')
  await noHorizontalOverflow(page)
  await info.attach('login-local-sin-auth', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

test('Login real: Cliente oculta Microsoft y Administrador lo restaura sin autenticación', async ({ page }) => {
  await load(page, '/login', 'interactivo-sin-auth')
  const microsoft = page.getByRole('button', { name: 'Iniciar sesión con Microsoft', exact: true })
  await expect(microsoft).toBeVisible()
  await page.getByLabel('Email', { exact: true }).fill('m14-ui@example.invalid')
  await page.getByRole('button', { name: 'Cliente', exact: true }).click()
  await expect(microsoft).toHaveCount(0)
  await expect(page.getByText('o con email y contraseña', { exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue('m14-ui@example.invalid')
  await expect(page.getByLabel('Contraseña', { exact: true })).toBeVisible()
  await touchTarget(page, 'Iniciar sesión')
  await page.getByRole('button', { name: 'Administrador', exact: true }).click()
  await expect(microsoft).toBeVisible()
  await expect(page.getByText('o con email y contraseña', { exact: true })).toBeVisible()
  await noHorizontalOverflow(page)
  // Deliberadamente no pulsa Microsoft ni submit: auth nunca se ejecuta.
})

test('Menú técnico real estático: ocho enlaces canónicos, sin Finanzas, Rentabilidad ni nóminas administrativas', async ({ page }, info) => {
  await load(page, '/menu/tecnico', 'estatico-sin-auth')
  await expect(page).toHaveTitle('Menú técnico sintético local M14')
  await expect(page.locator('[data-m14-static-label]')).toContainText('render estático')
  const menu = page.locator('[data-admin-sidebar-ssr]')
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('navigation', { name: 'Navegación administrativa' })).toBeVisible()
  // Apertura nativa de <details>: no se afirma cobertura del controlador cliente del sidebar.
  await menu.locator('summary').evaluateAll(elements => {
    elements.forEach(element => {
      if (element.parentElement instanceof HTMLDetailsElement) element.parentElement.open = true
    })
  })
  const expected = AREA4_DRAXTON_TECHNICAL_MENU.map(item => item.href).sort()
  expect(expected).toHaveLength(8)
  const actual = await menu.locator('nav a[data-admin-sidebar-depth]').evaluateAll(links => links.map(link => link.getAttribute('href')).sort())
  expect(actual).toEqual(expected)
  for (const item of AREA4_DRAXTON_TECHNICAL_MENU) {
    const link = menu.locator(`nav a[href="${item.href}"]`)
    await expect(link).toBeVisible()
    expect(historicalLabels.has(item.href)).toBe(true)
    await expect(link).toHaveText(historicalLabels.get(item.href)!)
    const box = await link.boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(44)
  }
  await expect(menu).not.toContainText(/Finanzas|Rentabilidad|Nóminas|Salarios/i)
  const hrefs = await menu.locator('a').evaluateAll(links => links.map(link => link.getAttribute('href')))
  expect(hrefs.every(href => expected.includes(href || ''))).toBe(true)
  expect(hrefs.some(href => /\/admin\/(?:finanzas|rentabilidad|empleados\/nominas)/i.test(href || ''))).toBe(false)
  await expect(page.locator('script')).toHaveCount(0)
  await noHorizontalOverflow(page)
  await info.attach('menu-tecnico-local-estatico', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})

test('Dashboard real preview estático: sin dato y sin márgenes, salarios ni datos de personas', async ({ page }, info) => {
  await load(page, '/dashboard/preview', 'estatico-sin-auth')
  await expect(page).toHaveTitle('Dashboard preview sintético local M14')
  await expect(page.locator('[data-m14-static-label]')).toContainText('sin datos reales')
  const dashboard = page.locator('.area4-dashboard')
  await expect(dashboard).toBeVisible()
  await expect(dashboard.getByRole('heading', { level: 1 })).toHaveText('Buenos días, Vista del rol')
  await expect(dashboard).toContainText('Comercial')
  await expect(dashboard).toContainText('Vista de estructura, de solo lectura y sin datos del propietario')
  const kpis = dashboard.locator('.dashboard-kpi .v')
  await expect(kpis).toHaveCount(6)
  expect(await kpis.allTextContents()).toEqual(Array(6).fill('sin dato'))
  const blocks = dashboard.locator('[data-dashboard-block]')
  await expect(blocks).toHaveCount(4)
  for (const block of await blocks.all()) {
    await expect(block).toContainText('Sin dato. Selecciona una persona desde Usuarios y permisos')
  }
  await expect(dashboard.locator('[data-dashboard-block="margen"]')).toHaveCount(0)
  await expect(dashboard).not.toContainText(/m[aá]rgenes?|rentabilidad|salarios?|n[oó]minas?/i)
  await expect(dashboard.locator('a, .dashboard-item, .dashboard-chart')).toHaveCount(0)
  await expect(dashboard.getByRole('searchbox', { name: 'Buscar en el panel' })).toBeDisabled()
  await expect(dashboard.locator('.dashboard-grid')).toHaveCSS('display', 'grid')
  const columns = await dashboard.locator('.dashboard-grid').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)
  expect(columns).toBe(page.viewportSize()!.width === 390 ? 1 : 2)
  await expect(page.locator('script')).toHaveCount(0)
  await noHorizontalOverflow(page)
  await info.attach('dashboard-preview-local-estatico', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
})
