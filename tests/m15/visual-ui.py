"""Prueba del componente React aislado; NO acredita sesiones/API reales de staging."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

output = Path('/home/ubuntu/m15-evidence')
output.mkdir(exist_ok=True)
results = []
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', args=['--no-sandbox'])
    for width in (1440, 390):
        context = browser.new_context(viewport={'width': width, 'height': 950}, permissions=['clipboard-read', 'clipboard-write'])
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        for mode in ('empty', 'failed', 'local', 'unavailable'):
            page.goto('http://127.0.0.1:8155/?mode=' + mode)
            page.get_by_role('heading', name='Copias de seguridad', exact=True).wait_for()
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width, mode, 'horizontal overflow')
            assert page.get_by_text('PRUEBA LOCAL / SINTÉTICA', exact=False).is_visible()
            assert page.get_by_text('Publicación bloqueada', exact=True).count() == 1
            assert page.get_by_text('Copia de staging comprobada', exact=True).count() == 0
            if mode == 'local':
                page.get_by_text('Ensayo LOCAL / SINTÉTICO', exact=True).click()
                assert page.get_by_text('No es una copia de staging ni de producción', exact=False).is_visible()
            page.get_by_role('button', name='Preparar vuelta atrás', exact=True).click()
            assert page.get_by_role('button', name='Ocultar pasos de vuelta atrás', exact=True).get_attribute('aria-expanded') == 'true'
            assert page.locator('#m15-plan').get_by_text('staging.internetoperadores.com.', exact=False).is_visible()
            page.get_by_role('button', name='Copiar comando del plan', exact=True).click()
            page.get_by_text('Comando de plan copiado.', exact=True).wait_for()
            assert 'scripts/m15/rollback.mjs --config' in page.evaluate('navigator.clipboard.readText()')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (width, mode, 'plan overflow')
            page.screenshot(path=str(output / f'm15-{width}-{mode}.png'), full_page=True)
            results.append({'width': width, 'mode': mode, 'passed': True, 'synthetic': True})
        assert not errors, errors
        context.close()
    browser.close()
report = {'ok': True, 'cases': len(results), 'results': results, 'realAuthenticationTested': False, 'realStagingAPITested': False, 'productionTouched': False}
(output / 'm15-visual-results.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report))
