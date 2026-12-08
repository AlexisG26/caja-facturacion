import asyncio
from playwright.async_api import async_playwright
INIT="window.CAJA_API='http://localhost:8787';window.CAJA_POLL_SCALE=0.1;localStorage.setItem('caja.instSeen','1');localStorage.setItem('caja.pkNo.x','1');"
async def login(c,pin):
  pg=await c.new_page();pg.on('pageerror',lambda e:print('PAGEERR',e));await pg.goto('http://localhost:8080/');await pg.fill('#lp',pin);await pg.click('form[data-form=login] button');await pg.wait_for_timeout(2200)
  if await pg.locator('[data-act=fidno]').count():await pg.click('[data-act=fidno]')
  return pg
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path='/usr/bin/google-chrome')
    A=await b.new_context(viewport={'width':390,'height':844});await A.add_init_script(INIT);pa=await login(A,'111111')
    await pa.click('.tabbar [data-k=mas]');await pa.click('main [data-k=empresas]');await pa.click('[data-act=aaggon]');await pa.wait_for_selector('.wdone');await pa.wait_for_timeout(1200);await pa.click('.wdone [data-act=empgo]');await pa.wait_for_selector('.empb',timeout=8000)
    await pa.click('.tabbar [data-k=mas]');await pa.click('main [data-k=usuarios]');await pa.wait_for_selector('[data-act=unew]');await pa.click('[data-act=unew]')
    await pa.fill('#un','Caja');await pa.fill('#up','333333');print('pe sugerida con la 002 ocupada:',await pa.input_value('#upe'));await pa.click('form[data-form=user] button.acc');await pa.wait_for_timeout(1500)
    B=await b.new_context(viewport={'width':390,'height':844},color_scheme='dark',device_scale_factor=2);await B.add_init_script(INIT);pb=await login(B,'333333');await pb.wait_for_timeout(1500)
    print('vendedor ve:',(await pb.inner_text('.note')).replace('\n',' '));await pb.screenshot(path='/tmp/c003.png')
    await pa.click('tr[data-act=uedit]:has-text("Caja")');await pa.wait_for_selector('[data-act=uxfer]');await pa.screenshot(path='/tmp/uxfer.png')
    await pa.click('[data-act=uxfer]');print('confirmación:',await pa.inner_text('[data-act=uxfer]'));await pa.click('[data-act=uxfer]');await pa.wait_for_selector('.wdone');print('resultado:',(await pa.inner_text('.wdone p')).replace('\n',' '))
    await pb.wait_for_timeout(3000);await pb.reload();await pb.wait_for_timeout(2500)
    print('banner tras pasar la caja:',await pb.locator('.note').count())
    await pb.click('.tile[data-act=libre]');await pb.fill('#ld','SERVICIO');await pb.fill('#lp','100');await pb.click('form[data-form=libre] button');await pb.click('[data-act=topay]');await pb.click('[data-act=confirm]');await pb.wait_for_selector('.rc',timeout=8000)
    print('factura del usuario Caja:',await pb.inner_text('.rc b >> nth=1'))
    await b.close()
asyncio.run(main())
