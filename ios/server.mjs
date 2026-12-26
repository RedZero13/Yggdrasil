// The pages that the UI tests visit.
import http from 'node:http';

const pages = {
  '/': `<!doctype html><title>Test</title><meta name="viewport" content="width=device-width"><h1>Hello from a page</h1><p id="g"></p><p id="a">Ad script waiting</p><p id="t">Tracker waiting</p><p id="d"></p><a href="/other" target="_blank">Opens another</a>
<script>document.getElementById('g').textContent='GPC '+navigator.globalPrivacyControl;document.getElementById('d').textContent=/Macintosh/.test(navigator.userAgent)?'Desktop':'Mobile';
const t=(id,name,src)=>{const go=()=>{const s=document.createElement('script');s.src=src+'?'+Math.random();s.onload=()=>{document.getElementById(id).textContent=name+' loaded';setTimeout(go,1500)};s.onerror=()=>{document.getElementById(id).textContent=name+' blocked'};document.head.append(s)};go()};
t('a','Ad script','https://securepubads.g.doubleclick.net/tag/js/gpt.js');t('t','Tracker','https://www.google-analytics.com/analytics.js')</script>`,
  '/other': '<!doctype html><title>Other</title><meta name="viewport" content="width=device-width"><h1>The other page</h1>',
  '/asks': '<!doctype html><title>Asks</title><meta name="viewport" content="width=device-width"><p id="s">Waiting</p><p><a href="/tide.txt">A file</a></p><script>setTimeout(()=>{document.getElementById("s").textContent="You said "+confirm("Is this all right?")},500)</script>',
  '/long': `<!doctype html><html lang="en"><title>The long tide</title><meta name="viewport" content="width=device-width"><article><h1>The long tide</h1>${Array.from({ length: 30 }, (_, i) => `<p>Paragraph ${i + 1} says that the sea came in slowly, and that nobody on the shore had thought to move the boats, though all of them had seen the water.</p>`).join('')}</article></html>`,
};
http.createServer((req, res) => {
  if (req.url === '/tide.txt') { res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="tide.txt"' }).end('In and out.'); return; }
  const page = pages[new URL(req.url, 'http://x').pathname];
  res.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(page ?? 'missing');
}).listen(8123, () => console.log('Serving on 8123'));
