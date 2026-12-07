import asyncio
from playwright.async_api import async_playwright
INIT="window.CAJA_API='http://localhost:8787';window.CAJA_POLL_SCALE=0.1;localStorage.setItem('caja.instSeen','1');"
S='/home/claude/caja-facturacion/tests/capturas/'
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path='/usr/bin/google-chrome')
    t=await b.new_page(viewport={'width':900,'height':700}); await t.set_content('<body style="margin:0;background:#cfc7bb;display:flex;gap:30px;align-items:center;justify-content:center;height:700px;font-family:Arial"><div style="width:300px;height:460px;border-radius:24px;background:linear-gradient(#c8102e,#8b0000);color:#ffd200;font:900 48px Arial;text-align:center;padding-top:90px">DIANA<br><span style="font-size:36px;color:#fff">Churros</span><br><span style="font-size:26px;color:#fff">Picantes 40 g</span></div><div style="width:150px;height:280px;border-radius:20px;background:#e41e2b;color:#fff;font:700 30px Georgia;display:grid;place-items:center">Coca-Cola</div><div style="width:200px;height:300px;background:#6b3e1f;color:#fff;font:700 34px Arial;display:grid;place-items:center">CAFÉ</div></body>'); await t.screenshot(path='/tmp/varios.jpg',type='jpeg'); await t.close()
    c=await b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True); await c.add_init_script(INIT); pg=await c.new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    await pg.goto('http://localhost:8080/'); await pg.fill('#lp','111111'); await pg.click('form[data-form=login] button'); await pg.wait_for_selector('.hgrid'); await pg.wait_for_timeout(1800)
    if await pg.locator('[data-act=fidno]').count(): await pg.click('[data-act=fidno]')
    await pg.screenshot(path=S+'30-inicio-foto.png')
    await pg.click('[data-act=fotogo]'); await pg.wait_for_selector('.aiin',state='attached'); await pg.screenshot(path=S+'31-tomar-foto.png')
    await pg.set_input_files('.aiin >> nth=0','/tmp/varios.jpg'); await pg.wait_for_selector('.aicard',timeout=20000)
    print('tarjetas:',await pg.locator('.aicard').count(),'| ya existe:',await pg.locator('.aicard .aitag.ok').count())
    await pg.screenshot(path=S+'32-revisar-varios.png',full_page=True)
    await pg.click('[data-act=aisave]'); await pg.wait_for_selector('.lerr'); print('validación:',await pg.inner_text('.lerr'))
    await pg.fill('.aicard >> nth=0 >> .aip','18'); await pg.fill('.aicard >> nth=1 >> .aip','25')
    await pg.click('.aicard >> nth=2 >> [data-d="1"]'); await pg.click('.aicard >> nth=2 >> [data-d="1"]')
    await pg.click('[data-act=aisave]'); await pg.wait_for_selector('.wdone h2:has-text("Listo")',timeout=15000); print('resultado:',(await pg.inner_text('.wdone p')).replace('\n',' '))
    await pg.screenshot(path=S+'33-listo.png'); await pg.wait_for_timeout(1500)
    r=await pg.evaluate("""async()=>{const s=JSON.parse(localStorage.getItem('caja.ses'));const j=await fetch('http://localhost:8787/api/docs/productos',{headers:{Authorization:'Bearer '+s.token}}).then(r=>r.json());const ds=j.docs.map(x=>x.data).filter(Boolean);return {churros:ds.filter(d=>d.n.startsWith('Churros Diana Pic')).map(d=>[d.p,d.sb,d.cat]),coca:ds.filter(d=>d.n.startsWith('Coca')).map(d=>[d.p,d.sb]),cafe:ds.filter(d=>d.n==='Café').map(d=>d.sb)}}""")
    print('servidor:',r); print('errores:',errs); await b.close()
asyncio.run(main())
