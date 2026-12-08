import asyncio,json,zipfile,io,subprocess
from playwright.async_api import async_playwright
INIT="window.CAJA_API='http://localhost:8787';window.CAJA_POLL_SCALE=0.1;localStorage.setItem('caja.instSeen','1');localStorage.setItem('caja.pkNo.x','1');"
S='/home/claude/caja-facturacion/tests/capturas/'
res=[]
def ok(n,c,x=''):res.append(('✓' if c else '✗')+' '+n+('' if c else ' — '+str(x)));print(res[-1],flush=True)
async def login(c,pin):
  pg=await c.new_page();pg.on('pageerror',lambda e:print('PAGEERR',e));await pg.goto('http://localhost:8080/');await pg.fill('#lp',pin);await pg.click('form[data-form=login] button');await pg.wait_for_timeout(2200)
  if await pg.locator('[data-act=fidno]').count():await pg.click('[data-act=fidno]')
  return pg
async def dl(pg,sel):
  async with pg.expect_download() as d: await pg.click(sel)
  v=await d.value;p=await v.path();return v.suggested_filename,open(p,'rb').read()
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path='/usr/bin/google-chrome')
    A=await b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,accept_downloads=True);await A.add_init_script(INIT);pa=await login(A,'111111')
    await pa.click('.tabbar [data-k=mas]');await pa.click('main [data-k=empresas]');await pa.wait_for_selector('[data-act=aaggon]');await pa.screenshot(path=S+'40-empresas.png',full_page=True)
    ok('próxima factura sugerida 00000050',await pa.input_value('#aagn')=='00000050')
    await pa.click('[data-act=aaggon]');await pa.wait_for_selector('.wdone');await pa.wait_for_timeout(1500)
    await pa.click('.wdone [data-act=empgo]');await pa.wait_for_timeout(2500);await pa.wait_for_selector('.empb',timeout=8000)
    ok('el selector muestra AAGG',(await pa.inner_text('.empb')).startswith('AAGG'))
    ok('AAGG empieza sin productos de la tienda',(await pa.evaluate("__caja.S().prods.length"))==0)
    await pa.screenshot(path=S+'41-aagg-inicio.png')
    # vender: línea libre con cliente completo
    await pa.click('[data-act=tosell]');await pa.wait_for_selector('[data-act=libre]');await pa.screenshot(path=S+'42-aagg-caja.png')
    await pa.click('.tile[data-act=libre]');await pa.fill('#ld','HOSPEDAJE 5TO PISO');await pa.fill('#lp','850');await pa.click('form[data-form=libre] button')
    await pa.wait_for_selector('#cnum');await pa.fill('#cli','AMERICAN FOOD AND SNACKS DISTRIBUTORS S.A');await pa.dispatch_event('#cli','change')
    for k,v in [('#rtn','08019016873351'),('#cnum','215'),('#cdir','Col. Trejo, San Pedro Sula'),('#ctel','3392-1455'),('#oc','OC-7781'),('#com','Pagar por transferencia a BAC 7300-1122')]:
      await pa.fill(k,v);await pa.dispatch_event(k,'change')
    await pa.screenshot(path=S+'43-aagg-factura.png',full_page=True)
    tot=(await pa.inner_text('.tot')).replace('\xa0',' ');ok('ISV sumado al precio (850 + 127.50)','977.50' in tot,tot)
    await pa.click('[data-act=topay]');await pa.click('[data-act=pay][data-k=transferencia]');await pa.click('[data-act=confirm]');await pa.wait_for_selector('.rc',timeout=8000)
    num=await pa.inner_text('.rc b >> nth=1');ok('primera factura 000-002-01-00000050','000-002-01-00000050' in num,num)
    await pa.screenshot(path=S+'44-aagg-emitida.png')
    name,data=await dl(pa,'.sh [data-act=pdf]');open('/tmp/f50.pdf','wb').write(data)
    txt=subprocess.run(['pdftotext','-layout','/tmp/f50.pdf','-'],capture_output=True,text=True).stdout
    ok('PDF de la factura con el número, cliente, OC y comentarios',all(x in txt for x in ['000-002-01-00000050','AMERICAN FOOD','OC-7781','215','Pagar por transferencia','977.50','Col. Trejo']),name)
    await pa.click('.sh [data-act=close] >> nth=-1');await pa.wait_for_timeout(2500)
    arch=await pa.evaluate("Object.values(__caja.S().vdocs).flatMap(d=>d.items||[]).some(s=>s.pdf)");ok('copia del PDF guardada en el servidor',arch)
    # exonerado + cliente reutilizado
    await pa.click('.tile[data-act=libre]');await pa.fill('#ld','HOSPEDAJE 5TO PISO');await pa.fill('#lp','850');await pa.click('form[data-form=libre] button')
    await pa.fill('#cli','AMERICAN FOOD AND SNACKS DISTRIBUTORS S.A');await pa.dispatch_event('#cli','change');await pa.wait_for_timeout(200)
    ok('cliente guardado se rellena solo',await pa.input_value('#rtn')=='08019016873351' and await pa.input_value('#cnum')=='215')
    await pa.fill('#exo','CE-2026-0045');await pa.dispatch_event('#exo','change');await pa.wait_for_timeout(200)
    tot=(await pa.inner_text('.tot')).replace('\xa0',' ');ok('con constancia: importe exonerado y sin ISV','Importe exonerado' in tot and 'ISV' not in tot and '850.00' in tot,tot)
    await pa.click('[data-act=topay]');await pa.click('[data-act=confirm]');await pa.wait_for_selector('.rc');await pa.click('.sh [data-act=close] >> nth=-1')
    # rango: limitar a la 52 y probar bloqueo
    await pa.click('[data-act=toadmin]');await pa.click('.tabbar [data-k=mas]');await pa.click('main [data-k=ajustes]');await pa.fill('#crh','000-002-01-00000052');await pa.click('form[data-form=cfg] button.acc');await pa.wait_for_timeout(500)
    await pa.click('.tabbar [data-k=inicio]');ban=await pa.inner_text('main');ok('aviso cuando se acerca el fin del rango','Quedan 1 factura' in ban or 'Quedan 1 facturas' in ban,ban[:200])
    await pa.click('[data-act=tosell]')
    async def vende():
      await pa.click('.tile[data-act=libre]');await pa.fill('#ld','SERVICIO');await pa.fill('#lp','100');await pa.click('form[data-form=libre] button');await pa.click('[data-act=topay]');await pa.click('[data-act=confirm]');await pa.wait_for_timeout(900)
    await vende();ok('factura 52 (última del rango) se emite',await pa.locator('.rc').count()==1);await pa.click('.sh [data-act=close] >> nth=-1')
    await vende();blocked=await pa.locator('.rc').count()==0;t=await pa.inner_text('body');ok('fuera del rango NO deja facturar',blocked and 'Se terminó el rango' in t)
    await pa.click('.sh [data-act=close] >> nth=-1') if await pa.locator('.sh').count() else None
    await pa.click('[data-act=clear]') if await pa.locator('[data-act=clear]').count() else None
    # vencido
    await pa.click('[data-act=toadmin]');await pa.click('.tabbar [data-k=mas]');await pa.click('main [data-k=ajustes]');await pa.fill('#crh','000-002-01-00000450');await pa.fill('#cfl','2026-01-01');await pa.click('form[data-form=cfg] button.acc');await pa.wait_for_timeout(400)
    await pa.click('[data-act=tosell]');await vende();t=await pa.inner_text('body');ok('CAI vencido NO deja facturar',await pa.locator('.rc').count()==0 and 'venció' in t)
    if await pa.locator('.sh').count():await pa.click('.sh [data-act=close] >> nth=-1')
    if await pa.locator('[data-act=cart]').count():await pa.click('[data-act=cart]');await pa.click('[data-act=clear]')
    await pa.click('[data-act=toadmin]');await pa.click('.tabbar [data-k=mas]');await pa.click('main [data-k=ajustes]');await pa.fill('#cfl','2027-05-18');await pa.click('form[data-form=cfg] button.acc');await pa.wait_for_timeout(300)
    # cierre de mes
    await pa.click('.tabbar [data-k=mas]');await pa.click('main [data-k=cierremes]');await pa.wait_for_timeout(1200);await pa.screenshot(path=S+'45-cierre-mes.png',full_page=True)
    n,x=await dl(pa,'[data-act=mesx]');open('/tmp/mes.xlsx','wb').write(x)
    import openpyxl;wb=openpyxl.load_workbook('/tmp/mes.xlsx');ws=wb['Facturas'];rows=[r for r in ws.iter_rows(values_only=True)]
    ok('Excel: 3 facturas con número, cliente y totales',len([r for r in rows[1:] if r and r[1] and str(r[1]).startswith('000-002')])==3 and rows[0][1]=='Número de factura',rows[:2])
    tr=[r for r in rows if r and r[3]=='TOTAL'][0];ws2=wb['Resumen'];res2={r[0]:r[1] for r in ws2.iter_rows(values_only=True) if r and r[0]}
    ok('Excel: totales gravado, exonerado, ISV y total',res2.get('Gravado 15%')==950 and res2.get('Exonerado')==850 and res2.get('ISV 15%')==142.5 and res2.get('Total')==1942.5,res2)
    n,z=await dl(pa,'[data-act=meszip]');zf=zipfile.ZipFile(io.BytesIO(z));names=zf.namelist()
    ok('ZIP con un PDF por factura',len(names)==3 and all(x.endswith('.pdf') for x in names),names)
    open('/tmp/z1.pdf','wb').write(zf.read(names[0]));ok('PDF dentro del ZIP es válido',subprocess.run(['qpdf','--check','/tmp/z1.pdf'],capture_output=True).returncode==0)
    n,m=await dl(pa,'[data-act=mespdf]');open('/tmp/mes.pdf','wb').write(m)
    pages=subprocess.run(['pdfinfo','/tmp/mes.pdf'],capture_output=True,text=True).stdout;import re as _re;ok('un solo PDF con las 3 facturas',bool(_re.search(r'Pages:\s+3\b',pages)),pages)
    # aislamiento: vendedor de la tienda no ve AAGG; usuario de AAGG no ve la tienda
    await pa.click('.tabbar [data-k=mas]');await pa.click('main [data-k=usuarios]');await pa.wait_for_selector('[data-act=unew]');await pa.click('[data-act=unew]')
    await pa.fill('#un','Ana AAGG');await pa.fill('#up','333333');await pa.uncheck('#uc');await pa.click('form[data-form=user] button.acc');await pa.wait_for_timeout(1500)
    users=await pa.inner_text('main');ok('en AAGG no aparecen los usuarios de la tienda','María' not in users and 'Ana AAGG' in users,users[:200])
    B=await b.new_context(viewport={'width':390,'height':844});await B.add_init_script(INIT);pb=await login(B,'333333');await pb.wait_for_timeout(2000)
    st=await pb.evaluate("({emp:__caja.S().user.empresa,prods:__caja.S().prods.length,cache:Object.keys(__caja.SY().cache.productos.docs).filter(k=>!k.startsWith('aagg~')).length,cli:Object.keys(__caja.SY().cache.clientes.docs)})")
    ok('usuario de AAGG no recibe datos de la tienda',st['emp']=='aagg' and st['cache']==0,st)
    C=await b.new_context(viewport={'width':390,'height':844});await C.add_init_script(INIT);pc=await login(C,'222222');await pc.wait_for_timeout(2000)
    st2=await pc.evaluate("({ventas:Object.keys(__caja.SY().cache.ventas.docs).filter(k=>k.includes('~')).length,cli:Object.keys(__caja.SY().cache.clientes.docs).filter(k=>k.includes('~')).length,empb:!!document.querySelector('.empb')})")
    ok('vendedora de la tienda no recibe nada de AAGG ni puede cambiar de empresa',st2['ventas']==0 and st2['cli']==0 and not st2['empb'],st2)
    await b.close()
  print('\n%d de %d pruebas pasaron'%(sum(1 for r in res if r.startswith('✓')),len(res)))
asyncio.run(main())
