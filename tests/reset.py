import asyncio
from playwright.async_api import async_playwright
INIT="window.CAJA_API='http://localhost:8787';window.CAJA_POLL_SCALE=0.08;localStorage.setItem('caja.instSeen','1');"
API='http://localhost:8787'
async def sell(pb):
  await pb.click('.chips button:has-text("Todas")') if await pb.locator('.chips button:has-text("Todas")').count() else None
  await pb.click('.tile >> nth=0'); await pb.click('[data-act=cart]'); await pb.click('[data-act=topay]'); await pb.click('[data-act=confirm]'); await pb.wait_for_selector('.rc')
  num=await pb.inner_text('.rc b >> nth=1'); await pb.click('.sh [data-act=close] >> nth=-1'); return num
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path='/usr/bin/google-chrome'); errs=[]
    B=await b.new_context(viewport={'width':390,'height':844},accept_downloads=True); await B.add_init_script(INIT); pb=await B.new_page(); pb.on('pageerror',lambda e:errs.append(str(e)))
    await pb.goto('http://localhost:8080/'); await pb.fill('#lp','222222'); await pb.click('form[data-form=login] button'); await pb.wait_for_selector('.tile'); await pb.wait_for_timeout(1500)
    if await pb.locator('[data-act=fidno]').count(): await pb.click('[data-act=fidno]')
    print('venta 1:',await sell(pb)); print('venta 2:',await sell(pb)); await pb.wait_for_timeout(1500)
    A=await b.new_context(viewport={'width':390,'height':844},accept_downloads=True); await A.add_init_script(INIT); pa=await A.new_page(); pa.on('pageerror',lambda e:errs.append(str(e)))
    await pa.goto('http://localhost:8080/'); await pa.fill('#lp','111111'); await pa.click('form[data-form=login] button'); await pa.wait_for_selector('.hgrid'); await pa.wait_for_timeout(2500)
    if await pa.locator('[data-act=fidno]').count(): await pa.click('[data-act=fidno]')
    print('dueño antes:',(await pa.inner_text('.hmoney b')).replace('\xa0',' '))
    await pa.click('.tabbar [data-k=mas]'); await pa.click('main [data-k=respaldo]'); await pa.wait_for_timeout(300)
    print('panel:',(await pa.inner_text('main .panel >> nth=2')).split('\n')[1][:110])
    await pa.screenshot(path='/tmp/reset1.png',full_page=True)
    await pa.click('[data-act=reset1]'); await pa.screenshot(path='/tmp/reset2.png')
    async with pa.expect_download() as dl: await pa.click('[data-act=reset2]')
    d=await dl.value; print('respaldo descargado:',d.suggested_filename)
    await pa.wait_for_selector('.wdone'); print('mensaje:',await pa.inner_text('.wdone p')); await pa.click('.wdone [data-act=close]'); await pa.wait_for_timeout(2500)
    r=await pa.evaluate("""async()=>{const s=JSON.parse(localStorage.getItem('caja.ses'));const g=c=>fetch('%s/api/docs/'+c,{headers:{Authorization:'Bearer '+s.token}}).then(r=>r.json());const v=await g('ventas'),c=await g('cierres'),ve=await g('vendedores');return {ventasVivas:v.docs.filter(d=>!d.deleted).length,cierresVivos:c.docs.filter(d=>!d.deleted).length,sig:ve.docs.map(d=>d.data&&d.data.sig)}}"""%API)
    print('API después:',r)
    await pa.click('.tabbar [data-k=inicio]'); print('dueño después:',(await pa.inner_text('.hmoney b')).replace('\xa0',' '))
    await pb.wait_for_timeout(3000); await pb.click('.bnav [data-k=facturas]'); await pb.wait_for_timeout(500); t=await pb.inner_text('.sec'); print('vendedora ve facturas vacías:','Aún no hay ventas hoy' in t)
    await pb.click('.bnav [data-k=vender]'); print('nueva venta:',await sell(pb))
    print('errores:',errs); await b.close()
asyncio.run(main())
