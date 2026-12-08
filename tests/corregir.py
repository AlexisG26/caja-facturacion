import asyncio,subprocess
from playwright.async_api import async_playwright
INIT="window.CAJA_API='http://localhost:8787';window.CAJA_POLL_SCALE=0.1;localStorage.setItem('caja.instSeen','1');localStorage.setItem('caja.pkNo.x','1');"
res=[]
def ok(n,c,x=''):res.append(('✓' if c else '✗')+' '+n+('' if c else ' — '+str(x)));print(res[-1],flush=True)
async def login(c,pin):
  pg=await c.new_page();pg.on('pageerror',lambda e:print('PAGEERR',e));await pg.goto('http://localhost:8080/');await pg.fill('#lp',pin);await pg.click('form[data-form=login] button');await pg.wait_for_timeout(2200)
  if await pg.locator('[data-act=fidno]').count():await pg.click('[data-act=fidno]')
  return pg
async def factura(pg,rtn):
  await pg.click('.tile[data-act=libre]');await pg.fill('#ld','HOSPEDAJE 5TO PISO');await pg.fill('#lp','850');await pg.click('form[data-form=libre] button')
  await pg.fill('#cli','AMERICAN FOOD');await pg.dispatch_event('#cli','change');await pg.fill('#rtn',rtn);await pg.dispatch_event('#rtn','change')
  await pg.click('[data-act=topay]');await pg.click('[data-act=confirm]');await pg.wait_for_selector('.rc',timeout=8000);return await pg.inner_text('.rc b >> nth=1')
async def corregir(pg,rtn):
  await pg.click('.sh [data-act=corr]');await pg.click('[data-act=corrsi]');await pg.wait_for_selector('#rtn')
  pre=(await pg.input_value('#cli'),await pg.inner_text('.sh .line'));await pg.screenshot(path='/tmp/corr.png')
  await pg.fill('#rtn',rtn);await pg.dispatch_event('#rtn','change');await pg.click('[data-act=topay]');await pg.click('[data-act=confirm]');await pg.wait_for_selector('.rc',timeout=8000)
  return pre,await pg.inner_text('.rc b >> nth=1')
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path='/usr/bin/google-chrome')
    A=await b.new_context(viewport={'width':390,'height':844},accept_downloads=True);await A.add_init_script(INIT);pa=await login(A,'111111')
    await pa.click('.tabbar [data-k=mas]');await pa.click('main [data-k=empresas]');await pa.click('[data-act=aaggon]');await pa.wait_for_selector('.wdone');await pa.wait_for_timeout(1200);await pa.click('.wdone [data-act=empgo]');await pa.wait_for_selector('.empb',timeout=8000)
    await pa.click('[data-act=tosell]');n1=await factura(pa,'0801000000000');ok('factura con error emitida (50)','00000050' in n1,n1)
    pre,n2=await corregir(pa,'08019016873351');ok('la corrección trae cliente y líneas de la original',pre[0]=='AMERICAN FOOD' and 'HOSPEDAJE' in pre[1],pre)
    ok('la nueva factura sale con el número siguiente (51)','00000051' in n2,n2)
    await pa.click('.sh [data-act=close] >> nth=-1');await pa.wait_for_timeout(1500)
    an=await pa.evaluate("Object.values(__caja.S().anul).map(a=>[a.num,a.sust,a.mot])");ok('la 50 quedó anulada y apunta a la 51',any(a[0].endswith('00000050') and a[1].endswith('00000051') and a[2].startswith('Corregida') for a in an),an)
    await pa.click('.bnav [data-k=facturas]');await pa.wait_for_timeout(300);t=await pa.inner_text('.sec');ok('en Mis facturas la 50 aparece anulada','Anulada' in t)
    # vendedor corrige la suya
    await pa.click('.bnav [data-k=cuenta]');await pa.click('.sec [data-act=toadmin]');await pa.click('.tabbar [data-k=mas]');await pa.click('main [data-k=usuarios]');await pa.wait_for_selector('[data-act=unew]');await pa.click('[data-act=unew]')
    await pa.fill('#un','Caja');await pa.fill('#up','333333');await pa.click('form[data-form=user] button.acc');await pa.wait_for_timeout(1500)
    await pa.click('tr[data-act=uedit]:has-text("Caja")');await pa.click('[data-act=uxfer]');await pa.click('[data-act=uxfer]');await pa.wait_for_selector('.wdone');await pa.wait_for_timeout(1500)
    B=await b.new_context(viewport={'width':390,'height':844});await B.add_init_script(INIT);pb=await login(B,'333333');await pb.wait_for_timeout(1500)
    n3=await factura(pb,'0801999');ok('vendedor de AAGG factura (52)','00000052' in n3,n3)
    pre,n4=await corregir(pb,'08019016873351');ok('vendedor corrige su factura: sale la 53','00000053' in n4,n4)
    await pb.click('.sh [data-act=close] >> nth=-1');await pb.wait_for_timeout(2500)
    pend=await pb.evaluate("JSON.parse(localStorage.getItem('caja.pend')).length");an=await pb.evaluate("Object.values(__caja.S().anul).map(a=>a.num)")
    ok('el servidor aceptó la anulación del vendedor',pend==0 and any(x.endswith('00000052') for x in an),(pend,an))
    # PDF de la anulada lleva el sello
    await pa.bring_to_front();await pa.evaluate("document.querySelectorAll('.sh').forEach(x=>x.remove())");await pa.evaluate("document.querySelector('.tabbar [data-k=facturas]').click()");await pa.wait_for_timeout(1500);await pa.screenshot(path='/tmp/fac.png');
    await pa.evaluate("[...document.querySelectorAll('[data-act=aopen]')].find(x=>x.innerText.includes('00000050')).click()")
    async with pa.expect_download() as d: await pa.click('.sh [data-act=pdf]')
    v=await d.value;open('/tmp/anul.pdf','wb').write(open(await v.path(),'rb').read());txt=open('/tmp/anul.pdf','rb').read().decode('latin-1')
    ok('el PDF de la factura corregida dice ANULADA y por cuál se reemplazó','ANULADA' in txt and '00000051' in txt,txt[-200:])
    await b.close()
  print('\n%d de %d pruebas pasaron'%(sum(1 for r in res if r.startswith('✓')),len(res)))
asyncio.run(main())
