# Ventas y depósitos: pasar la libreta, barra de revisión, registrar día con pagos, comprobar contra la caja y candado
import asyncio, json, urllib.request, datetime
from playwright.async_api import async_playwright
BASE='http://localhost:8080/'; API='http://localhost:8787'
INIT="window.CAJA_API='%s';window.CAJA_POLL_SCALE=0.08;"%API
res=[]; shots='/home/claude/caja-facturacion/tests/capturas/'
def ok(n,c,x=''):
  res.append(('✓' if c else '✗')+' '+n+(' — '+str(x) if x and not c else '')); print(res[-1],flush=True)
def call(m,p,b=None,tok=None):
  r=urllib.request.Request(API+p,method=m,data=json.dumps(b).encode() if b is not None else None,headers={'Content-Type':'application/json',**({'Authorization':'Bearer '+tok} if tok else {})})
  try:
    with urllib.request.urlopen(r) as x: return x.status,json.loads(x.read())
  except urllib.error.HTTPError as e: return e.code,json.loads(e.read() or b'{}')
async def main():
  hoy=datetime.date.today().isoformat()
  _,lg=call('POST','/api/login',{'pin':'111111'}); T=lg['token']
  # simular facturas de la caja hoy: efectivo 1,500 y tarjeta 300
  call('PUT','/api/docs/ventas/%s_simulada'%hoy,{'data':{'fecha':hoy,'items':[{'id':'s1','num':'1','total':1000,'met':'efectivo','lines':[]},{'id':'s2','num':'2','total':500,'met':'efectivo','lines':[]},{'id':'s3','num':'3','total':300,'met':'tarjeta','lines':[]}]}},T)
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path='/usr/bin/google-chrome'); errs=[]
    C=await b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True); await C.add_init_script(INIT)
    pg=await C.new_page(); pg.on('pageerror',lambda e:errs.append(str(e)))
    await pg.goto(BASE); await pg.wait_for_selector('#lp'); await pg.fill('#lp','111111'); await pg.click('form[data-form=login] button'); await pg.wait_for_selector('.adm',timeout=8000)
    await pg.wait_for_timeout(1500)
    if await pg.locator('#instsh').count(): await pg.click('#instsh [data-act=close] >> nth=-1')
    if await pg.locator('.ov').count(): await pg.evaluate("document.querySelector('#ov').innerHTML=''")
    ok('el inicio tiene el botón Ventas y depósitos', await pg.locator('.htile[data-k=depositos]').count()==1)
    await pg.click('.htile[data-k=depositos]'); await pg.wait_for_selector('[data-act=dv-imp]',timeout=6000)
    await pg.click('[data-act=dv-imp]'); await pg.wait_for_selector('.dvrc',timeout=8000); await pg.wait_for_timeout(1500)
    n=await pg.evaluate("Object.keys(window.__caja.S().dias).length")
    ok('se pasaron los 90 días de la libreta', n==90, n)
    ok('la barra Por revisar tiene 11 días', await pg.locator('.dvrc').count()==11, await pg.locator('.dvrc').count())
    await pg.screenshot(path=shots+'dep-01-diciembre.png',full_page=True)
    # noviembre cuadra con la libreta
    await pg.click('[data-act=dv-mes][data-k="-1"]'); await pg.wait_for_timeout(300)
    txt=await pg.inner_text('.kpis'); ok('noviembre: venta total L 219,493.00 como en la libreta', '219,493.00' in txt or '219.493,00' in txt, txt)
    await pg.click('[data-act=dv-mes][data-k="-1"]'); await pg.wait_for_timeout(300)
    txt=await pg.inner_text('.kpis'); ok('octubre: venta total L 177,365.00 como en la libreta', '177,365.00' in txt or '177.365,00' in txt, txt)
    # confirmar un día por revisar (23 de octubre)
    card=pg.locator('.dvrc[data-id="2026-10-23"]'); await card.locator('[data-k=ef]').fill('5350')
    await card.locator('button').click(); await card.locator('button').click(); await pg.wait_for_timeout(2500)
    d=await pg.evaluate("window.__caja.S().dias['2026-10-23']"); ok('al confirmar, el día queda cerrado y sale de la barra', d.get('cerrado') and not d.get('revisar') and await pg.locator('.dvc, .dvrc').count()==10, d)
    s,_=call('PUT','/api/docs/dias/2026-10-23',{'data':{'fecha':'2026-10-23','efectivo':1}},T); ok('el servidor rechaza cambiar el día cerrado (409)', s==409, s)
    await pg.click('tr[data-id="2026-10-23"]'); await pg.wait_for_selector('#ov .note'); ok('el día cerrado abre solo para ver, con candado', '🔒' in await pg.inner_text('#ov') and await pg.locator('#ov [data-act=dv-save]').count()==0)
    await pg.click('#ov [data-act=close]')
    # registrar hoy: traer de la caja, pago de cocinera, boleta
    for _ in range(3):
      if await pg.locator('[data-act=dv-mes][data-k="1"]').count(): pass
    await pg.evaluate("window.__caja.S().dmes=new Date().toISOString().slice(0,7)")
    await pg.click('[data-act=dv-new]'); await pg.wait_for_selector('#dve')
    ok('la hoja muestra lo que registró la caja ese día', '1,500.00' in await pg.inner_text('.dvcaja') or '1.500,00' in await pg.inner_text('.dvcaja'), await pg.inner_text('.dvcaja'))
    await pg.fill('#dve','1600'); await pg.wait_for_timeout(200)
    ok('avisa cuando lo escrito no cuadra con la caja', 'No cuadra' in await pg.inner_text('#dvver'), await pg.inner_text('#dvver'))
    await pg.click('[data-act=dv-caja]'); await pg.wait_for_timeout(200)
    ok('«Usar los montos de la caja» llena efectivo y otras formas', await pg.input_value('#dve')=='1500' and await pg.input_value('#dvt')=='300')
    ok('y entonces dice que cuadra', 'Cuadra con la caja' in await pg.inner_text('#dvver'))
    await pg.check('#dvp'); await pg.click('[data-act=dv-ge][data-k="2"]'); await pg.wait_for_timeout(200)
    ok('el pago de planilla se rebaja: depositar L 1,100', '1,100.00' in await pg.inner_text('#dvc') or '1.100,00' in await pg.inner_text('#dvc'), await pg.inner_text('#dvc'))
    await pg.click('[data-act=dv-lock]'); ok('no deja cerrar sin comprobante', 'boleta' in await pg.inner_text('#dverr'))
    await pg.fill('#dvr','BAC-778812'); await pg.fill('#dvm','1000'); await pg.wait_for_timeout(200)
    ok('avisa si la boleta no cuadra con el depósito', 'no cuadra' in (await pg.inner_text('#dvc')).lower() or 'Diferencia' in await pg.inner_text('#dvc'))
    await pg.click('[data-act=dv-lock]'); ok('no deja cerrar con la boleta descuadrada', 'no cuadra' in await pg.inner_text('#dverr'))
    await pg.fill('#dvm','1100'); await pg.screenshot(path=shots+'dep-02-registrar.png',full_page=True)
    await pg.click('[data-act=dv-save]'); await pg.wait_for_timeout(2500)
    d=await pg.evaluate("window.__caja.S().dias[new Date(Date.now()-new Date().getTimezoneOffset()*6e4).toISOString().slice(0,10)]")
    ok('el día se guarda con pagos, comprobante y la comprobación de la caja', d and d['deposito']==1100 and d['comp']['ref']=='BAC-778812' and d['caja']['ef']==1500 and d['origen']=='caja', d)
    await pg.screenshot(path=shots+'dep-03-mes.png',full_page=True)
    # la vendedora no ve nada de esto
    s,_=call('GET','/api/docs/dias',None,call('POST','/api/login',{'pin':'222222'})[1]['token']); ok('la vendedora no puede leer ventas y depósitos (403)', s==403, s)
    ok('sin errores de JavaScript', not errs, errs)
    await b.close()
  print('\n%d bien, %d mal'%(sum(r[0]=='✓' for r in res),sum(r[0]=='✗' for r in res)))
asyncio.run(main())
