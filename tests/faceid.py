import asyncio
from playwright.async_api import async_playwright
INIT="window.CAJA_API='http://localhost:8787';window.CAJA_POLL_SCALE=0.1;localStorage.setItem('caja.instSeen','1');"
S='/home/claude/caja-facturacion/tests/capturas/'
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path='/usr/bin/google-chrome')
    c=await b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True,user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')
    await c.add_init_script(INIT); pg=await c.new_page(); errs=[];pg.on('pageerror',lambda e:errs.append(str(e)))
    cdp=await c.new_cdp_session(pg); await cdp.send('WebAuthn.enable',{'enableUI':False})
    await cdp.send('WebAuthn.addVirtualAuthenticator',{'options':{'protocol':'ctap2','transport':'internal','hasResidentKey':True,'hasUserVerification':True,'isUserVerified':True,'automaticPresenceSimulation':True}})
    await pg.goto('http://localhost:8080/'); await pg.wait_for_selector('#lp')
    print('sin Face ID activado, no aparece el botón:',await pg.locator('[data-act=fidlogin]').count()==0)
    await pg.fill('#lp','222222'); await pg.click('form[data-form=login] button'); await pg.wait_for_selector('.tile',timeout=8000)
    await pg.wait_for_selector('[data-act=fidon]',timeout=5000); await pg.screenshot(path=S+'27-oferta-faceid.png'); print('oferta de Face ID tras entrar con PIN: OK')
    await pg.click('[data-act=fidon]'); await pg.wait_for_selector('.wdone h2:has-text("activado")',timeout=8000); print('activado:',await pg.inner_text('.wdone h2'))
    await pg.click('.wdone [data-act=close]')
    await pg.click('.bnav [data-k=cuenta]'); await pg.click('.sec [data-act=logout]'); await pg.wait_for_selector('[data-act=fidlogin]'); await pg.screenshot(path=S+'28-entrar-faceid.png')
    await pg.click('[data-act=fidlogin]'); await pg.wait_for_selector('.tile',timeout=8000); print('entró con Face ID:',await pg.evaluate("JSON.parse(localStorage.getItem('caja.ses')).usuario.nombre"))
    # dueño: sección Face ID
    c2=await b.new_context(viewport={'width':390,'height':844},device_scale_factor=2); await c2.add_init_script(INIT+"localStorage.setItem('caja.pkNo.x',1)"); p2=await c2.new_page()
    cd2=await c2.new_cdp_session(p2); await cd2.send('WebAuthn.enable',{'enableUI':False}); await cd2.send('WebAuthn.addVirtualAuthenticator',{'options':{'protocol':'ctap2','transport':'internal','hasResidentKey':True,'hasUserVerification':True,'isUserVerified':True,'automaticPresenceSimulation':True}})
    await p2.goto('http://localhost:8080/'); await p2.fill('#lp','111111'); await p2.click('form[data-form=login] button'); await p2.wait_for_selector('.hgrid',timeout=8000)
    await p2.wait_for_timeout(1600)
    if await p2.locator('[data-act=fidno]').count(): await p2.click('[data-act=fidno]')
    await p2.click('[data-act=hgo][data-k=faceid]'); await p2.wait_for_timeout(600); await p2.click('main [data-act=fidon]'); await p2.wait_for_selector('.wdone',timeout=8000); await p2.click('.wdone [data-act=close]'); await p2.wait_for_timeout(800)
    await p2.screenshot(path=S+'29-seccion-faceid.png'); print('teléfonos listados:',await p2.locator('[data-act=fiddel]').count())
    print('errores:',errs); await b.close()
asyncio.run(main())
