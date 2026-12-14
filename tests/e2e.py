import asyncio, json
from playwright.async_api import async_playwright
BASE='http://localhost:8080/'; API='http://localhost:8787'
INIT="window.CAJA_API='%s';window.CAJA_POLL_SCALE=0.08;"%API
res=[]; shots='/home/claude/caja-facturacion/tests/capturas/'
def ok(name,cond,extra=''):
  res.append(('✓' if cond else '✗')+' '+name+(' — '+str(extra) if extra and not cond else '')); print(res[-1],flush=True)
async def login(pg,pin):
  await pg.goto(BASE); await pg.wait_for_selector('#lp'); await pg.fill('#lp',pin); await pg.click('form[data-form=login] button')
async def closeInstall(pg):
  await pg.wait_for_timeout(1400)
  if await pg.locator('#instsh').count(): await pg.click('#instsh [data-act=close] >> nth=-1')
async def main():
  import os; os.makedirs(shots,exist_ok=True)
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path='/usr/bin/google-chrome')
    errs=[]
    def mk(ctx,tag):
      async def f(): pass
    # ---- Aparato A: dueño (celular)
    A=await b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True)
    await A.add_init_script(INIT); pa=await A.new_page(); pa.on('pageerror',lambda e:errs.append('A:'+str(e)))
    await pa.goto(BASE); await pa.wait_for_selector('#lp'); await pa.screenshot(path=shots+'01-login.png')
    await pa.fill('#lp','999999'); await pa.click('form[data-form=login] button'); await pa.wait_for_timeout(600)
    ok('PIN incorrecto muestra error en español', 'PIN incorrecto' in (await pa.inner_text('#lerr')))
    await pa.fill('#lp','111111'); await pa.click('form[data-form=login] button'); await pa.wait_for_selector('.adm',timeout=8000)
    ok('dueño entra al inicio sencillo con botones grandes', await pa.locator('.hgrid .htile').count()>=6)
    ses=await pa.evaluate("JSON.parse(localStorage.getItem('caja.ses'))")
    ok('sesión guardada {token, exp, usuario} en localStorage', bool(ses and ses['token'] and ses['exp'] and ses['usuario']['rol']=='dueno'))
    await closeInstall(pa); await pa.wait_for_timeout(500); await pa.screenshot(path=shots+'02-inicio-dueno.png')
    # ---- Aparato B: vendedora (otro celular)
    B=await b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True)
    await B.add_init_script(INIT); pb=await B.new_page(); pb.on('pageerror',lambda e:errs.append('B:'+str(e)))
    await login(pb,'222222'); await pb.wait_for_selector('.tile',timeout=8000); await closeInstall(pb)
    ok('vendedora entra directo a Vender', await pb.locator('.bnav').count()==1 and await pb.locator('.adm').count()==0)
    ok('vendedora no ve botón de Administración', await pb.locator('[data-act=toadmin]').count()==0)
    # venta en B
    await pb.click('.tile >> nth=0'); await pb.click('.tile >> nth=0'); await pb.click('.tile >> nth=2')
    await pb.click('[data-act=cart]'); await pb.click('[data-act=topay]'); await pb.click('[data-act=rq][data-v="100"]'); await pb.click('[data-act=confirm]')
    await pb.wait_for_selector('.rc',timeout=5000); await pb.screenshot(path=shots+'03-factura-vendedora.png')
    num=await pb.inner_text('.rc b >> nth=1')
    ok('factura con correlativo 000-001-01-00000001', '000-001-01-00000001' in num, num)
    await pb.wait_for_timeout(1500)
    pend=await pb.evaluate("JSON.parse(localStorage.getItem('caja.pend')).length")
    ok('venta subida a la API (cola vacía)', pend==0, pend)
    # A recibe la venta por sondeo
    got=False
    for i in range(20):
      await pa.wait_for_timeout(500)
      if 'L 88.00' in (await pa.inner_text('.hhead')).replace('\xa0',' '): got=True; break
    ok('aparato del dueño ve la venta sin recargar (sondeo)', got)
    # A cambia precio → B lo ve
    await pa.click('[data-act=pickgo][data-k=precio]'); await pa.fill('#pkq','refresco'); await pa.click('[data-act=pk1]'); await pa.fill('#pkv','30'); await pa.click('[data-act=pksave]'); await pa.wait_for_selector('.wdone'); await pa.click('.wdone [data-act=close]')
    seen=False
    for i in range(30):
      await pb.wait_for_timeout(500)
      await pb.click('.sh [data-act=close] >> nth=-1') if await pb.locator('.sh').count() else None
      if 'L 30.00' in (await pb.inner_text('.grid')).replace('\xa0',' '): seen=True; break
    ok('vendedora ve el precio nuevo que puso el dueño', seen)
    # permisos del vendedor
    r=await pb.evaluate("""async()=>{const s=JSON.parse(localStorage.getItem('caja.ses'));const f=(m,p,b)=>fetch('%s'+p,{method:m,headers:{Authorization:'Bearer '+s.token,'Content-Type':'application/json'},body:b&&JSON.stringify(b)}).then(r=>r.status);
      return {precio:await f('PUT','/api/docs/productos/p1',{data:{n:'Café',p:1}}),ajustes:await f('PUT','/api/docs/config/main',{data:{nombre:'x'}}),usuarios:await f('GET','/api/users'),bitacora:await f('GET','/api/logs'),inventario:await f('GET','/api/docs/movs'),anular:await f('PUT','/api/docs/anulaciones/x',{data:{mot:'x'}})}}"""%API)
    ok('vendedor: cambiar precio, ajustes, anular, ver usuarios, bitácora e inventario → 403', all(v==403 for v in r.values()), r)
    # intento por la capa local: se revierte
    await pb.evaluate("__caja.db.doc('productos/p1').set({n:'Café hackeado',p:1,c:0,cat:'Bebidas',t:15,inv:true,sb:50,sts:0,act:true})")
    await pb.wait_for_timeout(1500)
    nm=await pb.evaluate("(JSON.parse(localStorage.getItem('caja.c.productos')).docs.p1||{}).d.n")
    ok('si un vendedor fuerza un cambio de precio, el servidor lo rechaza y se revierte', nm=='Café', nm)
    # ---- sin conexión
    await B.set_offline(True)
    await pb.reload(); await pb.wait_for_selector('.tile',timeout=8000)
    ok('categoría Recientes aparece primero', (await pb.locator('.chips button').first.inner_text())=='Recientes')
    await pb.click('.chips button:has-text("Todas")')
    ok('sin conexión: la app abre desde el caché', await pb.locator('.tile').count()>=4)
    await pb.wait_for_timeout(800)
    await pb.click('.tile >> nth=3'); await pb.click('[data-act=cart]'); await pb.click('[data-act=topay]'); await pb.click('[data-act=confirm]')
    await pb.wait_for_selector('.rc',timeout=5000); await pb.click('.sh [data-act=close] >> nth=-1'); await pb.wait_for_timeout(700)
    pend=await pb.evaluate("JSON.parse(localStorage.getItem('caja.pend')).length"); badge=await pb.inner_text('#syncb')
    ok('sin conexión: vende y deja la venta en cola', pend>=1 and 'Sin conexión' in badge, (pend,badge))
    await pb.screenshot(path=shots+'04-sin-conexion.png')
    await B.set_offline(False); await pb.evaluate("dispatchEvent(new Event('online'))")
    for i in range(20):
      await pb.wait_for_timeout(500)
      if await pb.evaluate("JSON.parse(localStorage.getItem('caja.pend')).length")==0: break
    ok('al volver la conexión sube lo pendiente', await pb.evaluate("JSON.parse(localStorage.getItem('caja.pend')).length")==0)
    got=False
    for i in range(20):
      await pa.wait_for_timeout(500)
      await pa.click('.tabbar [data-k=inicio]')
      if 'L 108.00' in (await pa.inner_text('.hhead')).replace('\xa0',' '): got=True; break
    ok('el dueño recibe la venta hecha sin conexión', got)
    await pa.click('[data-act=wizgo]'); await pa.click('[data-act=wnext]'); await pa.fill('#wn','Churros Picantes'); await pa.click('[data-act=wnext]'); await pa.fill('#wp','22'); await pa.click('[data-act=wnext]'); await pa.click('[data-act=wnext]'); await pa.click('[data-act=wnext]')
    await pa.click('[data-act=wc2][data-k=Snacks]'); await pa.click('[data-act=wnext]'); await pa.click('[data-act=wnext]'); await pa.fill('#wsb','24'); await pa.click('[data-act=wnext]'); await pa.click('[data-act=wsave]'); await pa.wait_for_selector('.wdone'); await pa.click('.wdone [data-act=close]')
    seen=False
    for i in range(30):
      await pb.wait_for_timeout(500)
      if 'Churros Picantes' in await pb.inner_text('body'): seen=True; break
      await pb.click('.chips button:has-text("Todas")') if await pb.locator('.chips button:has-text("Todas")').count() else None
    ok('asistente paso a paso crea un producto y la vendedora lo ve', seen)
    await pa.click('[data-act=simplemenu]') if await pa.locator('[data-act=simplemenu]').count() else None
    # usuarios / bitácora / respaldo
    await pa.click('.tabbar [data-k=mas]'); await pa.click('main [data-k=usuarios]'); await pa.wait_for_selector('tr[data-act=uedit]',timeout=5000)
    ok('Usuarios y cajas lista los 2 usuarios', await pa.locator('tr[data-act=uedit]').count()==2)
    await pa.screenshot(path=shots+'05-usuarios.png')
    await pa.click('.tabbar [data-k=mas]'); await pa.click('main [data-k=bitacora]'); await pa.wait_for_timeout(800)
    txt=await pa.inner_text('main'); ok('Bitácora muestra entradas y ventas', 'Entró' in txt and 'Guardó ventas' in txt)
    await pa.screenshot(path=shots+'06-bitacora.png',full_page=True)
    await pa.click('.tabbar [data-k=mas]'); await pa.click('main [data-k=respaldo]')
    async with pa.expect_download() as dl: await pa.click('[data-act=bkdown]')
    d=await dl.value; path=await d.path(); bk=json.load(open(path))
    ok('respaldo .json con todas las colecciones', set(bk['cols'].keys())=={'config','productos','vendedores','ventas','anulaciones','cierres','movs','clientes','dias'} and len(bk['cols']['productos'])>=5)
    bk['cols']['clientes']['c-restaurado']={'n':'Cliente restaurado','rtn':'08019999000001'}
    open('/tmp/bk.json','w').write(json.dumps(bk))
    await pa.set_input_files('#bkfile','/tmp/bk.json'); await pa.click('[data-act=bkapply]'); await pa.click('[data-act=bkapply]'); await pa.wait_for_timeout(1500)
    st=await pa.evaluate("""async()=>{const s=JSON.parse(localStorage.getItem('caja.ses'));return (await fetch('%s/api/docs/clientes/c-restaurado',{headers:{Authorization:'Bearer '+s.token}})).status}"""%API)
    ok('restaurar respaldo sube los registros a la API', st==200, st)
    # resumen en escritorio
    await pa.set_viewport_size({'width':1280,'height':860}); await pa.click('.side [data-k=resumen]'); await pa.wait_for_timeout(400); await pa.screenshot(path=shots+'07-resumen-escritorio.png')
    # cerrar sesión con trabajo abierto → doble toque
    await pb.click('.chips button:has-text("Todas")'); await pb.click('.tile >> nth=0'); await pb.click('.bnav [data-k=cuenta]'); btn=pb.locator('.sec [data-act=logout]'); await btn.click(); t1=await btn.inner_text()
    ok('cerrar sesión con venta abierta pide doble toque', 'otra vez' in t1, t1)
    await btn.click(); await pb.wait_for_selector('#lp',timeout=3000); ok('segundo toque cierra la sesión', await pb.evaluate("localStorage.getItem('caja.ses')")=='null')
    # ---- instalabilidad
    import tempfile
    PC=await p.chromium.launch_persistent_context(tempfile.mkdtemp(),executable_path='/usr/bin/google-chrome',viewport={'width':390,'height':844})
    await PC.add_init_script(INIT); pp=PC.pages[0] if PC.pages else await PC.new_page(); await pp.goto(BASE); await pp.wait_for_selector('#lp'); await pp.wait_for_timeout(1500)
    cdp0=await PC.new_cdp_session(pp); r=await cdp0.send('Page.getInstallabilityErrors')
    ok('manifest sin errores de instalación (CDP, perfil normal)', r.get('installabilityErrors')==[], r)
    await PC.close()
    cdp=await A.new_cdp_session(pa)
    man=await cdp.send('Page.getAppManifest'); ok('manifest leído sin errores', not man.get('errors'), man.get('errors'))
    sw=await pa.evaluate("navigator.serviceWorker.controller?navigator.serviceWorker.controller.scriptURL:null"); ok('service worker activo', bool(sw and sw.endswith('sw.js')), sw)
    # ---- ventana de instalación en Android e iPhone simulados
    AND=await b.new_context(viewport={'width':412,'height':915},device_scale_factor=2.6,is_mobile=True,has_touch=True,user_agent='Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36')
    await AND.add_init_script(INIT+"window.__prompted=0;")
    pg=await AND.new_page(); await login(pg,'222222'); await pg.wait_for_selector('.tile')
    await pg.evaluate("const e=new Event('beforeinstallprompt');e.prompt=()=>{window.__prompted++};e.userChoice=Promise.resolve({outcome:'accepted'});dispatchEvent(e)")
    await pg.wait_for_selector('#instsh',timeout=4000); has=await pg.locator('[data-act=doinstall]').count()
    await pg.screenshot(path=shots+'08-instalar-android.png'); await pg.click('[data-act=doinstall]'); await pg.wait_for_timeout(300)
    ok('Android: ventana con botón "Instalar ahora" que lanza el aviso del sistema', has==1 and await pg.evaluate('window.__prompted')==1)
    IOS=await b.new_context(viewport={'width':390,'height':844},device_scale_factor=3,is_mobile=True,has_touch=True,user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')
    await IOS.add_init_script(INIT); pi=await IOS.new_page(); await pi.goto(BASE); await pi.wait_for_selector('#lp')
    ok('botón "Instalar app" visible si no está instalada', await pi.locator('[data-act=install]').count()==1)
    await pi.click('[data-act=install]'); await pi.wait_for_selector('#instsh'); t=await pi.inner_text('#instsh')
    await pi.screenshot(path=shots+'09-instalar-iphone.png')
    ok('iPhone: pasos manuales Compartir → Agregar a inicio', 'Compartir' in t and 'Agregar a inicio' in t)
    SA=await b.new_context(viewport={'width':390,'height':844}); await SA.add_init_script(INIT+"const _mm=window.matchMedia;window.matchMedia=q=>q.includes('standalone')?{matches:true,addEventListener(){},removeEventListener(){}}:_mm(q);")
    ps=await SA.new_page(); await ps.goto(BASE); await ps.wait_for_selector('#lp')
    ok('instalada (standalone): se oculta el botón', await ps.locator('[data-act=install]').count()==0)
    ok('sin errores de JavaScript en ningún aparato', not errs, errs)
    await b.close()
  print('\n%d de %d pruebas pasaron'%(sum(1 for r in res if r.startswith('✓')),len(res)))
asyncio.run(main())
