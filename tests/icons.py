import asyncio
from playwright.async_api import async_playwright
OUT='/home/claude/caja-facturacion/icons/'
async def main():
  async with async_playwright() as p:
    b=await p.chromium.launch(executable_path='/usr/bin/google-chrome')
    for src,name,size in [('icon.svg','icon-192.png',192),('icon.svg','icon-512.png',512),('maskable.svg','maskable-512.png',512),('icon.svg','apple-touch-icon.png',180),('icon.svg','favicon-32.png',32)]:
      pg=await b.new_page(viewport={'width':size,'height':size})
      svg=open(OUT+src).read()
      sized=svg.replace('<svg ','<svg width="%d" height="%d" '%(size,size),1)
      await pg.set_content('<html><body style="margin:0">'+sized+'</body></html>')
      await pg.screenshot(path=OUT+name,omit_background=False)
      await pg.close()
    await b.close()
asyncio.run(main())
