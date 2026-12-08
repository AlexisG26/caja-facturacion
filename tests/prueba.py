import asyncio
from playwright.async_api import async_playwright
INIT="window.CAJA_API='http://localhost:8787';window.CAJA_POLL_SCALE=0.1;localStorage.setItem('caja.instSeen','1');localStorage.setItem('caja.pkNo.x','1');"
res=[]
def ok(n,c,x=''):res.append(('✓' if c else '✗')+' '+n+('' if c else ' — '+str(x)));print(res[-1],flush=True)
async def login(c,pin):
  pg=await c.new_page();pg.on('pageerror',lambda e:print('PAGEERR',e));await pg.goto('http://localhost:8080/');await pg.fill('#lp',pin);await pg.click('form[data-form=login] button');await pg.wait_for_timeout(2200)
  if await pg.locator('[data-act=fidno]').count():await pg.click('[data-act=fidno]')
  return pg
async def factura(pg,rtn):
  await pg.click('.tile[data-act=libre]');await pg.fill('#ld','HOSPEDAJE');await pg.fill('#lp','850');await pg.click('form[data-form=libre] button')
  await pg.fill('#cli','AMERICAN FOOD');await pg.dispatch_event('#cli','change');await pg.fill('#rtn',rtn);await pg.dispatch_event('#rtn','change')
  await pg.click('[data-act=topay]');await pg.click('[data-act=confirm]');await pg.wait_for_selector('.rc',timeout=8000);return await pg.inner_text('.rc b >> nth=1')
async def abrir(pa,num):
  await pa.evaluate("document.querySelectorAll('.sh').forEach(x=>x.remove())");await pa.evaluate("document.querySelector('.tabbar [data-k=facturas]').click()");await pa.wait_for_timeout(1500)
  await pa.evaluate("n=>[...document.querySelectorAll('[data-act=aopen]')].find(x=>x.innerText.includes(n)).click()",num);await pa.wait_for_timeout(500)
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path='/usr/bin/google-chrome')
    A=await b.new_context(viewport={'width':390,'height':844});await A.add_init_script(INIT);pa=await login(A,'111111')
    await pa.click('.tabbar [data-k=mas]');await pa.click('main [data-k=empresas]');await pa.click('[data-act=aaggon]');await pa.wait_for_selector('.wdone');await pa.wait_for_timeout(1200);await pa.click('.wdone [data-act=empgo]');await pa.wait_for_selector('.empb',timeout=8000)
    await pa.click('.tabbar [data-k=mas]');await pa.click('main [data-k=usuarios]');await pa.wait_for_selector('[data-act=unew]');await pa.click('[data-act=unew]')
    await pa.fill('#un','Caja');await pa.fill('#up','333333');await pa.click('form[data-form=user] button.acc');await pa.wait_for_timeout(1500)
    await pa.click('tr[data-act=uedit]:has-text("Caja")');await pa.click('[data-act=uxfer]');await pa.click('[data-act=uxfer]');await pa.wait_for_selector('.wdone');await pa.wait_for_timeout(1500)
    B=await b.new_context(viewport={'width':390,'height':844});await B.add_init_script(INIT);pb=await login(B,'333333');await pb.wait_for_timeout(1500)
    n1=await factura(pb,'08019016873351');ok('factura de prueba (50)','00000050' in n1,n1)
    await pb.click('.sh [data-act=close] >> nth=-1')
    await pa.wait_for_timeout(2500);await abrir(pa,'00000050')
    ok('el dueño ve «Borrar: fue de prueba»',await pa.locator('.sh [data-act=prueba]').count()==1)
    await pa.click('.sh [data-act=prueba]');await pa.click('[data-act=pruebasi]');await pa.wait_for_selector('.wdone',timeout=8000);await pa.wait_for_timeout(2000)
    st=await pa.evaluate("[__caja.S().vends.find(v=>v.n==='Caja').sig, JSON.parse(localStorage.getItem('caja.pend')).length, __caja.S().clis.map(c=>c.n+'|'+c.rtn)]")
    ok('el número regresó (siguiente = 50) y se guardó en el servidor',st[0]==50 and st[1]==0,st)
    ok('el cliente quedó guardado',any('AMERICAN FOOD|08019016873351' in c for c in st[2]),st[2])
    await pa.evaluate("document.querySelectorAll('.sh').forEach(x=>x.remove())");await pa.evaluate("document.querySelector('.tabbar [data-k=facturas]').click()");await pa.wait_for_timeout(800)
    ok('la factura ya no aparece','00000050' not in await pa.inner_text('main'))
    await pb.wait_for_timeout(1500)
    n2=await factura(pb,'08019016873351');ok('la siguiente venta real vuelve a ser la 50 (sin esperar)','00000050' in n2,n2)
    await pb.click('.sh [data-act=close] >> nth=-1');await pb.wait_for_timeout(1500)
    n3=await factura(pb,'0801');ok('y la otra es la 51','00000051' in n3,n3)
    await pa.wait_for_timeout(2500);await abrir(pa,'00000050')
    if await pa.locator('.sh [data-act=prueba]').count():
      await pa.click('.sh [data-act=prueba]');await pa.click('[data-act=pruebasi]');await pa.wait_for_timeout(2000)
    sig=await pa.evaluate("__caja.S().vends.find(v=>v.n==='Caja').sig");await abrir(pa,'00000050')
    ok('una factura que ya no es la última no se puede borrar',sig==52 and '00000050' in await pa.inner_text('.sh'),sig)
    await b.close()
  print('\n%d de %d pruebas pasaron'%(sum(1 for r in res if r.startswith('✓')),len(res)))
asyncio.run(main())
